// «بخش‌های دلخواه»: بخش‌هایی که مدیر سامانه بدون برنامه‌نویسی می‌سازد (مثلاً «خال‌های
// پوستی»). تعریف بخش (نام، آیکون، فیلدها، اینکه برای کدام پلن‌ها و مطب‌ها باشد) در رجیستری
// سامانه است و برای همهٔ مطب‌ها یکی است؛ رکوردها در پایگاه دادهٔ هر مطب (custom_records).
//
// کلید بخش و کلید هر فیلد یک بار ساخته می‌شود و عوض نمی‌شود؛ پس تغییر نام، جابه‌جایی یا
// حذف یک فیلد به داده‌های ذخیره‌شده آسیبی نمی‌زند (فیلد حذف‌شده فقط دیگر نمایش داده نمی‌شود).
import crypto from "node:crypto";
import { exec, q, q1 } from "./store";
import { effectivePlan } from "./plans";
import type { TenantRow } from "./tenants";

export const FIELD_TYPES = [
  "text",
  "textarea",
  "number",
  "money",
  "date",
  "select",
  "multiselect",
  "checkbox",
  "photo",
  "phone",
  // اتصال به بخش‌های اصلی برنامه
  "service",
  "staff",
  "payment",
  "product",
  "appointment",
] as const;

