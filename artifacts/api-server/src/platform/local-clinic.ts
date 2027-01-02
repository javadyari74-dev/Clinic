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

/** Definitions of the local clinic's own sections, for the backup file (offline only). */
export async function exportLocalSections(): Promise<unknown[] | undefined> {
  if (isMultiTenant()) return undefined;
  const { listSections } = await sectionsModule();
  return (await listSections()).filter((s) => s.ownerTenantId === LOCAL_TENANT_ID);
}

/** Puts the backup's own sections back (offline only); those not in the file are removed. */
export async function restoreLocalSections(list: unknown): Promise<number> {
  if (isMultiTenant() || !Array.isArray(list)) return 0;
  const { listSections, saveSection, deleteSection } = await sectionsModule();
  const valid = list.filter(
    (x): x is Record<string, unknown> =>
      typeof x === "object" && x !== null && typeof (x as { key?: unknown }).key === "string" && /^[a-z0-9_-]{2,60}$/i.test(String((x as { key: string }).key)) &&
      typeof (x as { name?: unknown }).name === "string" && Array.isArray((x as { fields?: unknown }).fields),
  );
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
