// پنل مدیر سامانه: «سازندهٔ بخش» (بخش‌های دلخواه برای مطب‌ها) و چیدمان منوی مطب‌ها.
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Bell, Copy, Eye, EyeOff, LayoutList, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { toPersianDigits } from "@/lib/format";
import { cn } from "@/lib/utils";
import { navItems } from "@/components/layout";
import {
  FIELD_TYPE_LABELS, SECTION_ICON_MAP, STATUS_COLOR_NAMES, TABLE_COLUMN_LABELS, sectionIcon, statusStyle,
  type SectionWorkflow, type WorkflowStatus, type SmsTemplate, type SectionAftercare,
  type FieldType, type PatientLink, type SectionField, type ShowIfOp, type TableColumn, type TableColumnType,
} from "@/lib/custom-sections";
import { NUMERIC_TYPES, formulaFromLabels, formulaToLabels, randomColumnKey, randomFieldKey } from "@/lib/section-logic";

export interface AdminApi {
  call: <T>(path: string, init?: RequestInit) => Promise<T>;
}

interface AdminSection {
  key: string;
  name: string;
  icon: string;
  color: string;
  description: string;
  fields: SectionField[];
  patientLink: PatientLink;
  plans: string[] | null;
  tenantIds: number[] | null;
  sortOrder: number;
  active: boolean;
  workflow?: SectionWorkflow | null;
  dashboard?: boolean;
  smsTemplates?: SmsTemplate[];
  aftercare?: SectionAftercare | null;
}

interface Template {
  id: string;
  name: string;
  icon: string;
  description: string;
  patientLink: PatientLink;
  fields: Partial<SectionField>[];
  workflow?: { statuses: { label: string; color: string }[]; assign: boolean };
  dashboard?: boolean;
  smsTemplates?: SmsTemplate[];
  aftercare?: SectionAftercare;
}

interface PlanOption { key: string; name: string; isFree: boolean; priceToman: number; durationDays: number }
interface TenantOption { id: number; code: string; name: string }

type Draft = Omit<AdminSection, "key" | "sortOrder"> & { key?: string };

const fa = (n: number | string) => toPersianDigits(typeof n === "number" ? n.toLocaleString("en-US") : n);
const errText = (err: unknown) => (err instanceof Error ? err.message : undefined);

const PATIENT_LINK_LABELS: Record<PatientLink, string> = {
  required: "هر رکورد حتماً برای یک بیمار است",
  optional: "انتخاب بیمار اختیاری است",
  none: "بدون بیمار (مثل فهرست دستگاه‌ها)",
};

// کلید فیلد همین‌جا ساخته می‌شود تا شرط نمایش و فرمول پیش از اولین ذخیره هم به آن ارجاع دهند
const tmpKey = () => randomFieldKey();

function blankField(type: FieldType = "text"): SectionField {
  return { key: tmpKey(), label: "", type, required: false, showInList: true, options: [], help: "", unit: "", reminder: null };
}

function emptyDraft(): Draft {
  return {
    name: "",
    icon: "clipboard",
    color: "",
    description: "",
    fields: [blankField()],
    patientLink: "optional",
    plans: null,
    tenantIds: null,
    active: true,
  };
}

function fromTemplate(t: Template): Draft {
  return {
    ...emptyDraft(),
    name: t.name,
    icon: t.icon,
    description: t.description,
    patientLink: t.patientLink,
    workflow: t.workflow ? { assign: t.workflow.assign, statuses: t.workflow.statuses.map((x) => ({ ...x, key: "" })) } : null,
    dashboard: Boolean(t.dashboard),
    smsTemplates: t.smsTemplates ?? [],
    aftercare: t.aftercare ?? null,
    fields: linkTemplateRefs(t.fields.map((f, i) => ({
      ...blankField(f.type ?? "text"),
      ...f,
      key: tmpKey(),
      options: f.options ?? [],
      showInList: f.showInList ?? i < 4,
      reminder: f.reminder ?? null,
      columns: f.columns?.map((c) => ({ ...c, key: randomColumnKey(), options: c.options ?? [] })),
    }))),
  };
}

/** Templates name fields by label in formulas and conditions; turn those into the new keys. */
function linkTemplateRefs(fields: SectionField[]): SectionField[] {
  return fields.map((f) => ({
    ...f,
    formula: f.formula ? formulaFromLabels(f.formula, fields) : f.formula,
    showIf: f.showIf ? { ...f.showIf, field: fields.find((x) => x.label === f.showIf!.field)?.key ?? f.showIf.field } : f.showIf,
  }));
}

// کلیدهای موقت (فیلدهای تازه) فرستاده نمی‌شوند تا سرور کلید واقعی بسازد
function toBody(d: Draft) {
  return { ...d, fields: d.fields.map((f) => ({ ...f, key: f.key.startsWith("tmp_") ? undefined : f.key })) };
}

/**
 * The builder. `clinic`: a clinic manager building sections for their own clinic only
 * (no order, copies, plans or clinics to choose; api maps "/sections" to /api/clinic-sections).
 */
