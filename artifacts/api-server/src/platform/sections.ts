// «بخش‌های دلخواه»: بخش‌هایی که مدیر سامانه بدون برنامه‌نویسی می‌سازد (مثلاً «خال‌های
// پوستی»). تعریف بخش (نام، آیکون، فیلدها، اینکه برای کدام پلن‌ها و مطب‌ها باشد) در رجیستری
// سامانه است و برای همهٔ مطب‌ها یکی است؛ رکوردها در پایگاه دادهٔ هر مطب (custom_records).
//
// کلید بخش و کلید هر فیلد یک بار ساخته می‌شود و عوض نمی‌شود؛ پس تغییر نام، جابه‌جایی یا
// حذف یک فیلد به داده‌های ذخیره‌شده آسیبی نمی‌زند (فیلد حذف‌شده فقط دیگر نمایش داده نمی‌شود).
import crypto from "node:crypto";
import { isMultiTenant } from "@workspace/db";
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
  "expense",
  "appointment",
  // فیلدهای پیشرفته
  "signature",
  "formula",
  "table",
  "bodymap",
  "info",
] as const;

export const TABLE_COLUMN_TYPES = ["text", "number", "money", "date", "select", "checkbox"] as const;
export type TableColumnType = (typeof TABLE_COLUMN_TYPES)[number];
export interface TableColumn { key: string; label: string; type: TableColumnType; options: string[] }

export const SHOW_IF_OPS = ["is", "not", "checked", "unchecked", "filled", "empty"] as const;
export type ShowIfOp = (typeof SHOW_IF_OPS)[number];
export interface ShowIf { field: string; op: ShowIfOp; value: string }

/** Field types whose value can be used in a formula. */
const NUMERIC_TYPES = new Set(["number", "money", "checkbox", "formula", "service", "payment", "product", "expense"]);
const MAX_TABLE_ROWS = 50;
const MAX_MARKERS = 60;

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
  /** فقط وقتی نشان داده می‌شود که فیلد قبلی این شرط را داشته باشد */
  showIf?: ShowIf | null;
  /** فیلد «فرمول»: مثل {f_1a2b3c4d} * {f_5e6f7a8b} */
  formula?: string;
  /** فیلد «جدول»: ستون‌ها */
  columns?: TableColumn[];
  /** فیلد «نقشهٔ بدن»: صورت یا بدن */
  map?: "face" | "body";
  /** متن رضایت‌نامه (فیلد امضا) یا متن توضیح (فیلد «متن توضیحی») */
  content?: string;
  /** فیلد «کالا از انبار»: فروش با قیمت (در پرداخت حساب می‌شود) به‌جای مصرف */
  sell?: boolean;
}

export type PatientLink = "none" | "optional" | "required";

export interface WorkflowStatus { key: string; label: string; color: string }
export interface SectionWorkflow {
  statuses: WorkflowStatus[];
  /** هر رکورد به یک کارمند سپرده شود */
  assign: boolean;
}
export const STATUS_COLORS = ["slate", "amber", "sky", "violet", "emerald", "rose"] as const;

/** Settings kept together in the registry's «extra» column (new ones are added here). */
export interface SmsTemplate { title: string; text: string }
/** پیامک مراقبت پس از درمان: N روز بعد از ثبت رکورد برای بیمار */
export interface SectionAftercare { enabled: boolean; days: number; text: string; patternCode: string }

export interface SectionExtra {
  workflow: SectionWorkflow | null;
  /** کارت خلاصه در داشبورد مطب */
  dashboard: boolean;
  /** متن‌های آمادهٔ پیامک دستی از هر رکورد */
  smsTemplates: SmsTemplate[];
  aftercare: SectionAftercare | null;
  /** بخشی که خود مطب ساخته (فقط همان مطب می‌بیند و ویرایش می‌کند) */
  ownerTenantId: number | null;
}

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
  workflow: SectionWorkflow | null;
  dashboard: boolean;
  smsTemplates: SmsTemplate[];
  aftercare: SectionAftercare | null;
  ownerTenantId: number | null;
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
  try {
    await exec("ALTER TABLE custom_sections ADD COLUMN extra TEXT");
  } catch {
    /* ستون از قبل هست */
  }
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
  extra: string | null;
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
    ...extraOf(r.extra),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

