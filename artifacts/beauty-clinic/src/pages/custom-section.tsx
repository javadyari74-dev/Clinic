// صفحهٔ هر «بخش دلخواه» که مدیر سامانه ساخته: فهرست رکوردها، جستجو، افزودن/ویرایش با
// فرمی که از روی فیلدهای بخش ساخته می‌شود، عکس، چاپ و خروجی اکسل.
import { LockedPreview } from "@/components/locked-feature";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useParams, Link } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { Camera, ChevronLeft, ChevronRight, Copy, Download, Link2, Lock, MessageSquare, Minus, Pencil, Plus, Printer, Search, Trash2, X } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PatientSearchSelect } from "@/components/patient-search-select";
import { BodyMapInput, BodyMapView, SignaturePad, TableInput, TableView, bodyMapSvg, tableHtml } from "@/components/section-fields";
import { formulaValue, visibleFields } from "@/lib/section-logic";
import { SectionBoard } from "@/components/section-board";
import { SectionReport } from "@/components/section-report";
import { PersianDatePicker } from "@/components/persian-date-picker";
import { PriceInput } from "@/components/price-input";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { useClinicName, useCustomSections, useIsOnline } from "@/hooks/use-platform";
import { apiErrorMessage } from "@/lib/api-error";
import { formatShamsiDate, toPersianDigits } from "@/lib/format";
import {
  AuthImage,
  downloadWithAuth,
  photoUrl,
  sectionIcon,
  uploadPhoto,
  uploadImageBlob,
  valueText,
  PAYMENT_METHOD_LABELS,
  type LinkedExpense,
  statusStyle,
  type ClinicSection,
  type CustomRecord,
  type LinkedPayment,
  type LinkedService,
  type LinkedProduct,
  type LinkedAppointment,
  servicesOf,
  type SectionField,
} from "@/lib/custom-sections";

interface SectionOptions {
  services: { id: number; name: string; price: number; category: string | null }[];
  staff: { id: number; name: string; role: string | null }[];
  products: { id: number; name: string; unit: string | null; quantity: number; salePrice: number | null }[];
  inventory: boolean;
  canPay: boolean;
  canBook: boolean;
  canExpense?: boolean;
  canSms?: boolean;
}

export interface FieldCtx {
  options?: SectionOptions;
  data: Record<string, unknown>;
  section: ClinicSection;
  /** فرم آنلاین بیمار: آپلود و نمایش عکس بدون ورود */
  files?: {
    photo: (f: File) => Promise<string>;
    blob: (b: Blob) => Promise<string>;
    image: (name: string, className: string) => ReactNode;
  };
}

const fmt = (n: number) => toPersianDigits(Math.round(n).toLocaleString("en-US"));
const fmtNum = (n: number) => toPersianDigits(n.toLocaleString("en-US", { maximumFractionDigits: 2 }));

/** Total price of the chosen services and sold products (default amount of the payment). */
function servicePrice(section: ClinicSection, data: Record<string, unknown>): number {
  const services = section.fields
    .filter((x) => x.type === "service")
    .flatMap((x) => servicesOf(data[x.key]))
    .reduce((a, o) => a + Number(o.price ?? 0), 0);
  const sold = section.fields
    .filter((x) => x.type === "product" && x.sell)
    .flatMap((x) => (Array.isArray(data[x.key]) ? (data[x.key] as LinkedProduct[]) : []))
    .reduce((a, o) => a + o.qty * Number(o.price ?? 0), 0);
  return services + sold;
}

const tehranToday = () => new Date(Date.now() + 3.5 * 3600_000).toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

