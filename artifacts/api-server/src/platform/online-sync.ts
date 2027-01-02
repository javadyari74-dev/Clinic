// «دریافت از نسخهٔ آنلاین» در نسخهٔ آفلاین (ویندوز): با نام کاربری مدیر مطب در سایت وارد
// می‌شود، پشتیبان همان مطب را می‌گیرد و فقط رکوردهایی را که این کامپیوتر ندارد اضافه می‌کند.
//
// قاعده: اطلاعات این کامپیوتر هیچ‌وقت پاک یا عوض نمی‌شود. رکوردی که این‌جا هست (همان شناسهٔ
// یکتا) همان‌طور که هست می‌ماند، حتی اگر در سایت ویرایش شده باشد؛ اگر سایت اطلاعات کمتری دارد،
// چیزی از این‌جا کم نمی‌شود. پیش از هر دریافت یک پشتیبان ایمنی خودکار گرفته می‌شود.
//
// رمز عبور جایی ذخیره نمی‌شود؛ فقط نشانی سایت، کد مطب و نام کاربری برای دفعهٔ بعد می‌ماند.
import fs from "node:fs";
import path from "node:path";
import { Router, type IRouter } from "express";
import { gt } from "drizzle-orm";
import { appointmentsTable, db, isMultiTenant, patientsTable, remindersTable, scheduledSmsTable } from "@workspace/db";
import { getSetting, mergeRestore, MergeError, setSetting } from "../lib/backup-service";
import { logger } from "../lib/logger";
import { gregorianToJalali } from "../lib/shamsi";
import { tehranParts, toMs } from "../lib/tehran-time";
import { birthdaySmsKey } from "../lib/scheduled-sms";
import { mergeLocalSections } from "./local-clinic";
import { filesDir } from "./section-routes";

export const ONLINE_SYNC_SETTING = "online_sync";
export const DEFAULT_ONLINE_URL = "https://cosmeticdoctors.ir";
const FILE_NAME = /[0-9a-f]{32}\.(?:jpg|png|webp)/g;
const TIMEOUT_MS = 60_000;

type SyncMemo = { serverUrl: string; clinicCode: string; username: string; lastAt?: number; lastAdded?: number };

