/**
 * صفحه‌های عمومی نسخهٔ آنلاین برای موتورهای جستجو و پیش‌نمایش لینک:
 * - عنوان، توضیح، آدرس اصلی (canonical) و تگ‌های پیش‌نمایش هر صفحه
 * - متن کامل صفحه که سرور با همان کد React می‌سازد (dist/ssr/entry.js از beauty-clinic، با build:ssr)
 * - robots.txt و sitemap.xml
 * صفحه‌های داخلی برنامه (ورود، پنل‌ها، فرم‌ها) noindex می‌گیرند.
 */
import fs from "fs";
import path from "path";
import { pathToFileURL } from "url";
import type { Request, Response } from "express";
import { isMultiTenant } from "@workspace/db";
import { logger } from "./lib/logger";
import { publicDownloads, publicPlans, publicPlatformInfo } from "./platform/routes";

const BRAND = "نرم‌افزار مدیریت مطب زیبایی";
const DEFAULT_DESCRIPTION = "نوبت‌دهی، پروندهٔ مراجع، صندوق و سود و زیان، بخش لیزر و پیامک خودکار برای مطب‌ها و کلینیک‌های زیبایی";
// تأیید مالکیت دامنه در اینماد (enamad.ir): متاتگ صفحهٔ اصلی؛ فایل خالی 54096936.txt هم در public است
const ENAMAD_CODE = "54096936";
// نماد اعتماد الکترونیکی، عیناً همان کدی که اینماد داده (تغییر ندهید). همین در پانویس صفحه‌ها هم هست.
const ENAMAD_SEAL = "<a referrerpolicy='origin' target='_blank' href='https://trustseal.enamad.ir/?id=9567870&Code=gISnFPQ9xxOX1Wa2mabQG73FaHqxxIWZ'><img referrerpolicy='origin' src='https://trustseal.enamad.ir/logo.aspx?id=9567870&Code=gISnFPQ9xxOX1Wa2mabQG73FaHqxxIWZ' alt='' style='cursor:pointer' code='gISnFPQ9xxOX1Wa2mabQG73FaHqxxIWZ'></a>";

export interface SiteRouteMeta {
  path: string;
  title: string;
  description: string;
  priority: number;
  article?: { headline: string; published: string };
}

interface SsrModule {
  render(path: string, data: Record<string, unknown>): string;
  siteRoute(path: string): SiteRouteMeta | undefined;
  SITE_ROUTES: SiteRouteMeta[];
  FAQ: { q: string; a: string }[];
}

const escapeHtml = (v: string) => v.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** JSON inside <script>: no "</script>" can end it early. */
const jsonLd = (v: unknown) => `<script type="application/ld+json">${JSON.stringify(v).replace(/</g, "\\u003c")}</script>`;

export interface PageOptions {
  /** نام سامانه که مدیر گذاشته (خالی: نام پیش‌فرض) */
  name: string;
  origin: string;
  /** صفحهٔ عمومی سایت؛ نبودنش یعنی صفحهٔ داخلی برنامه (noindex) */
  route?: SiteRouteMeta;
  /** HTML صفحه که سرور ساخته */
  body?: string;
  faq?: { q: string; a: string }[];
}

