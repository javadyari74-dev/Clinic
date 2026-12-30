// پنل مدیر سامانه: درآمد و پرداخت‌ها، درخواست‌های خرید، کدهای تخفیف، اطلاعیه‌ها و پشتیبان سرور.
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Download, HardDrive, Megaphone, Pencil, Plus, RefreshCw, Ticket, Trash2, Wallet, X } from "lucide-react";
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
import { PersianDatePicker } from "@/components/persian-date-picker";
import { useToast } from "@/hooks/use-toast";
import { API_BASE } from "@/hooks/use-platform";
import { formatShamsiDate, toPersianDigits } from "@/lib/format";
import { cn } from "@/lib/utils";
import { periodLength } from "@/lib/plan-period";
import type { AdminApi } from "./platform-admin-sections";

const fa = (n: number | string) => toPersianDigits(typeof n === "number" ? n.toLocaleString("en-US") : n);
const toman = (n: number) => `${fa(n)} تومان`;
const errText = (err: unknown) => (err instanceof Error ? err.message : undefined);
const digits = (s: string) => s.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[^0-9]/g, "");

// تاریخ میلادی YYYY-MM-DD (خروجی PersianDatePicker) ↔ ثانیهٔ یونیکس در تهران
const isoToSec = (iso: string, endOfDay = false) => (iso ? Math.floor(new Date(`${iso}T${endOfDay ? "23:59:59" : "00:00:00"}+03:30`).getTime() / 1000) : null);
const secToIso = (sec: number | null) => (sec ? new Date(sec * 1000 + 12600_000).toISOString().slice(0, 10) : "");

interface PlanOption { key: string; name: string; isFree: boolean; priceToman: number; durationDays: number }
interface TenantOption { id: number; code: string; name: string }

function usePlanOptions(api: AdminApi) {
  return useQuery({ queryKey: ["pa", "plan-options"], queryFn: () => api.call<PlanOption[]>("/plan-options") });
}
function useTenantOptions(api: AdminApi) {
  return useQuery({ queryKey: ["pa", "tenant-options"], queryFn: () => api.call<TenantOption[]>("/tenant-options") });
}

function TenantPicker({ api, value, onChange }: { api: AdminApi; value: number | null; onChange: (id: number) => void }) {
  const tenants = useTenantOptions(api);
  const [q, setQ] = useState("");
  const list = useMemo(() => {
    const all = tenants.data ?? [];
    const s = q.trim();
    return (s ? all.filter((t) => t.name.includes(s) || t.code.includes(s)) : all).slice(0, 50);
  }, [tenants.data, q]);
  const selected = tenants.data?.find((t) => t.id === value);
  return (
    <div className="space-y-1">
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={selected ? `${selected.name} (${selected.code})` : "جستجوی مطب: نام یا کد"} />
      {(q || !selected) && (
        <div className="max-h-36 overflow-y-auto rounded-lg border">
          {list.map((t) => (
            <button key={t.id} type="button" onClick={() => { onChange(t.id); setQ(""); }} className={cn("flex w-full justify-between px-2 py-1 text-right text-sm hover:bg-muted", t.id === value && "bg-primary/10")}>
              <span className="truncate">{t.name}</span>
              <span className="font-mono text-xs text-muted-foreground" dir="ltr">{t.code}</span>
            </button>
          ))}
          {list.length === 0 && <div className="p-2 text-center text-xs text-muted-foreground">مطبی پیدا نشد</div>}
        </div>
      )}
    </div>
  );
}

// ── Sales: revenue, purchase requests, payments, discount codes ─────────────────
const BUSINESS_SECTIONS = [
  { key: "requests", label: "درخواست‌ها" },
  { key: "payments", label: "پرداخت‌ها" },
  { key: "codes", label: "کد تخفیف" },
] as const;

