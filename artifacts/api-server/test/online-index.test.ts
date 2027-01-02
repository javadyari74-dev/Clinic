import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { onlineIndexHtml, robotsTxt, type SiteRouteMeta } from "../src/site-html";

const here = path.dirname(fileURLToPath(import.meta.url));
const index = fs.readFileSync(path.join(here, "../../beauty-clinic/index.html"), "utf8");
const home: SiteRouteMeta = { path: "/", title: "نرم‌افزار مدیریت مطب زیبایی | نوبت‌دهی", description: "توضیح صفحهٔ اصلی", priority: 1 };
const origin = "https://cosmeticdoctors.ir";

describe("online index.html", () => {
  it("names the platform, not the desktop clinic, in the title and link previews", () => {
    const html = onlineIndexHtml(index, { name: "", origin, route: home });
    expect(html).not.toContain("دکتر یاری");
    expect(html).toContain("<title>نرم‌افزار مدیریت مطب زیبایی | نوبت‌دهی</title>");
    expect(html).toContain('<meta name="description" content="توضیح صفحهٔ اصلی" />');
    expect(html).toContain('<meta property="og:image" content="https://cosmeticdoctors.ir/og-image.jpg" />');
    expect(html).toContain('<meta name="enamad" content="54096936" />');
    expect(html).toContain('<link rel="canonical" href="https://cosmeticdoctors.ir/" />');
    expect(html).not.toContain("noindex");
  });

  it("escapes names and keeps app pages out of search results", () => {
    const html = onlineIndexHtml(index, { name: 'نام "ویژه" <x>', origin });
    expect(html).toContain("<title>نام &quot;ویژه&quot; &lt;x&gt;</title>");
    expect(html).toContain('<meta name="robots" content="noindex" />');
    expect(html).not.toContain("canonical");
    expect(html).not.toContain("trustseal.enamad.ir");
  });

  it("puts the server-rendered page before the app, and structured data on the home page", () => {
    const html = onlineIndexHtml(index, { name: "", origin, route: home, body: "<h1>متن صفحه</h1>", faq: [{ q: "سؤال</script>", a: "جواب" }] });
    expect(html).toContain('<div id="ssr"><h1>متن صفحه</h1></div><div id="root"></div>');
    expect(html).toContain("#ssr+#root{display:none}");
    const ld = html.match(/<script type="application\/ld\+json">([^]*?)<\/script>/)?.[1];
    expect(ld).toBeTruthy();
    const data = JSON.parse(ld!);
    expect(data["@graph"].map((x: { "@type": string }) => x["@type"])).toEqual(["Organization", "WebSite", "SoftwareApplication", "FAQPage"]);
    expect(data["@graph"][3].mainEntity[0].name).toBe("سؤال</script>");
  });

  it("marks article pages as articles for search engines", () => {
    const route: SiteRouteMeta = { path: "/blog/x", title: "عنوان", description: "توضیح", priority: 0.7, article: { headline: "سرتیتر", published: "2026-12-30" } };
    const html = onlineIndexHtml(index, { name: "", origin, route });
    const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([^]*?)<\/script>/)![1]);
    expect(ld).toMatchObject({ "@type": "Article", headline: "سرتیتر", datePublished: "2026-12-30", mainEntityOfPage: "https://cosmeticdoctors.ir/blog/x" });
  });

  it("without a server render, the home page still carries the enamad seal", () => {
    const html = onlineIndexHtml(index, { name: "", origin, route: home });
    expect(html).toContain("https://trustseal.enamad.ir/logo.aspx?id=9567870&Code=gISnFPQ9xxOX1Wa2mabQG73FaHqxxIWZ' alt='' style='cursor:pointer' code='gISnFPQ9xxOX1Wa2mabQG73FaHqxxIWZ'></a>");
  });

  it("robots.txt points to the sitemap", () => {
    expect(robotsTxt(origin)).toContain("Sitemap: https://cosmeticdoctors.ir/sitemap.xml");
    expect(robotsTxt(origin)).toContain("Disallow: /api/");
  });
});
