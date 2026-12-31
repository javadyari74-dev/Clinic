// پنل مدیر سامانه (نسخهٔ آنلاین): مطب‌ها، اشتراک‌ها، پلن‌ها و پنل پیامک مرکزی.
// ورود آن از کاربران مطب‌ها جداست و توکنش جدا نگه داشته می‌شود.
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { fetchJson, FEATURE_LABELS } from "@/hooks/use-platform";
import { formatShamsiDate, toPersianDigits } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DurationInput } from "@/components/duration-input";
import { periodLength, pricePerMonth } from "@/lib/plan-period";
import { AlertTriangle, Building2, ChevronLeft, ChevronRight, Copy, Crown, KeyRound, LayoutGrid, LogOut, Megaphone, MessageSquare, Plus, Search, Settings, ShieldCheck, Trash2, Wallet } from "lucide-react";
import { MenuTab, SectionsTab } from "./platform-admin-sections";
import { AnnouncementsTab, BackupsCard, SalesTab } from "./platform-admin-business";

const TOKEN_KEY = "platform_admin_token";

interface Tenant {
  id: number;
  code: string;
  name: string;
  /** null: signed up with a username, no mobile number yet */
  ownerPhone: string | null;
  ownerName?: string | null;
  status: "active" | "suspended";
  planKey: string | null;
  planExpiresAt: number | null;
  effectivePlan: string;
  effectivePlanName: string;
  paid: boolean;
  notes: string | null;
  createdAt: number;
  lastSeenAt: number | null;
  smsUsedThisMonth: number;
  /** SMS bought in packs, left */
  smsExtra: number;
  /** On a plan only the owner gives (the free period) */
  trial: boolean;
}

interface TenantDetail extends Tenant {
  patients: number;
  appointments: number;
  events: { id: number; plan_key: string | null; expires_at: number | null; source: string; note: string | null; created_at: number }[];
}

interface Plan {
  key: string;
  name: string;
  description: string;
  features: string[];
  smsMonthlyQuota: number;
  maxUsers: number;
  priceToman: number;
  durationDays: number;
  isFree: boolean;
  bazaarSku: string | null;
  myketSku: string | null;
  sortOrder: number;
  active: boolean;
  /** Clinics can see and buy it; off for the free period and other gifts */
  forSale: boolean;
}

interface FeatureDef { key: string; label: string; core: boolean }

interface PlatformSettings {
  appName: string;
  supportPhone: string;
  contactAddress?: string;
  contactEmail?: string;
  smsUsername: string;
  smsHasPassword: boolean;
  smsFrom: string;
  smsSendMode: "normal" | "pattern";
  smsPatternClinicVar: boolean;
  smsCreditAlertBelow: number;
  smsCreditAlertPhone: string;
  smsCredit: CreditStatus;
  otp: OtpStatus;
  patterns: Record<string, string>;
  paymentInfo: string;
}

const PATTERN_LABELS: Record<string, string> = {
  otp: "کد ورود/ثبت‌نام — {0} کد",
  appointment: "تأیید نوبت",
  payment: "رسید پرداخت",
  paymentLoyalty: "پرداخت با اعتبار باشگاه",
  commission: "پورسانت معرف",
  birthday: "تبریک تولد",
  survey: "نظرسنجی",
  recipientWelcome: "خوش‌آمد معرف",
  appointmentReminder: "یادآوری نوبت",
  followupReminder: "یادآوری برگشت",
  loyaltyWelcome: "باشگاه: خوش‌آمد",
  loyaltyTierUp: "باشگاه: ارتقای سطح",
  loyaltyExpiry: "باشگاه: هشدار انقضا",
  loyaltyReferral: "باشگاه: معرفی دوست",
  loyaltyNotify: "باشگاه: پیام دستی",
  loyaltyBalance: "باشگاه: موجودی",
  ownerReport: "گزارش روزانهٔ مدیر",
  ownerPayment: "گزارش هر پرداخت",
};

const fa = (n: number | string) => toPersianDigits(typeof n === "number" ? n.toLocaleString("en-US") : n);

function useAdminApi() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const call = async <T,>(path: string, init?: RequestInit): Promise<T> => {
    try {
      return await fetchJson<T>(`/api/platform-admin${path}`, { ...init, token });
    } catch (err) {
      if ((err as { status?: number }).status === 401) {
        localStorage.removeItem(TOKEN_KEY);
        setToken(null);
      }
      throw err;
    }
  };
  const login = (t: string) => {
    localStorage.setItem(TOKEN_KEY, t);
    setToken(t);
  };
  const logout = () => {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
  };
  return { token, call, login, logout };
}

type Api = ReturnType<typeof useAdminApi>;