/** A choice from a list, for adding one more item (resets after each pick). */
function AddPicker({ placeholder, items, onPick }: { placeholder: string; items: { id: number; label: string; disabled?: boolean }[]; onPick: (id: number) => void }) {
  const [k, setK] = useState(0);
  return (
    <Select key={k} onValueChange={(v) => { onPick(Number(v)); setK((x) => x + 1); }}>
      <SelectTrigger className="border-dashed"><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>
        {items.map((x) => <SelectItem key={x.id} value={String(x.id)} disabled={x.disabled}>{x.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

const PAGE_SIZE = 12;
const MAX_PHOTOS = 6;

type Draft = { patientId: number | null; data: Record<string, unknown>; status?: string | null; assigneeId?: number | null };

function StatusChip({ section, status }: { section: ClinicSection; status?: string | null }) {
  const st = section.workflow?.statuses.find((x) => x.key === status) ?? section.workflow?.statuses[0];
  if (!st) return null;
  return <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] ${statusStyle(st.color).chip}`}>{st.label}</span>;
}

function useSectionOptions(section: ClinicSection | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["custom-options", section?.key],
    queryFn: () => customFetch<SectionOptions>(`/api/custom-sections/${section!.key}/options`),
    enabled: Boolean(section) && enabled,
    staleTime: 60_000,
  });
}

export function FieldInput({ field, value, onChange, ctx }: { field: SectionField; value: unknown; onChange: (v: unknown) => void; ctx: FieldCtx }) {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(0);
  switch (field.type) {
    case "info":
      return null;
    case "signature":
      return (
        <div className="space-y-2">
          {field.content && <div className="max-h-48 overflow-y-auto whitespace-pre-line rounded-xl border bg-muted/40 p-3 text-xs leading-6">{field.content}</div>}
          <SignaturePad
            value={typeof value === "string" ? value : null}
            onChange={(n) => onChange(n)}
            upload={ctx.files?.blob ?? uploadImageBlob}
            renderImage={(n) => (ctx.files ? ctx.files.image(n, "mx-auto h-28 object-contain") : <AuthImage name={n} className="mx-auto h-28 object-contain" />)}
          />
        </div>
      );
    case "formula": {
      const r = formulaValue(ctx.section.fields, field, ctx.data);
      return (
        <div className="flex h-10 items-center rounded-xl border bg-muted/40 px-3 text-sm font-bold">
          {r === null ? <span className="font-normal text-muted-foreground">—</span> : `${fmtNum(r)}${field.unit ? ` ${field.unit}` : ""}`}
        </div>
      );
    }
    case "table":
      return <TableInput field={field} value={value} onChange={onChange} />;
    case "bodymap":
      return <BodyMapInput field={field} value={value} onChange={onChange} />;
    case "textarea":
      return <Textarea rows={3} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
    case "number":
      return (
        <div className="flex items-center gap-2">
          <Input inputMode="decimal" dir="ltr" value={value === undefined || value === null ? "" : String(value)} onChange={(e) => onChange(e.target.value)} />
          {field.unit && <span className="shrink-0 text-xs text-muted-foreground">{field.unit}</span>}
        </div>
      );
    case "money":
      return <PriceInput value={Number(value) || 0} onChange={(n) => onChange(n || "")} />;
    case "phone":
      return <Input inputMode="tel" dir="ltr" value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
    case "date":
      return <PersianDatePicker value={String(value ?? "")} onChange={(v) => onChange(v)} />;
    case "select":
      return (
        <Select value={value ? String(value) : undefined} onValueChange={(v) => onChange(v)}>
          <SelectTrigger><SelectValue placeholder="انتخاب کنید" /></SelectTrigger>
          <SelectContent>
            {field.options.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
          </SelectContent>
        </Select>
      );
    case "multiselect": {
      const arr = Array.isArray(value) ? (value as string[]) : [];
      return (
        <div className="flex flex-wrap gap-1.5">
          {field.options.map((o) => {
            const on = arr.includes(o);
            return (
              <button
                key={o}
                type="button"
                onClick={() => onChange(on ? arr.filter((x) => x !== o) : [...arr, o])}
                className={`rounded-full border px-3 py-1 text-xs transition-colors ${on ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}
              >
                {o}
              </button>
            );
          })}
        </div>
      );
    }
    case "checkbox":
      return (
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={Boolean(value)} onCheckedChange={(on) => onChange(on)} />
          {value ? "بله" : "خیر"}
        </label>
      );
    case "service": if (field.multiple) {
      const arr = servicesOf(value);
      const list = ctx.options?.services ?? [];
      const set = (next: LinkedService[]) => onChange(next.length ? next : null);
      const total = arr.reduce((a, o) => a + Number(o.price ?? 0), 0);
      return (
        <div className="space-y-2">
          {arr.map((o, i) => (
            <div key={`${o.id}-${i}`} className="flex items-center gap-2 rounded-xl border bg-background p-2">
              <span className="min-w-0 flex-1 truncate text-sm">{o.name}</span>
              <div className="w-32 shrink-0"><PriceInput value={Number(o.price ?? 0)} onChange={(n) => set(arr.map((x, j) => (j === i ? { ...x, price: n } : x)))} /></div>
              <button type="button" onClick={() => set(arr.filter((_, j) => j !== i))} className="shrink-0 rounded-full p-1 text-muted-foreground hover:bg-muted" aria-label="حذف خدمت">
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}
          <AddPicker
            placeholder={ctx.options ? (list.length ? (arr.length ? "＋ خدمت دیگر" : "＋ افزودن خدمت") : "خدمتی تعریف نشده") : "در حال بارگذاری…"}
            items={list.map((x) => ({ id: x.id, label: `${x.name} — ${fmt(x.price)} تومان` }))}
            onPick={(id) => { const svc = list.find((x) => x.id === id); if (svc) set([...arr, { id: svc.id, name: svc.name, price: svc.price }]); }}
          />
          {arr.length > 1 && <p className="text-xs font-medium">جمع: {fmt(total)} تومان</p>}
        </div>
      );
    } else {
      const o = (value ?? null) as LinkedService | null;
      const list = ctx.options?.services ?? [];
      return (
        <div className="space-y-2">
          <Select
            value={o?.id ? String(o.id) : undefined}
            onValueChange={(v) => {
              const svc = list.find((x) => x.id === Number(v));
              if (svc) onChange({ id: svc.id, name: svc.name, price: svc.price });
            }}
          >
            <SelectTrigger><SelectValue placeholder={ctx.options ? (list.length ? "انتخاب خدمت" : "خدمتی تعریف نشده") : "در حال بارگذاری…"} /></SelectTrigger>
            <SelectContent>
              {list.map((x) => (
                <SelectItem key={x.id} value={String(x.id)}>{x.name} — {fmt(x.price)} تومان</SelectItem>
              ))}
              {o?.id && !list.some((x) => x.id === o.id) && <SelectItem value={String(o.id)}>{o.name}</SelectItem>}
            </SelectContent>
          </Select>
          {o?.id && (
            <div className="flex items-center gap-2 text-xs">
              <span className="shrink-0 text-muted-foreground">قیمت (تومان):</span>
              <PriceInput value={Number(o.price ?? 0)} onChange={(n) => onChange({ ...o, price: n })} />
            </div>
          )}
        </div>
      );
    }
    case "product": {
      const arr = Array.isArray(value) ? (value as LinkedProduct[]) : [];
      if (ctx.options && !ctx.options.inventory) {
        return <p className="text-xs text-muted-foreground">انبار در اشتراک فعلی مطب فعال نیست.</p>;
      }
      const list = ctx.options?.products ?? [];
      const set = (next: LinkedProduct[]) => onChange(next.length ? next : null);
      return (
        <div className="space-y-2">
          {arr.map((o, i) => {
            const stock = list.find((x) => x.id === o.id);
            return (
              <div key={o.id} className="flex items-center gap-2 rounded-xl border bg-background p-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm">{o.name}</div>
                  {stock && <div className="text-[11px] text-muted-foreground">موجودی: {fmt(stock.quantity)} {stock.unit ?? ""}</div>}
                  {field.sell && (
                    <div className="mt-1 flex items-center gap-1 text-[11px]">
                      <span className="shrink-0 text-muted-foreground">قیمت واحد:</span>
                      <PriceInput value={Number(o.price ?? 0)} onChange={(n) => set(arr.map((x, j) => (j === i ? { ...x, price: n } : x)))} />
                    </div>
                  )}
                  {field.sell && o.qty > 1 && <div className="text-[11px] text-muted-foreground">جمع: {fmt(o.qty * Number(o.price ?? 0))} تومان</div>}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button type="button" size="icon" variant="outline" className="h-8 w-8" onClick={() => set(arr.map((x, j) => (j === i ? { ...x, qty: x.qty + 1 } : x)))}><Plus className="h-3.5 w-3.5" /></Button>
                  <Input inputMode="numeric" dir="ltr" className="h-8 w-14 text-center" value={String(o.qty)}
                    onChange={(e) => { const n = Number(e.target.value.replace(/[^0-9۰-۹]/g, "").replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))); set(arr.map((x, j) => (j === i ? { ...x, qty: n || 1 } : x))); }} />
                  <Button type="button" size="icon" variant="outline" className="h-8 w-8" onClick={() => set(arr.map((x, j) => (j === i ? { ...x, qty: Math.max(1, x.qty - 1) } : x)))}><Minus className="h-3.5 w-3.5" /></Button>
                </div>
                <button type="button" onClick={() => set(arr.filter((_, j) => j !== i))} className="shrink-0 rounded-full p-1 text-muted-foreground hover:bg-muted" aria-label="حذف کالا">
                  <X className="h-4 w-4" />
                </button>
              </div>
            );
          })}
          <AddPicker
            placeholder={ctx.options ? (list.length ? "＋ افزودن کالا از انبار" : "کالایی در انبار نیست") : "در حال بارگذاری…"}
            items={list.map((x) => ({ id: x.id, label: `${x.name} (موجودی ${fmt(x.quantity)}${x.unit ? ` ${x.unit}` : ""})`, disabled: x.quantity < 1 || arr.some((a) => a.id === x.id) }))}
            onPick={(id) => { const it = list.find((x) => x.id === id); if (it) set([...arr, { id: it.id, name: it.name, unit: it.unit, qty: 1, ...(field.sell ? { price: it.salePrice ?? 0 } : {}) }]); }}
          />
          {field.sell && arr.length > 0 && (
            <div className="text-left text-xs font-bold">جمع فروش: {fmt(arr.reduce((a, o) => a + o.qty * Number(o.price ?? 0), 0))} تومان</div>
          )}
        </div>
      );
    }
    case "expense": {
      const o = (value ?? null) as LinkedExpense | null;
      if (ctx.options && !ctx.options.canExpense && !o?.expenseId) {
        return <p className="text-xs text-muted-foreground">برای ثبت هزینه در حسابداری، دسترسی «حسابداری» لازم است.</p>;
      }
      const cats = field.options.length ? field.options : [];
      const category = o?.category ?? cats[0] ?? field.label;
      return (
        <div className="space-y-2 rounded-xl border p-2">
          <div className="flex items-center gap-2 text-xs">
            <span className="shrink-0 text-muted-foreground">مبلغ:</span>
            <PriceInput value={Number(o?.amount ?? 0)} onChange={(n) => onChange(n > 0 ? { ...(o ?? {}), amount: n, category } : null)} />
          </div>
          {cats.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {cats.map((c) => (
                <button key={c} type="button" onClick={() => onChange({ ...(o ?? { amount: 0 }), category: c })}
                  className={`rounded-full border px-3 py-1 text-xs ${category === c ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}>
                  {c}
                </button>
              ))}
            </div>
          )}
          <p className="text-[11px] text-muted-foreground">{o?.expenseId ? "✓ در هزینه‌های حسابداری ثبت شده؛ با ویرایش همین‌جا به‌روز می‌شود." : "با ذخیره، در هزینه‌های حسابداری ثبت می‌شود."}</p>
        </div>
      );
    }
    case "appointment": {
      const o = (value ?? null) as LinkedAppointment | null;
      if (o?.appointmentId) {
        return (
          <div className="rounded-xl border border-sky-300 bg-sky-50 p-2 text-sm text-sky-900">
            ✓ نوبت ثبت شد: {formatShamsiDate(o.date)} ساعت {toPersianDigits(o.time)}{o.serviceName ? ` — ${o.serviceName}` : ""}{o.staffName ? ` — ${o.staffName}` : ""}
            <div className="text-[11px] opacity-80">برای جابه‌جایی یا لغو، از صفحهٔ «نوبت‌ها» اقدام کنید.</div>
          </div>
        );
      }
      if (ctx.options && !ctx.options.canBook) {
        return <p className="text-xs text-muted-foreground">برای ثبت نوبت، دسترسی «نوبت‌ها» لازم است.</p>;
      }
      const chosen = ctx.section.fields.filter((x) => x.type === "service").flatMap((x) => servicesOf(ctx.data[x.key]));
      const staffChosen = ctx.section.fields.filter((x) => x.type === "staff").map((x) => ctx.data[x.key] as { id: number } | undefined).find(Boolean);
      const today = tehranToday();
      return (
        <div className="space-y-2 rounded-xl border p-2">
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={Boolean(o?.record)} onCheckedChange={(on) => onChange(on ? { record: true, date: addDays(today, 14), time: "10:00", serviceId: null, staffId: null } : null)} />
            ثبت نوبت بعدی در «نوبت‌ها»
          </label>
          {o?.record && (
            <>
              <div className="flex flex-wrap gap-1.5">
                {[["۱ هفته بعد", 7], ["۲ هفته بعد", 14], ["۱ ماه بعد", 30], ["۳ ماه بعد", 90]].map(([label, n]) => {
                  const d = addDays(today, n as number);
                  return (
                    <button key={label} type="button" onClick={() => onChange({ ...o, date: d })}
                      className={`rounded-full border px-3 py-1 text-xs ${o.date === d ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}>
                      {label}
                    </button>
                  );
                })}
              </div>
              <div className="grid grid-cols-[1fr_auto] gap-2">
                <PersianDatePicker value={o.date} onChange={(v) => onChange({ ...o, date: v })} />
                <Input type="time" dir="ltr" className="w-28" value={o.time} onChange={(e) => onChange({ ...o, time: e.target.value })} />
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <Select value={o.serviceId ? String(o.serviceId) : "same"} onValueChange={(v) => onChange({ ...o, serviceId: v === "same" ? null : Number(v) })}>
                  <SelectTrigger className="text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="same">{chosen[0]?.name ? `خدمت: ${chosen[0].name}` : "خدمت: همان خدمت رکورد"}</SelectItem>
                    {(ctx.options?.services ?? []).map((x) => <SelectItem key={x.id} value={String(x.id)}>{x.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={o.staffId ? String(o.staffId) : "same"} onValueChange={(v) => onChange({ ...o, staffId: v === "same" ? null : Number(v) })}>
                  <SelectTrigger className="text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="same">{staffChosen ? "پزشک: همان انجام‌دهنده" : "پزشک: تعیین نشده"}</SelectItem>
                    {(ctx.options?.staff ?? []).map((x) => <SelectItem key={x.id} value={String(x.id)}>{x.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              {!o.serviceId && chosen.length === 0 && <p className="text-[11px] text-amber-700">اول خدمت را انتخاب کنید یا خدمت نوبت را مشخص کنید.</p>}
            </>
          )}
        </div>
      );
    }
    case "staff": {
      const o = (value ?? null) as { id: number; name?: string } | null;
      const list = ctx.options?.staff ?? [];
      return (
        <Select value={o?.id ? String(o.id) : undefined} onValueChange={(v) => { const st = list.find((x) => x.id === Number(v)); if (st) onChange({ id: st.id, name: st.name }); }}>
          <SelectTrigger><SelectValue placeholder={list.length || !ctx.options ? "انتخاب کنید" : "کارمندی تعریف نشده"} /></SelectTrigger>
          <SelectContent>
            {list.map((x) => <SelectItem key={x.id} value={String(x.id)}>{x.name}{x.role ? ` (${x.role})` : ""}</SelectItem>)}
            {o?.id && !list.some((x) => x.id === o.id) && <SelectItem value={String(o.id)}>{o.name}</SelectItem>}
          </SelectContent>
        </Select>
      );
    }
    case "payment": {
      const o = (value ?? null) as LinkedPayment | null;
      if (o?.paymentId) {
        return (
          <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-2 text-sm text-emerald-900">
            ✓ در صندوق ثبت شده: {fmt(o.amount)} تومان، {PAYMENT_METHOD_LABELS[o.method] ?? o.method}
            <div className="text-[11px] opacity-80">برای ویرایش یا حذف این پرداخت، از صفحهٔ «صندوق» اقدام کنید.</div>
          </div>
        );
      }
      if (ctx.options && !ctx.options.canPay) {
        return <p className="text-xs text-muted-foreground">برای ثبت پرداخت در صندوق، دسترسی «صندوق» لازم است.</p>;
      }
      const price = servicePrice(ctx.section, ctx.data);
      return (
        <div className="space-y-2 rounded-xl border p-2">
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={Boolean(o?.record)} onCheckedChange={(on) => onChange(on ? { record: true, amount: price, method: "cash" } : null)} />
            همین الان در صندوق ثبت شود
          </label>
          {o?.record && (
            <>
              <div className="flex items-center gap-2 text-xs">
                <span className="shrink-0 text-muted-foreground">مبلغ دریافتی:</span>
                <PriceInput value={o.amount} onChange={(n) => onChange({ ...o, amount: n })} />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(PAYMENT_METHOD_LABELS).map(([k, label]) => (
                  <button key={k} type="button" onClick={() => onChange({ ...o, method: k })}
                    className={`rounded-full border px-3 py-1 text-xs ${o.method === k ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}>
                    {label}
                  </button>
                ))}
              </div>
              {price > 0 && o.amount < price && (
                <p className="text-[11px] text-amber-700">مانده ({fmt(price - o.amount)} تومان) به‌عنوان بدهی مراجع در صندوق می‌ماند.</p>
              )}
              {price === 0 && <p className="text-[11px] text-muted-foreground">اول خدمت یا محصول را انتخاب کنید.</p>}
            </>
          )}
        </div>
      );
    }
    case "photo": {
      const arr = Array.isArray(value) ? (value as string[]) : [];
      const add = async (files: FileList | null) => {
        if (!files?.length) return;
        const list = Array.from(files).slice(0, MAX_PHOTOS - arr.length);
        setUploading(list.length);
        const names: string[] = [];
        for (const f of list) {
          try {
            names.push(await (ctx.files?.photo ?? uploadPhoto)(f));
          } catch (err) {
            toast({ title: "عکس آپلود نشد", description: err instanceof Error ? err.message : undefined, variant: "destructive" });
          }
          setUploading((n) => n - 1);
        }
        onChange([...arr, ...names]);
        if (fileRef.current) fileRef.current.value = "";
      };
      return (
        <div className="flex flex-wrap gap-2">
          {arr.map((n) => (
            <div key={n} className="relative">
              {ctx.files ? ctx.files.image(n, "h-20 w-20 rounded-xl border object-cover") : <AuthImage name={n} className="h-20 w-20 rounded-xl border object-cover" />}
              <button
                type="button"
                onClick={() => onChange(arr.filter((x) => x !== n))}
                className="absolute -left-1.5 -top-1.5 rounded-full bg-destructive p-1 text-white shadow"
                aria-label="حذف عکس"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
          {Array.from({ length: uploading }).map((_, i) => (
            <div key={`u${i}`} className="grid h-20 w-20 place-items-center rounded-xl border bg-muted"><Spinner className="size-5" /></div>
          ))}
          {arr.length + uploading < MAX_PHOTOS && (
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="grid h-20 w-20 place-items-center rounded-xl border-2 border-dashed text-muted-foreground hover:bg-muted"
            >
              <span className="flex flex-col items-center gap-1 text-[11px]"><Camera className="h-5 w-5" />افزودن</span>
            </button>
          )}
          <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => void add(e.target.files)} />
        </div>
      );
    }
    default:
      return <Input value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
  }
}

export function RecordFormDialog({
  section,
  record,
  open,
  presetPatientId,
  onClose,
  onSaved,
}: {
  section: ClinicSection;
  record: CustomRecord | null;
  open: boolean;
  presetPatientId?: number | null;
  onClose: () => void;
  onSaved?: (r: CustomRecord) => void;
}) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Draft>({ patientId: null, data: {} });
  const [busy, setBusy] = useState(false);
  const needsOptions = Boolean(section.workflow?.assign) || section.fields.some((f) => ["service", "staff", "payment", "product", "appointment", "expense"].includes(f.type));
  const options = useSectionOptions(section, open && needsOptions);
  // با عوض شدن خدمت/قیمت، مبلغ پرداختی که هنوز با قیمت قبلی برابر بود هم به‌روز می‌شود
  const setValue = (f: SectionField, v: unknown) =>
    setDraft((d) => {
      const data = { ...d.data, [f.key]: v };
      if (f.type === "service") {
        const payField = section.fields.find((x) => x.type === "payment");
        const pay = payField ? (d.data[payField.key] as LinkedPayment | null) : null;
        if (payField && pay?.record && !pay.paymentId && pay.amount === servicePrice(section, d.data)) {
          data[payField.key] = { ...pay, amount: servicePrice(section, data) };
        }
      }
      return { ...d, data };
    });
  useEffect(() => {
    if (!open) return;
    if (record) {
      setDraft({ patientId: record.patientId, data: { ...record.data }, status: record.status ?? null, assigneeId: record.assigneeId ?? null });
      return;
    }
    // ثبت جدید: تاریخ‌های اجباری (مثل «تاریخ معاینه») از قبل امروز هستند
    const today = new Date(Date.now() + 3.5 * 3600_000).toISOString().slice(0, 10);
    const data: Record<string, unknown> = {};
    for (const f of section.fields) if (f.type === "date" && f.required) data[f.key] = today;
    setDraft({ patientId: presetPatientId ?? null, data, status: section.workflow?.statuses[0]?.key ?? null, assigneeId: null });
  }, [open, record, presetPatientId, section]);

  async function save() {
    setBusy(true);
    try {
      const url = `/api/custom-sections/${section.key}/records${record ? `/${record.id}` : ""}`;
      const shown = visibleFields(section.fields, draft.data);
      const body = { ...draft, data: Object.fromEntries(shown.filter((f) => draft.data[f.key] !== undefined).map((f) => [f.key, draft.data[f.key]])) };
      const saved = await customFetch<CustomRecord>(url, { method: record ? "PUT" : "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
      await qc.invalidateQueries({ queryKey: ["custom-records"] });
      void qc.invalidateQueries({ queryKey: ["custom-stats"] });
      void qc.invalidateQueries({ queryKey: ["custom-dashboard"] });
      const madeNow = (type: string, id: "paymentId" | "appointmentId") => {
        const f = section.fields.find((x) => x.type === type);
        const get = (d?: Record<string, unknown>) => (d?.[f?.key ?? ""] as Record<string, unknown> | undefined)?.[id];
        return Boolean(f && get(saved.data) && !get(record?.data));
      };
      const paidNow = madeNow("payment", "paymentId");
      const bookedNow = madeNow("appointment", "appointmentId");
      const usesStock = section.fields.some((x) => x.type === "product");
      if (paidNow || bookedNow || usesStock) void qc.invalidateQueries();
      const notes = [paidNow && "پرداخت در صندوق ثبت شد", bookedNow && "نوبت بعدی در «نوبت‌ها» ثبت شد"].filter(Boolean).join("؛ ");
      toast({ title: record ? "ویرایش شد" : "ثبت شد", description: notes || undefined });
      onSaved?.(saved);
      onClose();
    } catch (err) {
      toast({ title: "ذخیره نشد", description: apiErrorMessage(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[92vh] max-w-lg flex-col gap-3 overflow-hidden p-4 sm:p-6" dir="rtl">
        <DialogHeader>
          <DialogTitle>{record ? "ویرایش" : "ثبت جدید"} — {section.name}</DialogTitle>
        </DialogHeader>
        <div className="-mx-1 min-h-0 flex-1 space-y-3 overflow-y-auto px-1">
          {section.patientLink !== "none" && (
            <div className="space-y-1">
              <Label>بیمار{section.patientLink === "required" && <span className="text-destructive"> *</span>}</Label>
              <PatientSearchSelect
                value={draft.patientId}
                onChange={(id) => setDraft((d) => ({ ...d, patientId: id ?? null }))}
                allowClear={section.patientLink === "optional"}
                disabled={Boolean(presetPatientId) && !record}
              />
            </div>
          )}
          {section.workflow && (
            <div className="grid grid-cols-2 gap-2 rounded-xl bg-muted/40 p-2">
              <div className="space-y-1">
                <Label className="text-xs">وضعیت</Label>
                <Select value={draft.status ?? section.workflow.statuses[0].key} onValueChange={(v) => setDraft((d) => ({ ...d, status: v }))}>
                  <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>{section.workflow.statuses.map((st) => <SelectItem key={st.key} value={st.key}>{st.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              {section.workflow.assign && (
                <div className="space-y-1">
                  <Label className="text-xs">مسئول</Label>
                  <Select value={draft.assigneeId ? String(draft.assigneeId) : "none"} onValueChange={(v) => setDraft((d) => ({ ...d, assigneeId: v === "none" ? null : Number(v) }))}>
                    <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">بدون مسئول</SelectItem>
                      {(options.data?.staff ?? []).map((x) => <SelectItem key={x.id} value={String(x.id)}>{x.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          )}
          {visibleFields(section.fields, draft.data).map((f) => f.type === "info" ? (
            <div key={f.key} className="rounded-xl border-r-4 border-primary bg-primary/5 p-3">
              <div className="text-sm font-bold">{f.label}</div>
              <p className="mt-1 whitespace-pre-line text-xs leading-6 text-muted-foreground">{f.content}</p>
            </div>
          ) : (
            <div key={f.key} className="space-y-1">
              <Label>
                {f.label}
                {f.required && <span className="text-destructive"> *</span>}
              </Label>
              <FieldInput field={f} value={draft.data[f.key]} onChange={(v) => setValue(f, v)} ctx={{ options: options.data, data: draft.data, section }} />
              {f.help && <p className="text-[11px] text-muted-foreground">{f.help}</p>}
            </div>
          ))}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={onClose}>انصراف</Button>
          <Button onClick={save} disabled={busy}>{busy ? <Spinner className="size-4" /> : "ذخیره"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PhotoViewer({ name, onClose }: { name: string | null; onClose: () => void }) {
  return (
    <Dialog open={Boolean(name)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl p-2" dir="rtl">
        <DialogHeader className="sr-only"><DialogTitle>عکس</DialogTitle></DialogHeader>
        {name && <AuthImage name={name} className="max-h-[80vh] w-full rounded-lg object-contain" />}
      </DialogContent>
    </Dialog>
  );
}

async function printRecord(section: ClinicSection, record: CustomRecord, clinicName: string) {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const rows: string[] = [];
  if (record.patient) rows.push(`<tr><th>بیمار</th><td>${esc(record.patient.name)} — پرونده ${esc(toPersianDigits(record.patient.fileNumber))}</td></tr>`);
  const photos: string[] = [];
  const blocks: string[] = [];
  const shownKeys = new Set(visibleFields(section.fields, record.data).map((f) => f.key));
  const isShown = (f: SectionField) => shownKeys.has(f.key);
  for (const f of section.fields) {
    const v = record.data[f.key];
    if (f.type === "photo") {
      for (const n of Array.isArray(v) ? (v as string[]) : []) {
        try {
          photos.push(`<figure><img src="${await photoUrl(n)}"/><figcaption>${esc(f.label)}</figcaption></figure>`);
        } catch { /* عکس پیدا نشد */ }
      }
      continue;
    }
    if (f.type === "info") {
      if (isShown(f)) blocks.push(`<div class="info"><b>${esc(f.label)}</b><p>${esc(f.content ?? "").replace(/\n/g, "<br/>")}</p></div>`);
      continue;
    }
    if (f.type === "signature") {
      if (typeof v !== "string") continue;
      let img = "";
      try { img = `<img class="sig" src="${await photoUrl(v)}"/>`; } catch { /* عکس پیدا نشد */ }
      blocks.push(`<div class="info">${f.content ? `<p>${esc(f.content).replace(/\n/g, "<br/>")}</p>` : ""}<div class="sigbox"><span>${esc(f.label)}</span>${img}</div></div>`);
      continue;
    }
    if (f.type === "table") {
      const html = tableHtml(f, v, esc);
      if (html) blocks.push(`<div class="blk"><b>${esc(f.label)}</b>${html}</div>`);
      continue;
    }
    if (f.type === "bodymap") {
      const marks = Array.isArray(v) ? (v as { x: number; y: number; note: string }[]) : [];
      if (marks.length) {
        blocks.push(`<div class="blk"><b>${esc(f.label)}</b><div class="map">${bodyMapSvg(f.map ?? "face", marks)}<ol>${marks.map((m) => `<li>${esc(m.note || "—")}</li>`).join("")}</ol></div></div>`);
      }
      continue;
    }
    const t = valueText(f, v);
    if (t) rows.push(`<tr><th>${esc(f.label)}</th><td>${esc(t).replace(/\n/g, "<br/>")}</td></tr>`);
  }
  const w = window.open("", "_blank");
  if (!w) return;
  w.document.write(`<!doctype html><html dir="rtl" lang="fa"><head><meta charset="utf-8"/><title>${esc(section.name)}</title>
  <style>body{font-family:Vazirmatn,Tahoma,sans-serif;padding:24px;color:#111}h1{font-size:18px;margin:0}h2{font-size:14px;color:#666;margin:4px 0 16px}
  table{width:100%;border-collapse:collapse;font-size:13px}th,td{border:1px solid #ddd;padding:6px 8px;text-align:right;vertical-align:top}th{background:#f6f6f6;width:30%}
  .ph{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}figure{margin:0;width:31%}img{width:100%;border-radius:6px}figcaption{font-size:11px;color:#666}
  footer{margin-top:16px;font-size:11px;color:#888}
  .info,.blk{margin-top:12px;font-size:12px;line-height:1.9}.info p{margin:4px 0;color:#333}.sigbox{display:flex;align-items:center;gap:12px;margin-top:8px}
  .sig{height:90px;border-bottom:1px solid #999}table.t{margin-top:4px}table.t th{width:auto}.map{display:flex;gap:16px;align-items:flex-start}.map ol{font-size:12px}</style></head><body>
  <h1>${esc(clinicName)}</h1><h2>${esc(section.name)}</h2><table>${rows.join("")}</table>${blocks.join("")}<div class="ph">${photos.join("")}</div>
  <footer>ثبت: ${esc(formatShamsiDate(record.createdAt, true))}${record.createdBy ? ` — ${esc(record.createdBy)}` : ""}</footer>
  <script>window.onload=()=>setTimeout(()=>window.print(),300)</script></body></html>`);
  w.document.close();
}

const PUBLIC_TYPES = new Set(["text", "textarea", "number", "date", "select", "multiselect", "checkbox", "photo", "phone", "signature", "table", "bodymap"]);

/** One-time link to this section's form for a patient to fill in at home (sent by SMS or copied). */
function FormLinkDialog({ section, open, onClose }: { section: ClinicSection; open: boolean; onClose: () => void }) {
  const { toast } = useToast();
  const [patientId, setPatientId] = useState<number | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setUrl(null); setPatientId(null); } }, [open]);
  const make = async (sms: boolean) => {
    if (!patientId) return;
    setBusy(true);
    try {
      const r = await customFetch<{ url: string; sms: { ok: boolean; error?: string } | null }>(`/api/custom-sections/${section.key}/form-links`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ patientId, sms, origin: window.location.origin.startsWith("http") ? window.location.origin : undefined }),
      });
      setUrl(r.url);
      if (sms) {
        if (r.sms?.ok) toast({ title: "لینک فرم پیامک شد" });
        else toast({ title: "لینک ساخته شد ولی پیامک نرفت", description: r.sms?.error, variant: "destructive" });
      }
    } catch (err) {
      toast({ title: "ساخته نشد", description: apiErrorMessage(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };
  const fields = section.fields.filter((f) => PUBLIC_TYPES.has(f.type));
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>فرم آنلاین «{section.name}»</DialogTitle></DialogHeader>
        <p className="text-xs leading-6 text-muted-foreground">
          بیمار با این لینک، بدون ورود، فرم را روی گوشی خودش پر می‌کند و رکورد در پرونده‌اش ثبت می‌شود. لینک یک بار مصرف است و ۷ روز اعتبار دارد.
          {fields.length < section.fields.filter((f) => f.type !== "info").length && " فیلدهای قیمت، خدمت، کارمند، انبار، پرداخت و نوبت به بیمار نشان داده نمی‌شوند."}
        </p>
        <PatientSearchSelect value={patientId} onChange={(id) => { setPatientId(id ?? null); setUrl(null); }} />
        {url ? (
          <div className="space-y-2 rounded-xl border bg-muted/40 p-2">
            <div dir="ltr" className="break-all text-left text-xs">{url}</div>
            <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard?.writeText(url); toast({ title: "لینک کپی شد" }); }}>
              <Copy className="h-4 w-4" /> کپی لینک
            </Button>
          </div>
        ) : null}
        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={!patientId || busy} onClick={() => void make(false)}><Link2 className="h-4 w-4" /> فقط ساخت لینک</Button>
          <Button disabled={!patientId || busy} onClick={() => void make(true)}><MessageSquare className="h-4 w-4" /> پیامک به بیمار</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RecordSmsDialog({ section, record, open, onClose }: { section: ClinicSection; record: CustomRecord; open: boolean; onClose: () => void }) {
  const { toast } = useToast();
  const templates = section.smsTemplates ?? [];
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setText(templates[0]?.text ?? "{نام} عزیز، "); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const vars = ["نام", "مطب", ...section.fields.filter((f) => !["photo", "signature", "info", "table", "bodymap"].includes(f.type)).map((f) => f.label)];
  const send = async () => {
    setBusy(true);
    try {
      const r = await customFetch<{ text: string }>(`/api/custom-sections/${section.key}/records/${record.id}/sms`, {
        method: "POST", body: JSON.stringify({ text }), headers: { "Content-Type": "application/json" },
      });
      toast({ title: "پیامک فرستاده شد", description: r.text });
      onClose();
    } catch (err) {
      toast({ title: "فرستاده نشد", description: apiErrorMessage(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>پیامک به {record.patient?.name ?? "بیمار"}</DialogTitle></DialogHeader>
        {templates.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {templates.map((t) => (
              <button key={t.title} type="button" onClick={() => setText(t.text)}
                className={`rounded-full border px-3 py-1 text-xs ${text === t.text ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}>
                {t.title}
              </button>
            ))}
          </div>
        )}
        <Textarea rows={5} value={text} maxLength={500} onChange={(e) => setText(e.target.value)} />
        <div className="flex flex-wrap gap-1">
          {vars.map((v) => (
            <button key={v} type="button" onClick={() => setText((t) => `${t}{${v}}`)} className="rounded-md bg-muted px-2 py-0.5 text-[11px] hover:bg-muted/70">{`{${v}}`}</button>
          ))}
        </div>
        <p className="text-[11px] text-muted-foreground">متغیرها هنگام ارسال با مقدار همین رکورد پر می‌شوند. {record.patient?.phone ? `گیرنده: ${toPersianDigits(record.patient.phone)}` : ""}</p>
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={onClose}>انصراف</Button>
          <Button disabled={busy || !text.trim()} onClick={() => void send()}><MessageSquare className="h-4 w-4" /> ارسال</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function RecordViewDialog({
  section,
  record,
  onClose,
  onEdit,
  onDelete,
}: {
  section: ClinicSection;
  record: CustomRecord | null;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const clinicName = useClinicName();
  const [photo, setPhoto] = useState<string | null>(null);
  const [smsOpen, setSmsOpen] = useState(false);
  const opts = useSectionOptions(section, Boolean(record));
  if (!record) return null;
  const assignee = opts.data?.staff.find((x) => x.id === record.assigneeId)?.name;
  return (
    <>
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="flex max-h-[92vh] max-w-lg flex-col gap-3 overflow-hidden p-4 sm:p-6" dir="rtl">
          <DialogHeader>
            <DialogTitle>{section.name}</DialogTitle>
          </DialogHeader>
          <div className="-mx-1 min-h-0 flex-1 space-y-2 overflow-y-auto px-1 text-sm">
            {record.patient && (
              <div className="flex items-center justify-between rounded-xl bg-muted/50 px-3 py-2">
                <span className="text-muted-foreground">بیمار</span>
                <Link href={`/patients/${record.patient.id}`} className="font-bold text-primary hover:underline">{record.patient.name}</Link>
              </div>
            )}
            {section.workflow && (
              <div className="flex items-center gap-2 py-1">
                <StatusChip section={section} status={record.status} />
                {section.workflow.assign && <span className="text-xs text-muted-foreground">مسئول: {assignee ?? "—"}</span>}
              </div>
            )}
            {visibleFields(section.fields, record.data).map((f) => {
              const v = record.data[f.key];
              if (f.type === "info") return null;
              if (f.type === "signature") {
                if (typeof v !== "string") return null;
                return (
                  <div key={f.key} className="space-y-1">
                    <div className="text-xs text-muted-foreground">{f.label}</div>
                    <div className="rounded-xl border bg-white p-1"><AuthImage name={v} className="mx-auto h-24 object-contain" /></div>
                  </div>
                );
              }
              if (f.type === "table" || f.type === "bodymap") {
                if (!Array.isArray(v) || !v.length) return null;
                return (
                  <div key={f.key} className="space-y-1">
                    <div className="text-xs text-muted-foreground">{f.label}</div>
                    {f.type === "table" ? <TableView field={f} value={v} /> : <BodyMapView field={f} value={v} />}
                  </div>
                );
              }
              if (f.type === "photo") {
                const arr = Array.isArray(v) ? (v as string[]) : [];
                if (!arr.length) return null;
                return (
                  <div key={f.key} className="space-y-1">
                    <div className="text-xs text-muted-foreground">{f.label}</div>
                    <div className="flex flex-wrap gap-2">
                      {arr.map((n) => (
                        <AuthImage key={n} name={n} className="h-24 w-24 cursor-zoom-in rounded-xl border object-cover" onClick={() => setPhoto(n)} />
                      ))}
                    </div>
                  </div>
                );
              }
              const t = valueText(f, v);
              if (!t) return null;
              return (
                <div key={f.key} className="flex gap-3 border-b py-1.5 last:border-0">
                  <span className="w-1/3 shrink-0 text-muted-foreground">{f.label}</span>
                  <span className="whitespace-pre-line font-medium">{t}</span>
                </div>
              );
            })}
            <p className="pt-1 text-[11px] text-muted-foreground">
              ثبت: {formatShamsiDate(record.createdAt, true)}{record.createdBy ? ` — ${record.createdBy}` : ""}
            </p>
          </div>
          <DialogFooter className="flex-row flex-wrap gap-2 sm:justify-between">
            <Button variant="ghost" size="sm" className="text-destructive" onClick={onDelete}><Trash2 className="h-4 w-4" /> حذف</Button>
            <div className="flex gap-2">
              {record.patientId && opts.data?.canSms !== false && (
                <Button variant="outline" size="sm" onClick={() => setSmsOpen(true)}><MessageSquare className="h-4 w-4" /> پیامک</Button>
              )}
              <Button variant="outline" size="sm" onClick={() => void printRecord(section, record, clinicName)}><Printer className="h-4 w-4" /> چاپ</Button>
              <Button size="sm" onClick={onEdit}><Pencil className="h-4 w-4" /> ویرایش</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <PhotoViewer name={photo} onClose={() => setPhoto(null)} />
      <RecordSmsDialog section={section} record={record} open={smsOpen} onClose={() => setSmsOpen(false)} />
    </>
  );
}

/** View / edit / delete flow shared by the section page and the patient file. */
export function useRecordActions(section: ClinicSection | undefined) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [viewing, setViewing] = useState<CustomRecord | null>(null);
  const [editing, setEditing] = useState<CustomRecord | null | "new">(null);
  const [deleting, setDeleting] = useState<CustomRecord | null>(null);
  const dialogs: ReactNode = section ? (
    <>
      <RecordViewDialog
        section={section}
        record={viewing}
        onClose={() => setViewing(null)}
        onEdit={() => { setEditing(viewing); setViewing(null); }}
        onDelete={() => { setDeleting(viewing); setViewing(null); }}
      />
      <ConfirmDeleteDialog
        open={Boolean(deleting)}
        title="حذف رکورد"
        description="این رکورد و عکس‌هایش حذف می‌شوند و مواد مصرفی‌اش به انبار برمی‌گردد. پرداخت و نوبتی که از این رکورد ثبت شده باقی می‌مانند."
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          const r = deleting;
          setDeleting(null);
          if (!r) return;
          try {
            await customFetch(`/api/custom-sections/${section.key}/records/${r.id}`, { method: "DELETE" });
            await qc.invalidateQueries({ queryKey: ["custom-records"] });
            toast({ title: "حذف شد" });
          } catch (err) {
            toast({ title: "حذف نشد", description: apiErrorMessage(err), variant: "destructive" });
          }
        }}
      />
    </>
  ) : null;
  return { viewing, setViewing, editing, setEditing, dialogs };
}

function CellValue({ field, value }: { field: SectionField; value: unknown }) {
  if (field.type === "photo") {
    const arr = Array.isArray(value) ? (value as string[]) : [];
    if (!arr.length) return <span className="text-muted-foreground">—</span>;
    return (
      <div className="flex -space-x-2 space-x-reverse">
        {arr.slice(0, 3).map((n) => <AuthImage key={n} name={n} className="h-8 w-8 rounded-lg border-2 border-background object-cover" />)}
      </div>
    );
  }
  if (field.type === "checkbox") return <Badge variant={value ? "default" : "secondary"}>{value ? "بله" : "خیر"}</Badge>;
  const t = valueText(field, value);
  return t ? <span className="line-clamp-2">{t}</span> : <span className="text-muted-foreground">—</span>;
}

/** A section locked by the plan is shown as it is, under the lock. */
export default function CustomSectionPage() {
  const { key } = useParams<{ key: string }>();
  const sections = useCustomSections();
  const section = sections.data?.find((s) => s.key === key);
  if (section?.locked && section.allowed) {
    return (
      <LockedPreview key={key} feature={`cs:${key}`} label={section.name}>
        <CustomSectionBody />
      </LockedPreview>
    );
  }
  return <CustomSectionBody key={key} />;
}

function CustomSectionBody() {
  const { key } = useParams<{ key: string }>();
  const sections = useCustomSections();
  const section = sections.data?.find((s) => s.key === key);
  const { toast } = useToast();
  const { user } = useAuth();
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [view, setView] = useState<"list" | "board" | "report">("list");
  const [formLinkOpen, setFormLinkOpen] = useState(false);
  // لینک فرم آنلاین سایت عمومی لازم دارد؛ در نسخهٔ آفلاین نیست
  const online = useIsOnline();
  const [statusFilter, setStatusFilter] = useState("");
  const actions = useRecordActions(section);
  const opts = useSectionOptions(section, Boolean(section?.workflow?.assign && section.allowed));
  useEffect(() => {
    const t = setTimeout(() => { setSearch(q.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => { setQ(""); setSearch(""); setPage(1); setStatusFilter(""); setView("list"); }, [key]);

  const records = useQuery({
    queryKey: ["custom-records", key, search, page, statusFilter],
    queryFn: () =>
      customFetch<{ data: CustomRecord[]; total: number }>(
        `/api/custom-sections/${key}/records?page=${page}&pageSize=${PAGE_SIZE}${search ? `&q=${encodeURIComponent(search)}` : ""}${statusFilter ? `&status=${statusFilter}` : ""}`,
      ),
    enabled: Boolean(section && section.allowed && view === "list"),
  });

  if (sections.isLoading) return <Spinner className="mx-auto mt-16 size-8" />;
  if (!section || !section.allowed) {
    return <div className="mt-16 text-center text-muted-foreground">این بخش پیدا نشد یا به آن دسترسی ندارید.</div>;
  }
  const Icon = sectionIcon(section.icon);
  const listFields = section.fields.filter((f) => f.showInList).slice(0, 5);
  const total = records.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const rows = records.data?.data ?? [];

  return (
    <div className="space-y-4">
      <PageHeader
        title={section.name}
        icon={<Icon />}
        description={section.description || `${toPersianDigits(total)} مورد ثبت شده`}
        actions={
          <>
            <Button
              variant="outline"
              onClick={() =>
                downloadWithAuth(`/api/custom-sections/${section.key}/export${search ? `?q=${encodeURIComponent(search)}` : ""}`, `${section.name}.csv`).catch(
                  (err) => toast({ title: "دانلود نشد", description: err instanceof Error ? err.message : undefined, variant: "destructive" }),
                )
              }
            >
              <Download className="h-4 w-4" /> <span className="hidden sm:inline">خروجی اکسل</span>
            </Button>
            {online && section.patientLink !== "none" && section.fields.some((f) => PUBLIC_TYPES.has(f.type)) && (
              <Button variant="outline" aria-label="فرم آنلاین" title="فرم آنلاین برای بیمار" onClick={() => setFormLinkOpen(true)}><Link2 className="h-4 w-4" /> <span className="hidden sm:inline">فرم آنلاین</span></Button>
            )}
            <Button onClick={() => actions.setEditing("new")}><Plus className="h-4 w-4" /> ثبت جدید</Button>
          </>
        }
      />
      <div className="flex gap-1 rounded-full bg-muted p-1">
        {([["list", "فهرست"], ...(section.workflow ? [["board", "تابلو"]] : []), ["report", "گزارش"]] as [typeof view, string][]).map(([k, label]) => (
          <button key={k} type="button" onClick={() => setView(k)} className={`flex-1 rounded-full py-1.5 text-sm ${view === k ? "bg-background font-bold shadow" : "text-muted-foreground"}`}>
            {label}
          </button>
        ))}
      </div>
      {view !== "report" && (
        <div className="relative">
          <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="جستجو در این بخش (نام بیمار، موبایل یا هر مقدار)" className="pr-9" />
        </div>
      )}
      {view === "list" && section.workflow && (
        <div className="flex flex-wrap gap-1.5">
          {[{ key: "", label: "همه", color: "" }, ...section.workflow.statuses].map((st) => (
            <button key={st.key} type="button" onClick={() => { setStatusFilter(st.key); setPage(1); }}
              className={`rounded-full border px-3 py-1 text-xs ${statusFilter === st.key ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}>
              {st.label}
            </button>
          ))}
        </div>
      )}

      {view === "board" ? (
        <SectionBoard section={section} search={search} staff={opts.data?.staff ?? []} onOpen={(r) => actions.setViewing(r)} />
      ) : view === "report" ? (
        <SectionReport section={section} />
      ) : records.isLoading ? (
        <Spinner className="mx-auto mt-10 size-6" />
      ) : rows.length === 0 ? (
        <div className="rounded-3xl border border-dashed p-10 text-center text-muted-foreground">
          {search ? "چیزی پیدا نشد" : "هنوز چیزی ثبت نشده است"}
        </div>
      ) : (
        <>
          {/* دسکتاپ: جدول */}
          <div className="hidden overflow-hidden rounded-2xl border bg-card md:block">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 text-xs text-muted-foreground">
                <tr>
                  {section.workflow && <th className="p-3 text-right">وضعیت</th>}
                  {section.patientLink !== "none" && <th className="p-3 text-right">بیمار</th>}
                  {listFields.map((f) => <th key={f.key} className="p-3 text-right">{f.label}</th>)}
                  <th className="p-3 text-right">ثبت</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="cursor-pointer border-t hover:bg-muted/40" onClick={() => actions.setViewing(r)}>
                    {section.workflow && <td className="p-3"><StatusChip section={section} status={r.status} /></td>}
                    {section.patientLink !== "none" && <td className="p-3 font-medium">{r.patient?.name ?? "—"}</td>}
                    {listFields.map((f) => <td key={f.key} className="max-w-[14rem] p-3"><CellValue field={f} value={r.data[f.key]} /></td>)}
                    <td className="whitespace-nowrap p-3 text-xs text-muted-foreground">{formatShamsiDate(r.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* گوشی: کارت */}
          <div className="space-y-2 md:hidden">
            {rows.map((r) => (
              <button key={r.id} type="button" onClick={() => actions.setViewing(r)} className="w-full rounded-2xl border bg-card p-3 text-right">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="truncate font-bold">{r.patient?.name ?? valueText(listFields[0] ?? section.fields[0], r.data[(listFields[0] ?? section.fields[0]).key]) ?? "—"}</span>
                  <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                    {section.workflow && <StatusChip section={section} status={r.status} />}
                    {formatShamsiDate(r.createdAt)}
                  </span>
                </div>
                <div className="space-y-0.5 text-xs">
                  {listFields.slice(0, 3).map((f) => (
                    <div key={f.key} className="flex gap-2">
                      <span className="shrink-0 text-muted-foreground">{f.label}:</span>
                      <CellValue field={f} value={r.data[f.key]} />
                    </div>
                  ))}
                </div>
              </button>
            ))}
          </div>
          {pages > 1 && (
            <div className="flex items-center justify-center gap-2 text-sm">
              <Button size="icon" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}><ChevronRight className="h-4 w-4" /></Button>
              <span>{toPersianDigits(page)} / {toPersianDigits(pages)}</span>
              <Button size="icon" variant="outline" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}><ChevronLeft className="h-4 w-4" /></Button>
            </div>
          )}
        </>
      )}

      <RecordFormDialog
        section={section}
        record={actions.editing === "new" ? null : actions.editing}
        open={actions.editing !== null}
        onClose={() => actions.setEditing(null)}
      />
      {actions.dialogs}
      <FormLinkDialog section={section} open={formLinkOpen} onClose={() => setFormLinkOpen(false)} />
    </div>
  );
}

