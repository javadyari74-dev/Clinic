// Sets the .exe icon and version details with resedit (pure JS), so the
// installer can be built on Linux without wine/rcedit.
const fs = require("fs");
const path = require("path");

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== "win32") return;
  const { NtExecutable, NtExecutableResource, Resource, Data } = await import("resedit");
  const app = context.packager.appInfo;
  const exePath = path.join(context.appOutDir, `${app.productFilename}.exe`);
  const exe = NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
  const res = NtExecutableResource.from(exe);

  const ico = Data.IconFile.from(fs.readFileSync(path.join(__dirname, "icon.ico")));
  const groups = Resource.IconGroupEntry.fromEntries(res.entries);
  const groupId = groups.length ? groups[0].id : 1;
  const lang = groups.length ? groups[0].lang : 1033;
  Resource.IconGroupEntry.replaceIconsForResource(res.entries, groupId, lang, ico.icons.map((i) => i.data));

  const [vi] = Resource.VersionInfo.fromEntries(res.entries);
  const v = app.version.split(".").map(Number);
  vi.setFileVersion(v[0], v[1], v[2], 0, 1033);
  vi.setProductVersion(v[0], v[1], v[2], 0, 1033);
  vi.setStringValues({ lang: 1033, codepage: 1200 }, {
    FileDescription: "CosmeticDoctors",
    ProductName: "CosmeticDoctors",
    CompanyName: "cosmeticdoctors.ir",
    LegalCopyright: `© ${new Date().getFullYear()} cosmeticdoctors.ir`,
    InternalName: "CosmeticDoctors",
    OriginalFilename: `${app.productFilename}.exe`,
  });
  vi.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
};
