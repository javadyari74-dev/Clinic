import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { onlineIndexHtml } from "../src/app";

const here = path.dirname(fileURLToPath(import.meta.url));
const index = fs.readFileSync(path.join(here, "../../beauty-clinic/index.html"), "utf8");

describe("online index.html", () => {
  it("names the platform, not the desktop clinic, in the title and link previews", () => {
    const html = onlineIndexHtml(index, "", "https://cosmeticdoctors.ir");
    expect(html).not.toContain("دکتر یاری");
    expect(html).toContain("<title>نرم‌افزار مدیریت مطب زیبایی</title>");
    expect(html).toContain('<meta property="og:image" content="https://cosmeticdoctors.ir/og-image.jpg" />');
    expect(html).toContain('<meta name="enamad" content="54096936" />');
    expect(html).not.toContain("trustseal.enamad.ir"); // only on the main page
    expect(onlineIndexHtml(index, "", "https://cosmeticdoctors.ir", true)).toContain("https://trustseal.enamad.ir/logo.aspx?id=9567870&Code=gISnFPQ9xxOX1Wa2mabQG73FaHqxxIWZ' alt='' style='cursor:pointer' code='gISnFPQ9xxOX1Wa2mabQG73FaHqxxIWZ'></a>");
    expect(onlineIndexHtml(index, 'نام "ویژه" <x>', "https://a.ir")).toContain("<title>نام &quot;ویژه&quot; &lt;x&gt;</title>");
  });
});