/** https only (http just for this computer, for tests); returns the bare origin. */
export function normalizeServerUrl(raw: unknown): string | null {
  let text = String(raw ?? "").trim();
  if (!text) return DEFAULT_ONLINE_URL;
  if (!/^https?:\/\//i.test(text)) text = `https://${text}`;
  try {
    const u = new URL(text);
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return null;
    if (u.username || u.password) return null;
    return u.origin;
  } catch {
    return null;
  }
}

async function readMemo(): Promise<SyncMemo | null> {
  try {
    const raw = await getSetting(ONLINE_SYNC_SETTING);
    return raw ? (JSON.parse(raw) as SyncMemo) : null;
  } catch {
    return null;
  }
}

class SyncError extends Error {
  constructor(public status: number, public body: Record<string, unknown>) {
    super(String(body.message ?? "sync failed"));
  }
}

async function call(url: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    logger.warn({ err, url }, "online sync request failed");
    throw new SyncError(502, {
      message: "به سایت وصل نشد؛ اینترنت این کامپیوتر و نشانی سایت را بررسی کنید و دوباره امتحان کنید",
    });
  }
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Logs into the online clinic; passes the site's own answer on (SMS code needed, wrong password …). */
async function onlineLogin(base: string, body: Record<string, unknown>): Promise<string> {
  const res = await call(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await readJson(res);
  if (res.ok && typeof json.token === "string") {
    const role = (json.user as { role?: string } | undefined)?.role;
    if (role !== "admin") {
      throw new SyncError(403, { message: "برای دریافت اطلاعات باید با کاربر مدیر مطب در سایت وارد شوید" });
    }
    return json.token;
  }
  const message = typeof json.message === "string" ? json.message : typeof json.error === "string" ? json.error : "ورود به سایت انجام نشد";
  throw new SyncError(res.status === 404 ? 502 : res.status, { ...json, message });
}

/** After the merge: the site already sends the automatic texts of its own records, so this computer must not send them again. */
async function markOnlineSmsAsHandled(before: { appointments: number; reminders: number; patients: number }): Promise<void> {
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const keys: Array<{ key: string; kind: string }> = [];
  const appts = await db
    .select({ id: appointmentsTable.id, scheduledAt: appointmentsTable.scheduledAt })
    .from(appointmentsTable)
    .where(gt(appointmentsTable.id, before.appointments));
  for (const a of appts) if (toMs(a.scheduledAt) > nowMs) keys.push({ key: `appointment:${a.id}:${a.scheduledAt}`, kind: "appointment_reminder" });
  const rems = await db
    .select({ id: remindersTable.id, dueAt: remindersTable.dueAt })
    .from(remindersTable)
    .where(gt(remindersTable.id, before.reminders));
  for (const r of rems) keys.push({ key: `followup:${r.id}:${r.dueAt}`, kind: "followup_reminder" });
  const p = tehranParts(nowMs);
  const [jy] = gregorianToJalali(p.y, p.m, p.d);
  const pats = await db.select({ id: patientsTable.id }).from(patientsTable).where(gt(patientsTable.id, before.patients));
  for (const r of pats) keys.push({ key: birthdaySmsKey(r.id, jy), kind: "birthday" });
  for (const k of keys) {
    await db
      .insert(scheduledSmsTable)
      .values({ key: k.key, kind: k.kind, status: "skipped", attempts: 0, lastAttemptAt: nowSec, createdAt: nowSec })
      .onConflictDoNothing();
  }
}

async function maxId(table: typeof appointmentsTable | typeof remindersTable | typeof patientsTable): Promise<number> {
  const rows = await db.select({ id: table.id }).from(table);
  return rows.reduce((m, r) => Math.max(m, r.id), 0);
}

/** Photos and signatures of the section records: only the ones this computer does not have. */
async function pullFiles(base: string, token: string, records: unknown): Promise<{ downloaded: number; failed: number }> {
  const names = new Set<string>(JSON.stringify(records ?? []).match(FILE_NAME) ?? []);
  const dir = filesDir();
  let downloaded = 0;
  let failed = 0;
  for (const name of names) {
    const target = path.join(dir, name);
    if (fs.existsSync(target)) continue;
    try {
      const res = await call(`${base}/api/custom-files/${name}`, { headers: { authorization: `Bearer ${token}` } });
      if (!res.ok) {
        failed++;
        continue;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      await fs.promises.mkdir(dir, { recursive: true });
      await fs.promises.writeFile(target, buf);
      downloaded++;
    } catch {
      failed++;
    }
  }
  return { downloaded, failed };
}

let running = false;

const router: IRouter = Router();

router.get("/online-sync", async (_req, res) => {
  const memo = await readMemo();
  res.json({
    serverUrl: memo?.serverUrl ?? DEFAULT_ONLINE_URL,
    clinicCode: memo?.clinicCode ?? "",
    username: memo?.username ?? "",
    lastAt: memo?.lastAt ?? null,
    lastAdded: memo?.lastAdded ?? null,
  });
});

router.post("/online-sync/pull", async (req, res) => {
  if (isMultiTenant()) return void res.status(404).end();
  const base = normalizeServerUrl(req.body?.serverUrl);
  if (!base) return void res.status(400).json({ message: "نشانی سایت درست نیست (مثل https://cosmeticdoctors.ir)" });
  const username = String(req.body?.username ?? "").trim();
  const password = String(req.body?.password ?? "");
  const clinicCode = String(req.body?.clinicCode ?? "").trim();
  if (!username || !password) return void res.status(400).json({ message: "نام کاربری و رمز سایت را وارد کنید" });
  if (running) return void res.status(409).json({ message: "دریافت قبلی هنوز تمام نشده؛ کمی صبر کنید" });
  running = true;
  try {
    const token = await onlineLogin(base, {
      username,
      password,
      ...(clinicCode ? { clinicCode } : {}),
      ...(req.body?.twoFactorCode ? { twoFactorCode: String(req.body.twoFactorCode) } : {}),
    });

    const dl = await call(`${base}/api/backup/download`, { headers: { authorization: `Bearer ${token}` } });
    if (!dl.ok) {
      const j = await readJson(dl);
      throw new SyncError(dl.status === 403 ? 403 : 502, {
        message: typeof j.message === "string" ? j.message : typeof j.error === "string" ? j.error : "گرفتن اطلاعات از سایت انجام نشد",
      });
    }
    const backup = (await dl.json().catch(() => null)) as { data?: Record<string, unknown> } | null;
    if (!backup?.data || typeof backup.data !== "object") {
      throw new SyncError(502, { message: "پاسخ سایت قابل خواندن نبود؛ دوباره امتحان کنید" });
    }

    const before = {
      appointments: await maxId(appointmentsTable),
      reminders: await maxId(remindersTable),
      patients: await maxId(patientsTable),
    };
    const merged = await mergeRestore(backup);
    // تعریف بخش‌های ویژه (فقط بخش‌هایی که این‌جا نیست؛ بخشی که هست دست نمی‌خورد)
    const sectionsAdded = await mergeLocalSections(backup.data.customSections);
    await markOnlineSmsAsHandled(before).catch((err) => logger.warn({ err }, "marking pulled SMS failed"));
    const files = await pullFiles(base, token, backup.data.customRecords);

    const added = merged.report.totals.added + sectionsAdded;
    await setSetting(
      ONLINE_SYNC_SETTING,
      JSON.stringify({ serverUrl: base, clinicCode, username, lastAt: Date.now(), lastAdded: added } satisfies SyncMemo),
    );
    res.json({
      ok: true,
      added,
      skipped: merged.report.totals.skipped,
      sectionsAdded,
      report: merged.report,
      files,
      notes: merged.notes,
      safetyBackup: merged.safetyBackup,
    });
  } catch (err) {
    if (err instanceof SyncError) return void res.status(err.status).json(err.body);
    if (err instanceof MergeError) return void res.status(400).json({ message: err.message });
    logger.warn({ err }, "online sync failed");
    res.status(500).json({ message: "دریافت اطلاعات انجام نشد؛ اطلاعات این کامپیوتر دست‌نخورده ماند" });
  } finally {
    running = false;
  }
});

export default router;