/** روش‌های پرداخت صندوق (همان صفحهٔ صندوق) */
export const PAYMENT_METHODS = ["cash", "card", "transfer", "insurance"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export interface FieldReminder {
  enabled: boolean;
  /** چند روز پیش از تاریخ (۰ = همان روز) */
  daysBefore: number;
  /** متن پیامک در ارسال عادی؛ {نام} {تاریخ} {مطب} {بخش} */
  text: string;
  /** کد پترن در ارسال خدماتی؛ متغیر {0} = تاریخ */
  patternCode: string;
}

export interface SectionField {
  key: string;
  label: string;
  type: FieldType;
  required: boolean;
  showInList: boolean;
  options: string[];
  help: string;
  unit: string;
  reminder: FieldReminder | null;
  /** فیلد «خدمت»: چند خدمت در یک رکورد */
  multiple?: boolean;
}

export type PatientLink = "none" | "optional" | "required";

export interface CustomSection {
  key: string;
  name: string;
  icon: string;
  color: string;
  description: string;
  fields: SectionField[];
  patientLink: PatientLink;
  /** null = همهٔ پلن‌ها (حتی رایگان) */
  plans: string[] | null;
  /** null = همهٔ مطب‌ها */
  tenantIds: number[] | null;
  sortOrder: number;
  active: boolean;
  createdAt: number;
  updatedAt: number;
}

export const SECTION_ICONS = [
  "clipboard", "stethoscope", "syringe", "sparkles", "heart", "droplet", "sun", "scan", "camera", "file-text",
  "flask", "pill", "scissors", "smile", "user", "star", "activity", "thermometer", "shield", "gift",
] as const;

export const MAX_FIELDS = 40;
export const MAX_PHOTOS_PER_FIELD = 6;

export async function ensureSectionsSchema(): Promise<void> {
  await exec(`CREATE TABLE IF NOT EXISTS custom_sections (
    key TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    icon TEXT NOT NULL DEFAULT 'clipboard',
    color TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    fields TEXT NOT NULL DEFAULT '[]',
    patient_link TEXT NOT NULL DEFAULT 'optional',
    plans TEXT,
    tenant_ids TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
  )`);
}

type SectionRow = {
  key: string;
  name: string;
  icon: string;
  color: string;
  description: string;
  fields: string;
  patient_link: string;
  plans: string | null;
  tenant_ids: string | null;
  sort_order: number;
  active: number;
  created_at: number;
  updated_at: number;
};

function parseJson<T>(raw: string | null, fallback: T): T {
  if (raw == null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function fromRow(r: SectionRow): CustomSection {
  return {
    key: r.key,
    name: r.name,
    icon: r.icon,
    color: r.color,
    description: r.description,
    fields: parseJson<SectionField[]>(r.fields, []),
    patientLink: (["none", "optional", "required"].includes(r.patient_link) ? r.patient_link : "optional") as PatientLink,
    plans: parseJson<string[] | null>(r.plans, null),
    tenantIds: parseJson<number[] | null>(r.tenant_ids, null),
    sortOrder: Number(r.sort_order),
    active: Number(r.active) === 1,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

export async function listSections(): Promise<CustomSection[]> {
  const rows = await q<SectionRow>("SELECT * FROM custom_sections ORDER BY sort_order, created_at");
  return rows.map(fromRow);
}

export async function getSection(key: string): Promise<CustomSection | undefined> {
  const r = await q1<SectionRow>("SELECT * FROM custom_sections WHERE key = ?", [key]);
  return r ? fromRow(r) : undefined;
}

export function newKey(prefix: string): string {
  return `${prefix}${crypto.randomBytes(4).toString("hex")}`;
}

const str = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

/**
 * Checks and tidies a section sent by the admin panel. Throws Error with a Persian message.
 * Field keys the client sent are kept (so data stays attached); new fields get a fresh key.
 */
export function normalizeSection(input: Record<string, unknown>, existing?: CustomSection): Omit<CustomSection, "createdAt" | "updatedAt"> {
  const name = str(input.name, 60);
  if (name.length < 2) throw new Error("نام بخش را وارد کنید (دست‌کم ۲ حرف)");
  const icon = SECTION_ICONS.includes(String(input.icon) as (typeof SECTION_ICONS)[number]) ? String(input.icon) : "clipboard";
  const color = /^#[0-9a-fA-F]{6}$/.test(String(input.color ?? "")) ? String(input.color) : "";
  const patientLink = (["none", "optional", "required"].includes(String(input.patientLink)) ? input.patientLink : "optional") as PatientLink;

  const rawFields = Array.isArray(input.fields) ? input.fields : [];
  if (rawFields.length === 0) throw new Error("دست‌کم یک فیلد لازم است");
  if (rawFields.length > MAX_FIELDS) throw new Error(`حداکثر ${MAX_FIELDS} فیلد`);
  const known = new Set((existing?.fields ?? []).map((f) => f.key));
  const seen = new Set<string>();
  const fields: SectionField[] = rawFields.map((raw, i) => {
    const f = (raw ?? {}) as Record<string, unknown>;
    const label = str(f.label, 60);
    if (!label) throw new Error(`نام فیلد ${i + 1} خالی است`);
    const type = (FIELD_TYPES as readonly string[]).includes(String(f.type)) ? (f.type as FieldType) : "text";
    let key = String(f.key ?? "");
    if (!/^f_[0-9a-f]{8}$/.test(key) || (!known.has(key) && seen.has(key))) key = newKey("f_");
    while (seen.has(key)) key = newKey("f_");
    seen.add(key);
    const options =
      type === "select" || type === "multiselect"
        ? [...new Set((Array.isArray(f.options) ? f.options : []).map((o) => str(o, 60)).filter(Boolean))].slice(0, 50)
        : [];
    if ((type === "select" || type === "multiselect") && options.length < 2) {
      throw new Error(`فیلد «${label}»: دست‌کم دو گزینه بنویسید`);
    }
    let reminder: FieldReminder | null = null;
    if (type === "date" && f.reminder && typeof f.reminder === "object") {
      const r = f.reminder as Record<string, unknown>;
      if (r.enabled) {
        const daysBefore = Math.max(0, Math.min(30, Math.round(Number(r.daysBefore) || 0)));
        const text = str(r.text, 300);
        const patternCode = str(r.patternCode, 20).replace(/[^0-9]/g, "");
        if (!text && !patternCode) throw new Error(`فیلد «${label}»: متن پیامک یادآوری را بنویسید`);
        reminder = { enabled: true, daysBefore, text, patternCode };
      }
    }
    return {
      key,
      label,
      type,
      required: Boolean(f.required),
      showInList: f.showInList === undefined ? i < 4 : Boolean(f.showInList),
      options,
      help: str(f.help, 120),
      unit: type === "number" ? str(f.unit, 15) : "",
      multiple: type === "service" ? Boolean(f.multiple) : false,
      reminder,
    };
  });
  for (const t of ["product", "appointment"] as const) {
    if (fields.filter((f) => f.type === t).length > 1) throw new Error(`هر بخش فقط یک فیلد «${t === "product" ? "کالا از انبار" : "نوبت بعدی"}» می‌تواند داشته باشد`);
  }
  if (fields.some((f) => f.type === "appointment") && patientLink === "none") {
    throw new Error("فیلد «نوبت بعدی» فقط در بخشی که به بیمار وصل است کار می‌کند");
  }
  const payments = fields.filter((f) => f.type === "payment");
  if (payments.length > 1) throw new Error("هر بخش فقط یک فیلد «پرداخت» می‌تواند داشته باشد");
  if (payments.length === 1) {
    if (patientLink === "none") throw new Error("فیلد «پرداخت» فقط در بخشی که به بیمار وصل است کار می‌کند");
    if (!fields.some((f) => f.type === "service")) throw new Error("برای فیلد «پرداخت»، دست‌کم یک فیلد «خدمت» هم لازم است");
  }
  if (fields.some((f) => f.reminder) && patientLink === "none") {
    throw new Error("یادآوری پیامکی فقط وقتی کار می‌کند که بخش به بیمار وصل باشد");
  }

  const plans = Array.isArray(input.plans) ? [...new Set(input.plans.map((p) => str(p, 40)).filter(Boolean))] : null;
  const tenantIds = Array.isArray(input.tenantIds)
    ? [...new Set(input.tenantIds.map((t) => Math.round(Number(t))).filter((n) => Number.isFinite(n) && n > 0))]
    : null;

  return {
    key: existing?.key ?? newKey("s_"),
    name,
    icon,
    color,
    description: str(input.description, 200),
    fields,
    patientLink,
    plans: plans && plans.length > 0 ? plans : null,
    tenantIds: tenantIds && tenantIds.length > 0 ? tenantIds : null,
    sortOrder: Math.round(Number(input.sortOrder ?? existing?.sortOrder ?? 0)) || 0,
    active: input.active === undefined ? (existing?.active ?? true) : Boolean(input.active),
  };
}

export async function saveSection(s: Omit<CustomSection, "createdAt" | "updatedAt">): Promise<void> {
  await exec(
    `INSERT INTO custom_sections (key, name, icon, color, description, fields, patient_link, plans, tenant_ids, sort_order, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET name = excluded.name, icon = excluded.icon, color = excluded.color,
       description = excluded.description, fields = excluded.fields, patient_link = excluded.patient_link,
       plans = excluded.plans, tenant_ids = excluded.tenant_ids, sort_order = excluded.sort_order,
       active = excluded.active, updated_at = unixepoch()`,
    [
      s.key, s.name, s.icon, s.color, s.description, JSON.stringify(s.fields), s.patientLink,
      s.plans ? JSON.stringify(s.plans) : null, s.tenantIds ? JSON.stringify(s.tenantIds) : null, s.sortOrder, s.active ? 1 : 0,
    ],
  );
}

export async function deleteSection(key: string): Promise<void> {
  await exec("DELETE FROM custom_sections WHERE key = ?", [key]);
}

export type SectionAccess = "ok" | "missing" | "locked";

/** Whether this clinic sees the section: missing (not for it at all) or locked (needs another plan). */
export async function sectionAccess(section: CustomSection | undefined, tenant: TenantRow): Promise<SectionAccess> {
  if (!section || !section.active) return "missing";
  if (section.tenantIds && !section.tenantIds.includes(tenant.id)) return "missing";
  if (section.plans) {
    const eff = await effectivePlan(tenant);
    if (!section.plans.includes(eff.plan.key)) return "locked";
  }
  return "ok";
}

/** Sections shown in this clinic's menu, each marked locked or not. */
export async function sectionsForTenant(tenant: TenantRow): Promise<Array<CustomSection & { locked: boolean }>> {
  const out: Array<CustomSection & { locked: boolean }> = [];
  for (const s of await listSections()) {
    const a = await sectionAccess(s, tenant);
    if (a !== "missing") out.push({ ...s, locked: a === "locked" });
  }
  return out;
}

// ── Values ────────────────────────────────────────────────────────────────────

export const PHOTO_NAME = /^[0-9a-f]{32}\.(jpg|png|webp)$/;

const toLatinDigits = (s: string) =>
  s.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));

/** Checks a record's values against the section's fields; returns the tidy object. Throws a Persian Error. */
function serviceItem(f: SectionField, x: unknown): { id: number; price: number | null } | null {
  const o = (typeof x === "object" && x !== null ? x : { id: x }) as Record<string, unknown>;
  const id = Math.round(Number(o.id));
  if (!(id > 0)) return null;
  const priceRaw = o.price === undefined || o.price === null || o.price === "" ? null : Number(toLatinDigits(String(o.price)).replace(/[,٬\s]/g, ""));
  if (priceRaw !== null && (!Number.isFinite(priceRaw) || priceRaw < 0)) throw new Error(`«${f.label}»: قیمت درست نیست`);
  return { id, price: priceRaw === null ? null : Math.round(priceRaw) };
}

export function normalizeValues(section: CustomSection, raw: unknown): Record<string, unknown> {
  const input = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out: Record<string, unknown> = {};
  for (const f of section.fields) {
    const v = input[f.key];
    const empty = v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
    if (empty) {
      if (f.type === "checkbox") {
        out[f.key] = false;
        continue;
      }
      if (f.required) throw new Error(`«${f.label}» را پر کنید`);
      continue;
    }
    switch (f.type) {
      case "text":
        out[f.key] = String(v).trim().slice(0, 300);
        break;
      case "textarea":
        out[f.key] = String(v).trim().slice(0, 5000);
        break;
      case "phone": {
        const p = toLatinDigits(String(v)).replace(/[^0-9+]/g, "").slice(0, 15);
        if (p.length < 5) throw new Error(`«${f.label}»: شماره درست نیست`);
        out[f.key] = p;
        break;
      }
      case "number":
      case "money": {
        const n = Number(toLatinDigits(String(v)).replace(/[,٬\s]/g, ""));
        if (!Number.isFinite(n)) throw new Error(`«${f.label}» باید عدد باشد`);
        out[f.key] = f.type === "money" ? Math.round(n) : n;
        break;
      }
      case "date": {
        const d = String(v);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error(`«${f.label}»: تاریخ درست نیست`);
        out[f.key] = d;
        break;
      }
      case "select": {
        const s = String(v);
        if (!f.options.includes(s)) throw new Error(`«${f.label}»: گزینهٔ نامعتبر`);
        out[f.key] = s;
        break;
      }
      case "multiselect": {
        const arr = (Array.isArray(v) ? v : [v]).map(String).filter((s) => f.options.includes(s));
        if (arr.length === 0 && f.required) throw new Error(`«${f.label}» را پر کنید`);
        out[f.key] = [...new Set(arr)];
        break;
      }
      case "checkbox":
        out[f.key] = v === true || v === "true" || v === 1;
        break;
      case "service": {
        if (f.multiple) {
          const items = (Array.isArray(v) ? v : [v]).slice(0, 20).map((x) => serviceItem(f, x)).filter((x): x is { id: number; price: number | null } => x !== null);
          if (items.length === 0 && f.required) throw new Error(`«${f.label}» را انتخاب کنید`);
          if (items.length) out[f.key] = items;
          break;
        }
        // {id, price}؛ نام و قیمت پیش‌فرض را مسیر ثبت از جدول خدمات می‌خواند
        const o = (typeof v === "object" ? v : { id: v }) as Record<string, unknown>;
        const id = Math.round(Number(o.id));
        if (!(id > 0)) {
          if (f.required) throw new Error(`«${f.label}» را انتخاب کنید`);
          break;
        }
        const priceRaw = o.price === undefined || o.price === null || o.price === "" ? null : Number(toLatinDigits(String(o.price)).replace(/[,٬\s]/g, ""));
        if (priceRaw !== null && (!Number.isFinite(priceRaw) || priceRaw < 0)) throw new Error(`«${f.label}»: قیمت درست نیست`);
        out[f.key] = { id, price: priceRaw === null ? null : Math.round(priceRaw) };
        break;
      }
      case "staff": {
        const o = (typeof v === "object" ? v : { id: v }) as Record<string, unknown>;
        const id = Math.round(Number(o.id));
        if (!(id > 0)) {
          if (f.required) throw new Error(`«${f.label}» را انتخاب کنید`);
          break;
        }
        out[f.key] = { id };
        break;
      }
      case "product": {
        // [{id, qty}]؛ با ذخیره از موجودی انبار کم می‌شود
        const seen = new Map<number, number>();
        for (const x of (Array.isArray(v) ? v : [v]).slice(0, 30)) {
          const o = (x ?? {}) as Record<string, unknown>;
          const id = Math.round(Number(o.id));
          const qty = Math.round(Number(toLatinDigits(String(o.qty ?? 1))));
          if (!(id > 0)) continue;
          if (!Number.isFinite(qty) || qty < 1 || qty > 100000) throw new Error(`«${f.label}»: تعداد درست نیست`);
          seen.set(id, (seen.get(id) ?? 0) + qty);
        }
        if (seen.size === 0 && f.required) throw new Error(`«${f.label}» را پر کنید`);
        if (seen.size) out[f.key] = [...seen].map(([id, qty]) => ({ id, qty }));
        break;
      }
      case "appointment": {
        // {record, date, time, serviceId, staffId}؛ با ذخیره در «نوبت‌ها» ثبت می‌شود
        const o = (typeof v === "object" ? v : {}) as Record<string, unknown>;
        if (!o.record) {
          if (f.required) throw new Error(`«${f.label}» را ثبت کنید`);
          break;
        }
        const date = String(o.date ?? "");
        const time = toLatinDigits(String(o.time ?? ""));
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`«${f.label}»: تاریخ نوبت را انتخاب کنید`);
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error(`«${f.label}»: ساعت نوبت درست نیست`);
        const serviceId = Math.round(Number(o.serviceId));
        const staffId = Math.round(Number(o.staffId));
        out[f.key] = { record: true, date, time, serviceId: serviceId > 0 ? serviceId : null, staffId: staffId > 0 ? staffId : null };
        break;
      }
      case "payment": {
        // {record, amount, method}؛ فقط وقتی «record» روشن است در صندوق ثبت می‌شود
        const o = (typeof v === "object" ? v : {}) as Record<string, unknown>;
        if (!o.record) {
          if (f.required) throw new Error(`«${f.label}»: پرداخت را ثبت کنید`);
          break;
        }
        const amount = Number(toLatinDigits(String(o.amount ?? "")).replace(/[,٬\s]/g, ""));
        if (!Number.isFinite(amount) || amount < 0) throw new Error(`«${f.label}»: مبلغ درست نیست`);
        const method = (PAYMENT_METHODS as readonly string[]).includes(String(o.method)) ? String(o.method) : "cash";
        out[f.key] = { record: true, amount: Math.round(amount), method };
        break;
      }
      case "photo": {
        const arr = (Array.isArray(v) ? v : [v]).map(String).filter((s) => PHOTO_NAME.test(s));
        if (arr.length > MAX_PHOTOS_PER_FIELD) throw new Error(`«${f.label}»: حداکثر ${MAX_PHOTOS_PER_FIELD} عکس`);
        if (arr.length === 0 && f.required) throw new Error(`«${f.label}» را پر کنید`);
        out[f.key] = arr;
        break;
      }
    }
  }
  return out;
}

/** Text of one value for CSV, search and SMS. */
const METHOD_LABELS: Record<string, string> = { cash: "نقد", card: "کارت", transfer: "کارت به کارت", insurance: "بیمه" };

export function valueText(f: SectionField, v: unknown): string {
  if (v === undefined || v === null || v === "") return "";
  if (f.type === "checkbox") return v ? "بله" : "خیر";
  if (f.type === "service" && Array.isArray(v)) {
    return (v as { name?: string; price?: number | null }[]).map((o) => `${o.name ?? ""}${o.price != null ? ` (${o.price.toLocaleString("en-US")})` : ""}`).join("، ");
  }
  if (f.type === "product") {
    return (Array.isArray(v) ? (v as { name?: string; qty: number; unit?: string | null }[]) : []).map((o) => `${o.name ?? ""} × ${o.qty}${o.unit ? ` ${o.unit}` : ""}`).join("، ");
  }
  if (f.type === "appointment") {
    const o = (v ?? {}) as { date?: string; time?: string; serviceName?: string; code?: string };
    return [o.date, o.time, o.serviceName, o.code].filter(Boolean).join(" — ");
  }
  if (f.type === "service" || f.type === "staff" || f.type === "payment") {
    const o = (v ?? {}) as { name?: string; price?: number | null; amount?: number; method?: string };
    if (f.type === "service") return [o.name ?? "", o.price != null ? `${o.price.toLocaleString("en-US")} تومان` : ""].filter(Boolean).join(" — ");
    if (f.type === "staff") return o.name ?? "";
    return `${(o.amount ?? 0).toLocaleString("en-US")} تومان (${METHOD_LABELS[o.method ?? ""] ?? o.method ?? ""})`;
  }
  if (Array.isArray(v)) return f.type === "photo" ? `${v.length} عکس` : v.join("، ");
  return String(v);
}

// ── Ready-made sections the admin can start from ───────────────────────────────

type TemplateField = Partial<SectionField> & { label: string; type: FieldType };
export interface SectionTemplate {
  id: string;
  name: string;
  icon: string;
  description: string;
  patientLink: PatientLink;
  fields: TemplateField[];
}

export const SECTION_TEMPLATES: SectionTemplate[] = [
  {
    id: "service_visit",
    name: "خدمات ویژه با پرداخت",
    icon: "sparkles",
    description: "مراجع، خدمات و قیمت، پزشک، مواد مصرفی انبار، پرداخت در صندوق و نوبت بعدی",
    patientLink: "required",
    fields: [
      { label: "خدمات", type: "service", required: true, multiple: true },
      { label: "انجام‌دهنده", type: "staff" },
      { label: "ناحیه", type: "text" },
      { label: "مواد مصرفی", type: "product", showInList: false },
      { label: "عکس", type: "photo", showInList: false },
      { label: "توضیحات", type: "textarea", showInList: false },
      { label: "پرداخت", type: "payment" },
      { label: "نوبت بعدی", type: "appointment", showInList: false },
    ],
  },
  {
    id: "moles",
    name: "خال‌ها و ضایعات پوستی",
    icon: "scan",
    description: "ثبت و پیگیری خال‌ها با عکس، اندازه و تاریخ معاینهٔ بعدی",
    patientLink: "required",
    fields: [
      { label: "محل روی بدن", type: "select", required: true, options: ["صورت", "گردن", "سینه", "شکم", "پشت", "دست راست", "دست چپ", "پای راست", "پای چپ", "سر"] },
      { label: "اندازه", type: "number", unit: "میلی‌متر" },
      { label: "رنگ", type: "select", options: ["قهوه‌ای روشن", "قهوه‌ای تیره", "سیاه", "قرمز", "چندرنگ"] },
      { label: "ویژگی‌ها", type: "multiselect", options: ["نامتقارن", "لبهٔ نامنظم", "بزرگ‌شدن", "خارش", "خون‌ریزی"], showInList: false },
      { label: "عکس", type: "photo" },
      { label: "تاریخ معاینه", type: "date", required: true },
      { label: "معاینهٔ بعدی", type: "date", reminder: { enabled: true, daysBefore: 1, text: "{نام} عزیز، فردا ({تاریخ}) زمان معاینهٔ دوره‌ای شما در {مطب} است.", patternCode: "" } },
      { label: "نیاز به ارجاع", type: "checkbox", showInList: false },
      { label: "توضیحات", type: "textarea", showInList: false },
    ],
  },
  {
    id: "consultation",
    name: "مشاوره",
    icon: "stethoscope",
    description: "فرم مشاوره و برنامهٔ درمان پیشنهادی",
    patientLink: "required",
    fields: [
      { label: "تاریخ مشاوره", type: "date", required: true },
      { label: "مشکل اصلی", type: "text", required: true },
      { label: "نوع پوست", type: "select", options: ["خشک", "چرب", "مختلط", "نرمال", "حساس"] },
      { label: "درمان پیشنهادی", type: "textarea" },
      { label: "هزینهٔ تخمینی", type: "money" },
      { label: "عکس قبل", type: "photo", showInList: false },
      { label: "پیگیری", type: "date", reminder: { enabled: true, daysBefore: 0, text: "{نام} عزیز، امروز برای پیگیری مشاوره با {مطب} در تماس باشید.", patternCode: "" } },
    ],
  },
  {
    id: "consent",
    name: "رضایت‌نامه",
    icon: "file-text",
    description: "ثبت رضایت‌نامهٔ امضاشده با عکس",
    patientLink: "required",
    fields: [
      { label: "نوع خدمت", type: "text", required: true },
      { label: "تاریخ", type: "date", required: true },
      { label: "عکس رضایت‌نامهٔ امضاشده", type: "photo", required: true },
      { label: "حساسیت/بیماری اعلام‌شده", type: "textarea", showInList: false },
    ],
  },
  {
    id: "before_after",
    name: "عکس قبل و بعد",
    icon: "camera",
    description: "گالری عکس قبل و بعد از درمان برای هر بیمار",
    patientLink: "required",
    fields: [
      { label: "ناحیه", type: "text", required: true },
      { label: "تاریخ", type: "date", required: true },
      { label: "عکس قبل", type: "photo" },
      { label: "عکس بعد", type: "photo" },
      { label: "توضیحات", type: "textarea", showInList: false },
    ],
  },
  {
    id: "equipment",
    name: "سرویس دستگاه‌ها",
    icon: "activity",
    description: "تاریخ سرویس و تعمیر دستگاه‌های مطب (بدون بیمار)",
    patientLink: "none",
    fields: [
      { label: "دستگاه", type: "text", required: true },
      { label: "تاریخ سرویس", type: "date", required: true },
      { label: "هزینه", type: "money" },
      { label: "سرویس بعدی", type: "date" },
      { label: "شرکت/تکنسین", type: "text" },
      { label: "توضیحات", type: "textarea", showInList: false },
    ],
  },
];