export function SalesTab({ api }: { api: AdminApi }) {
  const [section, setSection] = useState<(typeof BUSINESS_SECTIONS)[number]["key"]>("requests");
  const revenue = useQuery({
    queryKey: ["pa", "revenue"],
    queryFn: () => api.call<{ total: number; count: number; last30: number; pendingRequests: number; byMonth: { m: string; s: number }[] }>("/revenue"),
  });
  const r = revenue.data;
  const max = Math.max(1, ...(r?.byMonth ?? []).map((x) => x.s));
  return (
    <div className="flex h-full flex-col gap-3">
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-xl border bg-card px-3 py-2"><div className="text-xs text-muted-foreground">درآمد ۳۰ روز</div><div className="truncate font-bold">{r ? toman(r.last30) : "—"}</div></div>
        <div className="rounded-xl border bg-card px-3 py-2"><div className="text-xs text-muted-foreground">کل درآمد</div><div className="truncate font-bold">{r ? toman(r.total) : "—"}</div></div>
        <div className="rounded-xl border bg-card px-3 py-2"><div className="text-xs text-muted-foreground">درخواست در انتظار</div><div className={cn("font-bold", r?.pendingRequests && "text-primary")}>{r ? fa(r.pendingRequests) : "—"}</div></div>
      </div>
      {r && r.byMonth.length > 1 && (
        <div className="hidden h-20 items-end gap-1 rounded-xl border bg-card p-2 md:flex" aria-label="درآمد ماهانه">
          {r.byMonth.map((x) => (
            <div key={x.m} className="flex flex-1 flex-col items-center gap-0.5" title={`${x.m}: ${toman(x.s)}`}>
              <div className="w-full rounded-t bg-primary/70" style={{ height: `${Math.max(4, (x.s / max) * 52)}px` }} />
              <span className="text-[9px] text-muted-foreground">{fa(x.m.slice(5))}</span>
            </div>
          ))}
        </div>
      )}
      <div className="grid grid-cols-3 gap-1 rounded-full bg-muted p-1">
        {BUSINESS_SECTIONS.map((x) => (
          <button key={x.key} type="button" onClick={() => setSection(x.key)} className={cn("rounded-full py-1 text-xs", section === x.key ? "bg-background font-bold shadow" : "text-muted-foreground")}>
            {x.label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {section === "requests" && <RequestsList api={api} />}
        {section === "payments" && <PaymentsList api={api} />}
        {section === "codes" && <DiscountCodes api={api} />}
      </div>
    </div>
  );
}

interface PurchaseRequest {
  id: number;
  tenant_id: number;
  tenant_name: string | null;
  tenant_code: string | null;
  tenant_phone: string | null;
  plan_key: string;
  plan_name: string | null;
  /** SMS pack request: how many SMS are added on approval */
  sms_count?: number | null;
  discount_code: string | null;
  price: number;
  final_price: number;
  note: string | null;
  status: "pending" | "approved" | "rejected";
  admin_note: string | null;
  created_at: number;
  decided_at: number | null;
}

function RequestsList({ api }: { api: AdminApi }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [status, setStatus] = useState<"pending" | "all">("pending");
  const list = useQuery({
    queryKey: ["pa", "purchase-requests", status],
    queryFn: () => api.call<PurchaseRequest[]>(`/purchase-requests${status === "pending" ? "?status=pending" : ""}`),
  });
  const [approving, setApproving] = useState<PurchaseRequest | null>(null);
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["pa", "purchase-requests"] });
    void qc.invalidateQueries({ queryKey: ["pa", "revenue"] });
    void qc.invalidateQueries({ queryKey: ["pa", "payments"] });
    void qc.invalidateQueries({ queryKey: ["pa", "tenants"] });
  };
  async function decide(r: PurchaseRequest, action: "approve" | "reject") {
    setBusy(true);
    try {
      await api.call(`/purchase-requests/${r.id}/${action}`, {
        method: "POST",
        body: JSON.stringify(action === "approve" ? { amount: amount ? Number(digits(amount)) : undefined, reference } : {}),
      });
      toast({ title: action === "approve" ? "تأیید شد؛ اشتراک مطب فعال شد" : "رد شد" });
      setApproving(null);
      refresh();
    } catch (err) {
      toast({ title: "انجام نشد", description: errText(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }
  const rows = list.data ?? [];
  return (
    <div className="space-y-2">
      <div className="flex justify-end gap-1">
        <Button size="sm" variant={status === "pending" ? "default" : "ghost"} onClick={() => setStatus("pending")}>در انتظار</Button>
        <Button size="sm" variant={status === "all" ? "default" : "ghost"} onClick={() => setStatus("all")}>همه</Button>
      </div>
      {list.isLoading && <Spinner className="mx-auto mt-6 size-6" />}
      {!list.isLoading && rows.length === 0 && <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">درخواستی نیست</div>}
      {rows.map((r) => (
        <div key={r.id} className="rounded-xl border bg-card p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate font-bold">{r.tenant_name} <span className="font-mono text-xs font-normal text-muted-foreground" dir="ltr">{r.tenant_code}</span></div>
              <div className="text-xs text-muted-foreground">
                {r.plan_name ?? r.plan_key} · {toman(r.final_price)}
                {r.discount_code && <> (کد <span dir="ltr">{r.discount_code}</span>، قیمت اصلی {toman(r.price)})</>}
                {" · "}{formatShamsiDate(r.created_at, true)}
              </div>
              {r.note && <div className="mt-1 whitespace-pre-line text-xs">یادداشت مطب: {r.note}</div>}
            </div>
            {r.status === "pending" ? (
              <div className="flex gap-1">
                <Button size="sm" variant="ghost" className="text-destructive" disabled={busy} onClick={() => decide(r, "reject")}><X className="h-4 w-4" /> رد</Button>
                <Button size="sm" disabled={busy} onClick={() => { setApproving(r); setAmount(String(r.final_price)); setReference(""); }}><Check className="h-4 w-4" /> تأیید</Button>
              </div>
            ) : (
              <Badge variant={r.status === "approved" ? "default" : "secondary"}>{r.status === "approved" ? "تأیید شد" : "رد شد"}</Badge>
            )}
          </div>
        </div>
      ))}
      <Dialog open={Boolean(approving)} onOpenChange={(o) => !o && setApproving(null)}>
        <DialogContent dir="rtl" className="max-w-sm">
          <DialogHeader><DialogTitle>تأیید پرداخت {approving?.tenant_name}</DialogTitle></DialogHeader>
          <div className="space-y-2 text-sm">
            <p className="text-muted-foreground">
              {approving?.sms_count
                ? `پس از تأیید، پرداخت ثبت و ${fa(approving.sms_count)} پیامک به حساب مطب اضافه می‌شود.`
                : `پس از تأیید، پرداخت ثبت و اشتراک «${approving?.plan_name ?? ""}» برای مطب فعال/تمدید می‌شود.`}
            </p>
            <div className="space-y-1"><Label className="text-xs">مبلغ دریافتی (تومان)</Label><Input dir="ltr" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
            <div className="space-y-1"><Label className="text-xs">شمارهٔ پیگیری (اختیاری)</Label><Input dir="ltr" value={reference} onChange={(e) => setReference(e.target.value)} /></div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => setApproving(null)}>انصراف</Button>
            <Button disabled={busy} onClick={() => approving && decide(approving, "approve")}>تأیید و فعال‌سازی</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

interface PaymentRow {
  id: number;
  tenant_id: number;
  tenant_name: string | null;
  tenant_code: string | null;
  amount: number;
  method: string;
  plan_key: string | null;
  discount_code: string | null;
  reference: string | null;
  note: string | null;
  paid_at: number;
  created_by: string | null;
}

function PaymentsList({ api }: { api: AdminApi }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const payments = useQuery({ queryKey: ["pa", "payments"], queryFn: () => api.call<{ payments: PaymentRow[]; methods: Record<string, string> }>("/payments") });
  const plans = usePlanOptions(api);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ tenantId: null as number | null, amount: "", method: "card", planKey: "", grant: true, reference: "", note: "" });
  const [busy, setBusy] = useState(false);
  const methods = payments.data?.methods ?? {};
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["pa", "payments"] });
    void qc.invalidateQueries({ queryKey: ["pa", "revenue"] });
    void qc.invalidateQueries({ queryKey: ["pa", "tenants"] });
  };
  async function add() {
    setBusy(true);
    try {
      await api.call("/payments", { method: "POST", body: JSON.stringify({ ...form, amount: Number(digits(form.amount)), planKey: form.planKey || null }) });
      toast({ title: form.planKey && form.grant ? "پرداخت ثبت و اشتراک فعال شد" : "پرداخت ثبت شد" });
      setAdding(false);
      refresh();
    } catch (err) {
      toast({ title: "ثبت نشد", description: errText(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }
  async function remove(p: PaymentRow) {
    if (!confirm("این پرداخت از گزارش درآمد حذف شود؟ (اشتراک مطب تغییری نمی‌کند)")) return;
    try {
      await api.call(`/payments/${p.id}`, { method: "DELETE" });
      refresh();
    } catch (err) {
      toast({ title: "حذف نشد", description: errText(err), variant: "destructive" });
    }
  }
  const paid = (plans.data ?? []).filter((p) => !p.isFree);
  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <Button size="sm" onClick={() => { setForm({ tenantId: null, amount: "", method: "card", planKey: "", grant: true, reference: "", note: "" }); setAdding(true); }}>
          <Plus className="h-4 w-4" /> ثبت پرداخت دستی
        </Button>
      </div>
      {payments.isLoading && <Spinner className="mx-auto mt-6 size-6" />}
      {!payments.isLoading && (payments.data?.payments.length ?? 0) === 0 && <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">پرداختی ثبت نشده است</div>}
      {(payments.data?.payments ?? []).map((p) => (
        <div key={p.id} className="flex items-center gap-2 rounded-xl border bg-card p-2 text-sm">
          <Wallet className="h-4 w-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">{p.tenant_name ?? "—"} · {toman(p.amount)}</div>
            <div className="truncate text-xs text-muted-foreground">
              {methods[p.method] ?? p.method}{p.plan_key ? ` · ${p.plan_key.startsWith("sms:") ? "بستهٔ پیامک" : p.plan_key}` : ""}{p.reference ? ` · پیگیری ${p.reference}` : ""} · {formatShamsiDate(p.paid_at)}
            </div>
          </div>
          <Button size="icon" variant="ghost" className="text-destructive" onClick={() => remove(p)} aria-label="حذف"><Trash2 className="h-4 w-4" /></Button>
        </div>
      ))}
      <Dialog open={adding} onOpenChange={(o) => !o && setAdding(false)}>
        <DialogContent dir="rtl" className="flex max-h-[92vh] max-w-md flex-col overflow-hidden">
          <DialogHeader><DialogTitle>ثبت پرداخت</DialogTitle></DialogHeader>
          <div className="-mx-1 min-h-0 flex-1 space-y-2 overflow-y-auto px-1 text-sm">
            <div className="space-y-1"><Label className="text-xs">مطب</Label><TenantPicker api={api} value={form.tenantId} onChange={(id) => setForm({ ...form, tenantId: id })} /></div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1"><Label className="text-xs">مبلغ (تومان)</Label><Input dir="ltr" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></div>
              <div className="space-y-1">
                <Label className="text-xs">روش</Label>
                <Select value={form.method} onValueChange={(v) => setForm({ ...form, method: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(methods).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">بابت اشتراک (اختیاری)</Label>
              <Select value={form.planKey || "none"} onValueChange={(v) => {
                const plan = paid.find((p) => p.key === v);
                setForm({ ...form, planKey: v === "none" ? "" : v, amount: form.amount || (plan ? String(plan.priceToman) : "") });
              }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">— فقط ثبت مبلغ —</SelectItem>
                  {paid.map((p) => <SelectItem key={p.key} value={p.key}>{p.name} ({periodLength(p.durationDays)})</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {form.planKey && (
              <label className="flex items-center gap-2 text-xs"><Switch checked={form.grant} onCheckedChange={(on) => setForm({ ...form, grant: on })} /> همین الان اشتراک را فعال/تمدید کن</label>
            )}
            <div className="space-y-1"><Label className="text-xs">شمارهٔ پیگیری</Label><Input dir="ltr" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} /></div>
            <div className="space-y-1"><Label className="text-xs">یادداشت</Label><Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => setAdding(false)}>انصراف</Button>
            <Button disabled={busy || !form.tenantId || !digits(form.amount)} onClick={add}>ثبت</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

interface DiscountCode {
  code: string;
  percent: number | null;
  amount: number | null;
  plans: string[] | null;
  maxUses: number | null;
  used: number;
  expiresAt: number | null;
  active: boolean;
  note: string;
}

function DiscountCodes({ api }: { api: AdminApi }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const codes = useQuery({ queryKey: ["pa", "discount-codes"], queryFn: () => api.call<DiscountCode[]>("/discount-codes") });
  const plans = usePlanOptions(api);
  const [editing, setEditing] = useState<(DiscountCode & { isNew?: boolean }) | null>(null);
  const [kind, setKind] = useState<"percent" | "amount">("percent");
  const [busy, setBusy] = useState(false);
  const refresh = () => void qc.invalidateQueries({ queryKey: ["pa", "discount-codes"] });
  const open = (c: DiscountCode | null) => {
    const v = c ?? { code: "", percent: 10, amount: null, plans: null, maxUses: null, used: 0, expiresAt: null, active: true, note: "", isNew: true };
    setKind(v.amount !== null ? "amount" : "percent");
    setEditing(v);
  };
  async function save() {
    if (!editing) return;
    setBusy(true);
    const body = { ...editing, percent: kind === "percent" ? editing.percent : null, amount: kind === "amount" ? editing.amount : null };
    try {
      if (editing.isNew) await api.call("/discount-codes", { method: "POST", body: JSON.stringify(body) });
      else await api.call(`/discount-codes/${encodeURIComponent(editing.code)}`, { method: "PUT", body: JSON.stringify(body) });
      toast({ title: "کد تخفیف ذخیره شد" });
      setEditing(null);
      refresh();
    } catch (err) {
      toast({ title: "ذخیره نشد", description: errText(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }
  async function remove(c: DiscountCode) {
    if (!confirm(`کد ${c.code} حذف شود؟`)) return;
    try {
      await api.call(`/discount-codes/${encodeURIComponent(c.code)}`, { method: "DELETE" });
      refresh();
    } catch (err) {
      toast({ title: "حذف نشد", description: errText(err), variant: "destructive" });
    }
  }
  const now = Date.now() / 1000;
  return (
    <div className="space-y-2">
      <div className="flex justify-end"><Button size="sm" onClick={() => open(null)}><Plus className="h-4 w-4" /> کد جدید</Button></div>
      {codes.isLoading && <Spinner className="mx-auto mt-6 size-6" />}
      {!codes.isLoading && (codes.data?.length ?? 0) === 0 && <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">کد تخفیفی ندارید</div>}
      {(codes.data ?? []).map((c) => {
        const expired = c.expiresAt !== null && c.expiresAt < now;
        const full = c.maxUses !== null && c.used >= c.maxUses;
        return (
          <div key={c.code} className={cn("flex items-center gap-2 rounded-xl border bg-card p-2 text-sm", (!c.active || expired || full) && "opacity-60")}>
            <Ticket className="h-4 w-4 shrink-0 text-primary" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono font-bold" dir="ltr">{c.code}</span>
                <Badge variant="secondary">{c.percent !== null ? `${fa(c.percent)}٪` : toman(c.amount ?? 0)}</Badge>
                {expired && <Badge variant="outline">منقضی</Badge>}
                {full && <Badge variant="outline">تمام شده</Badge>}
                {!c.active && <Badge variant="outline">غیرفعال</Badge>}
              </div>
              <div className="truncate text-xs text-muted-foreground">
                استفاده {fa(c.used)}{c.maxUses !== null ? ` از ${fa(c.maxUses)}` : ""}
                {c.expiresAt ? ` · تا ${formatShamsiDate(c.expiresAt)}` : ""}
                {c.note ? ` · ${c.note}` : ""}
              </div>
            </div>
            <Button size="icon" variant="ghost" onClick={() => open(c)} aria-label="ویرایش"><Pencil className="h-4 w-4" /></Button>
            <Button size="icon" variant="ghost" className="text-destructive" onClick={() => remove(c)} aria-label="حذف"><Trash2 className="h-4 w-4" /></Button>
          </div>
        );
      })}
      <Dialog open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent dir="rtl" className="flex max-h-[92vh] max-w-md flex-col overflow-hidden">
          <DialogHeader><DialogTitle>{editing?.isNew ? "کد تخفیف جدید" : `کد ${editing?.code}`}</DialogTitle></DialogHeader>
          {editing && (
            <div className="-mx-1 min-h-0 flex-1 space-y-2 overflow-y-auto px-1 text-sm">
              {editing.isNew && (
                <div className="space-y-1">
                  <Label className="text-xs">کد (حروف انگلیسی و عدد)</Label>
                  <Input dir="ltr" value={editing.code} onChange={(e) => setEditing({ ...editing, code: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, "") })} placeholder="NOWRUZ1405" maxLength={30} />
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <Select value={kind} onValueChange={(v) => setKind(v as "percent" | "amount")}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="percent">درصد</SelectItem><SelectItem value="amount">مبلغ ثابت (تومان)</SelectItem></SelectContent>
                </Select>
                {kind === "percent" ? (
                  <Input dir="ltr" value={editing.percent ?? ""} onChange={(e) => setEditing({ ...editing, percent: Number(digits(e.target.value)) || null })} placeholder="20" />
                ) : (
                  <Input dir="ltr" value={editing.amount ?? ""} onChange={(e) => setEditing({ ...editing, amount: Number(digits(e.target.value)) || null })} placeholder="100000" />
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1"><Label className="text-xs">حداکثر دفعات (خالی = نامحدود)</Label><Input dir="ltr" value={editing.maxUses ?? ""} onChange={(e) => setEditing({ ...editing, maxUses: Number(digits(e.target.value)) || null })} /></div>
                <div className="space-y-1"><Label className="text-xs">تا تاریخ (اختیاری)</Label><PersianDatePicker value={secToIso(editing.expiresAt)} onChange={(v) => setEditing({ ...editing, expiresAt: isoToSec(v, true) })} /></div>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">فقط برای این پلن‌ها (هیچ = همه)</Label>
                <div className="flex flex-wrap gap-1.5">
                  {(plans.data ?? []).filter((p) => !p.isFree).map((p) => {
                    const on = editing.plans?.includes(p.key) ?? false;
                    return (
                      <button key={p.key} type="button" onClick={() => {
                        const next = on ? (editing.plans ?? []).filter((x) => x !== p.key) : [...(editing.plans ?? []), p.key];
                        setEditing({ ...editing, plans: next.length ? next : null });
                      }} className={cn("rounded-full border px-3 py-1 text-xs", on ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}>
                        {p.name}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="space-y-1"><Label className="text-xs">یادداشت (برای خودتان)</Label><Input value={editing.note} onChange={(e) => setEditing({ ...editing, note: e.target.value })} maxLength={200} /></div>
              <label className="flex items-center gap-2 text-xs"><Switch checked={editing.active} onCheckedChange={(on) => setEditing({ ...editing, active: on })} /> فعال</label>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => setEditing(null)}>انصراف</Button>
            <Button disabled={busy} onClick={save}>ذخیره</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── Announcements ──────────────────────────────────────────────────────────────
interface Announcement {
  id: number;
  title: string;
  body: string;
  level: "info" | "success" | "warning";
  target: "all" | "free" | "paid" | "tenants";
  tenantIds: number[] | null;
  startsAt: number | null;
  endsAt: number | null;
  active: boolean;
  createdAt: number;
}

const LEVELS = { info: "اطلاع", success: "خبر خوب", warning: "هشدار" } as const;
const TARGETS = { all: "همهٔ مطب‌ها", free: "فقط رایگان‌ها", paid: "فقط مشترک‌ها", tenants: "مطب‌های انتخابی" } as const;

export function AnnouncementsTab({ api }: { api: AdminApi }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["pa", "announcements"], queryFn: () => api.call<Announcement[]>("/announcements") });
  const [editing, setEditing] = useState<(Omit<Announcement, "id" | "createdAt"> & { id?: number }) | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => void qc.invalidateQueries({ queryKey: ["pa", "announcements"] });
  async function save() {
    if (!editing) return;
    setBusy(true);
    try {
      if (editing.id) await api.call(`/announcements/${editing.id}`, { method: "PUT", body: JSON.stringify(editing) });
      else await api.call("/announcements", { method: "POST", body: JSON.stringify(editing) });
      toast({ title: "اطلاعیه ذخیره شد", description: "مطب‌ها حداکثر تا چند دقیقهٔ دیگر آن را بالای صفحه می‌بینند." });
      setEditing(null);
      refresh();
    } catch (err) {
      toast({ title: "ذخیره نشد", description: errText(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }
  async function remove(a: Announcement) {
    if (!confirm("اطلاعیه حذف شود؟")) return;
    try {
      await api.call(`/announcements/${a.id}`, { method: "DELETE" });
      refresh();
    } catch (err) {
      toast({ title: "حذف نشد", description: errText(err), variant: "destructive" });
    }
  }
  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm text-muted-foreground">پیام‌هایی که بالای صفحهٔ برنامهٔ مطب‌ها نشان داده می‌شود (مثلاً «نسخهٔ جدید»، «تخفیف نوروزی»، «قطعی سرور»).</p>
        <Button className="shrink-0" onClick={() => setEditing({ title: "", body: "", level: "info", target: "all", tenantIds: null, startsAt: null, endsAt: null, active: true })}>
          <Plus className="h-4 w-4" /> اطلاعیه
        </Button>
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
        {list.isLoading && <Spinner className="mx-auto mt-6 size-6" />}
        {!list.isLoading && (list.data?.length ?? 0) === 0 && <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">اطلاعیه‌ای ندارید</div>}
        {(list.data ?? []).map((a) => (
          <div key={a.id} className={cn("flex items-start gap-2 rounded-xl border bg-card p-3 text-sm", !a.active && "opacity-60")}>
            <Megaphone className={cn("mt-0.5 h-4 w-4 shrink-0", a.level === "warning" ? "text-amber-600" : a.level === "success" ? "text-emerald-600" : "text-sky-600")} />
            <div className="min-w-0 flex-1">
              <div className="font-bold">{a.title}</div>
              {a.body && <div className="line-clamp-2 whitespace-pre-line text-xs text-muted-foreground">{a.body}</div>}
              <div className="mt-1 flex flex-wrap gap-1">
                <Badge variant="outline">{a.target === "tenants" ? `${fa(a.tenantIds?.length ?? 0)} مطب` : TARGETS[a.target]}</Badge>
                {a.endsAt && <Badge variant="outline">تا {formatShamsiDate(a.endsAt)}</Badge>}
                {!a.active && <Badge variant="secondary">غیرفعال</Badge>}
              </div>
            </div>
            <Button size="icon" variant="ghost" onClick={() => setEditing({ ...a })} aria-label="ویرایش"><Pencil className="h-4 w-4" /></Button>
            <Button size="icon" variant="ghost" className="text-destructive" onClick={() => remove(a)} aria-label="حذف"><Trash2 className="h-4 w-4" /></Button>
          </div>
        ))}
      </div>
      <Dialog open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent dir="rtl" className="flex max-h-[92vh] max-w-md flex-col overflow-hidden">
          <DialogHeader><DialogTitle>{editing?.id ? "ویرایش اطلاعیه" : "اطلاعیهٔ جدید"}</DialogTitle></DialogHeader>
          {editing && (
            <div className="-mx-1 min-h-0 flex-1 space-y-2 overflow-y-auto px-1 text-sm">
              <div className="space-y-1"><Label className="text-xs">عنوان</Label><Input value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} maxLength={120} /></div>
              <div className="space-y-1"><Label className="text-xs">متن</Label><Textarea rows={3} value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} maxLength={1000} /></div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label className="text-xs">نوع</Label>
                  <Select value={editing.level} onValueChange={(v) => setEditing({ ...editing, level: v as Announcement["level"] })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(LEVELS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">برای</Label>
                  <Select value={editing.target} onValueChange={(v) => setEditing({ ...editing, target: v as Announcement["target"] })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(TARGETS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>
              {editing.target === "tenants" && (
                <div className="space-y-1">
                  <Label className="text-xs">مطب‌ها</Label>
                  <TenantPicker api={api} value={null} onChange={(id) => setEditing({ ...editing, tenantIds: [...new Set([...(editing.tenantIds ?? []), id])] })} />
                  <TenantChips api={api} ids={editing.tenantIds ?? []} onRemove={(id) => setEditing({ ...editing, tenantIds: (editing.tenantIds ?? []).filter((x) => x !== id) })} />
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1"><Label className="text-xs">از تاریخ (اختیاری)</Label><PersianDatePicker value={secToIso(editing.startsAt)} onChange={(v) => setEditing({ ...editing, startsAt: isoToSec(v) })} /></div>
                <div className="space-y-1"><Label className="text-xs">تا تاریخ (اختیاری)</Label><PersianDatePicker value={secToIso(editing.endsAt)} onChange={(v) => setEditing({ ...editing, endsAt: isoToSec(v, true) })} /></div>
              </div>
              <label className="flex items-center gap-2 text-xs"><Switch checked={editing.active} onCheckedChange={(on) => setEditing({ ...editing, active: on })} /> فعال</label>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => setEditing(null)}>انصراف</Button>
            <Button disabled={busy} onClick={save}>ذخیره</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function TenantChips({ api, ids, onRemove }: { api: AdminApi; ids: number[]; onRemove: (id: number) => void }) {
  const tenants = useTenantOptions(api);
  if (!ids.length) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {ids.map((id) => (
        <span key={id} className="flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs">
          {tenants.data?.find((t) => t.id === id)?.name ?? id}
          <button type="button" onClick={() => onRemove(id)} aria-label="برداشتن"><X className="h-3 w-3" /></button>
        </span>
      ))}
    </div>
  );
}

// ── Server backups ─────────────────────────────────────────────────────────────
interface BackupFile { name: string; size: number; createdAt: number }

const mb = (n: number) => `${fa((n / 1024 / 1024).toFixed(1))} MB`;

export function BackupsCard({ api }: { api: AdminApi }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ["pa", "backups"], queryFn: () => api.call<{ backups: BackupFile[]; disk: { total: number; free: number } | null }>("/backups") });
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    try {
      await api.call("/backups/run", { method: "POST" });
      toast({ title: "پشتیبان ساخته شد" });
      void qc.invalidateQueries({ queryKey: ["pa", "backups"] });
    } catch (err) {
      toast({ title: "ساخته نشد", description: errText(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }
  async function download(b: BackupFile) {
    try {
      const { url } = await api.call<{ url: string }>(`/backups/${b.name}/link`, { method: "POST" });
      window.location.href = `${API_BASE}${url}`;
    } catch (err) {
      toast({ title: "دانلود نشد", description: errText(err), variant: "destructive" });
    }
  }
  const disk = data.data?.disk;
  const usedPct = disk ? Math.round(((disk.total - disk.free) / disk.total) * 100) : 0;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center justify-between text-base">
          <span className="flex items-center gap-2"><HardDrive className="h-4 w-4" /> پشتیبان سرور</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={run}>{busy ? <Spinner className="size-4" /> : <RefreshCw className="h-4 w-4" />} الان بگیر</Button>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <p className="text-xs text-muted-foreground">هر شب بین ساعت ۳ تا ۵ از همهٔ مطب‌ها پشتیبان گرفته می‌شود و ۷ نسخهٔ آخر روی سرور می‌ماند. هر چند وقت یک‌بار یکی را دانلود کنید و جای دیگری نگه دارید.</p>
        {disk && (
          <div className="space-y-1">
            <div className="flex justify-between text-xs"><span>فضای دیسک سرور</span><span>{fa(usedPct)}٪ پر · {mb(disk.free)} آزاد</span></div>
            <div className="h-2 overflow-hidden rounded-full bg-muted"><div className={cn("h-full", usedPct > 85 ? "bg-destructive" : "bg-primary")} style={{ width: `${usedPct}%` }} /></div>
          </div>
        )}
        {data.isLoading && <Spinner className="mx-auto size-5" />}
        {!data.isLoading && (data.data?.backups.length ?? 0) === 0 && <p className="text-center text-xs text-muted-foreground">هنوز پشتیبانی ساخته نشده است</p>}
        {(data.data?.backups ?? []).map((b) => (
          <div key={b.name} className="flex items-center gap-2 rounded-lg border p-1.5">
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-medium">{formatShamsiDate(b.createdAt, true)}</div>
              <div className="text-[11px] text-muted-foreground">{mb(b.size)}</div>
            </div>
            <Button size="icon" variant="ghost" onClick={() => download(b)} aria-label="دانلود"><Download className="h-4 w-4" /></Button>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
