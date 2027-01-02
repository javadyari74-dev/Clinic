// نسخهٔ تک‌مطبی (ویندوز و اندروید آفلاین): همهٔ کار با همان یک مطب است. برای بخش‌هایی
// که در نسخهٔ آنلاین به «مطب جاری» نیاز دارند (بخش‌های ویژه، پیامک هدفمند، یادآوری
// بخش‌ها) این‌جا یک مطب محلی ثابت ساخته می‌شود؛ همهٔ امکانات برایش باز است.
import { currentTenantId, isMultiTenant } from "@workspace/db";
import { getTenant, type TenantRow } from "./tenants";

export const LOCAL_TENANT_ID = 1;

/** نام مطب در پیامک‌ها ({مطب}) در نسخهٔ تک‌مطبی؛ با CLINIC_NAME عوض می‌شود. */
export function localClinicName(): string {
  return (process.env["CLINIC_NAME"] ?? "").trim() || "مطب زیبایی دکتر یاری";
}

function localTenant(): TenantRow {
  return {
    id: LOCAL_TENANT_ID,
    code: "local",
    name: localClinicName(),
    owner_phone: null,
    owner_user_id: null,
    status: "active",
    plan_key: null,
    plan_expires_at: null,
    notes: null,
    created_at: 0,
    last_seen_at: null,
  };
}

/** The clinic of this request: the online clinic, or the one local clinic offline. */
export function clinicTenantId(): number | null {
  return isMultiTenant() ? currentTenantId() : LOCAL_TENANT_ID;
}

export async function clinicTenant(): Promise<TenantRow | undefined> {
  if (!isMultiTenant()) return localTenant();
  const id = currentTenantId();
  return id === null ? undefined : getTenant(id);
}

// ── پشتیبان: بخش‌های ویژه‌ای که خود مطب ساخته، در نسخهٔ تک‌مطبی ─────────────
// (رکوردهایشان در جدول custom_records همیشه در پشتیبان بوده؛ این‌جا تعریف خود بخش‌ها.)

type SectionsModule = typeof import("./sections");
const sectionsModule = (): Promise<SectionsModule> => import("./sections");

/**
 * Section definitions for the backup file. Offline: the clinic's own sections. Online: every section
 * this clinic sees (its own and those the platform gave it), so the offline app that pulls this
 * clinic's data can show those records too.
 */
export async function exportLocalSections(): Promise<unknown[] | undefined> {
  const { listSections, sectionsForTenant } = await sectionsModule();
  if (!isMultiTenant()) return (await listSections()).filter((s) => s.ownerTenantId === LOCAL_TENANT_ID);
  const tenant = await clinicTenant();
  if (!tenant) return undefined;
  return (await sectionsForTenant(tenant)).map(({ locked: _locked, ...s }) => s);
}

const validSectionRows = (list: unknown): Record<string, unknown>[] =>
  Array.isArray(list)
    ? list.filter(
        (x): x is Record<string, unknown> =>
          typeof x === "object" && x !== null && typeof (x as { key?: unknown }).key === "string" && /^[a-z0-9_-]{2,60}$/i.test(String((x as { key: string }).key)) &&
          typeof (x as { name?: unknown }).name === "string" && Array.isArray((x as { fields?: unknown }).fields),
      )
    : [];

/**
 * Adds the sections of a merged file that this computer does not have yet (offline only).
 * A section that is already here stays exactly as it is.
 */
export async function mergeLocalSections(list: unknown): Promise<number> {
  if (isMultiTenant()) return 0;
  const { listSections, saveSection } = await sectionsModule();
  const have = new Set((await listSections()).map((s) => s.key));
  let added = 0;
  for (const s of validSectionRows(list)) {
    if (have.has(String(s.key))) continue;
    await saveSection({
      ...(s as unknown as Parameters<SectionsModule["saveSection"]>[0]),
      plans: null,
      tenantIds: [LOCAL_TENANT_ID],
      ownerTenantId: LOCAL_TENANT_ID,
      active: s.active === undefined ? true : Boolean(s.active),
    });
    have.add(String(s.key));
    added++;
  }
  return added;
}

/** Puts the backup's own sections back (offline only); those not in the file are removed. */
export async function restoreLocalSections(list: unknown): Promise<number> {
  if (isMultiTenant() || !Array.isArray(list)) return 0;
  const { listSections, saveSection, deleteSection } = await sectionsModule();
  const valid = validSectionRows(list);
  const keep = new Set(valid.map((s) => String(s.key)));
  for (const s of await listSections()) if (s.ownerTenantId === LOCAL_TENANT_ID && !keep.has(s.key)) await deleteSection(s.key);
  for (const s of valid) {
    await saveSection({
      ...(s as unknown as Parameters<SectionsModule["saveSection"]>[0]),
      plans: null,
      tenantIds: [LOCAL_TENANT_ID],
      ownerTenantId: LOCAL_TENANT_ID,
      active: s.active === undefined ? true : Boolean(s.active),
    });
  }
  return valid.length;
}