export function onlineIndexHtml(html: string, o: PageOptions): string {
  const name = o.name || BRAND;
  const title = escapeHtml(o.route?.title ?? name);
  const desc = escapeHtml(o.route?.description ?? DEFAULT_DESCRIPTION);
  const url = o.route ? `${o.origin}${o.route.path === "/" ? "/" : o.route.path}` : null;
  const head = [
    url ? `<link rel="canonical" href="${escapeHtml(url)}" />` : `<meta name="robots" content="noindex" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${escapeHtml(name)}" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${desc}" />`,
    ...(url ? [`<meta property="og:url" content="${escapeHtml(url)}" />`] : []),
    `<meta property="og:image" content="${o.origin}/og-image.jpg" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:locale" content="fa_IR" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="enamad" content="${ENAMAD_CODE}" />`,
  ];
  if (o.route?.path === "/") {
    const site = `${o.origin}/`;
    head.push(
      jsonLd({
        "@context": "https://schema.org",
        "@graph": [
          { "@type": "Organization", "@id": `${site}#org`, name, url: site, logo: `${o.origin}/icons/icon-512.png` },
          { "@type": "WebSite", "@id": `${site}#site`, name, url: site, inLanguage: "fa-IR", publisher: { "@id": `${site}#org` } },
          {
            "@type": "SoftwareApplication",
            name,
            url: site,
            applicationCategory: "BusinessApplication",
            operatingSystem: "Web, Windows, Android, iOS",
            inLanguage: "fa-IR",
            description: o.route.description,
            publisher: { "@id": `${site}#org` },
          },
          ...(o.faq?.length
            ? [{ "@type": "FAQPage", mainEntity: o.faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })) }]
            : []),
        ],
      }),
    );
  }
  if (o.route?.article && url) {
    const a = o.route.article;
    head.push(
      jsonLd({
        "@context": "https://schema.org",
        "@type": "Article",
        headline: a.headline,
        description: o.route.description,
        datePublished: a.published,
        dateModified: a.published,
        inLanguage: "fa-IR",
        mainEntityOfPage: url,
        image: `${o.origin}/og-image.jpg`,
        author: { "@type": "Organization", name, url: `${o.origin}/` },
        publisher: { "@type": "Organization", name, logo: { "@type": "ImageObject", url: `${o.origin}/icons/icon-512.png` } },
      }),
    );
  }
  let page = html
    .replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`)
    .replace(/<meta name="description" content="[^"]*" \/>/, `<meta name="description" content="${desc}" />\n    ${head.join("\n    ")}`);
  if (o.body) {
    // متن صفحه پیش از برنامه دیده می‌شود؛ main.tsx وقتی React همان صفحه را ساخت، آن را برمی‌دارد
    page = page
      .replace("</head>", "  <style>#ssr+#root{display:none}</style>\n  </head>")
      .replace('<div id="root"></div>', `<div id="ssr">${o.body}</div><div id="root"></div>`);
  } else if (o.route?.path === "/") {
    // بدون رندر سمت سرور: دست‌کم نماد اینماد در خود HTML صفحهٔ اصلی باشد
    page = page.replace('<div id="root"></div>', `<div id="root"><div style="display:flex;justify-content:center;padding:24px">${ENAMAD_SEAL}</div></div>`);
  }
  return page;
}

// ── Server-side render bundle ───────────────────────────────────────────────
let ssrModule: Promise<SsrModule | null> | null = null;

export function ssrEntryFile(staticDir: string): string {
  return process.env["SSR_ENTRY"]?.trim() || path.join(staticDir, "..", "ssr", "entry.js");
}

function loadSsr(staticDir: string): Promise<SsrModule | null> {
  ssrModule ??= (async () => {
    const file = ssrEntryFile(staticDir);
    if (!fs.existsSync(file)) {
      logger.warn({ file }, "No server-side render bundle; public pages are served without their text");
      return null;
    }
    try {
      return (await import(pathToFileURL(file).href)) as SsrModule;
    } catch (err) {
      logger.error({ err, file }, "Could not load the server-side render bundle");
      return null;
    }
  })();
  return ssrModule;
}

const RENDER_TTL_MS = 60_000;
const rendered = new Map<string, { at: number; body: string }>();

async function renderBody(ssr: SsrModule, routePath: string): Promise<string | undefined> {
  const hit = rendered.get(routePath);
  if (hit && Date.now() - hit.at < RENDER_TTL_MS) return hit.body;
  try {
    const data = {
      "/api/platform/info": await publicPlatformInfo(),
      "/api/platform/plans": await publicPlans(),
      "/api/platform/downloads": publicDownloads(),
    };
    // بخش‌هایی که با اسکرول ظاهر می‌شوند، در نسخهٔ سرور از اول دیده شوند
    const body = ssr.render(routePath, data).replace(/\blp-reveal\b/g, "lp-reveal lp-in");
    rendered.set(routePath, { at: Date.now(), body });
    return body;
  } catch (err) {
    logger.error({ err, path: routePath }, "Server-side render failed");
    return undefined;
  }
}

const originOf = (req: Request) => `${req.protocol}://${req.get("host")}`;

let indexCache: { mtime: number; html: string } | null = null;

/** index.html of the web app, with this page's title, tags and (for public pages) its text. */
export async function sendIndex(req: Request, res: Response, staticDir: string): Promise<void> {
  const file = path.join(staticDir, "index.html");
  if (!isMultiTenant()) return void res.sendFile(file);
  try {
    const mtime = (await fs.promises.stat(file)).mtimeMs;
    if (!indexCache || indexCache.mtime !== mtime) indexCache = { mtime, html: await fs.promises.readFile(file, "utf8") };
    const ssr = await loadSsr(staticDir);
    const info = await publicPlatformInfo();
    const route = ssr ? ssr.siteRoute(req.path) : req.path === "/" ? { path: "/", title: BRAND, description: DEFAULT_DESCRIPTION, priority: 1 } : undefined;
    const body = ssr && route ? await renderBody(ssr, route.path) : undefined;
    res.type("html").setHeader("Cache-Control", "no-cache");
    res.send(onlineIndexHtml(indexCache.html, { name: info.appName ?? "", origin: originOf(req), route, body, faq: route?.path === "/" ? ssr?.FAQ : undefined }));
  } catch (err) {
    logger.error({ err }, "Could not build index.html");
    res.sendFile(file);
  }
}

export function robotsTxt(origin: string): string {
  return ["User-agent: *", "Disallow: /api/", "Allow: /", "", `Sitemap: ${origin}/sitemap.xml`, ""].join("\n");
}

export async function sitemapXml(origin: string, staticDir: string): Promise<string> {
  const ssr = await loadSsr(staticDir);
  const routes = ssr?.SITE_ROUTES ?? [{ path: "/", priority: 1 }];
  let lastmod: string | null = null;
  try {
    lastmod = new Date(fs.statSync(ssrEntryFile(staticDir)).mtimeMs).toISOString().slice(0, 10);
  } catch {
    /* no bundle */
  }
  const urls = routes.map(
    (r) => `  <url><loc>${escapeHtml(origin + r.path)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ""}<priority>${r.priority.toFixed(1)}</priority></url>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}

export { originOf };