export function SectionsTab({ api, clinic = false }: { api: AdminApi; clinic?: boolean }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const data = useQuery({
    queryKey: ["pa", "sections", clinic],
    queryFn: () => api.call<{ sections: AdminSection[]; templates: Template[]; max?: number }>("/sections"),
  });
  const usage = useQuery({ queryKey: ["pa", "sections-usage"], queryFn: () => api.call<Record<string, number>>("/sections-usage"), enabled: !clinic });
  const [editing, setEditing] = useState<Draft | null>(null);
  const [picking, setPicking] = useState(false);
  const [deleting, setDeleting] = useState<AdminSection | null>(null);
  const sections = data.data?.sections ?? [];
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["pa", "sections"] });
    void qc.invalidateQueries({ queryKey: ["pa", "sections-usage"] });
    if (clinic) void qc.invalidateQueries({ queryKey: ["/api/custom-sections"] });
  };

  async function move(i: number, dir: -1 | 1) {
    const keys = sections.map((s) => s.key);
    const j = i + dir;
    if (j < 0 || j >= keys.length) return;
    [keys[i], keys[j]] = [keys[j], keys[i]];
    try {
      await api.call("/sections-order", { method: "PUT", body: JSON.stringify({ keys }) });
      refresh();
    } catch (err) {
      toast({ title: "جابه‌جا نشد", description: errText(err), variant: "destructive" });
    }
  }

  async function toggle(s: AdminSection, active: boolean) {
    try {
      await api.call(`/sections/${s.key}`, { method: "PUT", body: JSON.stringify({ ...s, active }) });
      refresh();
    } catch (err) {
      toast({ title: "ذخیره نشد", description: errText(err), variant: "destructive" });
    }
  }

  async function duplicate(s: AdminSection) {
    try {
      await api.call(`/sections/${s.key}/duplicate`, { method: "POST" });
      refresh();
      toast({ title: "کپی ساخته شد (غیرفعال)" });
    } catch (err) {
      toast({ title: "کپی نشد", description: errText(err), variant: "destructive" });
    }
  }

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {clinic
            ? `بخش‌هایی که این‌جا می‌سازید فقط در منوی «بخش‌های ویژه» همین مطب دیده می‌شوند. دسترسی کارمندان را از صفحهٔ «کاربران» بدهید.${data.data?.max ? ` (حداکثر ${fa(data.data.max)} بخش)` : ""}`
            : "بخش‌هایی که این‌جا می‌سازید در منوی «بخش‌های ویژه» همهٔ مطب‌ها (یا پلن/مطب‌هایی که انتخاب کنید) دیده می‌شوند."}
        </p>
        <Button onClick={() => setPicking(true)} className="shrink-0" disabled={clinic && data.data?.max !== undefined && sections.length >= data.data.max}>
          <Plus className="h-4 w-4" /> بخش جدید
        </Button>
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
        {data.isLoading && <Spinner className="mx-auto mt-10 size-6" />}
        {!data.isLoading && sections.length === 0 && (
          <div className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">
            هنوز بخشی نساخته‌اید. با «بخش جدید» از یک قالب آماده یا صفحهٔ خالی شروع کنید.
          </div>
        )}
        {sections.map((s, i) => {
          const Icon = sectionIcon(s.icon);
          const reminders = s.fields.filter((f) => f.reminder?.enabled).length;
          return (
            <div key={s.key} className={cn("flex items-center gap-3 rounded-2xl border bg-card p-3", !s.active && "opacity-60")}>
              <div className={cn("flex flex-col", clinic && "hidden")}>
                <button type="button" className="rounded p-0.5 hover:bg-muted disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)} aria-label="بالا">
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button type="button" className="rounded p-0.5 hover:bg-muted disabled:opacity-30" disabled={i === sections.length - 1} onClick={() => move(i, 1)} aria-label="پایین">
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
              </div>
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary" style={s.color ? { color: s.color, background: `${s.color}1a` } : undefined}>
                <Icon className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 font-bold">
                  <span className="truncate">{s.name}</span>
                  {!s.active && <Badge variant="secondary">غیرفعال</Badge>}
                  {s.plans && <Badge variant="outline">فقط برخی پلن‌ها</Badge>}
                  {s.tenantIds && <Badge variant="outline">{fa(s.tenantIds.length)} مطب</Badge>}
                  {reminders > 0 && <Badge variant="outline" className="gap-1"><Bell className="h-3 w-3" />یادآوری</Badge>}
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {fa(s.fields.length)} فیلد{clinic ? "" : ` · ${fa(usage.data?.[s.key] ?? 0)} رکورد در مطب‌ها`}
                </div>
              </div>
              <Switch checked={s.active} onCheckedChange={(on) => toggle(s, on)} aria-label="فعال" />
              {!clinic && <Button size="icon" variant="ghost" onClick={() => duplicate(s)} title="کپی"><Copy className="h-4 w-4" /></Button>}
              <Button size="icon" variant="ghost" onClick={() => setEditing({ ...s })} title="ویرایش"><Pencil className="h-4 w-4" /></Button>
              <Button size="icon" variant="ghost" className="hidden text-destructive sm:inline-flex" onClick={() => setDeleting(s)} title="حذف"><Trash2 className="h-4 w-4" /></Button>
            </div>
          );
        })}
      </div>

      <TemplatePicker
        open={picking}
        templates={data.data?.templates ?? []}
        onClose={() => setPicking(false)}
        onPick={(d) => { setPicking(false); setEditing(d); }}
      />
      <SectionEditor
        api={api}
        clinic={clinic}
        draft={editing}
        onClose={() => setEditing(null)}
        onSaved={() => { setEditing(null); refresh(); }}
        onDelete={editing?.key ? () => { const s = sections.find((x) => x.key === editing.key); setEditing(null); if (s) setDeleting(s); } : undefined}
      />
      <Dialog open={Boolean(deleting)} onOpenChange={(o) => !o && setDeleting(null)}>
        <DialogContent dir="rtl" className="max-w-sm">
          <DialogHeader><DialogTitle>حذف بخش «{deleting?.name}»</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">
            {clinic ? "این بخش و همهٔ رکوردها و عکس‌های ثبت‌شده در آن برای همیشه پاک می‌شود. اگر فقط می‌خواهید موقتاً پنهان شود، «غیرفعال» کنید." : <>
            این بخش از منوی همهٔ مطب‌ها برداشته می‌شود. {fa(usage.data?.[deleting?.key ?? ""] ?? 0)} رکورد ثبت‌شده در مطب‌ها پاک نمی‌شود،
            ولی دیگر دیده نمی‌شود. اگر فقط می‌خواهید موقتاً پنهان شود، «غیرفعال» کنید.
            </>}
          </p>
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => setDeleting(null)}>انصراف</Button>
            <Button
              variant="destructive"
              onClick={async () => {
                const s = deleting;
                setDeleting(null);
                if (!s) return;
                try {
                  await api.call(`/sections/${s.key}`, { method: "DELETE" });
                  refresh();
                  toast({ title: "بخش حذف شد" });
                } catch (err) {
                  toast({ title: "حذف نشد", description: errText(err), variant: "destructive" });
                }
              }}
            >
              حذف
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function TemplatePicker({ open, templates, onClose, onPick }: { open: boolean; templates: Template[]; onClose: () => void; onPick: (d: Draft) => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent dir="rtl" className="flex max-h-[90vh] max-w-lg flex-col overflow-hidden">
        <DialogHeader><DialogTitle>بخش جدید از…</DialogTitle></DialogHeader>
        <div className="-mx-1 min-h-0 flex-1 space-y-2 overflow-y-auto px-1">
          <button type="button" onClick={() => onPick(emptyDraft())} className="flex w-full items-center gap-3 rounded-2xl border-2 border-dashed p-3 text-right hover:bg-muted/50">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-muted"><Plus className="h-5 w-5" /></span>
            <div>
              <div className="font-bold">صفحهٔ خالی</div>
              <div className="text-xs text-muted-foreground">همه‌چیز را خودتان تعریف کنید</div>
            </div>
          </button>
          {templates.map((t) => {
            const Icon = sectionIcon(t.icon);
            return (
              <button key={t.id} type="button" onClick={() => onPick(fromTemplate(t))} className="flex w-full items-center gap-3 rounded-2xl border p-3 text-right hover:bg-muted/50">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Icon className="h-5 w-5" /></span>
                <div className="min-w-0">
                  <div className="font-bold">{t.name}</div>
                  <div className="text-xs text-muted-foreground">{t.description}</div>
                </div>
              </button>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SectionEditor({
  api,
  clinic = false,
  draft,
  onClose,
  onSaved,
  onDelete,
}: {
  api: AdminApi;
  clinic?: boolean;
  draft: Draft | null;
  onClose: () => void;
  onSaved: () => void;
  onDelete?: () => void;
}) {
  const { toast } = useToast();
  const [d, setD] = useState<Draft>(emptyDraft);
  const [tab, setTab] = useState<"info" | "fields" | "access" | "preview">("info");
  const [openField, setOpenField] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const plans = useQuery({ queryKey: ["pa", "plan-options"], queryFn: () => api.call<PlanOption[]>("/plan-options"), enabled: Boolean(draft) && !clinic });
  const tenants = useQuery({ queryKey: ["pa", "tenant-options"], queryFn: () => api.call<TenantOption[]>("/tenant-options"), enabled: Boolean(draft) && !clinic });
  const [tenantQ, setTenantQ] = useState("");
  useEffect(() => {
    if (draft) {
      setD(draft);
      setTab("info");
      setOpenField(draft.key ? null : draft.fields[0]?.key ?? null);
    }
  }, [draft]);

  const setField = (key: string, patch: Partial<SectionField>) =>
    setD((x) => ({ ...x, fields: x.fields.map((f) => (f.key === key ? { ...f, ...patch } : f)) }));
  const moveField = (i: number, dir: -1 | 1) =>
    setD((x) => {
      const fields = [...x.fields];
      const j = i + dir;
      if (j < 0 || j >= fields.length) return x;
      [fields[i], fields[j]] = [fields[j], fields[i]];
      return { ...x, fields };
    });

  async function save() {
    setBusy(true);
    try {
      if (d.key) await api.call(`/sections/${d.key}`, { method: "PUT", body: JSON.stringify(toBody(d)) });
      else await api.call(`/sections`, { method: "POST", body: JSON.stringify(toBody(d)) });
      toast({ title: "بخش ذخیره شد" });
      onSaved();
    } catch (err) {
      toast({ title: "ذخیره نشد", description: errText(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  const filteredTenants = useMemo(() => {
    const list = tenants.data ?? [];
    const q = tenantQ.trim();
    return q ? list.filter((t) => t.name.includes(q) || t.code.includes(q)) : list;
  }, [tenants.data, tenantQ]);

  const TABS = [
    { key: "info", label: "مشخصات" },
    { key: "fields", label: `فیلدها (${fa(d.fields.length)})` },
    ...(clinic ? [] : [{ key: "access", label: "دسترسی" }] as const),
    { key: "preview", label: "پیش‌نمایش" },
  ] as const;

  return (
    <Dialog open={Boolean(draft)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent dir="rtl" className="flex max-h-[94vh] max-w-2xl flex-col gap-3 overflow-hidden p-4 sm:p-6">
        <DialogHeader><DialogTitle>{d.key ? `ویرایش «${d.name}»` : "ساخت بخش"}</DialogTitle></DialogHeader>
        <div className={cn("grid gap-1 rounded-full bg-muted p-1", clinic ? "grid-cols-3" : "grid-cols-4")}>
          {TABS.map((t) => (
            <button key={t.key} type="button" onClick={() => setTab(t.key)} className={cn("rounded-full py-1 text-xs", tab === t.key ? "bg-background font-bold shadow" : "text-muted-foreground")}>
              {t.label}
            </button>
          ))}
        </div>

        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 text-sm">
          {tab === "info" && (
            <div className="space-y-3">
              <div className="space-y-1">
                <Label>نام بخش (در منو)</Label>
                <Input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="مثلاً خال‌های پوستی" maxLength={60} />
              </div>
              <div className="space-y-1">
                <Label>توضیح کوتاه (زیر عنوان صفحه)</Label>
                <Input value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} maxLength={200} />
              </div>
              <div className="space-y-1">
                <Label>آیکون</Label>
                <div className="grid grid-cols-10 gap-1">
                  {Object.entries(SECTION_ICON_MAP).map(([name, Icon]) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => setD({ ...d, icon: name })}
                      className={cn("grid aspect-square place-items-center rounded-lg border", d.icon === name ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}
                      aria-label={name}
                    >
                      <Icon className="h-4 w-4" />
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Label>رنگ</Label>
                <input type="color" value={d.color || "#be185d"} onChange={(e) => setD({ ...d, color: e.target.value })} className="h-8 w-12 cursor-pointer rounded border" />
                {d.color && <Button size="sm" variant="ghost" onClick={() => setD({ ...d, color: "" })}>پیش‌فرض</Button>}
              </div>
              <div className="space-y-1">
                <Label>اتصال به بیمار</Label>
                <Select value={d.patientLink} onValueChange={(v) => setD({ ...d, patientLink: v as PatientLink })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(PATIENT_LINK_LABELS) as PatientLink[]).map((k) => <SelectItem key={k} value={k}>{PATIENT_LINK_LABELS[k]}</SelectItem>)}
                  </SelectContent>
                </Select>
                <p className="text-[11px] text-muted-foreground">بخش‌های وصل به بیمار در پروندهٔ هر بیمار هم دیده می‌شوند و می‌توانند پیامک یادآوری بفرستند.</p>
              </div>
              <WorkflowEditor value={d.workflow ?? null} onChange={(workflow) => setD({ ...d, workflow })} />
              {d.patientLink !== "none" && (
                <SmsSettingsEditor
                  templates={d.smsTemplates ?? []}
                  aftercare={d.aftercare ?? null}
                  labels={d.fields.filter((f) => !["photo", "signature", "info", "table", "bodymap"].includes(f.type)).map((f) => f.label).filter(Boolean)}
                  onChange={(p) => setD({ ...d, ...p })}
                />
              )}
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={Boolean(d.dashboard)} onCheckedChange={(on) => setD({ ...d, dashboard: on })} /> کارت خلاصه در داشبورد مطب (تعداد این ماه و هر وضعیت)
              </label>
              <label className="flex items-center gap-2">
                <Switch checked={d.active} onCheckedChange={(on) => setD({ ...d, active: on })} /> فعال (در منوی مطب‌ها دیده شود)
              </label>
            </div>
          )}

          {tab === "fields" && (
            <div className="space-y-2">
              {d.fields.map((f, i) => (
                <FieldEditor
                  key={f.key}
                  field={f}
                  earlier={d.fields.slice(0, i)}
                  index={i}
                  count={d.fields.length}
                  open={openField === f.key}
                  patientLinked={d.patientLink !== "none"}
                  onToggle={() => setOpenField(openField === f.key ? null : f.key)}
                  onChange={(p) => setField(f.key, p)}
                  onMove={(dir) => moveField(i, dir)}
                  onRemove={() => setD((x) => ({ ...x, fields: x.fields.filter((y) => y.key !== f.key) }))}
                />
              ))}
              <Button
                variant="outline"
                className="w-full"
                disabled={d.fields.length >= 40}
                onClick={() => {
                  const f = blankField();
                  setD((x) => ({ ...x, fields: [...x.fields, f] }));
                  setOpenField(f.key);
                }}
              >
                <Plus className="h-4 w-4" /> افزودن فیلد
              </Button>
            </div>
          )}

          {tab === "access" && (
            <div className="space-y-4">
              <div className="space-y-2">
                <label className="flex items-center gap-2 font-medium">
                  <Switch checked={d.plans !== null} onCheckedChange={(on) => setD({ ...d, plans: on ? [] : null })} />
                  فقط برای برخی پلن‌ها
                </label>
                {d.plans !== null && (
                  <div className="flex flex-wrap gap-1.5">
                    {(plans.data ?? []).map((p) => {
                      const on = d.plans!.includes(p.key);
                      return (
                        <button key={p.key} type="button" onClick={() => setD({ ...d, plans: on ? d.plans!.filter((x) => x !== p.key) : [...d.plans!, p.key] })}
                          className={cn("rounded-full border px-3 py-1 text-xs", on ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}>
                          {p.name}
                        </button>
                      );
                    })}
                  </div>
                )}
                <p className="text-[11px] text-muted-foreground">مطب‌های پلن‌های دیگر بخش را با قفل می‌بینند و به خرید اشتراک دعوت می‌شوند.</p>
              </div>
              <div className="space-y-2">
                <label className="flex items-center gap-2 font-medium">
                  <Switch checked={d.tenantIds !== null} onCheckedChange={(on) => setD({ ...d, tenantIds: on ? [] : null })} />
                  فقط برای مطب‌های مشخص
                </label>
                {d.tenantIds !== null && (
                  <>
                    <Input value={tenantQ} onChange={(e) => setTenantQ(e.target.value)} placeholder="جستجوی مطب" />
                    <div className="max-h-48 space-y-1 overflow-y-auto rounded-xl border p-2">
                      {filteredTenants.map((t) => {
                        const on = d.tenantIds!.includes(t.id);
                        return (
                          <label key={t.id} className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 hover:bg-muted">
                            <input type="checkbox" checked={on} onChange={() => setD({ ...d, tenantIds: on ? d.tenantIds!.filter((x) => x !== t.id) : [...d.tenantIds!, t.id] })} />
                            <span className="flex-1 truncate">{t.name}</span>
                            <span className="font-mono text-xs text-muted-foreground" dir="ltr">{t.code}</span>
                          </label>
                        );
                      })}
                    </div>
                  </>
                )}
                <p className="text-[11px] text-muted-foreground">بقیهٔ مطب‌ها این بخش را اصلاً نمی‌بینند (برای مشتری خاص یا آزمایش).</p>
              </div>
              <p className="rounded-xl bg-muted/50 p-2 text-[11px] text-muted-foreground">
                داخل هر مطب، مدیر مطب همیشه به بخش دسترسی دارد و برای کارمندان می‌تواند از «مدیریت کاربران» دسترسی همین بخش را بدهد.
              </p>
            </div>
          )}

          {tab === "preview" && <FormPreview draft={d} />}
        </div>

        <DialogFooter className="flex-row gap-2 sm:justify-between">
          {onDelete ? <Button variant="ghost" className="text-destructive" onClick={onDelete}><Trash2 className="h-4 w-4" /> حذف</Button> : <span />}
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>انصراف</Button>
            <Button onClick={save} disabled={busy}>{busy ? <Spinner className="size-4" /> : "ذخیره"}</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FieldEditor({
  field: f,
  earlier,
  index,
  count,
  open,
  patientLinked,
  onToggle,
  onChange,
  onMove,
  onRemove,
}: {
  field: SectionField;
  earlier: SectionField[];
  index: number;
  count: number;
  open: boolean;
  patientLinked: boolean;
  onToggle: () => void;
  onChange: (p: Partial<SectionField>) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
}) {
  const [optionsText, setOptionsText] = useState(f.options.join("\n"));
  useEffect(() => setOptionsText(f.options.join("\n")), [f.type]); // eslint-disable-line react-hooks/exhaustive-deps
  const hasOptions = f.type === "select" || f.type === "multiselect" || f.type === "expense";
  return (
    <div className="rounded-xl border bg-card">
      <div className="flex items-center gap-2 p-2">
        <div className="flex flex-col">
          <button type="button" className="rounded p-0.5 hover:bg-muted disabled:opacity-30" disabled={index === 0} onClick={() => onMove(-1)} aria-label="بالا"><ArrowUp className="h-3 w-3" /></button>
          <button type="button" className="rounded p-0.5 hover:bg-muted disabled:opacity-30" disabled={index === count - 1} onClick={() => onMove(1)} aria-label="پایین"><ArrowDown className="h-3 w-3" /></button>
        </div>
        <button type="button" onClick={onToggle} className="flex min-w-0 flex-1 items-center gap-2 text-right">
          <span className="truncate font-medium">{f.label || <span className="text-muted-foreground">فیلد بدون نام</span>}</span>
          <Badge variant="secondary" className="shrink-0 text-[10px]">{FIELD_TYPE_LABELS[f.type]}</Badge>
          {f.required && <span className="text-destructive">*</span>}
          {f.reminder?.enabled && <Bell className="h-3 w-3 shrink-0 text-primary" />}
        </button>
        <button type="button" onClick={onRemove} className="rounded p-1 text-destructive hover:bg-destructive/10 disabled:opacity-30" disabled={count <= 1} aria-label="حذف فیلد">
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
      {open && (
        <div className="space-y-2 border-t p-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs">عنوان</Label>
              <Input value={f.label} onChange={(e) => onChange({ label: e.target.value })} maxLength={60} autoFocus={!f.label} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">نوع</Label>
              <Select value={f.type} onValueChange={(v) => onChange({
                type: v as FieldType,
                reminder: v === "date" ? f.reminder : null,
                columns: v === "table" && !f.columns?.length
                  ? [{ key: randomColumnKey(), label: "تاریخ", type: "date", options: [] }, { key: randomColumnKey(), label: "توضیح", type: "text", options: [] }]
                  : f.columns,
              })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(FIELD_TYPE_LABELS) as FieldType[]).map((t) => <SelectItem key={t} value={t}>{FIELD_TYPE_LABELS[t]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          {hasOptions && (
            <div className="space-y-1">
              <Label className="text-xs">{f.type === "expense" ? "دسته‌های هزینه (هر خط یکی؛ خالی = نام همین فیلد)" : "گزینه‌ها (هر خط یک گزینه)"}</Label>
              <Textarea
                rows={4}
                value={optionsText}
                onChange={(e) => {
                  setOptionsText(e.target.value);
                  onChange({ options: e.target.value.split("\n").map((s) => s.trim()).filter(Boolean) });
                }}
              />
            </div>
          )}
          {f.type === "formula" && <FormulaEditor field={f} earlier={earlier} onChange={onChange} />}
          {f.type === "table" && <ColumnsEditor columns={f.columns ?? []} onChange={(columns) => onChange({ columns })} />}
          {f.type === "bodymap" && (
            <div className="space-y-1">
              <Label className="text-xs">تصویر</Label>
              <div className="flex gap-2">
                {([["face", "صورت"], ["body", "بدن (جلو و پشت)"]] as const).map(([k, label]) => (
                  <button key={k} type="button" onClick={() => onChange({ map: k })}
                    className={cn("rounded-full border px-3 py-1 text-xs", (f.map ?? "face") === k ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}>
                    {label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-muted-foreground">در فرم، روی تصویر نقطه می‌گذارند و برای هر نقطه توضیح می‌نویسند (مثلاً نقاط تزریق و تعداد واحد).</p>
            </div>
          )}
          {(f.type === "signature" || f.type === "info") && (
            <div className="space-y-1">
              <Label className="text-xs">{f.type === "signature" ? "متن رضایت‌نامه (بالای کادر امضا نشان داده و چاپ می‌شود)" : "متن"}</Label>
              <Textarea rows={6} value={f.content ?? ""} onChange={(e) => onChange({ content: e.target.value })} maxLength={5000} />
              {f.type === "signature" && <p className="text-[11px] text-muted-foreground">مراجع با انگشت روی گوشی یا تبلت امضا می‌کند؛ امضا با متن و تاریخ در چاپ رکورد می‌آید.</p>}
            </div>
          )}
          {earlier.length > 0 && <ShowIfEditor field={f} earlier={earlier} onChange={onChange} />}
          {f.type === "number" && (
            <div className="space-y-1">
              <Label className="text-xs">واحد (اختیاری)</Label>
              <Input value={f.unit} onChange={(e) => onChange({ unit: e.target.value })} placeholder="میلی‌متر، سی‌سی، واحد…" maxLength={15} />
            </div>
          )}
          <div className="space-y-1">
            <Label className="text-xs">راهنما زیر فیلد (اختیاری)</Label>
            <Input value={f.help} onChange={(e) => onChange({ help: e.target.value })} maxLength={120} />
          </div>
          {f.type === "service" && (
            <div className="space-y-2 rounded-lg bg-muted/60 p-2">
              <label className="flex items-center gap-2 text-xs"><Switch checked={Boolean(f.multiple)} onCheckedChange={(on) => onChange({ multiple: on })} /> چند خدمت در یک رکورد (جمع مبلغ خودکار)</label>
              <p className="text-[11px] text-muted-foreground">فهرست خدمات و قیمت‌ها از صفحهٔ «خدمات» همان مطب خوانده می‌شود؛ قیمت در فرم قابل تغییر است.</p>
            </div>
          )}
          {f.type === "product" && (
            <label className="flex items-center gap-2 rounded-lg bg-muted/60 p-2 text-xs">
              <Switch checked={Boolean(f.sell)} onCheckedChange={(on) => onChange({ sell: on })} />
              فروش به مراجع با قیمت (قیمت فروش انبار، قابل تغییر؛ در «پرداخت» حساب می‌شود و بدون خدمت هم ثبت می‌شود)
            </label>
          )}
          {f.type === "expense" && (
            <p className="rounded-lg bg-primary/10 p-2 text-[11px]">
              مبلغ و دسته با ذخیره در «هزینه‌های» حسابداری ثبت می‌شود و در سود و زیان می‌آید؛ با ویرایش رکورد به‌روز و با حذف رکورد پاک می‌شود. ثبت آن دسترسی «حسابداری» لازم دارد.
            </p>
          )}
          {f.type === "product" && (
            <p className="rounded-lg bg-muted/60 p-2 text-[11px] text-muted-foreground">
              کالا و تعداد از «انبار» مطب انتخاب می‌شود و با ذخیره، از موجودی کم می‌شود. با ویرایش رکورد فقط تفاوت تعداد اعمال می‌شود و با حذف رکورد به انبار برمی‌گردد.
              اگر موجودی کافی نباشد، رکورد ذخیره نمی‌شود. (فقط یک فیلد از این نوع در هر بخش)
            </p>
          )}
          {f.type === "appointment" && (
            <p className="rounded-lg bg-primary/10 p-2 text-[11px]">
              در فرم، با روشن کردن «ثبت نوبت بعدی»، تاریخ و ساعت انتخاب می‌شود و نوبت مستقیم در صفحهٔ «نوبت‌ها» ثبت و پیامک نوبت برای مراجع فرستاده می‌شود.
              خدمت و پزشک نوبت به‌طور پیش‌فرض همان‌هایی است که در رکورد انتخاب شده. بخش باید به بیمار وصل باشد.
            </p>
          )}
          {f.type === "staff" && (
            <p className="rounded-lg bg-muted/60 p-2 text-[11px] text-muted-foreground">از فهرست «کارمندان» همان مطب. اگر فیلد «پرداخت» هم باشد، کمیسیون انجام‌دهنده مثل صندوق حساب می‌شود.</p>
          )}
          {f.type === "payment" && (
            <p className="rounded-lg bg-primary/10 p-2 text-[11px]">
              در فرم، با روشن کردن «ثبت در صندوق»، یک نوبتِ انجام‌شده با خدمت و پزشک انتخابی ساخته و پرداخت در صندوق ثبت می‌شود
              (رسید پیامکی، باشگاه مشتریان، کمیسیون و گزارش‌ها مثل خود صندوق). بخش باید به بیمار وصل باشد و یک فیلد «خدمت» داشته باشد.
            </p>
          )}
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2 text-xs"><Switch checked={f.required} onCheckedChange={(on) => onChange({ required: on })} /> اجباری</label>
            <label className="flex items-center gap-2 text-xs"><Switch checked={f.showInList} onCheckedChange={(on) => onChange({ showInList: on })} /> ستون فهرست</label>
          </div>
          {f.type === "date" && (
            <div className={cn("space-y-2 rounded-xl border p-2", !patientLinked && "opacity-60")}>
              <label className="flex items-center gap-2 text-xs font-medium">
                <Switch
                  checked={Boolean(f.reminder?.enabled)}
                  disabled={!patientLinked}
                  onCheckedChange={(on) =>
                    onChange({ reminder: on ? { enabled: true, daysBefore: 1, text: "{نام} عزیز، یادآوری {بخش} در تاریخ {تاریخ}. {مطب}", patternCode: "" } : null })
                  }
                />
                <Bell className="h-3.5 w-3.5" /> پیامک یادآوری به بیمار برای این تاریخ
              </label>
              {!patientLinked && <p className="text-[11px] text-muted-foreground">برای یادآوری، بخش باید به بیمار وصل باشد (تب مشخصات).</p>}
              {f.reminder?.enabled && (
                <>
                  <div className="flex items-center gap-2 text-xs">
                    <Input
                      type="number"
                      min={0}
                      max={30}
                      className="w-20"
                      value={f.reminder.daysBefore}
                      onChange={(e) => onChange({ reminder: { ...f.reminder!, daysBefore: Math.max(0, Math.min(30, Number(e.target.value) || 0)) } })}
                    />
                    روز قبل از تاریخ (۰ = همان روز)، ساعت ارسال خودکار مطب
                  </div>
                  <Textarea
                    rows={2}
                    value={f.reminder.text}
                    onChange={(e) => onChange({ reminder: { ...f.reminder!, text: e.target.value } })}
                    maxLength={300}
                  />
                  <p className="text-[11px] text-muted-foreground">برچسب‌ها: {"{نام}"} {"{تاریخ}"} {"{مطب}"} {"{بخش}"}</p>
                  <div className="flex items-center gap-2 text-xs">
                    <span className="shrink-0">کد پترن (ارسال خدماتی):</span>
                    <Input dir="ltr" className="w-28" value={f.reminder.patternCode} onChange={(e) => onChange({ reminder: { ...f.reminder!, patternCode: e.target.value.replace(/[^0-9]/g, "") } })} />
                    <span className="text-muted-foreground">{"{0}"}=نام، {"{1}"}=تاریخ</span>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function FormPreview({ draft }: { draft: Draft }) {
  const Icon = sectionIcon(draft.icon);
  return (
    <div className="space-y-3 rounded-2xl border bg-muted/20 p-3">
      <div className="flex items-center gap-2 font-bold"><Icon className="h-4 w-4 text-primary" /> {draft.name || "بخش بدون نام"} — ثبت جدید</div>
      {draft.patientLink !== "none" && (
        <div className="space-y-1">
          <Label>بیمار{draft.patientLink === "required" && <span className="text-destructive"> *</span>}</Label>
          <div className="h-9 rounded-md border bg-background px-3 py-2 text-xs text-muted-foreground">جستجوی بیمار…</div>
        </div>
      )}
      {draft.fields.map((f) => (
        <div key={f.key} className="space-y-1">
          <Label>{f.label || "—"}{f.required && <span className="text-destructive"> *</span>}</Label>
          {f.type === "textarea" ? (
            <div className="h-16 rounded-md border bg-background" />
          ) : f.type === "checkbox" ? (
            <Switch disabled />
          ) : f.type === "multiselect" ? (
            <div className="flex flex-wrap gap-1">{f.options.map((o) => <span key={o} className="rounded-full border bg-background px-2 py-0.5 text-xs">{o}</span>)}</div>
          ) : f.type === "photo" ? (
            <div className="grid h-16 w-16 place-items-center rounded-xl border-2 border-dashed text-[10px] text-muted-foreground">عکس</div>
          ) : f.type === "signature" ? (
            <div className="space-y-1">
              {f.content && <div className="line-clamp-3 rounded-md border bg-background p-2 text-[11px] text-muted-foreground">{f.content}</div>}
              <div className="grid h-16 place-items-center rounded-xl border-2 border-dashed bg-white text-[10px] text-muted-foreground">کادر امضا</div>
            </div>
          ) : f.type === "info" ? (
            <div className="rounded-md border-r-4 border-primary bg-primary/5 p-2 text-[11px] text-muted-foreground line-clamp-3">{f.content}</div>
          ) : f.type === "table" ? (
            <div className="flex gap-1 overflow-x-auto rounded-md border bg-background p-2 text-[10px]">
              {(f.columns ?? []).map((c) => <span key={c.key} className="shrink-0 rounded bg-muted px-1.5 py-0.5">{c.label}</span>)}
              <span className="shrink-0 text-muted-foreground">＋ ردیف</span>
            </div>
          ) : f.type === "bodymap" ? (
            <div className="grid h-20 place-items-center rounded-xl border bg-white text-[11px] text-muted-foreground">{f.map === "body" ? "تصویر بدن" : "تصویر صورت"} — نقطه‌گذاری</div>
          ) : (
            <div className="flex h-9 items-center rounded-md border bg-background px-3 text-xs text-muted-foreground">
              {f.type === "select" ? f.options[0] ?? "انتخاب" : f.type === "date" ? "۱۴۰۵/۰۱/۰۱" : f.type === "service" ? (f.multiple ? "＋ افزودن خدمت — جمع مبلغ" : "انتخاب خدمت — قیمت") : f.type === "product" ? "＋ افزودن کالا از انبار" : f.type === "appointment" ? "☐ ثبت نوبت بعدی — تاریخ و ساعت" : f.type === "staff" ? "انتخاب کارمند / پزشک" : f.type === "payment" ? "☐ همین الان در صندوق ثبت شود" : f.type === "expense" ? "مبلغ هزینه — دسته" : f.type === "formula" ? `= محاسبهٔ خودکار ${f.unit}` : f.unit || ""}
            </div>
          )}
          {f.showIf && <p className="text-[10px] text-primary">نمایش شرطی</p>}
          {f.help && <p className="text-[11px] text-muted-foreground">{f.help}</p>}
        </div>
      ))}
    </div>
  );
}

function SmsSettingsEditor({
  templates, aftercare, labels, onChange,
}: {
  templates: SmsTemplate[];
  aftercare: SectionAftercare | null;
  labels: string[];
  onChange: (p: { smsTemplates?: SmsTemplate[]; aftercare?: SectionAftercare | null }) => void;
}) {
  const setT = (i: number, p: Partial<SmsTemplate>) => onChange({ smsTemplates: templates.map((t, j) => (j === i ? { ...t, ...p } : t)) });
  const vars = ["نام", "مطب", ...labels];
  return (
    <div className="space-y-3 rounded-xl border p-3">
      <div className="text-sm font-medium">پیامک به بیمار</div>
      <label className="flex items-center gap-2 text-sm">
        <Switch checked={Boolean(aftercare)} onCheckedChange={(on) => onChange({ aftercare: on ? { enabled: true, days: 1, text: "{نام} عزیز، ", patternCode: "" } : null })} />
        پیامک خودکار مراقبت پس از درمان
      </label>
      {aftercare && (
        <div className="space-y-2 rounded-lg bg-muted/50 p-2">
          <div className="flex items-center gap-2 text-xs">
            <Input className="h-8 w-16 text-center" inputMode="numeric" value={toPersianDigits(String(aftercare.days))}
              onChange={(e) => onChange({ aftercare: { ...aftercare, days: Math.min(60, Number(e.target.value.replace(/[۰-۹]/g, (x) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(x))).replace(/\D/g, "")) || 0) } })} />
            <span>روز بعد از ثبت (۰ = همان روز)، از ساعت ارسال خودکار پیامک‌های مطب</span>
          </div>
          <Textarea rows={3} value={aftercare.text} maxLength={500} onChange={(e) => onChange({ aftercare: { ...aftercare, text: e.target.value } })} />
          <Input className="h-8" dir="ltr" placeholder="کد پترن (اگر ارسال خدماتی است)" value={aftercare.patternCode} onChange={(e) => onChange({ aftercare: { ...aftercare, patternCode: e.target.value } })} />
        </div>
      )}
      <div className="space-y-2">
        <div className="text-xs text-muted-foreground">متن‌های آماده برای دکمهٔ «پیامک» روی هر رکورد:</div>
        {templates.map((t, i) => (
          <div key={i} className="space-y-1 rounded-lg bg-muted/50 p-2">
            <div className="flex gap-2">
              <Input className="h-8" placeholder="عنوان" value={t.title} maxLength={40} onChange={(e) => setT(i, { title: e.target.value })} />
              <button type="button" onClick={() => onChange({ smsTemplates: templates.filter((_, j) => j !== i) })} className="rounded p-1 text-destructive hover:bg-destructive/10" aria-label="حذف متن">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <Textarea rows={2} value={t.text} maxLength={500} onChange={(e) => setT(i, { text: e.target.value })} />
          </div>
        ))}
        <Button type="button" size="sm" variant="outline" disabled={templates.length >= 10} onClick={() => onChange({ smsTemplates: [...templates, { title: "", text: "{نام} عزیز، " }] })}>
          <Plus className="h-4 w-4" /> متن آماده
        </Button>
      </div>
      <p className="text-[11px] text-muted-foreground">متغیرها: {vars.map((v) => `{${v}}`).join("  ")}</p>
    </div>
  );
}

const DEFAULT_STATUSES: WorkflowStatus[] = [
  { key: "", label: "جدید", color: "slate" },
  { key: "", label: "در حال انجام", color: "amber" },
  { key: "", label: "انجام شد", color: "emerald" },
];

function WorkflowEditor({ value, onChange }: { value: SectionWorkflow | null; onChange: (w: SectionWorkflow | null) => void }) {
  const set = (i: number, p: Partial<WorkflowStatus>) => value && onChange({ ...value, statuses: value.statuses.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  return (
    <div className="space-y-2 rounded-xl border p-3">
      <label className="flex items-center gap-2 text-sm font-medium">
        <Switch checked={Boolean(value)} onCheckedChange={(on) => onChange(on ? { statuses: DEFAULT_STATUSES, assign: false } : null)} />
        گردش کار (وضعیت هر رکورد و نمای تابلو)
      </label>
      {value && (
        <>
          <p className="text-[11px] text-muted-foreground">هر رکورد یکی از این وضعیت‌ها را دارد (ترتیب = ستون‌های تابلو). رکورد تازه با وضعیت اول ساخته می‌شود.</p>
          {value.statuses.map((st, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input className="h-8" value={st.label} maxLength={30} onChange={(e) => set(i, { label: e.target.value })} />
              <div className="flex shrink-0 gap-1">
                {STATUS_COLOR_NAMES.map((c) => (
                  <button key={c} type="button" onClick={() => set(i, { color: c })} aria-label={c}
                    className={cn("h-5 w-5 rounded-full", statusStyle(c).dot, st.color === c ? "ring-2 ring-foreground ring-offset-1" : "")} />
                ))}
              </div>
              <button type="button" disabled={value.statuses.length <= 2} onClick={() => onChange({ ...value, statuses: value.statuses.filter((_, j) => j !== i) })}
                className="rounded p-1 text-destructive hover:bg-destructive/10 disabled:opacity-30" aria-label="حذف وضعیت">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
          <Button type="button" size="sm" variant="outline" disabled={value.statuses.length >= 8}
            onClick={() => onChange({ ...value, statuses: [...value.statuses, { key: "", label: "", color: STATUS_COLOR_NAMES[value.statuses.length % STATUS_COLOR_NAMES.length] }] })}>
            <Plus className="h-4 w-4" /> وضعیت
          </Button>
          <label className="flex items-center gap-2 text-xs">
            <Switch checked={value.assign} onCheckedChange={(on) => onChange({ ...value, assign: on })} /> هر رکورد به یک کارمند سپرده شود (مسئول)
          </label>
        </>
      )}
    </div>
  );
}

const SHOW_IF_LABELS: Record<ShowIfOp, string> = {
  is: "برابر باشد با", not: "برابر نباشد با", checked: "تیک خورده باشد", unchecked: "تیک نخورده باشد", filled: "پر شده باشد", empty: "خالی باشد",
};

function ShowIfEditor({ field: f, earlier, onChange }: { field: SectionField; earlier: SectionField[]; onChange: (p: Partial<SectionField>) => void }) {
  const candidates = earlier.filter((x) => x.type !== "info" && x.type !== "formula");
  const ctl = candidates.find((x) => x.key === f.showIf?.field);
  const ops: ShowIfOp[] = !ctl ? [] : ctl.type === "select" || ctl.type === "multiselect" ? ["is", "not", "filled", "empty"] : ctl.type === "checkbox" ? ["checked", "unchecked"] : ["filled", "empty"];
  if (!candidates.length) return null;
  return (
    <div className="space-y-2 rounded-xl border p-2">
      <label className="flex items-center gap-2 text-xs font-medium">
        <Switch
          checked={Boolean(f.showIf)}
          onCheckedChange={(on) => {
            if (!on) return onChange({ showIf: null });
            const c = candidates[candidates.length - 1];
            const op: ShowIfOp = c.type === "checkbox" ? "checked" : c.type === "select" || c.type === "multiselect" ? "is" : "filled";
            onChange({ showIf: { field: c.key, op, value: op === "is" ? c.options[0] ?? "" : "" } });
          }}
        />
        نمایش شرطی (فقط وقتی فیلد دیگری مقدار خاصی دارد)
      </label>
      {f.showIf && (
        <div className="grid gap-2 sm:grid-cols-3">
          <Select
            value={f.showIf.field}
            onValueChange={(k) => {
              const c = candidates.find((x) => x.key === k)!;
              const op: ShowIfOp = c.type === "checkbox" ? "checked" : c.type === "select" || c.type === "multiselect" ? "is" : "filled";
              onChange({ showIf: { field: k, op, value: op === "is" ? c.options[0] ?? "" : "" } });
            }}
          >
            <SelectTrigger className="text-xs"><SelectValue placeholder="فیلد" /></SelectTrigger>
            <SelectContent>{candidates.map((c) => <SelectItem key={c.key} value={c.key}>{c.label || "بدون نام"}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={f.showIf.op} onValueChange={(op) => onChange({ showIf: { ...f.showIf!, op: op as ShowIfOp, value: op === "is" || op === "not" ? f.showIf!.value || ctl?.options[0] || "" : "" } })}>
            <SelectTrigger className="text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>{ops.map((o) => <SelectItem key={o} value={o}>{SHOW_IF_LABELS[o]}</SelectItem>)}</SelectContent>
          </Select>
          {(f.showIf.op === "is" || f.showIf.op === "not") && ctl && (
            <Select value={f.showIf.value || undefined} onValueChange={(v) => onChange({ showIf: { ...f.showIf!, value: v } })}>
              <SelectTrigger className="text-xs"><SelectValue placeholder="گزینه" /></SelectTrigger>
              <SelectContent>{ctl.options.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}</SelectContent>
            </Select>
          )}
        </div>
      )}
    </div>
  );
}

function FormulaEditor({ field: f, earlier, onChange }: { field: SectionField; earlier: SectionField[]; onChange: (p: Partial<SectionField>) => void }) {
  const numeric = earlier.filter((x) => NUMERIC_TYPES.has(x.type));
  const text = formulaToLabels(f.formula ?? "", earlier);
  return (
    <div className="space-y-2 rounded-xl border p-2">
      <Label className="text-xs">فرمول</Label>
      <Input dir="rtl" value={text} onChange={(e) => onChange({ formula: formulaFromLabels(e.target.value, earlier) })} placeholder="{تعداد واحد} * {قیمت هر واحد}" />
      {numeric.length ? (
        <div className="flex flex-wrap gap-1">
          {numeric.map((x) => (
            <button key={x.key} type="button" onClick={() => onChange({ formula: `${f.formula ?? ""}{${x.key}}` })} className="rounded-full border bg-background px-2 py-0.5 text-[11px] hover:bg-muted">
              ＋ {x.label}
            </button>
          ))}
          {["+", "-", "×", "÷", "(", ")"].map((op) => (
            <button key={op} type="button" onClick={() => onChange({ formula: `${f.formula ?? ""} ${op === "×" ? "*" : op === "÷" ? "/" : op} ` })} className="w-7 rounded-full border bg-background py-0.5 text-[11px] hover:bg-muted">
              {op}
            </button>
          ))}
        </div>
      ) : (
        <p className="text-[11px] text-amber-700">اول فیلد عددی (عدد، مبلغ، خدمت، بله/خیر…) را بالاتر از این فیلد بسازید.</p>
      )}
      <p className="text-[11px] text-muted-foreground">
        عدد، {"{نام فیلد}"} و + − × ÷ ( ) و ٪ (مثلاً {"{مبلغ} * 10 %"}). مقدار «خدمت» جمع قیمت‌ها، «بله/خیر» یک یا صفر است.
      </p>
      <div className="flex items-center gap-2 text-xs">
        <span className="shrink-0">واحد نتیجه:</span>
        <Input className="h-8 w-32" value={f.unit} onChange={(e) => onChange({ unit: e.target.value })} maxLength={15} placeholder="تومان، واحد…" />
      </div>
    </div>
  );
}

function ColumnsEditor({ columns, onChange }: { columns: TableColumn[]; onChange: (c: TableColumn[]) => void }) {
  const set = (i: number, p: Partial<TableColumn>) => onChange(columns.map((c, j) => (j === i ? { ...c, ...p } : c)));
  return (
    <div className="space-y-2 rounded-xl border p-2">
      <Label className="text-xs">ستون‌های جدول (حداکثر ۸)</Label>
      {columns.map((c, i) => (
        <div key={c.key} className="space-y-1 rounded-lg bg-muted/40 p-2">
          <div className="flex items-center gap-2">
            <Input className="h-8" value={c.label} placeholder="نام ستون" maxLength={40} onChange={(e) => set(i, { label: e.target.value })} />
            <Select value={c.type} onValueChange={(t) => set(i, { type: t as TableColumnType })}>
              <SelectTrigger className="h-8 w-28 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>{(Object.keys(TABLE_COLUMN_LABELS) as TableColumnType[]).map((t) => <SelectItem key={t} value={t}>{TABLE_COLUMN_LABELS[t]}</SelectItem>)}</SelectContent>
            </Select>
            <button type="button" onClick={() => onChange(columns.filter((_, j) => j !== i))} className="rounded p-1 text-destructive hover:bg-destructive/10" aria-label="حذف ستون">
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
          {c.type === "select" && (
            <Input className="h-8 text-xs" placeholder="گزینه‌ها با ویرگول: کم، متوسط، زیاد" defaultValue={c.options.join("، ")}
              onChange={(e) => set(i, { options: e.target.value.split(/[،,]/).map((x) => x.trim()).filter(Boolean) })} />
          )}
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" disabled={columns.length >= 8}
        onClick={() => onChange([...columns, { key: randomColumnKey(), label: "", type: "text", options: [] }])}>
        <Plus className="h-4 w-4" /> ستون
      </Button>
    </div>
  );
}

// ── Menu layout ────────────────────────────────────────────────────────────────
interface MenuLayout { order: string[]; hidden: string[]; labels: Record<string, string> }

export function MenuTab({ api }: { api: AdminApi }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const menu = useQuery({ queryKey: ["pa", "menu"], queryFn: () => api.call<MenuLayout>("/menu") });
  const sections = useQuery({ queryKey: ["pa", "sections"], queryFn: () => api.call<{ sections: AdminSection[] }>("/sections") });
  const [layout, setLayout] = useState<MenuLayout | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (menu.data) setLayout(menu.data); }, [menu.data]);

  const groups = useMemo(() => {
    const all: { key: string; label: string; group: string; icon: React.ElementType }[] = [
      ...navItems.map((n) => ({ key: n.href, label: n.label, group: n.group, icon: n.icon })),
      ...(sections.data?.sections ?? []).map((s) => ({ key: `cs:${s.key}`, label: s.name, group: "custom", icon: sectionIcon(s.icon) })),
    ];
    const idx = new Map((layout?.order ?? []).map((k, i) => [k, i]));
    const sorted = all.map((x, i) => ({ x, i })).sort((a, b) => {
      const ka = idx.get(a.x.key);
      const kb = idx.get(b.x.key);
      if (ka !== undefined && kb !== undefined) return ka - kb;
      if (ka !== undefined) return -1;
      if (kb !== undefined) return 1;
      return a.i - b.i;
    }).map(({ x }) => x);
    const names: Record<string, string> = { daily: "روزانه", custom: "بخش‌های ویژه", finance: "مالی و حسابداری", services: "خدمات و انبار", clients: "ارتباط با مراجعین", admin: "مدیریت و تنظیمات" };
    return Object.entries(names).map(([g, name]) => ({ g, name, items: sorted.filter((x) => x.group === g) })).filter((x) => x.items.length);
  }, [layout, sections.data]);

  if (!layout) return <Spinner className="mx-auto mt-12 size-6" />;

  const flat = groups.flatMap((g) => g.items.map((i) => i.key));
  const move = (key: string, dir: -1 | 1) => {
    const g = groups.find((x) => x.items.some((i) => i.key === key))!;
    const keys = g.items.map((i) => i.key);
    const i = keys.indexOf(key);
    const j = i + dir;
    if (j < 0 || j >= keys.length) return;
    [keys[i], keys[j]] = [keys[j], keys[i]];
    const order = flat.filter((k) => !keys.includes(k));
    setLayout({ ...layout, order: [...keys, ...order] });
  };

  async function save(next: MenuLayout) {
    setBusy(true);
    try {
      const r = await api.call<MenuLayout>("/menu", { method: "PUT", body: JSON.stringify(next) });
      qc.setQueryData(["pa", "menu"], r);
      toast({ title: "چیدمان منو ذخیره شد", description: "مطب‌ها با تازه‌کردن صفحه منوی جدید را می‌بینند." });
    } catch (err) {
      toast({ title: "ذخیره نشد", description: errText(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm text-muted-foreground">ترتیب، نام و نمایش آیتم‌های منوی همهٔ مطب‌ها. آیتم پنهان برای هیچ مطبی دیده نمی‌شود (دسترسی‌ها همچنان برقرارند).</p>
        <div className="flex shrink-0 gap-2">
          <Button variant="ghost" onClick={() => save({ order: [], hidden: [], labels: {} })} disabled={busy}>پیش‌فرض</Button>
          <Button onClick={() => save(layout)} disabled={busy}>ذخیره</Button>
        </div>
      </div>
      <div className="grid min-h-0 flex-1 gap-3 overflow-y-auto md:grid-cols-2">
        {groups.map((g) => (
          <Card key={g.g} className="h-fit">
            <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-sm"><LayoutList className="h-4 w-4" /> {g.name}</CardTitle></CardHeader>
            <CardContent className="space-y-1">
              {g.items.map((item, i) => {
                const hidden = layout.hidden.includes(item.key);
                const Icon = item.icon;
                return (
                  <div key={item.key} className={cn("flex items-center gap-1.5 rounded-lg border p-1", hidden && "opacity-50")}>
                    <div className="flex flex-col">
                      <button type="button" className="rounded p-0.5 hover:bg-muted disabled:opacity-30" disabled={i === 0} onClick={() => move(item.key, -1)} aria-label="بالا"><ArrowUp className="h-3 w-3" /></button>
                      <button type="button" className="rounded p-0.5 hover:bg-muted disabled:opacity-30" disabled={i === g.items.length - 1} onClick={() => move(item.key, 1)} aria-label="پایین"><ArrowDown className="h-3 w-3" /></button>
                    </div>
                    <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <Input
                      className="h-8 flex-1"
                      value={layout.labels[item.key] ?? ""}
                      placeholder={item.label}
                      maxLength={40}
                      onChange={(e) => {
                        const labels = { ...layout.labels };
                        if (e.target.value) labels[item.key] = e.target.value;
                        else delete labels[item.key];
                        setLayout({ ...layout, labels });
                      }}
                    />
                    <button
                      type="button"
                      className="rounded p-1.5 hover:bg-muted disabled:opacity-30"
                      disabled={item.key === "/"}
                      onClick={() => setLayout({ ...layout, hidden: hidden ? layout.hidden.filter((k) => k !== item.key) : [...layout.hidden, item.key] })}
                      aria-label={hidden ? "نمایش" : "پنهان"}
                      title={hidden ? "نمایش" : "پنهان"}
                    >
                      {hidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
