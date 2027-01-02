// بخش‌های دلخواه (نسخهٔ آنلاین): نوع‌ها، آیکون‌ها و ابزارهای مشترک صفحهٔ مطب و سازندهٔ بخش.
import { useEffect, useState } from "react";
import {
  Activity, Camera, ClipboardList, Droplet, FileText, FlaskConical, Gift, Heart, Pill, ScanFace, Scissors,
  Shield, Smile, Sparkles, Star, Stethoscope, Sun, Syringe, Thermometer, User, ImageOff,
} from "lucide-react";
import { API_BASE } from "@/hooks/use-platform";

export type FieldType =
  | "text" | "textarea" | "number" | "money" | "date" | "select" | "multiselect" | "checkbox" | "photo" | "phone"
  | "service" | "staff" | "payment" | "product" | "appointment" | "expense"
  | "signature" | "formula" | "table" | "bodymap" | "info";

export type TableColumnType = "text" | "number" | "money" | "date" | "select" | "checkbox";
export interface TableColumn { key: string; label: string; type: TableColumnType; options: string[] }
export type ShowIfOp = "is" | "not" | "checked" | "unchecked" | "filled" | "empty";
export interface ShowIf { field: string; op: ShowIfOp; value: string }
export interface MapMark { x: number; y: number; note: string }

export interface FieldReminder {
  enabled: boolean;
  daysBefore: number;
  text: string;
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
  showIf?: ShowIf | null;
  formula?: string;
  columns?: TableColumn[];
  map?: "face" | "body";
  content?: string;
  /** کالا: فروش با قیمت */
  sell?: boolean;
}

export type PatientLink = "none" | "optional" | "required";

export interface SectionDef {
  key: string;
  name: string;
  icon: string;
  color: string;
  description: string;
  fields: SectionField[];
  patientLink: PatientLink;
  workflow?: SectionWorkflow | null;
  dashboard?: boolean;
  smsTemplates?: SmsTemplate[];
}

export interface WorkflowStatus { key: string; label: string; color: string }
export interface SectionWorkflow { statuses: WorkflowStatus[]; assign: boolean }
export const STATUS_COLOR_NAMES = ["slate", "amber", "sky", "violet", "emerald", "rose"] as const;
/** Tailwind classes per status color: chip, dot, column background. */
export const STATUS_STYLES: Record<string, { chip: string; dot: string; col: string }> = {
  slate: { chip: "bg-slate-100 text-slate-700 border-slate-200", dot: "bg-slate-400", col: "bg-slate-50" },
  amber: { chip: "bg-amber-100 text-amber-800 border-amber-200", dot: "bg-amber-500", col: "bg-amber-50/60" },
  sky: { chip: "bg-sky-100 text-sky-800 border-sky-200", dot: "bg-sky-500", col: "bg-sky-50/60" },
  violet: { chip: "bg-violet-100 text-violet-800 border-violet-200", dot: "bg-violet-500", col: "bg-violet-50/60" },
  emerald: { chip: "bg-emerald-100 text-emerald-800 border-emerald-200", dot: "bg-emerald-500", col: "bg-emerald-50/60" },
  rose: { chip: "bg-rose-100 text-rose-800 border-rose-200", dot: "bg-rose-500", col: "bg-rose-50/60" },
};
export const statusStyle = (c: string) => STATUS_STYLES[c] ?? STATUS_STYLES.slate;

export interface ClinicSection extends SectionDef {
  locked: boolean;
  allowed: boolean;
}

export interface CustomRecord {
  id: number;
  sectionKey: string;
  patientId: number | null;
  patient: { id: number; name: string; phone: string; fileNumber: string } | null;
  data: Record<string, unknown>;
  status?: string | null;
  assigneeId?: number | null;
  createdBy: string | null;
  createdAt: number;
  updatedAt: number;
}

export const FIELD_TYPE_LABELS: Record<FieldType, string> = {
  text: "متن کوتاه",
  textarea: "متن بلند",
  number: "عدد",
  money: "مبلغ (تومان)",
  date: "تاریخ",
  select: "انتخاب از فهرست",
  multiselect: "چند انتخابی",
  checkbox: "بله/خیر",
  photo: "عکس",
  phone: "شماره تلفن",
  service: "خدمت (از فهرست خدمات)",
  staff: "کارمند / پزشک",
  payment: "پرداخت (ثبت در صندوق)",
  product: "کالا از انبار (کم شدن موجودی)",
  appointment: "نوبت بعدی (ثبت در نوبت‌ها)",
  expense: "هزینه (ثبت در حسابداری)",
  signature: "امضا (رضایت‌نامه)",
  formula: "فرمول (محاسبهٔ خودکار)",
  table: "جدول (چند ردیف)",
  bodymap: "نقشهٔ صورت / بدن",
  info: "متن توضیحی (بدون مقدار)",
};