function extraOf(raw: string | null): SectionExtra {
  const e = parseJson<Partial<SectionExtra>>(raw, {});
  return { workflow: e.workflow ?? null, dashboard: Boolean(e.dashboard), smsTemplates: Array.isArray(e.smsTemplates) ? e.smsTemplates : [], aftercare: e.aftercare ?? null, ownerTenantId: typeof e.ownerTenantId === "number" ? e.ownerTenantId : null };
}

function normalizeSmsTemplates(raw: unknown): SmsTemplate[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 10)
    .map((t) => {
      const o = (t ?? {}) as Record<string, unknown>;
      return { title: str(o.title, 40), text: String(o.text ?? "").trim().slice(0, 500) };
    })
    .filter((t) => t.text)
    .map((t, i) => ({ ...t, title: t.title || `متن ${i + 1}` }));
}

function normalizeAftercare(raw: unknown): SectionAftercare | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (!o.enabled) return null;
  const text = String(o.text ?? "").trim().slice(0, 500);
  const patternCode = str(o.patternCode, 20).replace(/[^0-9]/g, "");
  if (!text && !patternCode) throw new Error("متن پیامک مراقبت پس از درمان را بنویسید");
  return { enabled: true, days: Math.max(0, Math.min(60, Math.round(Number(o.days) || 0))), text, patternCode };
}

function normalizeWorkflow(raw: unknown): SectionWorkflow | null {
  if (!raw || typeof raw !== "object") return null;
  const w = raw as Record<string, unknown>;
  const list = Array.isArray(w.statuses) ? w.statuses : [];
  if (list.length === 0) return null;
  const seen = new Set<string>();
  const statuses = list.slice(0, 8).map((x, i) => {
    const o = (x ?? {}) as Record<string, unknown>;
    const label = str(o.label, 30);
    if (!label) throw new Error(`نام وضعیت ${i + 1} خالی است`);
    let key = String(o.key ?? "");
    if (!/^st_[0-9a-f]{6}$/.test(key) || seen.has(key)) key = `st_${crypto.randomBytes(3).toString("hex")}`;
    seen.add(key);
    const color = (STATUS_COLORS as readonly string[]).includes(String(o.color)) ? String(o.color) : STATUS_COLORS[i % STATUS_COLORS.length];
    return { key, label, color };
  });
  if (statuses.length < 2) throw new Error("گردش کار دست‌کم دو وضعیت لازم دارد");
  return { statuses, assign: Boolean(w.assign) };
}

// نسخهٔ تک‌مطبی: جدول داخل فایل دادهٔ مطب است؛ اگر هنوز ساخته نشده (مثلاً فایل تازه) همین‌جا ساخته می‌شود
let localReady: Promise<void> | null = null;
const ready = (): Promise<void> => (isMultiTenant() ? Promise.resolve() : (localReady ??= ensureSectionsSchema()));

export async function listSections(): Promise<CustomSection[]> {
  await ready();
  const rows = await q<SectionRow>("SELECT * FROM custom_sections ORDER BY sort_order, created_at");
  return rows.map(fromRow);
}

