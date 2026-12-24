// پشتیبان کامل سرور (نسخهٔ آنلاین): هر شب یک فایل tar.gz از رجیستری سامانه، پایگاه دادهٔ
// همهٔ مطب‌ها و عکس‌های بخش‌های دلخواه. هفت نسخهٔ آخر نگه داشته می‌شود و مدیر سامانه
// می‌تواند از پنل دانلودشان کند (برای نگه‌داری بیرون از سرور).
//
// پایگاه داده‌ها با VACUUM INTO کپی می‌شوند (کپی سازگار حتی وقتی برنامه در حال نوشتن است).
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createClient } from "@libsql/client";
import { logger } from "../lib/logger";
import { tehranParts } from "../lib/tehran-time";
import { PLATFORM_DATA_DIR, platformClient } from "./store";
import { clinicDbPath } from "./tenants";

export const BACKUP_DIR = path.join(PLATFORM_DATA_DIR, "server-backups");
const KEEP = 7;
const NIGHT_HOUR = 3; // ساعت ۳ بامداد تهران
export const BACKUP_NAME = /^server-\d{4}-\d{2}-\d{2}-\d{4}\.tar\.gz$/;

let running: Promise<BackupFile> | null = null;

export interface BackupFile {
  name: string;
  size: number;
  createdAt: number;
}

function stamp(ms = Date.now()): string {
  const p = tehranParts(ms);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${p.y}-${two(p.m)}-${two(p.d)}-${two(p.hour)}${two(p.minute)}`;
}

const sqlQuote = (s: string) => `'${s.replace(/'/g, "''")}'`;

async function vacuumInto(source: string, target: string): Promise<void> {
  const c = createClient({ url: `file:${source}` });
  try {
    await c.execute(`VACUUM INTO ${sqlQuote(target)}`);
  } finally {
    c.close();
  }
}

function tarGz(cwd: string, out: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn("tar", ["-czf", out, "-C", cwd, "."], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d) => (err += String(d)));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(err.trim() || `tar exited with ${code}`))));
  });
}

export function listBackups(): BackupFile[] {
  if (!fs.existsSync(BACKUP_DIR)) return [];
  return fs
    .readdirSync(BACKUP_DIR)
    .filter((n) => BACKUP_NAME.test(n))
    .map((name) => {
      const st = fs.statSync(path.join(BACKUP_DIR, name));
      return { name, size: st.size, createdAt: Math.floor(st.mtimeMs / 1000) };
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

async function makeBackup(): Promise<BackupFile> {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const name = `server-${stamp()}.tar.gz`;
  const staging = fs.mkdtempSync(path.join(BACKUP_DIR, ".staging-"));
  try {
    // رجیستری سامانه از همان اتصال باز برنامه
    await platformClient().execute(`VACUUM INTO ${sqlQuote(path.join(staging, "platform.db"))}`);
    const clinicsDir = path.join(PLATFORM_DATA_DIR, "clinics");
    const ids = fs.existsSync(clinicsDir) ? fs.readdirSync(clinicsDir).filter((d) => /^\d+$/.test(d)) : [];
    for (const id of ids) {
      const src = clinicDbPath(Number(id));
      if (!fs.existsSync(src)) continue;
      const dest = path.join(staging, "clinics", id);
      fs.mkdirSync(dest, { recursive: true });
      await vacuumInto(src, path.join(dest, "clinic.db"));
      const files = path.join(path.dirname(src), "files");
      if (fs.existsSync(files)) fs.cpSync(files, path.join(dest, "files"), { recursive: true });
    }
    const tmp = path.join(BACKUP_DIR, `.${name}.part`);
    await tarGz(staging, tmp);
    fs.renameSync(tmp, path.join(BACKUP_DIR, name));
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
  for (const old of listBackups().slice(KEEP)) fs.rmSync(path.join(BACKUP_DIR, old.name), { force: true });
  const st = fs.statSync(path.join(BACKUP_DIR, name));
  logger.info({ name, size: st.size }, "Server backup written");
  return { name, size: st.size, createdAt: Math.floor(st.mtimeMs / 1000) };
}

/** Runs one backup (a second call while one is running waits for the same one). */
export function runServerBackup(): Promise<BackupFile> {
  if (!running) running = makeBackup().finally(() => (running = null));
  return running;
}

export function diskUsage(): { total: number; free: number } | null {
  try {
    const s = fs.statfsSync(PLATFORM_DATA_DIR);
    return { total: s.blocks * s.bsize, free: s.bavail * s.bsize };
  } catch {
    return null;
  }
}

/** Nightly backup: checked every 30 minutes, runs once a night after 3 a.m. Tehran time. */
export function startNightlyBackups(): void {
  const tick = () => {
    const p = tehranParts(Date.now());
    if (p.hour < NIGHT_HOUR || p.hour > NIGHT_HOUR + 2) return;
    const today = stamp().slice(0, 10);
    if (listBackups().some((b) => b.name.startsWith(`server-${today}`))) return;
    runServerBackup().catch((err) => logger.error({ err }, "Server backup failed"));
  };
  setInterval(tick, 30 * 60 * 1000).unref();
}