export const TABLE_COLUMN_LABELS: Record<TableColumnType, string> = {
  text: "متن", number: "عدد", money: "مبلغ", date: "تاریخ", select: "انتخابی", checkbox: "تیک",
};

export const PAYMENT_METHOD_LABELS: Record<string, string> = { cash: "نقد", card: "کارت", transfer: "کارت به کارت", insurance: "بیمه" };

export interface LinkedService { id: number; name?: string; price?: number | null }
export interface LinkedPayment { amount: number; method: string; paymentId?: number; appointmentId?: number; record?: boolean }
export interface LinkedProduct { id: number; qty: number; name?: string; unit?: string | null; price?: number | null }
export interface LinkedExpense { amount: number; category: string; expenseId?: number }
export interface SmsTemplate { title: string; text: string }
export interface SectionAftercare { enabled: boolean; days: number; text: string; patternCode: string }
export interface LinkedAppointment {
  record?: boolean; date: string; time: string; serviceId: number | null; staffId: number | null;
  appointmentId?: number; code?: string | null; serviceName?: string; staffName?: string | null;
}

/** Services chosen in a service field (one or several). */
export function servicesOf(v: unknown): LinkedService[] {
  if (!v) return [];
  return (Array.isArray(v) ? v : [v]) as LinkedService[];
}

export const SECTION_ICON_MAP: Record<string, React.ElementType> = {
  clipboard: ClipboardList,
  stethoscope: Stethoscope,
  syringe: Syringe,
  sparkles: Sparkles,
  heart: Heart,
  droplet: Droplet,
  sun: Sun,
  scan: ScanFace,
  camera: Camera,
  "file-text": FileText,
  flask: FlaskConical,
  pill: Pill,
  scissors: Scissors,
  smile: Smile,
  user: User,
  star: Star,
  activity: Activity,
  thermometer: Thermometer,
  shield: Shield,
  gift: Gift,
};

export const sectionIcon = (name: string): React.ElementType => SECTION_ICON_MAP[name] ?? ClipboardList;

export const sectionHref = (key: string) => `/s/${key}`;

const faDigits = (s: string) => s.replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);

export function shamsi(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("fa-IR", { calendar: "persian", year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }).format(d);
}

/** One value as text (table cells, print). */
export function valueText(f: SectionField, v: unknown): string {
  if (v === undefined || v === null || v === "") return "";
  switch (f.type) {
    case "checkbox":
      return v ? "بله" : "خیر";
    case "date":
      return shamsi(String(v));
    case "money":
      return `${faDigits(Number(v).toLocaleString("en-US"))} تومان`;
    case "number":
      return `${faDigits(String(v))}${f.unit ? ` ${f.unit}` : ""}`;
    case "multiselect":
      return Array.isArray(v) ? v.join("، ") : String(v);
    case "photo":
      return Array.isArray(v) && v.length ? `${faDigits(String(v.length))} عکس` : "";
    case "phone":
      return faDigits(String(v));
    case "signature":
      return "امضا شده";
    case "formula":
      return `${faDigits(Number(v).toLocaleString("en-US"))}${f.unit ? ` ${f.unit}` : ""}`;
    case "bodymap":
      return (Array.isArray(v) ? (v as MapMark[]) : []).map((m, i) => `${faDigits(String(i + 1))}${m.note ? `: ${m.note}` : ""}`).join("، ");
    case "table": {
      const rows = Array.isArray(v) ? (v as Record<string, unknown>[]) : [];
      return rows.length ? `${faDigits(String(rows.length))} ردیف` : "";
    }
    case "info":
      return "";
    case "service":
      return servicesOf(v)
        .map((o) => [o.name ?? "", o.price != null ? `${faDigits(Number(o.price).toLocaleString("en-US"))} تومان` : ""].filter(Boolean).join(" — "))
        .join("، ");
    case "product":
      return (Array.isArray(v) ? (v as LinkedProduct[]) : [])
        .map((o) => `${o.name ?? ""} × ${faDigits(String(o.qty))}${o.unit ? ` ${o.unit}` : ""}${o.price != null ? ` (${faDigits((o.price * o.qty).toLocaleString("en-US"))} تومان)` : ""}`)
        .join("، ");
    case "expense": {
      const o = v as LinkedExpense;
      return `${faDigits(Number(o.amount ?? 0).toLocaleString("en-US"))} تومان${o.category ? ` — ${o.category}` : ""}${o.expenseId ? " (در حسابداری)" : ""}`;
    }
    case "appointment": {
      const o = v as LinkedAppointment;
      if (!o.appointmentId) return "";
      return [`${shamsi(o.date)} ساعت ${faDigits(o.time)}`, o.serviceName, o.staffName].filter(Boolean).join(" — ");
    }
    case "staff":
      return (v as { name?: string }).name ?? "";
    case "payment": {
      const o = v as LinkedPayment;
      return `${faDigits(Number(o.amount ?? 0).toLocaleString("en-US"))} تومان، ${PAYMENT_METHOD_LABELS[o.method] ?? o.method}${o.paymentId ? " (در صندوق)" : ""}`;
    }
    default:
      return String(v);
  }
}

