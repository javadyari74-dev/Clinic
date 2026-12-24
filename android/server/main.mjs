// Entry point Node runs inside the Android app (started by the Java side
// through nodejs-mobile). Arguments: <data dir> <port>.
// It prepares the environment the clinic server expects, then loads the
// same server bundle the desktop app uses (built with the sql.js database
// client instead of libsql).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import http from "node:http";
import { fileURLToPath } from "node:url";

const projectDir = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.argv[2] || path.join(projectDir, "..", "clinic-data");
const port = Number(process.argv[3] || 47615);
fs.mkdirSync(dataDir, { recursive: true });

// ---- log file (logcat gets stdout too) ---------------------------------------
const logPath = path.join(dataDir, "server.log");
try {
  if (fs.existsSync(logPath) && fs.statSync(logPath).size > 2 * 1024 * 1024) {
    fs.renameSync(logPath, `${logPath}.old`);
  }
} catch {
  /* ignore */
}
const logStream = fs.createWriteStream(logPath, { flags: "a" });
for (const name of ["stdout", "stderr"]) {
  const stream = process[name];
  const original = stream.write.bind(stream);
  stream.write = (chunk, ...rest) => {
    try {
      logStream.write(chunk);
    } catch {
      /* ignore */
    }
    return original(chunk, ...rest);
  };
}
process.on("uncaughtException", (err) => {
  console.error("[android] uncaught exception:", err);
});
process.on("unhandledRejection", (err) => {
  console.error("[android] unhandled rejection:", err);
});

// ---- JWT signing secret, kept across restarts ----------------------------------
function sessionSecret() {
  const p = path.join(dataDir, "session-secret.txt");
  try {
    const existing = fs.readFileSync(p, "utf8").trim();
    if (existing.length >= 32) return existing;
  } catch {
    /* first run */
  }
  const secret = crypto.randomBytes(48).toString("hex");
  fs.writeFileSync(p, secret, { encoding: "utf8", mode: 0o600 });
  return secret;
}

const backupToken = crypto.randomBytes(32).toString("hex");
Object.assign(process.env, {
  NODE_ENV: "production",
  PORT: String(port),
  HOST: "127.0.0.1",
  SQLITE_DB_PATH: path.join(dataDir, "clinic.db"),
  SERVE_STATIC_DIR: path.join(projectDir, "public"),
  SQLJS_WASM_PATH: path.join(projectDir, "server", "sql-wasm.wasm"),
  SESSION_SECRET: sessionSecret(),
  BACKUP_TRIGGER_TOKEN: backupToken,
  CLINIC_PLATFORM: "android",
});

console.log(`[android] starting clinic server on 127.0.0.1:${port}, data in ${dataDir}`);
await import("./server/index.mjs");

// ---- automatic backup ------------------------------------------------------------
// The desktop app asks for one when it closes; a phone app is rarely "closed",
// so ask shortly after start and then every few hours. The server itself
// decides whether a new backup is due.
function requestAutoBackup() {
  const req = http.request(
    {
      host: "127.0.0.1",
      port,
      path: "/api/backup/auto",
      method: "POST",
      headers: { "X-Backup-Trigger-Token": backupToken, "Content-Length": 0 },
      timeout: 60000,
    },
    (res) => res.resume(),
  );
  req.on("error", () => {});
  req.on("timeout", () => req.destroy());
  req.end();
}
setTimeout(requestAutoBackup, 2 * 60 * 1000);
setInterval(requestAutoBackup, 3 * 60 * 60 * 1000);