export async function getSection(key: string): Promise<CustomSection | undefined> {
  await ready();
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
      type === "select" || type === "multiselect" || type === "expense"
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
    const out: SectionField = {
      key,
      label,
      type,
      required: type === "info" || type === "formula" ? false : Boolean(f.required),
      showInList: type === "info" ? false : f.showInList === undefined ? i < 4 : Boolean(f.showInList),
      options,
      help: str(f.help, 120),
      unit: type === "number" || type === "formula" ? str(f.unit, 15) : "",
      multiple: type === "service" ? Boolean(f.multiple) : false,
      reminder,
    };
    if (type === "formula") out.formula = str(f.formula, 300);
    if (type === "signature" || type === "info") out.content = String(f.content ?? "").trim().slice(0, 5000);
    if (type === "info" && !out.content) throw new Error(`فیلد «${label}»: متن را بنویسید`);
    if (type === "bodymap") out.map = f.map === "body" ? "body" : "face";
    if (type === "product" && f.sell) out.sell = true;
    if (type === "table") {
      const rawCols = Array.isArray(f.columns) ? f.columns : [];
      const colSeen = new Set<string>();
      out.columns = rawCols.slice(0, 8).map((c, j) => {
        const col = (c ?? {}) as Record<string, unknown>;
        const colLabel = str(col.label, 40);
        if (!colLabel) throw new Error(`فیلد «${label}»: نام ستون ${j + 1} خالی است`);
        const colType = (TABLE_COLUMN_TYPES as readonly string[]).includes(String(col.type)) ? (col.type as TableColumnType) : "text";
        let colKey = String(col.key ?? "");
        if (!/^c_[0-9a-f]{6}$/.test(colKey) || colSeen.has(colKey)) colKey = `c_${crypto.randomBytes(3).toString("hex")}`;
        colSeen.add(colKey);
        const colOptions = colType === "select"
          ? [...new Set((Array.isArray(col.options) ? col.options : []).map((o) => str(o, 40)).filter(Boolean))].slice(0, 30)
          : [];
        if (colType === "select" && colOptions.length < 2) throw new Error(`فیلد «${label}»، ستون «${colLabel}»: دست‌کم دو گزینه بنویسید`);
        return { key: colKey, label: colLabel, type: colType, options: colOptions };
      });
      if (out.columns.length === 0) throw new Error(`فیلد «${label}»: دست‌کم یک ستون لازم است`);
    }
    if (f.showIf && typeof f.showIf === "object") {
      const c = f.showIf as Record<string, unknown>;
      if (c.field) {
        out.showIf = {
          field: String(c.field),
          op: (SHOW_IF_OPS as readonly string[]).includes(String(c.op)) ? (c.op as ShowIfOp) : "filled",
          value: str(c.value, 60),
        };
      }
    }
    return out;
  });
  // شرط نمایش و فرمول فقط به فیلدهای بالاتر از خودشان ارجاع می‌دهند
  fields.forEach((f, i) => {
    const earlier = fields.slice(0, i);
    if (f.showIf) {
      const ctl = earlier.find((x) => x.key === f.showIf!.field);
      if (!ctl) throw new Error(`فیلد «${f.label}»: شرط نمایش باید به یکی از فیلدهای بالاتر وابسته باشد`);
      if ((f.showIf.op === "is" || f.showIf.op === "not") && !(ctl.type === "select" || ctl.type === "multiselect")) {
        throw new Error(`فیلد «${f.label}»: شرط «برابر با» فقط برای فیلدهای انتخابی است`);
      }
      if ((f.showIf.op === "checked" || f.showIf.op === "unchecked") && ctl.type !== "checkbox") {
        throw new Error(`فیلد «${f.label}»: شرط «تیک خورده» فقط برای فیلد بله/خیر است`);
      }
      if ((f.showIf.op === "is" || f.showIf.op === "not") && !ctl.options.includes(f.showIf.value)) {
        throw new Error(`فیلد «${f.label}»: گزینهٔ شرط نمایش را انتخاب کنید`);
      }
    }
    if (f.type === "formula") {
      if (!f.formula) throw new Error(`فیلد «${f.label}»: فرمول را بنویسید`);
      for (const ref of formulaRefs(f.formula)) {
        const t = earlier.find((x) => x.key === ref);
        if (!t) throw new Error(`فیلد «${f.label}»: فرمول به فیلدی ناشناخته یا پایین‌تر از خودش ارجاع می‌دهد`);
        if (!NUMERIC_TYPES.has(t.type)) throw new Error(`فیلد «${f.label}»: «${t.label}» عددی نیست و در فرمول به کار نمی‌رود`);
      }
      try {
        evalFormula(f.formula, () => 1);
      } catch {
        throw new Error(`فیلد «${f.label}»: فرمول درست نیست`);
      }
    }
  });
  for (const [t, name] of [["product", "کالا از انبار"], ["appointment", "نوبت بعدی"], ["expense", "هزینه"]] as const) {
    if (fields.filter((f) => f.type === t).length > 1) throw new Error(`هر بخش فقط یک فیلد «${name}» می‌تواند داشته باشد`);
  }
  if (fields.some((f) => f.type === "appointment") && patientLink === "none") {
    throw new Error("فیلد «نوبت بعدی» فقط در بخشی که به بیمار وصل است کار می‌کند");
  }
  const payments = fields.filter((f) => f.type === "payment");
  if (payments.length > 1) throw new Error("هر بخش فقط یک فیلد «پرداخت» می‌تواند داشته باشد");
  if (payments.length === 1) {
    if (patientLink === "none") throw new Error("فیلد «پرداخت» فقط در بخشی که به بیمار وصل است کار می‌کند");
    if (!fields.some((f) => f.type === "service" || (f.type === "product" && f.sell))) {
      throw new Error("برای فیلد «پرداخت»، یک فیلد «خدمت» یا «کالا» با فروش هم لازم است");
    }
  }
  if (fields.some((f) => f.reminder) && patientLink === "none") {
    throw new Error("یادآوری پیامکی فقط وقتی کار می‌کند که بخش به بیمار وصل باشد");
  }
  const aftercare = normalizeAftercare(input.aftercare);
  const smsTemplates = normalizeSmsTemplates(input.smsTemplates);
  if ((aftercare || smsTemplates.length) && patientLink === "none") {
    throw new Error("پیامک به بیمار فقط وقتی کار می‌کند که بخش به بیمار وصل باشد");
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
    workflow: normalizeWorkflow(input.workflow),
    dashboard: Boolean(input.dashboard),
    smsTemplates,
    aftercare,
    ownerTenantId: existing?.ownerTenantId ?? null,
  };
}

