import path from "path";
import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import { isMultiTenant } from "@workspace/db";
import { originOf, robotsTxt, sendIndex, sitemapXml } from "./site-html";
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

if (staticDir) {
  if (isMultiTenant()) {
    app.get("/robots.txt", (req, res) => void res.type("text/plain").send(robotsTxt(originOf(req))));
    app.get("/sitemap.xml", (req, res, next) => {
      sitemapXml(originOf(req), staticDir).then((xml) => res.type("application/xml").send(xml), next);
    });
  }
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
