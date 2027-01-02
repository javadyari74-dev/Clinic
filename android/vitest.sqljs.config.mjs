// Runs the API server's test suite with the Android database client (sql.js)
// in place of libsql, to check the two behave the same:
//   artifacts/api-server/node_modules/.bin/vitest run --config android/vitest.sqljs.config.mjs
import path from "node:path";
import { fileURLToPath } from "node:url";

const androidDir = path.dirname(fileURLToPath(import.meta.url));
const apiServerDir = path.join(androidDir, "..", "artifacts", "api-server");

export default {
  root: apiServerDir,
  resolve: {
    alias: { "@libsql/client": path.join(androidDir, "server", "sqljs-libsql-client.mjs") },
  },
  test: {
    environment: "node",
    // The WebAssembly build of SQLite, as on the phone.
    env: { SQLJS_WASM_PATH: path.join(androidDir, "node_modules", "sql.js", "dist", "sql-wasm.wasm") },
    include: ["test/**/*.test.ts"],
    server: { deps: { inline: [/lib\/db/, /@workspace\/db/] } },
  },
};
