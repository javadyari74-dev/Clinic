import fs from "fs";
import path from "path";
import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import { isMultiTenant } from "@workspace/db";
import { getPlatformSetting } from "./platform/store";
import platformRouter, { downloadsDir, resolveClinic } from "./platform/routes";
import platformAdminRouter from "./platform/admin-routes";
import platformExtrasRouter from "./platform/extras-routes";
import publicFormRouter from "./platform/form-routes";
import { publicBookingRouter } from "./platform/booking-routes";

const app: Express = express();

// Behind a reverse proxy (online server): real client IPs for rate limits.
if (process.env["TRUST_PROXY"]) {
  const v = process.env["TRUST_PROXY"];
  app.set("trust proxy", /^\d+$/.test(v) ? Number(v) : v);
}

// When running as a packaged desktop app, the Express server also serves the
// built frontend (single-origin) instead of the Replit path-based proxy.
// This is gated behind SERVE_STATIC_DIR so the Replit dev/deploy setup is
// left completely unchanged when the variable is absent.
const staticDir = process.env["SERVE_STATIC_DIR"];

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(cors());
app.use(express.json({ limit: "100mb" }));
app.use(express.urlencoded({ extended: true, limit: "100mb" }));

// نسخهٔ آنلاین (چندمطبی): هر درخواست به پایگاه دادهٔ مطب خودش وصل می‌شود؛
// در نسخهٔ تک‌مطبی resolveClinic کاری نمی‌کند.
app.use("/api", resolveClinic);
app.use("/api", platformRouter);
if (isMultiTenant()) {
  app.use("/api", publicFormRouter);
  app.use("/api", publicBookingRouter);
  app.use("/api", platformExtrasRouter);
  app.use("/api", platformAdminRouter);
}
app.use("/api", router);

// نصب‌کنندهٔ ویندوز و APK اندروید (نسخهٔ آنلاین): فایل‌های پوشهٔ DOWNLOADS_DIR
const appDownloads = isMultiTenant() ? downloadsDir() : null;
if (appDownloads) {
  app.use("/downloads", express.static(appDownloads, {
    fallthrough: false,
    dotfiles: "ignore",
    index: false,
    setHeaders(res, filePath) {
      res.setHeader("Content-Disposition", `attachment; filename="${path.basename(filePath).replace(/"/g, "")}"`);
      if (filePath.endsWith(".apk")) res.setHeader("Content-Type", "application/vnd.android.package-archive");
      res.setHeader("Cache-Control", "no-cache");
    },
  }));
}

// نسخهٔ آنلاین: عنوان و توضیح صفحه (و پیش‌نمایش لینک در اینستاگرام، تلگرام و گوگل) با نام سامانه،
// نه نام مطبی که فایل index.html برایش نوشته شده است. ربات‌های پیش‌نمایش جاوااسکریپت اجرا نمی‌کنند.
const ONLINE_TITLE = "نرم‌افزار مدیریت مطب زیبایی";
// تأیید مالکیت دامنه در اینماد (enamad.ir): متاتگ صفحهٔ اصلی؛ فایل خالی 54096936.txt هم در public است
const ENAMAD_CODE = "54096936";
// نماد اعتماد الکترونیکی، عیناً همان کدی که اینماد داده (تغییر ندهید)
const ENAMAD_SEAL = "<a referrerpolicy='origin' target='_blank' href='https://trustseal.enamad.ir/?id=9567870&Code=gISnFPQ9xxOX1Wa2mabQG73FaHqxxIWZ'><img referrerpolicy='origin' src='https://trustseal.enamad.ir/logo.aspx?id=9567870&Code=gISnFPQ9xxOX1Wa2mabQG73FaHqxxIWZ' alt='' style='cursor:pointer' code='gISnFPQ9xxOX1Wa2mabQG73FaHqxxIWZ'></a>";
const ONLINE_DESCRIPTION = "نوبت‌دهی، پروندهٔ مراجع، صندوق و سود و زیان، بخش لیزر و پیامک خودکار برای مطب‌ها و کلینیک‌های زیبایی";
const escapeHtml = (v: string) => v.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
let indexCache: { mtime: number; html: string } | null = null;

export function onlineIndexHtml(html: string, name: string, origin: string, home = false): string {
  const title = escapeHtml(name || ONLINE_TITLE);
  const desc = escapeHtml(ONLINE_DESCRIPTION);
  const meta = [
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${title}" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${desc}" />`,
    `<meta property="og:image" content="${origin}/og-image.jpg" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:locale" content="fa_IR" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="enamad" content="${ENAMAD_CODE}" />`,
  ].join("\n    ");
  return html
    .replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`)
    .replace(/<meta name="description" content="[^"]*" \/>/, `<meta name="description" content="${desc}" />\n    ${meta}`)
    // صفحهٔ اصلی: نماد اینماد در خود HTML (React بعد از بارگذاری جایش را با صفحهٔ معرفی عوض می‌کند که همین نماد را پایینش دارد)
    .replace('<div id="root"></div>', home ? `<div id="root"><div style="display:flex;justify-content:center;padding:24px">${ENAMAD_SEAL}</div></div>` : '<div id="root"></div>');
}

async function sendIndex(req: express.Request, res: express.Response, dir: string): Promise<void> {
  const file = path.join(dir, "index.html");
  if (!isMultiTenant()) return void res.sendFile(file);
  try {
    const mtime = (await fs.promises.stat(file)).mtimeMs;
    if (!indexCache || indexCache.mtime !== mtime) indexCache = { mtime, html: await fs.promises.readFile(file, "utf8") };
    const name = ((await getPlatformSetting("app_name")) ?? "").trim();
    res.type("html").setHeader("Cache-Control", "no-cache");
    res.send(onlineIndexHtml(indexCache.html, name, `${req.protocol}://${req.get("host")}`, req.path === "/"));
  } catch {
    res.sendFile(file);
  }
}

if (staticDir) {
  app.get("/", (req, res) => void sendIndex(req, res, staticDir));
  app.use(express.static(staticDir, { index: false }));

  // SPA fallback: any non-API GET request returns index.html so client-side
  // routing (wouter) works on hard refresh / deep links.
  app.use((req, res, next) => {
    if (req.method !== "GET") {
      next();
      return;
    }
    if (req.path.startsWith("/api")) {
      next();
      return;
    }
    void sendIndex(req, res, staticDir);
  });
}

export default app;