export async function saveSection(s: Omit<CustomSection, "createdAt" | "updatedAt">): Promise<void> {
  await ready();
  await exec(
    `INSERT INTO custom_sections (key, name, icon, color, description, fields, patient_link, plans, tenant_ids, sort_order, active, extra)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET name = excluded.name, icon = excluded.icon, color = excluded.color,
       description = excluded.description, fields = excluded.fields, patient_link = excluded.patient_link,
       plans = excluded.plans, tenant_ids = excluded.tenant_ids, sort_order = excluded.sort_order,
       active = excluded.active, extra = excluded.extra, updated_at = unixepoch()`,
    [
      s.key, s.name, s.icon, s.color, s.description, JSON.stringify(s.fields), s.patientLink,
      s.plans ? JSON.stringify(s.plans) : null, s.tenantIds ? JSON.stringify(s.tenantIds) : null, s.sortOrder, s.active ? 1 : 0,
      JSON.stringify({ workflow: s.workflow, dashboard: s.dashboard, smsTemplates: s.smsTemplates, aftercare: s.aftercare, ownerTenantId: s.ownerTenantId } satisfies SectionExtra),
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
    if (f.type === "info" || f.type === "formula") continue;
    if (!isVisible(f, out)) continue;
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
        // [{id, qty, price?}]؛ با ذخیره از موجودی انبار کم می‌شود؛ در حالت فروش، قیمت واحد هم دارد
        const seen = new Map<number, { qty: number; price: number | null }>();
        for (const x of (Array.isArray(v) ? v : [v]).slice(0, 30)) {
          const o = (x ?? {}) as Record<string, unknown>;
          const id = Math.round(Number(o.id));
          const qty = Math.round(Number(toLatinDigits(String(o.qty ?? 1))));
          if (!(id > 0)) continue;
          if (!Number.isFinite(qty) || qty < 1 || qty > 100000) throw new Error(`«${f.label}»: تعداد درست نیست`);
          let price: number | null = null;
          if (f.sell && o.price !== undefined && o.price !== null && o.price !== "") {
            price = Number(toLatinDigits(String(o.price)).replace(/[,٬\s]/g, ""));
            if (!Number.isFinite(price) || price < 0) throw new Error(`«${f.label}»: قیمت درست نیست`);
            price = Math.round(price);
          }
          const prev = seen.get(id);
          seen.set(id, { qty: (prev?.qty ?? 0) + qty, price: price ?? prev?.price ?? null });
        }
        if (seen.size === 0 && f.required) throw new Error(`«${f.label}» را پر کنید`);
        if (seen.size) out[f.key] = [...seen].map(([id, x]) => (f.sell ? { id, qty: x.qty, price: x.price } : { id, qty: x.qty }));
        break;
      }
      case "expense": {
        // {amount, category}؛ با ذخیره در «هزینه‌های» حسابداری ثبت می‌شود
        const o = (typeof v === "object" ? v : { amount: v }) as Record<string, unknown>;
        const amount = Number(toLatinDigits(String(o.amount ?? "")).replace(/[,٬\s]/g, ""));
        if (!o.amount || !Number.isFinite(amount) || amount <= 0) {
          if (f.required) throw new Error(`«${f.label}» را وارد کنید`);
          break;
        }
        let category = str(o.category, 60);
        if (f.options.length && !f.options.includes(category)) category = f.options[0];
        out[f.key] = { amount: Math.round(amount), category: category || f.label };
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
      case "signature": {
        const name = String(v);
        if (!PHOTO_NAME.test(name)) throw new Error(`«${f.label}»: امضا ثبت نشده است`);
        out[f.key] = name;
        break;
      }
      case "bodymap": {
        const marks = (Array.isArray(v) ? v : []).slice(0, MAX_MARKERS).flatMap((m) => {
          const o = (m ?? {}) as Record<string, unknown>;
          const x = Number(o.x), y = Number(o.y);
          if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 100 || y < 0 || y > 100) return [];
          return [{ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, note: str(o.note, 60) }];
        });
        if (marks.length === 0 && f.required) throw new Error(`«${f.label}»: دست‌کم یک نقطه علامت بزنید`);
        if (marks.length) out[f.key] = marks;
        break;
      }
      case "table": {
        const cols = f.columns ?? [];
        const rows: Record<string, unknown>[] = [];
        for (const r of (Array.isArray(v) ? v : []).slice(0, MAX_TABLE_ROWS)) {
          const o = (r ?? {}) as Record<string, unknown>;
          const row: Record<string, unknown> = {};
          for (const c of cols) {
            const cv = o[c.key];
            if (cv === undefined || cv === null || cv === "") continue;
            if (c.type === "number" || c.type === "money") {
              const n = Number(toLatinDigits(String(cv)).replace(/[,٬\s]/g, ""));
              if (!Number.isFinite(n)) throw new Error(`«${f.label}»، ستون «${c.label}» باید عدد باشد`);
              row[c.key] = c.type === "money" ? Math.round(n) : n;
            } else if (c.type === "date") {
              if (!/^\d{4}-\d{2}-\d{2}$/.test(String(cv))) throw new Error(`«${f.label}»، ستون «${c.label}»: تاریخ درست نیست`);
              row[c.key] = String(cv);
            } else if (c.type === "select") {
              if (!c.options.includes(String(cv))) throw new Error(`«${f.label}»، ستون «${c.label}»: گزینهٔ نامعتبر`);
              row[c.key] = String(cv);
            } else if (c.type === "checkbox") {
              if (cv === true || cv === "true" || cv === 1) row[c.key] = true;
            } else {
              row[c.key] = String(cv).trim().slice(0, 200);
            }
          }
          if (Object.keys(row).length) rows.push(row);
        }
        if (rows.length === 0 && f.required) throw new Error(`«${f.label}»: دست‌کم یک ردیف پر کنید`);
        if (rows.length) out[f.key] = rows;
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

// ── Conditions and formulas ───────────────────────────────────────────────────

/** Whether a field is shown, given the (tidy) values of the fields above it. */
export function isVisible(f: SectionField, values: Record<string, unknown>): boolean {
  const c = f.showIf;
  if (!c) return true;
  const v = values[c.field];
  switch (c.op) {
    case "is":
      return Array.isArray(v) ? v.includes(c.value) : v === c.value;
    case "not":
      return Array.isArray(v) ? !v.includes(c.value) : v !== c.value;
    case "checked":
      return v === true;
    case "unchecked":
      return v !== true;
    case "filled":
      return !(v === undefined || v === null || v === "" || v === false || (Array.isArray(v) && v.length === 0));
    case "empty":
      return v === undefined || v === null || v === "" || v === false || (Array.isArray(v) && v.length === 0);
  }
  return true;
}

export function formulaRefs(formula: string): string[] {
  return [...formula.matchAll(/\{(f_[0-9a-f]{8})\}/g)].map((m) => m[1]);
}

/**
 * Evaluates + - * / % and parentheses over numbers and {field} references. Throws on a syntax
 * error; division by zero gives null.
 */
export function evalFormula(formula: string, value: (key: string) => number): number | null {
  const src = toLatinDigits(formula).replace(/×/g, "*").replace(/÷/g, "/").replace(/[٫]/g, ".").replace(/٪/g, "%");
  const tokens = src.match(/\{f_[0-9a-f]{8}\}|\d+(?:\.\d+)?|[-+*/%()]|\S/g) ?? [];
  let i = 0;
  let divZero = false;
  const peek = () => tokens[i];
  const expr = (): number => {
    let a = term();
    while (peek() === "+" || peek() === "-") a = tokens[i++] === "+" ? a + term() : a - term();
    return a;
  };
  const term = (): number => {
    let a = factor();
    while (peek() === "*" || peek() === "/") {
      const op = tokens[i++];
      const b = factor();
      if (op === "*") a *= b;
      else if (b === 0) { divZero = true; a = 0; } else a /= b;
    }
    return a;
  };
  // «۱۰ ٪» یعنی ۰٫۱
  const factor = (): number => {
    let a = atom();
    while (peek() === "%") {
      i++;
      a /= 100;
    }
    return a;
  };
  const atom = (): number => {
    const t = tokens[i++];
    if (t === undefined) throw new Error("ناتمام");
    if (t === "-") return -atom();
    if (t === "+") return atom();
    if (t === "(") {
      const a = expr();
      if (tokens[i++] !== ")") throw new Error("پرانتز");
      return a;
    }
    if (/^\d/.test(t)) return Number(t);
    const m = /^\{(f_[0-9a-f]{8})\}$/.exec(t);
    if (m) return value(m[1]);
    throw new Error(`نماد نامعتبر ${t}`);
  };
  if (tokens.length === 0) throw new Error("خالی");
  const result = expr();
  if (i !== tokens.length) throw new Error("اضافه");
  if (divZero || !Number.isFinite(result)) return null;
  return Math.round(result * 100) / 100;
}

/** Number a field contributes to formulas. */
function numericValue(f: SectionField | undefined, v: unknown): number {
  if (!f || v === undefined || v === null || v === "") return 0;
  switch (f.type) {
    case "checkbox":
      return v === true ? 1 : 0;
    case "service":
      return (Array.isArray(v) ? v : [v]).reduce((a: number, o) => a + (Number((o as { price?: number }).price) || 0), 0);
    case "payment":
      return Number((v as { amount?: number }).amount) || 0;
    case "product":
      // فروش: جمع مبلغ؛ مصرف: جمع تعداد
      return (Array.isArray(v) ? v : []).reduce(
        (a: number, o) => a + (f.sell ? (Number((o as { qty?: number }).qty) || 0) * (Number((o as { price?: number }).price) || 0) : Number((o as { qty?: number }).qty) || 0),
        0,
      );
    case "expense":
      return Number((v as { amount?: number }).amount) || 0;
    default:
      return Number(v) || 0;
  }
}

/** Fills in formula fields (after linked values such as service prices are known). */
export function applyFormulas(section: CustomSection, data: Record<string, unknown>): void {
  for (const f of section.fields) {
    if (f.type !== "formula" || !f.formula) continue;
    if (!isVisible(f, data)) {
      delete data[f.key];
      continue;
    }
    try {
      const r = evalFormula(f.formula, (k) => numericValue(section.fields.find((x) => x.key === k), data[k]));
      if (r === null) delete data[f.key];
      else data[f.key] = r;
    } catch {
      delete data[f.key];
    }
  }
}

/** Text of one value for CSV, search and SMS. */
const METHOD_LABELS: Record<string, string> = { cash: "نقد", card: "کارت", transfer: "کارت به کارت", insurance: "بیمه" };

export function valueText(f: SectionField, v: unknown): string {
  if (v === undefined || v === null || v === "") return "";
  if (f.type === "signature") return "امضا شده";
  if (f.type === "formula") return `${Number(v).toLocaleString("en-US")}${f.unit ? ` ${f.unit}` : ""}`;
  if (f.type === "bodymap") {
    const marks = Array.isArray(v) ? (v as { note?: string }[]) : [];
    return marks.map((m, i) => `${i + 1}${m.note ? `: ${m.note}` : ""}`).join("، ");
  }
  if (f.type === "table") {
    const cols = f.columns ?? [];
    return (Array.isArray(v) ? (v as Record<string, unknown>[]) : [])
      .map((r) => cols.map((c) => (r[c.key] === undefined ? "" : r[c.key] === true ? `${c.label}✓` : `${c.label}: ${r[c.key]}`)).filter(Boolean).join("، "))
      .join(" | ");
  }
  if (f.type === "checkbox") return v ? "بله" : "خیر";
  if (f.type === "service" && Array.isArray(v)) {
    return (v as { name?: string; price?: number | null }[]).map((o) => `${o.name ?? ""}${o.price != null ? ` (${o.price.toLocaleString("en-US")})` : ""}`).join("، ");
  }
  if (f.type === "product") {
    return (Array.isArray(v) ? (v as { name?: string; qty: number; unit?: string | null; price?: number | null }[]) : [])
      .map((o) => `${o.name ?? ""} × ${o.qty}${o.unit ? ` ${o.unit}` : ""}${o.price != null ? ` (${(o.price * o.qty).toLocaleString("en-US")})` : ""}`)
      .join("، ");
  }
  if (f.type === "expense") {
    const o = (v ?? {}) as { amount?: number; category?: string };
    return `${(o.amount ?? 0).toLocaleString("en-US")} تومان${o.category ? ` — ${o.category}` : ""}`;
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

type TemplateField = Partial<Omit<SectionField, "showIf">> & {
  label: string;
  type: FieldType;
  /** در قالب‌ها، field نام فیلد است (پنل مدیر آن را به کلید تبدیل می‌کند) */
  showIf?: { field: string; op: ShowIfOp; value: string };
};
export interface SectionTemplate {
  id: string;
  name: string;
  icon: string;
  description: string;
  patientLink: PatientLink;
  fields: TemplateField[];
  workflow?: { statuses: { label: string; color: string }[]; assign: boolean };
  dashboard?: boolean;
  smsTemplates?: SmsTemplate[];
  aftercare?: SectionAftercare;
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
    id: "product_sale",
    name: "فروش محصول",
    icon: "gift",
    description: "فروش کرم و محصولات به مراجع بدون نیاز به خدمت: کم شدن از انبار و ثبت در صندوق",
    patientLink: "required",
    smsTemplates: [{ title: "تشکر از خرید", text: "{نام} عزیز، از خرید شما از {مطب} سپاسگزاریم." }],
    fields: [
      { label: "محصولات", type: "product", required: true, sell: true },
      { label: "فروشنده", type: "staff" },
      { label: "پرداخت", type: "payment" },
      { label: "توضیحات", type: "textarea", showInList: false },
    ],
  },
  {
    id: "clinic_expenses",
    name: "هزینه‌های جاری مطب",
    icon: "file-text",
    description: "ثبت هزینه‌ها با رسید؛ مستقیم در هزینه‌های حسابداری و سود و زیان",
    patientLink: "none",
    fields: [
      { label: "شرح", type: "text", required: true },
      { label: "مبلغ", type: "expense", required: true, options: ["اجاره", "قبض‌ها", "مواد مصرفی", "تعمیرات", "تبلیغات", "حقوق", "سایر"] },
      { label: "عکس رسید", type: "photo", showInList: false },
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
    name: "رضایت‌نامه با امضا",
    icon: "file-text",
    description: "پرسش‌های پزشکی، متن رضایت‌نامه و امضای مراجع روی گوشی یا تبلت",
    patientLink: "required",
    fields: [
      { label: "نوع خدمت", type: "service", required: true },
      { label: "بیماری زمینه‌ای دارید؟", type: "checkbox" },
      { label: "کدام بیماری؟", type: "text", required: true, showIf: { field: "بیماری زمینه‌ای دارید؟", op: "checked", value: "" }, showInList: false },
      { label: "حساسیت دارویی دارید؟", type: "checkbox", showInList: false },
      { label: "نوع حساسیت", type: "text", required: true, showIf: { field: "حساسیت دارویی دارید؟", op: "checked", value: "" }, showInList: false },
      { label: "باردار یا شیرده هستید؟", type: "checkbox", showInList: false },
      {
        label: "امضای مراجع",
        type: "signature",
        required: true,
        content:
          "اینجانب با آگاهی کامل از روش درمان، عوارض احتمالی و مراقبت‌های پس از آن که توسط پزشک توضیح داده شد، رضایت خود را برای انجام این خدمت اعلام می‌کنم. " +
          "پاسخ پرسش‌های بالا را با صداقت داده‌ام و مسئولیت اطلاعات نادرست با اینجانب است.",
      },
    ],
  },
  {
    id: "injection",
    name: "تزریق بوتاکس و فیلر",
    icon: "syringe",
    description: "نقطه‌گذاری روی صورت، ماده و تعداد واحد، محاسبهٔ خودکار مبلغ و پیگیری",
    patientLink: "required",
    aftercare: { enabled: true, days: 0, patternCode: "", text: "{نام} عزیز، پس از تزریق امروز تا ۴ ساعت دراز نکشید، ناحیه را ماساژ ندهید و ۲۴ ساعت ورزش نکنید. {مطب}" },
    smsTemplates: [{ title: "پیگیری حال", text: "{نام} عزیز، حالتان پس از {نوع تزریق} چطور است؟ اگر سؤالی دارید با {مطب} تماس بگیرید." }],
    fields: [
      { label: "نوع تزریق", type: "select", required: true, options: ["بوتاکس", "فیلر", "مزوتراپی", "PRP"] },
      { label: "برند / ماده", type: "text" },
      { label: "نقاط تزریق", type: "bodymap", map: "face", showInList: false },
      { label: "تعداد واحد / سی‌سی", type: "number", required: true, unit: "واحد" },
      { label: "قیمت هر واحد", type: "money" },
      { label: "مبلغ کل", type: "formula", formula: "{تعداد واحد / سی‌سی} * {قیمت هر واحد}", unit: "تومان" },
      { label: "شمارهٔ سری (LOT)", type: "text", showInList: false },
      { label: "عکس قبل", type: "photo", showInList: false },
      { label: "تاریخ تاچ‌آپ", type: "date", showIf: { field: "نوع تزریق", op: "is", value: "بوتاکس" }, reminder: { enabled: true, daysBefore: 1, text: "{نام} عزیز، فردا ({تاریخ}) زمان تاچ‌آپ بوتاکس شما در {مطب} است.", patternCode: "" } },
    ],
  },
  {
    id: "laser_course",
    name: "دورهٔ لیزر",
    icon: "sun",
    description: "همهٔ جلسات یک دوره در یک جدول: تاریخ، ناحیه، انرژی دستگاه و واکنش پوست",
    patientLink: "required",
    aftercare: { enabled: true, days: 1, patternCode: "", text: "{نام} عزیز، تا یک هفته پس از لیزر از ضدآفتاب استفاده کنید و از سونا، استخر و آفتاب مستقیم دوری کنید. {مطب}" },
    fields: [
      { label: "ناحیهٔ اصلی", type: "select", required: true, options: ["صورت", "زیر بغل", "دست", "پا", "بیکینی", "کل بدن"] },
      { label: "نوع پوست (فیتزپاتریک)", type: "select", options: ["I", "II", "III", "IV", "V", "VI"] },
      {
        label: "جلسات",
        type: "table",
        showInList: false,
        columns: [
          { key: "c_000001", label: "تاریخ", type: "date", options: [] },
          { key: "c_000002", label: "انرژی (ژول)", type: "number", options: [] },
          { key: "c_000003", label: "اندازهٔ پالس", type: "text", options: [] },
          { key: "c_000004", label: "واکنش پوست", type: "select", options: ["بدون واکنش", "قرمزی خفیف", "قرمزی شدید", "تاول"] },
          { key: "c_000005", label: "مبلغ", type: "money", options: [] },
        ],
      },
      { label: "تعداد جلسات پیشنهادی", type: "number", unit: "جلسه" },
      { label: "توضیحات", type: "textarea", showInList: false },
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
    id: "tasks",
    name: "کارهای مطب",
    icon: "clipboard",
    description: "فهرست کارها با وضعیت (تابلو)، مسئول و مهلت؛ مثل پیگیری تماس‌ها یا سفارش‌ها",
    patientLink: "optional",
    workflow: {
      statuses: [{ label: "انجام نشده", color: "slate" }, { label: "در حال انجام", color: "amber" }, { label: "انجام شد", color: "emerald" }],
      assign: true,
    },
    dashboard: true,
    fields: [
      { label: "عنوان کار", type: "text", required: true },
      { label: "اولویت", type: "select", options: ["عادی", "مهم", "فوری"] },
      { label: "مهلت", type: "date" },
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
