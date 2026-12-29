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
    expect(onlineIndexHtml(index, 'نام "ویژه" <x>', "https://a.ir")).toContain("<title>نام &quot;ویژه&quot; &lt;x&gt;</title>");
  });
});
