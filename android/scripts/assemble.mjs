// Builds everything the Android app carries in its assets:
//   app/src/standalone/assets/nodejs-project/
//     main.mjs              Node entry (android/server/main.mjs)
//     server/index.mjs      clinic API server, bundled with the sql.js client
//     server/migrations/    database migrations
//     server/sql-wasm.wasm  SQLite (WebAssembly)
//     public/               the React UI
//     build-id.txt          changes on every build so the app re-extracts
//
// Run from the repository root:  node android/scripts/assemble.mjs
// Add --skip-web to reuse an existing UI build.
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const androidDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(androidDir, "..");
const apiServerDir = path.join(repoRoot, "artifacts", "api-server");
const webDist = path.join(repoRoot, "artifacts", "beauty-clinic", "dist", "public");
const outDir = path.join(androidDir, "app", "src", "standalone", "assets", "nodejs-project");
const skipWeb = process.argv.includes("--skip-web");

function run(cmd, env = {}) {
  console.log(`\n> ${cmd}`);
  execSync(cmd, { cwd: repoRoot, stdio: "inherit", env: { ...process.env, ...env } });
}

if (!fs.existsSync(path.join(androidDir, "node_modules", "sql.js"))) {
  run("npm install --prefix android --no-audit --no-fund");
}

if (!skipWeb || !fs.existsSync(path.join(webDist, "index.html"))) {
  run("pnpm --filter @workspace/beauty-clinic run build", {
    BASE_PATH: "/",
    PORT: "5173",
    NODE_ENV: "production",
  });
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(path.join(outDir, "server"), { recursive: true });

// esbuild and the pino plugin come from the api-server workspace package.
const requireFromServer = createRequire(path.join(apiServerDir, "package.json"));
const { build } = requireFromServer("esbuild");
const esbuildPluginPino = requireFromServer("esbuild-plugin-pino");
globalThis.require = requireFromServer;

console.log("\n> bundling the server for Android (sql.js database client)");
await build({
  entryPoints: [path.join(apiServerDir, "src", "index.ts")],
  platform: "node",
  target: "node18",
  bundle: true,
  format: "esm",
  outdir: path.join(outDir, "server"),
  outExtension: { ".js": ".mjs" },
  logLevel: "warning",
  minify: true,
  legalComments: "none",
  alias: { "@libsql/client": path.join(androidDir, "server", "sqljs-libsql-client.mjs") },
  nodePaths: [path.join(androidDir, "node_modules")],
  plugins: [esbuildPluginPino({ transports: [] })],
  banner: {
    js: `import { createRequire as __bannerCrReq } from 'node:module';
import __bannerPath from 'node:path';
import __bannerUrl from 'node:url';
globalThis.require = __bannerCrReq(import.meta.url);
globalThis.__filename = __bannerUrl.fileURLToPath(import.meta.url);
globalThis.__dirname = __bannerPath.dirname(globalThis.__filename);
`,
  },
});

fs.cpSync(path.join(repoRoot, "lib", "db", "migrations"), path.join(outDir, "server", "migrations"), { recursive: true });
fs.copyFileSync(
  path.join(androidDir, "node_modules", "sql.js", "dist", "sql-wasm.wasm"),
  path.join(outDir, "server", "sql-wasm.wasm"),
);
fs.copyFileSync(path.join(androidDir, "server", "main.mjs"), path.join(outDir, "main.mjs"));
fs.cpSync(webDist, path.join(outDir, "public"), { recursive: true });
// Downloads and printing inside the WebView go through the app (android-bridge.js).
fs.copyFileSync(path.join(androidDir, "server", "bridge-asset", "android-bridge.js"), path.join(outDir, "public", "android-bridge.js"));
{
  const indexPath = path.join(outDir, "public", "index.html");
  const html = fs.readFileSync(indexPath, "utf8");
  if (!html.includes("<head>")) throw new Error("index.html has no <head> to add android-bridge.js to");
  fs.writeFileSync(indexPath, html.replace("<head>", '<head>\n    <script src="/android-bridge.js"></script>'));
}
// Source maps only add size on the phone.
for (const f of fs.readdirSync(path.join(outDir, "server"))) {
  if (f.endsWith(".map")) fs.rmSync(path.join(outDir, "server", f));
}

// A build id that changes whenever any asset changes, so the app knows to
// replace the copy it extracted on a previous install.
const hash = crypto.createHash("sha256");
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else {
      hash.update(path.relative(outDir, full));
      hash.update(fs.readFileSync(full));
    }
  }
})(outDir);
fs.writeFileSync(path.join(outDir, "build-id.txt"), hash.digest("hex").slice(0, 16));

console.log(`\n✓ Android assets ready in ${path.relative(repoRoot, outDir)}`);