function authToken(): string | null {
  return localStorage.getItem("clinic_auth_token");
}

/**
 * Shrinks a photo in the browser before upload (longest side 1600px, JPEG),
 * so one photo is about 150–300 KB whatever the phone camera gives.
 */
export async function compressImage(file: File, maxSide = 1600, quality = 0.8): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("این فایل عکس نیست"));
      i.src = url;
    });
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("فشرده‌سازی عکس ممکن نشد");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("فشرده‌سازی عکس ممکن نشد"))), "image/jpeg", quality),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function uploadPhoto(file: File): Promise<string> {
  const blob = await compressImage(file);
  const res = await fetch(`${API_BASE}/api/custom-files`, {
    method: "POST",
    headers: { "Content-Type": "image/jpeg", Authorization: `Bearer ${authToken() ?? ""}` },
    body: blob,
  });
  const data = (await res.json().catch(() => ({}))) as { name?: string; message?: string };
  if (!res.ok || !data.name) throw new Error(data.message || "آپلود عکس انجام نشد");
  return data.name;
}

/** Online patient form: uploads with the form's link instead of a login. */
export async function uploadFormImage(token: string, body: Blob): Promise<string> {
  const res = await fetch(`${API_BASE}/api/platform/forms/${token}/files`, { method: "POST", headers: { "Content-Type": body.type || "image/jpeg" }, body });
  const data = (await res.json().catch(() => ({}))) as { name?: string; message?: string };
  if (!res.ok || !data.name) throw new Error(data.message || "آپلود عکس انجام نشد");
  return data.name;
}

/** Uploads an image as it is (e.g. a PNG signature), without compressing. */
export async function uploadImageBlob(blob: Blob): Promise<string> {
  const res = await fetch(`${API_BASE}/api/custom-files`, {
    method: "POST",
    headers: { "Content-Type": blob.type || "image/png", Authorization: `Bearer ${authToken() ?? ""}` },
    body: blob,
  });
  const data = (await res.json().catch(() => ({}))) as { name?: string; message?: string };
  if (!res.ok || !data.name) throw new Error(data.message || "آپلود انجام نشد");
  return data.name;
}

// Photos need the login token, so an <img src> can't load them directly: fetch once, show as blob URL.
const blobCache = new Map<string, Promise<string>>();

export function photoUrl(name: string): Promise<string> {
  let p = blobCache.get(name);
  if (!p) {
    p = fetch(`${API_BASE}/api/custom-files/${name}`, { headers: { Authorization: `Bearer ${authToken() ?? ""}` } }).then(async (r) => {
      if (!r.ok) throw new Error("not found");
      return URL.createObjectURL(await r.blob());
    });
    p.catch(() => blobCache.delete(name));
    blobCache.set(name, p);
  }
  return p;
}

export function AuthImage({ name, className, alt = "", onClick }: { name: string; className?: string; alt?: string; onClick?: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    photoUrl(name)
      .then((u) => alive && setSrc(u))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [name]);
  if (failed) {
    return (
      <div className={`grid place-items-center bg-muted text-muted-foreground ${className ?? ""}`}>
        <ImageOff className="h-5 w-5" />
      </div>
    );
  }
  if (!src) return <div className={`animate-pulse bg-muted ${className ?? ""}`} />;
  return <img src={src} alt={alt} className={className} onClick={onClick} />;
}

export async function downloadWithAuth(path: string, filename: string): Promise<void> {
  const res = await fetch(`${API_BASE}${path}`, { headers: { Authorization: `Bearer ${authToken() ?? ""}` } });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(data.message || "دانلود انجام نشد");
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