function AdminLogin({ onLogin }: { onLogin: (token: string) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await fetchJson<{ token: string }>("/api/platform-admin/login", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      });
      onLogin(r.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "ورود ناموفق بود");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/40 p-4" dir="rtl">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <ShieldCheck className="h-5 w-5 text-primary" /> مدیریت سامانه
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="pa-user">نام کاربری</Label>
              <Input id="pa-user" value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus dir="ltr" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pa-pass">رمز عبور</Label>
              <Input id="pa-pass" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required dir="ltr" />
            </div>
            {error && <div className="text-sm text-destructive">{error}</div>}
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? "در حال ورود..." : "ورود"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

// ── Clinics ────────────────────────────────────────────────────────────────

const PAGE_SIZE = 8;

function Stat({ label, value, hint }: { label: string; value: number | undefined; hint?: string }) {
  return (
    <div className="rounded-xl border bg-card px-4 py-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="flex items-baseline gap-1.5">
        <span className="text-xl font-bold">{value === undefined ? "—" : fa(value)}</span>
        {hint && <span className="truncate text-[11px] text-emerald-700">{hint}</span>}
      </div>
    </div>
  );
}

function TenantsTab({ api }: { api: Api }) {
  const [creds, setCreds] = useState<OwnerCredentials | null>(null);
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [openId, setOpenId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => { setSearch(q.trim()); setPage(0); }, 300);
    return () => clearTimeout(t);
  }, [q]);
  const stats = useQuery({
    queryKey: ["pa", "stats"],
    queryFn: () => api.call<{ clinics: number; paidClinics: number; trialClinics: number; newThisWeek: number; activeThisWeek: number; smsCredit?: CreditStatus; otp?: OtpStatus }>("/stats"),
  });
  const tenants = useQuery({
    queryKey: ["pa", "tenants", search],
    queryFn: () => api.call<Tenant[]>(`/tenants${search ? `?q=${encodeURIComponent(search)}` : ""}`),
  });
  const rows = tenants.data ?? [];
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const shown = rows.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);

  return (
    <div className="flex h-full flex-col gap-3">
      <OtpWarning otp={stats.data?.otp} />
      <CreditWarning credit={stats.data?.smsCredit} />
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Stat label="کل مطب‌ها" value={stats.data?.clinics} />
        <Stat label="مشترک فعال" value={stats.data?.paidClinics} hint={stats.data?.trialClinics ? `+${fa(stats.data.trialClinics)} دورهٔ رایگان` : undefined} />
        <Stat label="ثبت‌نام این هفته" value={stats.data?.newThisWeek} />
        <Stat label="فعال در این هفته" value={stats.data?.activeThisWeek} />
      </div>
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="جستجو: نام مطب، موبایل یا کد" className="pr-9" />
        </div>
        <Button onClick={() => setCreating(true)}>
          <Plus className="h-4 w-4" />
          <span className="hidden sm:inline">مطب جدید</span>
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden rounded-xl border">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-xs text-muted-foreground">
            <tr>
              <th className="p-2 text-right">مطب</th>
              <th className="p-2 text-right">کد</th>
              <th className="hidden p-2 text-right sm:table-cell">موبایل مدیر</th>
              <th className="p-2 text-right">اشتراک</th>
              <th className="hidden p-2 text-right md:table-cell">پیامک این ماه</th>
              <th className="hidden p-2 text-right md:table-cell">آخرین استفاده</th>
            </tr>
          </thead>
          <tbody>
            {tenants.isLoading && (
              <tr><td colSpan={6} className="p-6 text-center"><Spinner className="mx-auto size-6" /></td></tr>
            )}
            {!tenants.isLoading && shown.length === 0 && (
              <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">مطبی پیدا نشد</td></tr>
            )}
            {shown.map((t) => (
              <tr key={t.id} className="cursor-pointer border-t hover:bg-muted/40" onClick={() => setOpenId(t.id)}>
                <td className="max-w-[10rem] truncate p-2 font-medium">
                  {t.name}
                  {t.status === "suspended" && <Badge variant="destructive" className="mr-1">غیرفعال</Badge>}
                </td>
                <td className="p-2 font-mono" dir="ltr">{t.code}</td>
                <td className="hidden p-2 sm:table-cell" dir="ltr">{t.ownerPhone ?? <span className="text-xs text-muted-foreground" dir="rtl">بدون شماره</span>}</td>
                <td className="p-2">
                  <Badge variant={t.paid ? "default" : "secondary"} className={cn(t.trial && "bg-emerald-600 hover:bg-emerald-600")}>{t.effectivePlanName}</Badge>
                  {t.paid && t.planExpiresAt && (
                    <span className="mr-1 text-xs text-muted-foreground">تا {formatShamsiDate(t.planExpiresAt)}</span>
                  )}
                </td>
                <td className="hidden p-2 md:table-cell">{fa(t.smsUsedThisMonth)}</td>
                <td className="hidden p-2 text-xs md:table-cell">{t.lastSeenAt ? formatShamsiDate(t.lastSeenAt, true) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between text-sm">
        <span className="text-muted-foreground">{fa(rows.length)} مطب</span>
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" className="h-8 w-8" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
            <ChevronRight className="h-4 w-4" />
          </Button>
          <span className="px-2">{fa(page + 1)} / {fa(pages)}</span>
          <Button variant="outline" size="icon" className="h-8 w-8" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
        </div>
      </div>
      <TenantDialog api={api} id={openId} onClose={() => setOpenId(null)} onCredentials={setCreds} />
      <NewTenantDialog
        api={api}
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(id, c) => { setCreating(false); if (c) setCreds(c); else setOpenId(id); }}
      />
      <CredentialsDialog creds={creds} onClose={() => setCreds(null)} />
    </div>
  );
}

// ── ورود مدیر مطب با رمز (بدون پیامک) ───────────────────────────────────────────
interface OwnerCredentials { name: string; code: string; username: string; password: string }

/** رمز ۸ حرفی که روی گوشی راحت تایپ شود (بدون حروف و اعداد شبیه به هم مثل l/1 و o/0). */
function makePassword(): string {
  const letters = "abcdefghjkmnpqrstuvwxyz";
  const digits = "23456789";
  const pick = (set: string, n: number) => {
    const bytes = crypto.getRandomValues(new Uint8Array(n));
    return Array.from(bytes, (b) => set[b % set.length]).join("");
  };
  return pick(letters, 4) + pick(digits, 4);
}

/** کپی متن؛ روی http (آی‌پی بدون دامنه) clipboard مرورگر در دسترس نیست، پس روش قدیمی هم امتحان می‌شود. */
async function copyText(text: string): Promise<boolean> {
  try {
    if (window.isSecureContext && navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* روش قدیمی */ }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  area.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  area.remove();
  return ok;
}

function credentialsMessage(c: OwnerCredentials): string {
  return [
    `ورود به نرم‌افزار «${c.name}»`,
    `آدرس: ${window.location.origin}`,
    "در صفحهٔ ورود، تب «ورود با رمز» را بزنید، شمارهٔ موبایل خودتان را بنویسید، بعد «مدیر مطب» را انتخاب کنید:",
    `موبایل: ${c.username}`,
    `رمز: ${c.password}`,
    `(کد مطب: ${c.code})`,
    "لطفاً این رمز را به کسی ندهید.",
  ].join("\n");
}

function CredentialsDialog({ creds, onClose }: { creds: OwnerCredentials | null; onClose: () => void }) {
  const { toast } = useToast();
  const text = creds ? credentialsMessage(creds) : "";
  return (
    <Dialog open={creds !== null} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-sm" dir="rtl">
        <DialogHeader>
          <DialogTitle>اطلاعات ورود مدیر مطب</DialogTitle>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">
          این متن را کپی کنید و در پیام‌رسان برای مدیر مطب بفرستید. رمز فقط همین یک بار نمایش داده می‌شود؛ اگر گم شد، رمز تازه بسازید.
        </p>
        <pre className="select-all whitespace-pre-wrap rounded-lg border font-sans bg-muted/50 p-3 text-sm leading-7" data-testid="owner-credentials">{text}</pre>
        <DialogFooter className="gap-2">
          <Button
            onClick={async () => {
              const ok = await copyText(text);
              toast(ok ? { title: "کپی شد" } : { title: "کپی نشد؛ متن را نگه دارید و دستی کپی کنید", variant: "destructive" });
            }}
          >
            <Copy className="size-4" /> کپی متن
          </Button>
          <Button variant="ghost" onClick={onClose}>بستن</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function OwnerPasswordInput({ value, onChange, id }: { value: string; onChange: (v: string) => void; id: string }) {
  return (
    <div className="flex min-w-0 gap-2">
      <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} dir="ltr" className="min-w-0 flex-1 font-mono" placeholder="حداقل ۸ حرف" minLength={8} maxLength={64} autoComplete="off" />
      <Button type="button" variant="outline" size="sm" className="h-9 shrink-0" onClick={() => onChange(makePassword())}>
        <KeyRound className="size-4" /> ساخت رمز
      </Button>
    </div>
  );
}

function NewTenantDialog({ api, open, onClose, onCreated }: {
  api: Api; open: boolean; onClose: () => void; onCreated: (id: number, creds: OwnerCredentials | null) => void;
}) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [welcome, setWelcome] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setName(""); setPhone(""); setPassword(makePassword()); setWelcome(true); } }, [open]);
  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const pass = password.trim();
      const t = await api.call<Tenant & { ownerUsername: string }>("/tenants", {
        method: "POST",
        body: JSON.stringify({ name, ownerPhone: phone, welcomeOffer: welcome, ...(pass ? { password: pass } : {}) }),
      });
      await qc.invalidateQueries({ queryKey: ["pa"] });
      toast({ title: `مطب ساخته شد — کد مطب: ${t.code}` });
      onCreated(t.id, pass ? { name: t.name, code: t.code, username: t.ownerUsername, password: pass } : null);
    } catch (err) {
      toast({ title: "ساخته نشد", description: err instanceof Error ? err.message : undefined, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-sm overflow-hidden" dir="rtl">
        <DialogHeader>
          <DialogTitle>ساخت مطب برای مشتری</DialogTitle>
        </DialogHeader>
        <form onSubmit={create} className="space-y-3 text-sm">
          <div className="space-y-1">
            <Label htmlFor="nt-name">نام مطب</Label>
            <Input id="nt-name" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} autoFocus />
          </div>
          <div className="space-y-1">
            <Label htmlFor="nt-phone">موبایل مدیر مطب</Label>
            <Input id="nt-phone" value={phone} onChange={(e) => setPhone(e.target.value)} required dir="ltr" placeholder="09xxxxxxxxx" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="nt-pass">رمز ورود مدیر مطب</Label>
            <OwnerPasswordInput id="nt-pass" value={password} onChange={setPassword} />
          </div>
          <label className="flex items-center gap-2">
            <Checkbox checked={welcome} onCheckedChange={(v) => setWelcome(Boolean(v))} />
            دورهٔ رایگان خوش‌آمد را بدهد (اگر در «پلن‌ها ← دورهٔ رایگان» روشن باشد)
          </label>
          <p className="text-xs text-muted-foreground">
            مدیر مطب در تب «ورود با رمز» موبایلش را می‌نویسد، «مدیر مطب» را انتخاب می‌کند و این رمز را می‌زند. کد پیامکی هم با همین شماره کار می‌کند.
            اگر رمز را خالی بگذارید، فقط با کد پیامکی می‌تواند وارد شود. بعد از ساخت می‌توانید به آن اشتراک بدهید.
          </p>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>انصراف</Button>
            <Button type="submit" disabled={busy}>ساخت مطب</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TenantDialog({ api, id, onClose, onCredentials }: {
  api: Api; id: number | null; onClose: () => void; onCredentials: (c: OwnerCredentials) => void;
}) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const detail = useQuery({
    queryKey: ["pa", "tenant", id],
    queryFn: () => api.call<TenantDetail>(`/tenants/${id}`),
    enabled: id !== null,
  });
  const plans = useQuery({ queryKey: ["pa", "plans"], queryFn: () => api.call<{ plans: Plan[] }>("/plans") });
  const [planKey, setPlanKey] = useState("");
  const [days, setDays] = useState("30");
  const [note, setNote] = useState("");
  const [notes, setNotes] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ownerPass, setOwnerPass] = useState("");
  const [addSms, setAddSms] = useState("");
  const t = detail.data;
  useEffect(() => {
    setOwnerPass("");
    setAddSms("");
    setPlanKey("");
    setNote("");
    setNotes(null);
  }, [id]);
  useEffect(() => {
    const p = plans.data?.plans.find((x) => x.key === planKey);
    if (p && p.durationDays) setDays(String(p.durationDays));
  }, [planKey, plans.data]);

  async function save(body: Record<string, unknown>, message: string) {
    setBusy(true);
    try {
      await api.call(`/tenants/${id}`, { method: "PUT", body: JSON.stringify(body) });
      await qc.invalidateQueries({ queryKey: ["pa"] });
      toast({ title: message });
    } catch (err) {
      toast({ title: "ذخیره نشد", description: err instanceof Error ? err.message : undefined, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  async function setPassword() {
    if (!t) return;
    const password = ownerPass.trim();
    setBusy(true);
    try {
      const r = await api.call<{ code: string; username: string }>(`/tenants/${id}/owner-password`, { method: "POST", body: JSON.stringify({ password }) });
      setOwnerPass("");
      await qc.invalidateQueries({ queryKey: ["pa", "tenant", id] });
      onClose();
      onCredentials({ name: t.name, code: r.code, username: r.username, password });
    } catch (err) {
      toast({ title: "رمز تعیین نشد", description: err instanceof Error ? err.message : undefined, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  const paidPlans = (plans.data?.plans ?? []).filter((p) => !p.isFree);
  return (
    <Dialog open={id !== null} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[92vh] max-w-lg overflow-hidden" dir="rtl">
        <DialogHeader>
          <DialogTitle>{t?.name ?? "..."}</DialogTitle>
        </DialogHeader>
        {!t ? (
          <Spinner className="mx-auto size-6" />
        ) : (
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span>کد مطب: <b className="font-mono text-foreground">{t.code}</b></span>
              <span>موبایل: {t.ownerPhone ? <b className="text-foreground" dir="ltr">{t.ownerPhone}</b> : <b className="text-amber-700">ثبت نکرده</b>}</span>
              {t.ownerName && <span>مدیر: <b className="text-foreground">{t.ownerName}</b></span>}
              <span>ثبت‌نام: {formatShamsiDate(t.createdAt)}</span>
              <span>مراجعین: {fa(t.patients)} — نوبت‌ها: {fa(t.appointments)}</span>
              <span>
                اشتراک: <b className="text-foreground">{t.effectivePlanName}</b>
                {t.paid && t.planExpiresAt ? ` تا ${formatShamsiDate(t.planExpiresAt)}` : t.paid ? " (بدون تاریخ پایان)" : ""}
              </span>
              <span>پیامک این ماه: {fa(t.smsUsedThisMonth)} — خریداری‌شده: <b className="text-foreground">{fa(t.smsExtra)}</b></span>
            </div>

            <div className="rounded-lg border p-3 space-y-2">
              <div className="font-medium">دادن یا تمدید اشتراک</div>
              <div className="flex gap-2">
                <Select value={planKey} onValueChange={setPlanKey}>
                  <SelectTrigger className="flex-1"><SelectValue placeholder="انتخاب پلن" /></SelectTrigger>
                  <SelectContent>
                    {paidPlans.map((p) => <SelectItem key={p.key} value={p.key}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <DurationInput days={Number(days || 0)} onChange={(n) => setDays(n ? String(n) : "")} className="w-36" label="مدت اشتراک" />
              </div>
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="یادداشت (مثلاً شمارهٔ پیگیری واریز)" />
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  disabled={!planKey || !days || busy}
                  onClick={() => save({ planKey, extendDays: Number(days), note }, "اشتراک ثبت شد")}
                >
                  ثبت اشتراک
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!planKey || busy}
                  title="مثلاً برای مطب خودتان"
                  onClick={() => save({ planKey, expiresAt: null, note: note || "بدون تاریخ پایان" }, "اشتراک بدون پایان ثبت شد")}
                >
                  بدون تاریخ پایان
                </Button>
                {t.planKey && (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => save({ planKey: null, note: "لغو اشتراک" }, "اشتراک لغو شد")}>
                    برگرداندن به رایگان
                  </Button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
              <span className="font-medium">پیامک هدیه/دستی</span>
              <Input
                value={addSms}
                onChange={(e) => setAddSms(e.target.value.replace(/[^\d-]/g, ""))}
                className="h-8 w-24"
                dir="ltr"
                placeholder="مثلاً 100"
                aria-label="تعداد پیامک"
              />
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !Number(addSms)}
                onClick={() => save({ addSms: Number(addSms) }, Number(addSms) > 0 ? "پیامک اضافه شد" : "پیامک کم شد").then(() => setAddSms(""))}
              >
                ثبت
              </Button>
              <span className="text-[11px] text-muted-foreground">عدد منفی کم می‌کند</span>
            </div>

            <div className="rounded-lg border p-3 space-y-2">
              <div className="font-medium">رمز ورود مدیر مطب</div>
              <p className="text-xs text-muted-foreground">برای ورود بدون پیامک، یا وقتی مدیر مطب رمزش را فراموش کرده. رمز قبلی دیگر کار نمی‌کند.</p>
              <OwnerPasswordInput id="pa-owner-pass" value={ownerPass} onChange={setOwnerPass} />
              <Button size="sm" variant="outline" disabled={busy || ownerPass.trim().length < 8} onClick={setPassword}>
                تعیین رمز و نمایش اطلاعات ورود
              </Button>
            </div>

            <div className="space-y-1">
              <Label htmlFor="pa-notes">یادداشت داخلی</Label>
              <Textarea id="pa-notes" rows={2} value={notes ?? t.notes ?? ""} onChange={(e) => setNotes(e.target.value)} />
            </div>

            {t.events.length > 0 && (
              <div className="max-h-24 overflow-hidden text-xs text-muted-foreground">
                {t.events.slice(0, 4).map((e) => (
                  <div key={e.id}>
                    {formatShamsiDate(e.created_at)} — {e.plan_key ?? "رایگان"}{e.note ? ` — ${e.note}` : ""}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        <DialogFooter className="gap-2 sm:justify-between">
          {t && (
            <Button
              variant={t.status === "active" ? "destructive" : "default"}
              size="sm"
              disabled={busy}
              onClick={() => save({ status: t.status === "active" ? "suspended" : "active" }, t.status === "active" ? "مطب غیرفعال شد" : "مطب فعال شد")}
            >
              {t.status === "active" ? "غیرفعال کردن مطب" : "فعال کردن مطب"}
            </Button>
          )}
          <div className="flex gap-2">
            {notes !== null && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => save({ notes }, "یادداشت ذخیره شد").then(() => setNotes(null))}>
                ذخیرهٔ یادداشت
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={onClose}>بستن</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Plans ──────────────────────────────────────────────────────────────────

const PLAN_SECTIONS = [
  { key: "plans", label: "پلن‌ها" },
  { key: "welcome", label: "دورهٔ رایگان" },
  { key: "sms", label: "بستهٔ پیامک" },
] as const;

function PlansTab({ api }: { api: Api }) {
  const plans = useQuery({ queryKey: ["pa", "plans"], queryFn: () => api.call<{ plans: Plan[]; features: FeatureDef[] }>("/plans") });
  const [editing, setEditing] = useState<Plan | "new" | null>(null);
  const [section, setSection] = useState<(typeof PLAN_SECTIONS)[number]["key"]>("plans");
  if (!plans.data) return <Spinner className="mx-auto mt-12 size-6" />;
  return (
    <div className="flex h-full flex-col gap-3">
      <div className="grid grid-cols-3 gap-1 rounded-full bg-muted p-1" role="tablist">
        {PLAN_SECTIONS.map((x) => (
          <button
            key={x.key}
            type="button"
            role="tab"
            aria-selected={section === x.key}
            onClick={() => setSection(x.key)}
            className={cn("rounded-full py-1.5 text-sm transition", section === x.key ? "bg-background font-bold shadow" : "text-muted-foreground")}
          >
            {x.label}
          </button>
        ))}
      </div>
      {section === "welcome" && <WelcomeOfferPanel api={api} plans={plans.data.plans} features={plans.data.features} />}
      {section === "sms" && <SmsPacksPanel api={api} />}
      {section === "plans" && (<>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          امکانات پایه (داشبورد، مراجعین، نوبت‌ها، صندوق، خدمات، کارمندان) برای همه باز است.
        </p>
        <Button size="sm" className="shrink-0" onClick={() => setEditing("new")}>پلن جدید</Button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pb-2">
      <PriceList api={api} plans={plans.data.plans} />
      <div className="grid auto-rows-min gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {plans.data.plans.map((p) => (
          <button key={p.key} type="button" onClick={() => setEditing(p)} className="text-right">
            <Card className={cn("h-full transition hover:border-primary", !p.active && "opacity-60")}>
              <CardHeader className="pb-1">
                <CardTitle className="flex items-center justify-between text-base">
                  {p.name}
                  <span className="font-mono text-[11px] font-normal text-muted-foreground" title="کد داخلی پلن (عوض نمی‌شود)">کد: <span dir="ltr">{p.key}</span></span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-1 text-xs text-muted-foreground">
                <div className={cn("text-sm font-bold", !p.isFree && p.forSale && p.priceToman <= 0 ? "text-destructive" : "text-foreground")}>
                  {p.isFree ? "رایگان" : p.priceToman > 0 ? `${fa(p.priceToman)} تومان — ${periodLength(p.durationDays)}` : `قیمت تعیین نشده — ${periodLength(p.durationDays)}`}
                </div>
                <div>{fa(p.smsMonthlyQuota)} پیامک در ماه — {fa(p.maxUsers)} کاربر</div>
                <div className="line-clamp-2">{p.features.filter((f) => FEATURE_LABELS[f]).map((f) => FEATURE_LABELS[f]).join("، ")}</div>
                <div className="flex flex-wrap gap-1">
                  {!p.active && <Badge variant="secondary">غیرفعال</Badge>}
                  {!p.forSale && !p.isFree && <Badge className="bg-emerald-600 hover:bg-emerald-600">فقط هدیه (قابل خرید نیست)</Badge>}
                  {!p.isFree && p.forSale && (p.bazaarSku
                    ? <Badge variant="outline" className="gap-1" data-testid={`bazaar-sku-${p.key}`}>شناسهٔ بازار: <span dir="ltr" className="font-mono">{p.bazaarSku}</span></Badge>
                    : <Badge variant="outline" className="text-muted-foreground">بدون شناسهٔ بازار (در برنامهٔ بازار دیده نمی‌شود)</Badge>)}
                </div>
              </CardContent>
            </Card>
          </button>
        ))}
      </div>
      </div>
      </>)}
      <PlanDialog api={api} plan={editing} features={plans.data.features} onClose={() => setEditing(null)} />
    </div>
  );
}

/** قیمت اشتراک‌هایی که مطب‌ها می‌خرند: همه را خود مدیر سامانه تعیین می‌کند */
function PriceList({ api, plans }: { api: Api; plans: Plan[] }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const sellable = plans.filter((p) => !p.isFree && p.forSale && p.active);
  const [draft, setDraft] = useState<Record<string, { price: string; days: string }>>({});
  const [busy, setBusy] = useState("");
  useEffect(() => {
    setDraft(Object.fromEntries(sellable.map((p) => [p.key, { price: p.priceToman ? String(p.priceToman) : "", days: String(p.durationDays) }])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plans]);
  const digits = (v: string) =>
    v.replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c))).replace(/[٠-٩]/g, (c) => String("٠١٢٣٤٥٦٧٨٩".indexOf(c))).replace(/\D/g, "");

  async function save(p: Plan) {
    const d = draft[p.key];
    const price = Number(d?.price || 0);
    const days = Number(d?.days || 0);
    if (days < 1) return void toast({ title: "مدت اشتراک را بنویسید (چند ماه یا چند روز)", variant: "destructive" });
    setBusy(p.key);
    try {
      await api.call(`/plans/${encodeURIComponent(p.key)}`, { method: "PUT", body: JSON.stringify({ ...p, priceToman: price, durationDays: days }) });
      await qc.invalidateQueries({ queryKey: ["pa"] });
      toast({ title: price > 0 ? `قیمت «${p.name}» ذخیره شد` : `«${p.name}» بدون قیمت است و به مطب‌ها نشان داده نمی‌شود` });
    } catch (err) {
      toast({ title: "ذخیره نشد", description: err instanceof Error ? err.message : undefined, variant: "destructive" });
    } finally {
      setBusy("");
    }
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">قیمت اشتراک‌ها</CardTitle>
        <p className="text-xs text-muted-foreground">
          قیمت و مدت هر اشتراک را خودتان بنویسید؛ مدت را به ماه (هر عددی، مثلاً ۲ یا ۷) یا به روز. اشتراکی که قیمت ندارد به مطب‌ها نشان داده نمی‌شود. برای هر مدت دیگر (مثلاً ۷ ماهه)، «پلن جدید» بسازید و امکاناتش را تیک بزنید.
        </p>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {sellable.length === 0 && <p className="text-muted-foreground">اشتراک قابل فروشی نیست؛ «پلن جدید» بسازید.</p>}
        {sellable.map((p) => {
          const d = draft[p.key] ?? { price: "", days: "" };
          const price = Number(d.price || 0);
          const changed = price !== p.priceToman || Number(d.days || 0) !== p.durationDays;
          return (
            <div key={p.key} className={cn("space-y-1.5 rounded-xl border p-2", !p.priceToman && "border-destructive/50")}>
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium">{p.name}</span>
                {!p.priceToman && <Badge variant="destructive" className="shrink-0">بدون قیمت</Badge>}
              </div>
              <div className="flex flex-wrap items-end gap-1.5">
                <label className="min-w-[8rem] flex-[2] space-y-0.5">
                  <span className="text-[11px] text-muted-foreground">قیمت (تومان)</span>
                  <Input
                    className="h-9"
                    value={d.price ? Number(d.price).toLocaleString("en-US") : ""}
                    onChange={(e) => setDraft((x) => ({ ...x, [p.key]: { ...d, price: digits(e.target.value) } }))}
                    dir="ltr"
                    inputMode="numeric"
                    placeholder="مثلاً 500,000"
                    aria-label={`قیمت ${p.name}`}
                  />
                </label>
                <label className="min-w-[8.5rem] flex-[1.6] space-y-0.5">
                  <span className="text-[11px] text-muted-foreground">مدت</span>
                  <DurationInput
                    days={Number(d.days || 0)}
                    onChange={(n) => setDraft((x) => ({ ...x, [p.key]: { ...(x[p.key] ?? d), days: String(n) } }))}
                    label={`مدت ${p.name}`}
                  />
                </label>
                <Button size="sm" className="h-9 shrink-0 grow sm:grow-0" disabled={busy === p.key || !changed} onClick={() => save(p)}>ذخیره</Button>
              </div>
              {price > 0 && Number(d.days) > 0 && (
                <div className="text-[11px] text-muted-foreground">
                  {fa(price)} تومان برای {periodLength(Number(d.days))}
                  {pricePerMonth(price, Number(d.days)) !== null && ` (ماهی حدود ${fa(pricePerMonth(price, Number(d.days))!)} تومان)`}
                </div>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

interface WelcomeOffer { enabled: boolean; planKey: string; days: number; text: string; closeWhenUnpaid: boolean }

/**
 * دورهٔ رایگان مطب‌های تازه، همه در دست مدیر سامانه: روشن یا خاموش، چند روز/ماه، کدام بخش‌ها،
 * چند پیامک و چند کاربر؛ و اینکه بعد از تمام شدنش مطب روی پلن رایگان بماند یا کلاً بسته شود.
 */
function WelcomeOfferPanel({ api, plans, features }: { api: Api; plans: Plan[]; features: FeatureDef[] }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const offer = useQuery({ queryKey: ["pa", "welcome-offer"], queryFn: () => api.call<WelcomeOffer>("/welcome-offer") });
  const [draft, setDraft] = useState<WelcomeOffer | null>(null);
  const [planDraft, setPlanDraft] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const giftable = plans.filter((p) => !p.isFree);
  useEffect(() => {
    if (!offer.data) return;
    const fallback = giftable.find((p) => p.forSale === false)?.key ?? "";
    setDraft({ ...offer.data, planKey: offer.data.planKey || fallback });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offer.data]);
  const chosenKey = draft?.planKey;
  useEffect(() => {
    setPlanDraft(plans.find((p) => p.key === chosenKey) ?? null);
  }, [chosenKey, plans]);
  if (!draft) return <Spinner className="mx-auto mt-12 size-6" />;
  const set = <K extends keyof WelcomeOffer>(k: K, v: WelcomeOffer[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d));
  const setPlan = <K extends keyof Plan>(k: K, v: Plan[K]) => setPlanDraft((d) => (d ? { ...d, [k]: v } : d));
  const freePlan = plans.find((p) => p.isFree);
  const lockable = features.filter((f) => !f.core);
  const length = draft.days > 0 ? periodLength(draft.days) : "";
  const num = (v: string) => Number(v.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/\D/g, "") || 0);

  async function save() {
    if (!draft) return;
    setBusy(true);
    try {
      if (planDraft) {
        await api.call(`/plans/${encodeURIComponent(planDraft.key)}`, {
          method: "PUT",
          body: JSON.stringify({ features: planDraft.features, smsMonthlyQuota: planDraft.smsMonthlyQuota, maxUsers: planDraft.maxUsers, active: true }),
        });
      }
      const r = await api.call<WelcomeOffer>("/welcome-offer", { method: "PUT", body: JSON.stringify(draft) });
      qc.setQueryData(["pa", "welcome-offer"], r);
      await qc.invalidateQueries({ queryKey: ["pa", "plans"] });
      toast({ title: r.enabled ? "دورهٔ رایگان ذخیره شد و روشن است" : "ذخیره شد؛ دورهٔ رایگان خاموش است" });
    } catch (err) {
      toast({ title: "ذخیره نشد", description: err instanceof Error ? err.message : undefined, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }
  async function grantFree() {
    if (!window.confirm(`همهٔ مطب‌هایی که الان اشتراک ندارند ${length} دورهٔ رایگان بگیرند؟`)) return;
    setBusy(true);
    try {
      const r = await api.call<{ granted: number }>("/welcome-offer/grant-free", { method: "POST" });
      await qc.invalidateQueries({ queryKey: ["pa"] });
      toast({ title: `به ${fa(r.granted)} مطب دورهٔ رایگان داده شد` });
    } catch (err) {
      toast({ title: "انجام نشد", description: err instanceof Error ? err.message : undefined, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  const step = (n: number, title: string) => (
    <p className="flex items-center gap-1.5 text-sm font-semibold">
      <span className="flex size-5 items-center justify-center rounded-full bg-primary/10 text-[11px] text-primary">{fa(n)}</span>
      {title}
    </p>
  );

  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pb-2">
      <Card className={cn(draft.enabled && "border-emerald-400")}>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center justify-between gap-2 text-base">
            دورهٔ رایگان برای مطب‌های تازه
            <Switch checked={draft.enabled} onCheckedChange={(v) => set("enabled", v)} aria-label="روشن/خاموش" data-testid="welcome-enabled" />
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            {draft.enabled
              ? "روشن: هر مطبی که ثبت‌نام کند (یا شما بسازید) مدتی که خودتان می‌نویسید با بخش‌ها و پیامکی که خودتان تیک می‌زنید رایگان کار می‌کند."
              : "خاموش: مطب تازه هیچ دورهٔ رایگانی نمی‌گیرد و از همان اول روی پلن «رایگان» است (یا بسته است، طبق بند ۴)."}
            {" "}مطبی که بدون شماره ثبت‌نام کند، دورهٔ رایگان را بعد از تأیید شماره می‌گیرد و هر شماره فقط یک بار.
          </p>
        </CardHeader>
        <CardContent className={cn("space-y-4 text-sm", !draft.enabled && "opacity-60")}>
          <div className="space-y-1.5">
            {step(1, "چه مدت رایگان باشد؟")}
            <DurationInput days={draft.days} onChange={(n) => set("days", n)} className="w-44" label="مدت دورهٔ رایگان" />
          </div>

          <div className="space-y-1.5">
            {step(2, "در این مدت چه چیزهایی داشته باشد؟")}
            {giftable.length > 1 && (
              <div className="flex items-center gap-2 text-xs">
                <span className="shrink-0 text-muted-foreground">پلن دورهٔ رایگان:</span>
                <Select value={draft.planKey} onValueChange={(v) => set("planKey", v)}>
                  <SelectTrigger className="h-8 w-48"><SelectValue placeholder="انتخاب پلن" /></SelectTrigger>
                  <SelectContent>
                    {giftable.map((p) => (
                      <SelectItem key={p.key} value={p.key}>{p.name}{p.forSale === false ? " (مخصوص هدیه)" : ""}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {planDraft && planDraft.forSale !== false && (
              <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                «{planDraft.name}» پلنی است که مطب‌ها می‌خرند؛ تغییر تیک‌ها و پیامک اینجا روی همان پلن فروشی هم اثر دارد.
              </p>
            )}
            {planDraft ? (
              <>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {lockable.map((f) => (
                    <label key={f.key} className="flex min-w-0 items-center gap-1.5 text-xs sm:text-sm">
                      <Checkbox
                        checked={planDraft.features.includes(f.key)}
                        onCheckedChange={(v) =>
                          setPlan("features", v ? [...planDraft.features, f.key] : planDraft.features.filter((x) => x !== f.key))
                        }
                      />
                      {FEATURE_LABELS[f.key] ?? f.label}
                    </label>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2">
                  <label className="space-y-0.5">
                    <span className="block text-xs text-muted-foreground">پیامک در ماه</span>
                    <Input className="h-9 w-32" value={planDraft.smsMonthlyQuota} onChange={(e) => setPlan("smsMonthlyQuota", num(e.target.value))} dir="ltr" inputMode="numeric" data-testid="welcome-sms" />
                  </label>
                  <label className="space-y-0.5">
                    <span className="block text-xs text-muted-foreground">حداکثر کاربر</span>
                    <Input className="h-9 w-32" value={planDraft.maxUsers} onChange={(e) => setPlan("maxUsers", Math.max(1, num(e.target.value)))} dir="ltr" inputMode="numeric" />
                  </label>
                </div>
                <p className="text-xs text-muted-foreground">
                  داشبورد، مراجعین، نوبت‌ها، صندوق، خدمات و کارمندان همیشه باز است. پیامک صفر یعنی در دورهٔ رایگان پیامکی ندارد (مگر بستهٔ پیامک بخرد).
                </p>
              </>
            ) : (
              <p className="text-xs text-destructive">اول در «پلن‌ها» یک پلن بسازید (مثلاً «دورهٔ رایگان» با «قابل خرید» خاموش).</p>
            )}
          </div>

          <div className="space-y-1.5">
            {step(3, "متنی که در صفحهٔ ثبت‌نام دیده می‌شود")}
            <Input value={draft.text} onChange={(e) => set("text", e.target.value)} maxLength={200} placeholder={length ? `${length} اول رایگان` : "مثلاً: ۱۴ روز اول رایگان"} />
            <p className="text-xs text-muted-foreground">خالی بگذارید تا خودکار «{length || "…"} اول رایگان» نوشته شود.</p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">{step(4, "بعد از تمام شدن دورهٔ رایگان (یا اشتراک) چه شود؟")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {[
            {
              v: true,
              title: "همه‌چیز بسته شود تا اشتراک بخرد",
              desc: "مطب فقط می‌تواند وارد شود و از صفحهٔ «اشتراک» پلن پولی بخرد. اطلاعاتش پاک نمی‌شود. مطب‌هایی که همین الان اشتراک ندارند هم بسته می‌شوند؛ به مطب خودتان از «مطب‌ها» اشتراک بی‌پایان بدهید.",
            },
            {
              v: false,
              title: `روی پلن «${freePlan?.name ?? "رایگان"}» بماند`,
              desc: `فقط بخش‌هایی که در پلن «${freePlan?.name ?? "رایگان"}» تیک زده‌اید باز می‌ماند (از «پلن‌ها» عوضش کنید).`,
            },
          ].map((o) => (
            <button
              key={String(o.v)}
              type="button"
              onClick={() => set("closeWhenUnpaid", o.v)}
              className={cn("flex w-full items-start gap-2 rounded-xl border p-3 text-right", draft.closeWhenUnpaid === o.v && "border-primary bg-primary/5")}
              data-testid={o.v ? "after-close" : "after-free"}
            >
              <span className={cn("mt-0.5 size-4 shrink-0 rounded-full border-2", draft.closeWhenUnpaid === o.v && "border-[5px] border-primary")} />
              <span>
                <span className="block font-medium">{o.title}</span>
                <span className="block text-xs text-muted-foreground">{o.desc}</span>
              </span>
            </button>
          ))}
          <p className="text-xs text-muted-foreground">این برای هر مطبی است که اشتراک پولی‌اش هم تمام شده باشد.</p>
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void save()} data-testid="welcome-save">ذخیره</Button>
        <Button variant="outline" disabled={busy || !offer.data?.enabled} onClick={grantFree} title="اول ذخیره کنید">
          دادن دورهٔ رایگان به مطب‌های بدون اشتراکِ فعلی
        </Button>
      </div>
    </div>
  );
}

interface SmsPackRow { key: string; name: string; count: number; priceToman: number; active: boolean; bazaarSku?: string | null }

/** بسته‌های پیامکی که مطب‌ها جدا از اشتراک می‌خرند (کارت‌به‌کارت، با تأیید شما در «فروش») */
function SmsPacksPanel({ api }: { api: Api }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const packs = useQuery({ queryKey: ["pa", "sms-packs"], queryFn: () => api.call<SmsPackRow[]>("/sms-packs") });
  const [rows, setRows] = useState<SmsPackRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (packs.data) setRows(packs.data); }, [packs.data]);
  if (!rows) return <Spinner className="mx-auto mt-12 size-6" />;
  const set = (i: number, patch: Partial<SmsPackRow>) => setRows((r) => r!.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const num = (v: string) => Number(v.replace(/\D/g, "") || 0);

  async function save() {
    setBusy(true);
    try {
      const r = await api.call<SmsPackRow[]>("/sms-packs", { method: "PUT", body: JSON.stringify({ packs: rows }) });
      qc.setQueryData(["pa", "sms-packs"], r);
      toast({ title: "بسته‌های پیامک ذخیره شد" });
    } catch (err) {
      toast({ title: "ذخیره نشد", description: err instanceof Error ? err.message : undefined, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="flex min-h-0 flex-col">
      <CardHeader className="pb-2">
        <CardTitle className="text-base">بسته‌های پیامک</CardTitle>
        <p className="text-xs text-muted-foreground">
          مطب از صفحهٔ «اشتراک» بسته را می‌خرد؛ بعد از تأیید واریز در «فروش»، پیامک‌ها به حسابش اضافه می‌شود. تاریخ انقضا ندارد و بعد از سهمیهٔ ماهانهٔ اشتراک مصرف می‌شود. تعداد و قیمت هر بسته را خودتان بنویسید؛ بسته‌ای که قیمت ندارد به مطب‌ها نشان داده نمی‌شود. در برنامهٔ کافه‌بازار فقط بسته‌ای فروخته می‌شود که «شناسهٔ محصول بازار» دارد.
        </p>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {rows.map((r, i) => (
          <div key={i} className={cn("space-y-1.5 rounded-xl border p-2", !r.active && "opacity-60")}>
            <div className="flex items-center gap-1.5">
              <Input className="h-8 min-w-0 flex-1" value={r.name} onChange={(e) => set(i, { name: e.target.value })} placeholder={`بستهٔ ${r.count ? fa(r.count) : "…"} پیامک`} aria-label="نام بسته" />
              <Switch checked={r.active} onCheckedChange={(v) => set(i, { active: v })} aria-label="فعال" />
              <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={() => setRows((x) => x!.filter((_, j) => j !== i))} aria-label="حذف">
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <label className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                <span className="shrink-0">پیامک</span>
                <Input className="h-8 min-w-0" value={r.count || ""} onChange={(e) => set(i, { count: num(e.target.value) })} dir="ltr" inputMode="numeric" />
              </label>
              <label className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                <span className="shrink-0">تومان</span>
                <Input className="h-8 min-w-0" value={r.priceToman || ""} onChange={(e) => set(i, { priceToman: num(e.target.value) })} dir="ltr" inputMode="numeric" />
              </label>
            </div>
            <label className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
              <span className="shrink-0">شناسهٔ محصول بازار</span>
              <Input className="h-8 min-w-0" value={r.bazaarSku ?? ""} onChange={(e) => set(i, { bazaarSku: e.target.value.trim() || null })} dir="ltr" placeholder="sms_500" />
            </label>
          </div>
        ))}
        <div className="flex flex-wrap gap-2 pt-1">
          <Button variant="outline" size="sm" onClick={() => setRows((x) => [...x!, { key: "", name: "", count: 0, priceToman: 0, active: true }])}>
            <Plus className="h-4 w-4" /> بستهٔ جدید
          </Button>
          <Button size="sm" disabled={busy} onClick={save}>ذخیره</Button>
        </div>
      </CardContent>
    </Card>
  );
}

function PlanDialog({ api, plan, features, onClose }: { api: Api; plan: Plan | "new" | null; features: FeatureDef[]; onClose: () => void }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const blank: Plan = {
    key: "", name: "", description: "", features: features.filter((f) => f.core).map((f) => f.key),
    smsMonthlyQuota: 0, maxUsers: 1, priceToman: 0, durationDays: 30, isFree: false,
    bazaarSku: null, myketSku: null, sortOrder: 10, active: true, forSale: true,
  };
  const [draft, setDraft] = useState<Plan>(blank);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (plan) setDraft(plan === "new" ? blank : plan);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan]);
  const isNew = plan === "new";
  const set = <K extends keyof Plan>(k: K, v: Plan[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const num = (v: string) => Number(v.replace(/\D/g, "") || 0);
  const lockable = features.filter((f) => !f.core);

  async function save() {
    setBusy(true);
    try {
      await api.call(`/plans/${encodeURIComponent(draft.key.trim())}`, { method: "PUT", body: JSON.stringify(draft) });
      await qc.invalidateQueries({ queryKey: ["pa"] });
      toast({ title: "پلن ذخیره شد" });
      onClose();
    } catch (err) {
      toast({ title: "ذخیره نشد", description: err instanceof Error ? err.message : undefined, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  const field = (label: string, child: ReactNode) => (
    <div className="min-w-0 space-y-0.5">
      <Label className="block truncate text-[11px] sm:text-xs" title={label}>{label}</Label>
      {child}
    </div>
  );

  return (
    <Dialog open={plan !== null} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[94vh] max-w-xl gap-3 overflow-hidden p-4 sm:p-6" dir="rtl">
        <DialogHeader>
          <DialogTitle>{isNew ? "پلن جدید" : `ویرایش پلن «${draft.name}»`}</DialogTitle>
        </DialogHeader>
        {draft.key === "free" && (
          <p className="rounded-lg bg-muted/60 p-2 text-xs text-muted-foreground" data-testid="free-plan-note">
            این پلن مال مطب‌هایی است که اشتراک پولی ندارند (اشتراکشان تمام شده یا دورهٔ رایگانشان). قیمت و مدت ندارد؛
            فقط تیک بزنید چه بخش‌هایی برایشان باز بماند. مدت و امکانات <b>دورهٔ رایگانِ مطب‌های تازه</b> را در تب «دورهٔ رایگان» تعیین کنید؛
            اگر آنجا «همه‌چیز بسته شود» را بزنید، این پلن عملاً استفاده نمی‌شود.
          </p>
        )}
        <div className="grid grid-cols-3 gap-2 text-sm [&_input]:h-8 sm:[&_input]:h-9">
          {isNew && field("شناسه (انگلیسی)", <Input value={draft.key} onChange={(e) => set("key", e.target.value.toLowerCase())} dir="ltr" placeholder="pro_7m" />)}
          {field("نام", <Input value={draft.name} onChange={(e) => set("name", e.target.value)} />)}
          {!draft.isFree && field("قیمت (تومان)", <Input value={draft.priceToman} onChange={(e) => set("priceToman", num(e.target.value))} dir="ltr" />)}
          {!draft.isFree && field("مدت", <DurationInput days={draft.durationDays} onChange={(n) => set("durationDays", n)} />)}
          {field("پیامک در ماه", <Input value={draft.smsMonthlyQuota} onChange={(e) => set("smsMonthlyQuota", num(e.target.value))} dir="ltr" />)}
          {field("حداکثر کاربر", <Input value={draft.maxUsers} onChange={(e) => set("maxUsers", Math.max(1, num(e.target.value)))} dir="ltr" />)}
          {field("شناسهٔ محصول بازار", <Input value={draft.bazaarSku ?? ""} onChange={(e) => set("bazaarSku", e.target.value || null)} dir="ltr" placeholder="دقیقاً مثل پیشخان بازار" />)}
          {field("شناسهٔ محصول مایکت", <Input value={draft.myketSku ?? ""} onChange={(e) => set("myketSku", e.target.value || null)} dir="ltr" />)}
          {field("ترتیب نمایش", <Input value={draft.sortOrder} onChange={(e) => set("sortOrder", num(e.target.value))} dir="ltr" />)}
        </div>
        {field("توضیح کوتاه", <Input className="h-8 sm:h-9" value={draft.description} onChange={(e) => set("description", e.target.value)} />)}
        <div>
          <Label className="text-xs">امکانات این پلن</Label>
          <div className="mt-1 grid grid-cols-3 gap-1.5">
            {lockable.map((f) => (
              <label key={f.key} className="flex min-w-0 items-center gap-1.5 text-xs sm:text-sm">
                <Checkbox
                  checked={draft.features.includes(f.key)}
                  onCheckedChange={(v) =>
                    set("features", v ? [...draft.features, f.key] : draft.features.filter((x) => x !== f.key))
                  }
                />
                {FEATURE_LABELS[f.key] ?? f.label}
              </label>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <label className="flex items-center gap-2"><Switch checked={draft.active} onCheckedChange={(v) => set("active", v)} /> فعال</label>
          {draft.key !== "free" && (
            <label className="flex items-center gap-2" title="خاموش: فقط شما می‌توانید این پلن را به مطب بدهید (مثل دورهٔ رایگان)">
              <Switch checked={draft.forSale} onCheckedChange={(v) => set("forSale", v)} /> قابل خرید توسط مطب‌ها
            </label>
          )}
          {draft.key !== "free" && (
            <label className="flex items-center gap-2"><Switch checked={draft.isFree} onCheckedChange={(v) => set("isFree", v)} /> رایگان</label>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>انصراف</Button>
          <Button onClick={save} disabled={busy || !draft.key.trim() || !draft.name.trim()}>ذخیره</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Settings ───────────────────────────────────────────────────────────────

const SETTINGS_SECTIONS = [
  { key: "sms", label: "پیامک" },
  { key: "app", label: "برنامه" },
  { key: "admins", label: "مدیران" },
  { key: "password", label: "رمز" },
  { key: "backup", label: "پشتیبان" },
] as const;

interface OtpStatus { via: "pattern" | "line" | "none"; reason: string | null; lastError: { at: number; error: string } | null }

/** وضعیت ارسال کد ورود/ثبت‌نام: بدون آن هیچ مطبی نمی‌تواند ثبت‌نام یا وارد شود */
function OtpWarning({ otp }: { otp?: OtpStatus }) {
  if (!otp) return null;
  if (otp.via === "none") {
    return (
      <div role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          <b>کد ورود پیامک نمی‌شود؛ هیچ مطبی نمی‌تواند ثبت‌نام یا وارد شود.</b> {otp.reason}. در تنظیمات ← پیامک، کد پترن «کد ورود» یا شمارهٔ فرستنده را بگذارید.
        </span>
      </div>
    );
  }
  if (otp.lastError) {
    return (
      <div role="alert" className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <span>آخرین پیامک کد ورود ({formatShamsiDate(otp.lastError.at, true)}) نرسید: {otp.lastError.error}</span>
      </div>
    );
  }
  return null;
}

interface CreditStatus { credit: number | null; checkedAt: number | null; error: string | null; threshold: number; low: boolean; alertedAt: number | null }

const faNum = (n: number) => toPersianDigits(Math.floor(n).toLocaleString("en-US"));

/** هشدار کمبود اعتبار پنل ملی‌پیامک در صفحهٔ اصلی پنل مدیریت */
function CreditWarning({ credit }: { credit?: CreditStatus }) {
  if (!credit?.low || credit.credit === null) return null;
  return (
    <div role="alert" className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>
        اعتبار پنل ملی‌پیامک به <b>{faNum(credit.credit)}</b> رسیده است (کمتر از حد هشدار {faNum(credit.threshold)}). اگر تمام شود پیامک هیچ مطبی نمی‌رود؛ پنل را شارژ کنید.
      </span>
    </div>
  );
}

function CreditCard({ api, s, busy, save }: { api: Api; s: PlatformSettings; busy: boolean; save: (body: Record<string, unknown>) => Promise<boolean> }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [below, setBelow] = useState(s.smsCreditAlertBelow ? String(s.smsCreditAlertBelow) : "");
  const [phone, setPhone] = useState(s.smsCreditAlertPhone);
  const [checking, setChecking] = useState(false);
  const c = s.smsCredit;
  async function checkNow() {
    setChecking(true);
    try {
      const r = await api.call<CreditStatus>("/settings/check-credit", { method: "POST" });
      qc.setQueryData<PlatformSettings>(["pa", "settings"], (old) => (old ? { ...old, smsCredit: r } : old));
      if (r.error) toast({ title: "استعلام نشد", description: r.error, variant: "destructive" });
    } catch (err) {
      toast({ title: "استعلام نشد", description: err instanceof Error ? err.message : undefined, variant: "destructive" });
    } finally {
      setChecking(false);
    }
  }
  return (
    <div className="space-y-2 border-t pt-2">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs text-muted-foreground">اعتبار فعلی پنل</div>
          <div className={cn("font-bold", c.low && "text-amber-700")}>
            {c.credit !== null ? faNum(c.credit) : c.error ? <span className="text-xs font-normal text-destructive">{c.error}</span> : "—"}
          </div>
          {c.checkedAt ? <div className="text-[11px] text-muted-foreground">بررسی: {formatShamsiDate(c.checkedAt, true)}</div> : null}
        </div>
        <Button size="sm" variant="outline" disabled={checking} onClick={checkNow}>{checking ? "…" : "استعلام"}</Button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label className="text-xs">هشدار وقتی کمتر از</Label>
          <Input inputMode="numeric" value={below} onChange={(e) => setBelow(e.target.value.replace(/[^\d۰-۹]/g, ""))} placeholder="مثلاً ۲۰۰۰۰" dir="ltr" />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">موبایل شما برای هشدار</Label>
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="09…" dir="ltr" />
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground">
        هر ساعت اعتبار بررسی می‌شود؛ اگر کمتر از این عدد شد، روزی یک پیامک هشدار به این شماره می‌رود و این‌جا هم هشدار نمایش داده می‌شود. عدد را با همان واحدی بنویسید که «اعتبار فعلی» نشان می‌دهد. خالی = خاموش.
      </p>
      <Button
        size="sm"
        disabled={busy}
        onClick={() => save({ smsCreditAlertBelow: below.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))) || "0", smsCreditAlertPhone: phone })}
      >
        ذخیرهٔ هشدار
      </Button>
    </div>
  );
}

function SettingsTab({ api }: { api: Api }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ["pa", "settings"], queryFn: () => api.call<PlatformSettings>("/settings") });
  const [draft, setDraft] = useState<Partial<PlatformSettings> & { smsPassword?: string }>({});
  const [patternsOpen, setPatternsOpen] = useState(false);
  const [section, setSection] = useState<(typeof SETTINGS_SECTIONS)[number]["key"]>("sms");
  const [testPhone, setTestPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const s = settings.data;
  const v = useMemo(() => ({ ...s, ...draft }) as PlatformSettings & { smsPassword?: string }, [s, draft]);
  if (!s) return <Spinner className="mx-auto mt-12 size-6" />;

  async function save(body: Record<string, unknown>) {
    setBusy(true);
    try {
      const r = await api.call<PlatformSettings>("/settings", { method: "PUT", body: JSON.stringify(body) });
      qc.setQueryData(["pa", "settings"], r);
      setDraft({});
      toast({ title: "تنظیمات ذخیره شد" });
      return true;
    } catch (err) {
      toast({ title: "ذخیره نشد", description: err instanceof Error ? err.message : undefined, variant: "destructive" });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function testSms() {
    setBusy(true);
    try {
      const r = await api.call<{ ok: boolean; error?: string }>("/settings/test-sms", { method: "POST", body: JSON.stringify({ phone: testPhone }) });
      toast({ title: r.ok ? "پیامک آزمایشی ارسال شد" : "ارسال نشد", description: r.error, variant: r.ok ? undefined : "destructive" });
    } catch (err) {
      toast({ title: "ارسال نشد", description: err instanceof Error ? err.message : undefined, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  const set = (k: string, value: string) => setDraft((d) => ({ ...d, [k]: value }));
  const filledPatterns = Object.values(s.patterns).filter(Boolean).length;

  return (
    <div className="space-y-3">
      {/* Phones: one section at a time, so nothing falls below the screen */}
      <div className="grid grid-cols-5 gap-1 rounded-full bg-muted p-1 md:hidden">
        {SETTINGS_SECTIONS.map((x) => (
          <button
            key={x.key}
            type="button"
            onClick={() => setSection(x.key)}
            className={cn("rounded-full py-1 text-xs", section === x.key ? "bg-background font-bold shadow" : "text-muted-foreground")}
          >
            {x.label}
          </button>
        ))}
      </div>
    <div className="grid gap-3 md:grid-cols-2">
      <Card className={cn(section !== "app" && "hidden md:block")}>
        <CardHeader className="pb-2"><CardTitle className="text-base">برنامه</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          <div className="space-y-1">
            <Label className="text-xs">نام برنامه (صفحهٔ ورود)</Label>
            <Input value={v.appName} onChange={(e) => set("appName", e.target.value)} placeholder="نرم‌افزار مدیریت مطب زیبایی" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">تلفن پشتیبانی / فروش (در صفحهٔ اشتراک و «تماس با ما»)</Label>
            <Input value={v.supportPhone} onChange={(e) => set("supportPhone", e.target.value)} dir="ltr" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">نشانی (در صفحهٔ «تماس با ما» سایت)</Label>
            <Textarea rows={2} value={v.contactAddress ?? ""} onChange={(e) => set("contactAddress", e.target.value)} placeholder="شهر، خیابان، …" maxLength={300} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">ایمیل (در صفحهٔ «تماس با ما» سایت)</Label>
            <Input value={v.contactEmail ?? ""} onChange={(e) => set("contactEmail", e.target.value)} dir="ltr" placeholder="name@gmail.com" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">اطلاعات پرداخت کارت‌به‌کارت (در صفحهٔ خرید اشتراک مطب)</Label>
            <Textarea rows={2} value={v.paymentInfo ?? ""} onChange={(e) => set("paymentInfo", e.target.value)} placeholder="شمارهٔ کارت ۶۰۳۷-…  به نام …" maxLength={400} />
          </div>
          <Button size="sm" disabled={busy} onClick={() => save({ appName: v.appName, supportPhone: v.supportPhone, contactAddress: v.contactAddress ?? "", contactEmail: v.contactEmail ?? "", paymentInfo: v.paymentInfo ?? "" })}>ذخیره</Button>
        </CardContent>
      </Card>

      <Card className={cn(section !== "sms" && "hidden md:block")}>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base"><MessageSquare className="h-4 w-4" /> پنل پیامک مرکزی (ملی‌پیامک)</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs">نام کاربری</Label>
              <Input value={v.smsUsername} onChange={(e) => set("smsUsername", e.target.value)} dir="ltr" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">شمارهٔ فرستنده</Label>
              <Input value={v.smsFrom} onChange={(e) => set("smsFrom", e.target.value)} dir="ltr" />
            </div>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">کلید وب‌سرویس</Label>
            <Input
              type="password"
              value={draft.smsPassword ?? ""}
              onChange={(e) => set("smsPassword", e.target.value)}
              placeholder={s.smsHasPassword ? "•••••••• (برای تغییر وارد کنید)" : "کلید وب‌سرویس"}
              dir="ltr"
            />
          </div>
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-2">
              <Switch
                checked={v.smsSendMode === "pattern"}
                onCheckedChange={(on) => setDraft((d) => ({ ...d, smsSendMode: on ? "pattern" : "normal" }))}
              />
              ارسال خدماتی (پترن)
            </label>
            <label className="flex items-center gap-2 text-xs">
              <Switch
                className="shrink-0"
                checked={v.smsPatternClinicVar}
                onCheckedChange={(on) => setDraft((d) => ({ ...d, smsPatternClinicVar: on }))}
              />
              نام مطب در پترن
            </label>
            <Button size="sm" variant="outline" onClick={() => setPatternsOpen(true)}>
              کدهای پترن ({fa(filledPatterns)})
            </Button>
          </div>
          <Button
            size="sm"
            disabled={busy}
            onClick={() =>
              save({
                smsUsername: v.smsUsername,
                smsFrom: v.smsFrom,
                smsSendMode: v.smsSendMode,
                smsPatternClinicVar: v.smsPatternClinicVar,
                ...(draft.smsPassword ? { smsPassword: draft.smsPassword } : {}),
              })
            }
          >
            ذخیرهٔ پنل
          </Button>
          <div className={cn("rounded-lg p-2 text-xs", s.otp.via === "none" ? "bg-destructive/10 text-destructive" : "bg-emerald-50 text-emerald-800")}>
            {s.otp.via === "pattern" && "✓ کد ورود و ثبت‌نام با پترن «کد ورود» فرستاده می‌شود."}
            {s.otp.via === "line" && "✓ کد ورود با شمارهٔ فرستنده فرستاده می‌شود (به خطوطی که تبلیغات را بسته‌اند ممکن است نرسد؛ پترن «کد ورود» بهتر است)."}
            {s.otp.via === "none" && `✗ کد ورود فرستاده نمی‌شود و کسی نمی‌تواند ثبت‌نام کند: ${s.otp.reason}.`}
            {s.otp.lastError && s.otp.via !== "none" && <div className="mt-1 text-amber-800">آخرین خطا ({formatShamsiDate(s.otp.lastError.at, true)}): {s.otp.lastError.error}</div>}
          </div>
          <CreditCard key={`${s.smsCreditAlertBelow}-${s.smsCreditAlertPhone}`} api={api} s={s} busy={busy} save={save} />
          <div className="flex gap-2 border-t pt-2">
            <Input value={testPhone} onChange={(e) => setTestPhone(e.target.value)} placeholder="شماره برای پیامک آزمایشی" dir="ltr" />
            <Button size="sm" variant="outline" disabled={busy || testPhone.length < 10} onClick={testSms}>ارسال آزمایشی</Button>
          </div>
        </CardContent>
      </Card>

      <div className={cn(section !== "admins" && "hidden md:block")}><AdminsCard api={api} /></div>
      <div className={cn(section !== "password" && "hidden md:block")}><PasswordCard api={api} /></div>
      <div className={cn(section !== "backup" && "hidden md:block")}><BackupsCard api={api} /></div>

      <PatternsDialog
        open={patternsOpen}
        initial={s.patterns}
        busy={busy}
        onClose={() => setPatternsOpen(false)}
        onSave={async (patterns) => { if (await save({ patterns })) setPatternsOpen(false); }}
      />
    </div>
    </div>
  );
}

interface AdminRow { id: number; username: string; createdAt: number; isMe: boolean }

function AdminsCard({ api }: { api: Api }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const admins = useQuery({ queryKey: ["pa", "admins"], queryFn: () => api.call<AdminRow[]>("/admins") });
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ["pa", "admins"] });
      toast({ title: ok });
      return true;
    } catch (err) {
      toast({ title: "انجام نشد", description: err instanceof Error ? err.message : undefined, variant: "destructive" });
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base"><ShieldCheck className="h-4 w-4" /> مدیران سامانه</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <div className="grid max-h-[6.75rem] grid-cols-2 gap-1 overflow-hidden">
          {(admins.data ?? []).map((a) => (
            <div key={a.id} className="flex h-8 min-w-0 items-center justify-between rounded-md bg-muted/50 px-2">
              <span className="truncate" dir="ltr">{a.username}{a.isMe ? " (شما)" : ""}</span>
              {!a.isMe && (
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7 text-destructive"
                  title="حذف"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm(`«${a.username}» حذف شود؟`)) {
                      void run(() => api.call(`/admins/${a.id}`, { method: "DELETE" }), "حذف شد");
                    }
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </div>
          ))}
        </div>
        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await run(() => api.call("/admins", { method: "POST", body: JSON.stringify({ username, password }) }), "مدیر اضافه شد");
            if (ok) { setUsername(""); setPassword(""); }
          }}
        >
          <Input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="نام کاربری" dir="ltr" required />
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="رمز (۱۰+ حرف)" dir="ltr" required />
          <Button type="submit" size="sm" disabled={busy}>افزودن</Button>
        </form>
        <p className="text-xs text-muted-foreground">هر مدیر به همهٔ بخش‌های این پنل دسترسی کامل دارد.</p>
      </CardContent>
    </Card>
  );
}

function PasswordCard({ api }: { api: Api }) {
  const { toast } = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">تغییر رمز خودم</CardTitle></CardHeader>
      <CardContent>
        <form
          className="space-y-2 text-sm"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              await api.call("/password", { method: "PUT", body: JSON.stringify({ currentPassword: current, newPassword: next }) });
              setCurrent("");
              setNext("");
              toast({ title: "رمز عوض شد" });
            } catch (err) {
              toast({ title: "عوض نشد", description: err instanceof Error ? err.message : undefined, variant: "destructive" });
            } finally {
              setBusy(false);
            }
          }}
        >
          <Input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} placeholder="رمز فعلی" dir="ltr" required />
          <Input type="password" value={next} onChange={(e) => setNext(e.target.value)} placeholder="رمز جدید (دست‌کم ۱۰ حرف)" dir="ltr" required minLength={10} />
          <Button type="submit" size="sm" disabled={busy}>تغییر رمز</Button>
        </form>
      </CardContent>
    </Card>
  );
}

function PatternsDialog({ open, initial, busy, onClose, onSave }: {
  open: boolean; initial: Record<string, string>; busy: boolean; onClose: () => void; onSave: (p: Record<string, string>) => void;
}) {
  const [draft, setDraft] = useState(initial);
  useEffect(() => { if (open) setDraft(initial); }, [open, initial]);
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[94vh] max-w-2xl gap-3 overflow-hidden p-4 sm:p-6" dir="rtl">
        <DialogHeader>
          <DialogTitle>کدهای پترن پنل مرکزی</DialogTitle>
        </DialogHeader>
        <p className="hidden text-xs text-muted-foreground sm:block">
          متغیرهای هر پترن همان ترتیب نسخهٔ دسکتاپ است (صفحهٔ پیامک ← تنظیمات). اگر «نام مطب در پترن» روشن باشد، نام هر مطب یک متغیر بعد از آخرین متغیر
          اضافه می‌شود (مثلاً تأیید نوبت: {"{0}"} نام، {"{1}"} تاریخ، {"{2}"} ساعت، {"{3}"} نام مطب). «کد ورود» و گزارش‌های مدیر نام مطب ندارند.
          اگر کد ورود خالی باشد، کد با خط عادی (شمارهٔ فرستنده) فرستاده می‌شود.
        </p>
        <div className="grid grid-cols-3 gap-x-2 gap-y-1.5 sm:gap-x-3">
          {Object.keys(PATTERN_LABELS).map((k) => (
            <div key={k} className="min-w-0 space-y-0.5">
              <Label className="line-clamp-2 min-h-[2.2em] text-[10px] leading-tight sm:min-h-0 sm:text-[11px]">{PATTERN_LABELS[k]}</Label>
              <Input
                className="h-7 px-2 text-sm sm:h-8"
                value={draft[k] ?? ""}
                onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value.replace(/\D/g, "") }))}
                dir="ltr"
                inputMode="numeric"
              />
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>انصراف</Button>
          <Button disabled={busy} onClick={() => onSave(draft)}>ذخیره</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Page ───────────────────────────────────────────────────────────────────

const TABS = [
  { key: "tenants", label: "مطب‌ها", icon: Building2 },
  { key: "sections", label: "بخش‌ها و منو", icon: LayoutGrid },
  { key: "sales", label: "فروش", icon: Wallet },
  { key: "announcements", label: "اطلاعیه", icon: Megaphone },
  { key: "plans", label: "پلن‌ها", icon: Crown },
  { key: "settings", label: "تنظیمات", icon: Settings },
] as const;

// بخش‌های دلخواه و چیدمان منو در یک تب، با انتخاب‌گر بالای صفحه
function SectionsAndMenu({ api }: { api: Api }) {
  const [view, setView] = useState<"sections" | "menu">("sections");
  return (
    <div className="flex h-full flex-col gap-3">
      <div className="grid w-full max-w-xs grid-cols-2 gap-1 self-start rounded-full bg-muted p-1">
        {([["sections", "بخش‌های ویژه"], ["menu", "چیدمان منو"]] as const).map(([k, label]) => (
          <button key={k} type="button" onClick={() => setView(k)} className={cn("rounded-full py-1 text-xs", view === k ? "bg-background font-bold shadow" : "text-muted-foreground")}>
            {label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1">{view === "sections" ? <SectionsTab api={api} /> : <MenuTab api={api} />}</div>
    </div>
  );
}

export default function PlatformAdmin() {
  const api = useAdminApi();
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("tenants");
  useEffect(() => {
    document.title = "مدیریت سامانه";
  }, []);
  if (!api.token) return <AdminLogin onLogin={api.login} />;
  return (
    <div className="flex h-screen flex-col overflow-hidden bg-muted/30" dir="rtl">
      <header className="flex items-center gap-3 border-b bg-background px-4 py-2">
        <ShieldCheck className="h-5 w-5 shrink-0 text-primary" />
        <span className="hidden font-bold lg:inline">مدیریت سامانه</span>
        <nav className="flex gap-0.5 sm:gap-1 lg:mr-4">
          {TABS.map((t) => (
            <Button key={t.key} size="sm" variant={tab === t.key ? "default" : "ghost"} onClick={() => setTab(t.key)}>
              <t.icon className="h-4 w-4" />
              <span className="hidden md:inline">{t.label}</span>
            </Button>
          ))}
        </nav>
        <Button size="icon" variant="ghost" className="mr-auto" onClick={api.logout} title="خروج">
          <LogOut className="h-4 w-4" />
        </Button>
      </header>
      <main className="mx-auto min-h-0 w-full max-w-6xl flex-1 overflow-hidden p-4">
        {tab === "tenants" && <TenantsTab api={api} />}
        {tab === "sections" && <SectionsAndMenu api={api} />}
        {tab === "sales" && <SalesTab api={api} />}
        {tab === "announcements" && <AnnouncementsTab api={api} />}
        {tab === "plans" && <PlansTab api={api} />}
        {tab === "settings" && <SettingsTab api={api} />}
      </main>
    </div>
  );
}
