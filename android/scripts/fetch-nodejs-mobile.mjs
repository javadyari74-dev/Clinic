// Downloads nodejs-mobile (Node.js as a library for Android) into app/libnode:
//   app/libnode/bin/<abi>/libnode.so   (linked by CMake, packed into the APK)
//   app/libnode/include/node/          (headers for native-lib.cpp)
// Run once from the repository root:  node android/scripts/fetch-nodejs-mobile.mjs
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const VERSION = "v18.20.4";
const url = `https://github.com/nodejs-mobile/nodejs-mobile/releases/download/${VERSION}/nodejs-mobile-${VERSION}-android.zip`;
const androidDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = path.join(androidDir, "app", "libnode");
const marker = path.join(target, "VERSION");

if (fs.existsSync(marker) && fs.readFileSync(marker, "utf8").trim() === VERSION) {
  console.log(`nodejs-mobile ${VERSION} already in ${target}`);
  process.exit(0);
}

console.log(`Downloading ${url}`);
const res = await fetch(url);
if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
const zip = path.join(androidDir, `nodejs-mobile-${VERSION}-android.zip`);
fs.writeFileSync(zip, Buffer.from(await res.arrayBuffer()));

fs.rmSync(target, { recursive: true, force: true });
fs.mkdirSync(target, { recursive: true });
if (process.platform === "win32") {
  execFileSync("powershell", ["-NoProfile", "-Command", `Expand-Archive -Force -Path '${zip}' -DestinationPath '${target}'`], { stdio: "inherit" });
} else {
  execFileSync("unzip", ["-q", "-o", zip, "-d", target], { stdio: "inherit" });
}
fs.rmSync(zip);
// Some releases wrap everything in one top-level folder.
if (!fs.existsSync(path.join(target, "bin"))) {
  const [inner] = fs.readdirSync(target);
  for (const f of fs.readdirSync(path.join(target, inner))) fs.renameSync(path.join(target, inner, f), path.join(target, f));
  fs.rmdirSync(path.join(target, inner));
}
fs.writeFileSync(marker, VERSION);
console.log(`nodejs-mobile ${VERSION} ready in ${target}`);
