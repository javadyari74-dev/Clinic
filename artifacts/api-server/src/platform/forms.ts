// فرم آنلاین بیمار: مطب برای یک بیمار لینک یک‌بارمصرف یکی از بخش‌های ویژه را می‌سازد (و پیامک
// می‌کند)؛ بیمار بدون ورود به سامانه فرم را پر می‌کند و رکورد در پروندهٔ خودش ثبت می‌شود.
// لینک‌ها در رجیستری سامانه (platform.db) نگه داشته می‌شوند تا مطب از روی لینک پیدا شود.
import crypto from "node:crypto";
import type { Request } from "express";
import { exec, getPlatformSetting, q1 } from "./store";
import type { SectionField } from "./sections";

export const FORM_LINK_DAYS = 7;
export const MAX_FORM_FILES = 20;
/** Field types a patient may fill in alone (no prices, staff, stock, صندوق or appointments). */
export const PUBLIC_FIELD_TYPES = new Set([
  "text", "textarea", "number", "date", "select", "multiselect", "checkbox", "photo", "phone",
  "signature", "table", "bodymap", "info", "formula",
]);
export const publicFields = (fields: SectionField[]) => fields.filter((f) => PUBLIC_FIELD_TYPES.has(f.type));

export interface FormLink {
  token: string;
  tenant_id: number;
  section_key: string;
  patient_id: number;
  created_by: string | null;
  created_at: number;
  expires_at: number;
  used_at: number | null;
  record_id: number | null;
  files: string;
}

let ready: Promise<void> | null = null;
function ensureSchema(): Promise<void> {
  ready ??= exec(`CREATE TABLE IF NOT EXISTS form_links (
    token TEXT PRIMARY KEY,
    tenant_id INTEGER NOT NULL,
    section_key TEXT NOT NULL,
    patient_id INTEGER NOT NULL,
    created_by TEXT,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    record_id INTEGER,
    files TEXT NOT NULL DEFAULT '[]'
  )`).then(() => undefined);
  return ready;
}

export function resetFormsForTests(): void {
  ready = null;
}

export async function createFormLink(tenantId: number, sectionKey: string, patientId: number, createdBy: string | null): Promise<FormLink> {
  await ensureSchema();
  const now = Math.floor(Date.now() / 1000);
  const link: FormLink = {
    token: crypto.randomBytes(18).toString("base64url"),
    tenant_id: tenantId, section_key: sectionKey, patient_id: patientId, created_by: createdBy,
    created_at: now, expires_at: now + FORM_LINK_DAYS * 86400, used_at: null, record_id: null, files: "[]",
  };
  await exec(
    "INSERT INTO form_links (token, tenant_id, section_key, patient_id, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [link.token, tenantId, sectionKey, patientId, createdBy, now, link.expires_at],
  );
  // لینک‌های قدیمی (یک ماه پس از انقضا) پاک می‌شوند
  void exec("DELETE FROM form_links WHERE expires_at < ?", [now - 30 * 86400]).catch(() => undefined);
  return link;
}

export async function getFormLink(token: string): Promise<FormLink | undefined> {
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(token)) return undefined;
  await ensureSchema();
  return q1<FormLink>("SELECT * FROM form_links WHERE token = ?", [token]);
}

export const linkFiles = (l: FormLink): string[] => {
  try {
    const v = JSON.parse(l.files);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
};

/** Adds an uploaded file to the link; false when the link already has too many. */
export async function addLinkFile(l: FormLink, name: string): Promise<boolean> {
  const files = linkFiles(l);
  if (files.length >= MAX_FORM_FILES) return false;
  await exec("UPDATE form_links SET files = ? WHERE token = ?", [JSON.stringify([...files, name]), l.token]);
  return true;
}

/** Claims the link for one submission (true only for the first caller). */
export async function claimFormLink(token: string): Promise<boolean> {
  const r = await exec("UPDATE form_links SET used_at = ? WHERE token = ? AND used_at IS NULL", [Math.floor(Date.now() / 1000), token]);
  return r.changes === 1;
}

export async function finishFormLink(token: string, recordId: number | null): Promise<void> {
  if (recordId === null) await exec("UPDATE form_links SET used_at = NULL WHERE token = ?", [token]);
  else await exec("UPDATE form_links SET record_id = ? WHERE token = ?", [recordId, token]);
}

/** Address the patient opens: the owner's setting, else the page the staff member is on, else this request's host. */
export async function publicBaseUrl(req: Request, origin: unknown): Promise<string> {
  const set = (await getPlatformSetting("public_url"))?.trim();
  if (set && /^https?:\/\//.test(set)) return set.replace(/\/+$/, "");
  const o = String(origin ?? "");
  if (/^https?:\/\/[^\s/?#]+$/.test(o)) return o;
  return `${req.protocol}://${req.get("host")}`;
}
