import { useState, useEffect, FormEvent, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { DEFAULT_CLINIC_NAME, fetchJson, usePlatformInfo } from "@/hooks/use-platform";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { Sparkles, Eye, EyeOff, Smartphone, Users, Gift, Crown, UserRound, Zap, ArrowRight, Building2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { ThemeToggle } from "@/components/theme-toggle";

const CLINIC_CODE_KEY = "clinic_code";
/** The login tab this device used last (password login: open on that tab next time) */
const LOGIN_TAB_KEY = "clinic_login_tab";
/** The clinic this device logs in to (online version): {code, name} */
const SAVED_CLINIC_KEY = "clinic_saved";

const toLatinDigits = (s: string) =>
  s.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));

function ErrorLine({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <div className="text-sm text-destructive bg-destructive/10 border border-destructive/20 rounded-md px-3 py-2">
      {error}
    </div>
  );
}

function PasswordInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input
        id="password"
        type={show ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="رمز عبور را وارد کنید"
        required
        className="text-right pl-10"
      />
      <button
        type="button"
        onClick={() => setShow(!show)}
        className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
        tabIndex={-1}
        aria-label={show ? "پنهان کردن رمز" : "نمایش رمز"}
      >
        {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}

/** Username + password (single-clinic version, and staff of an online clinic). */
function PasswordLogin({ withClinicCode }: { withClinicCode: boolean }) {
  const { login, isLoading } = useAuth();
  const [, setLocation] = useLocation();
  const [clinicCode, setClinicCode] = useState(() => localStorage.getItem(CLINIC_CODE_KEY) ?? "");
  // نسخهٔ آنلاین: کد مطب لازم نیست؛ فقط وقتی یک نام کاربری در چند مطب باشد پرسیده می‌شود
  const [needCode, setNeedCode] = useState(false);
  const askCode = withClinicCode && needCode;
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const code = toLatinDigits(clinicCode).trim();
      await login(toLatinDigits(username).trim(), password, askCode && code ? code : undefined);
      if (askCode && code) localStorage.setItem(CLINIC_CODE_KEY, code);
      if (withClinicCode) localStorage.setItem(LOGIN_TAB_KEY, "staff");
      setLocation("/");
    } catch (err: unknown) {
      if ((err as { code?: string } | null)?.code === "clinic_code_required") setNeedCode(true);
      setError(err instanceof Error ? err.message : "خطا در ورود");
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {askCode && (
        <div className="space-y-2">
          <Label htmlFor="clinic-code">کد مطب</Label>
          <Input
            id="clinic-code"
            inputMode="numeric"
            value={clinicCode}
            onChange={(e) => setClinicCode(e.target.value)}
            placeholder="کد ۶ رقمی مطب"
            required
            className="text-right"
            dir="ltr"
          />
        </div>
      )}
      <div className="space-y-2">
        <Label htmlFor="username">نام کاربری</Label>
        <Input
          id="username"
          type="text"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder={withClinicCode ? "نام کاربری (مدیر مطب: شمارهٔ موبایل)" : "نام کاربری را وارد کنید"}
          required
          autoFocus={!askCode}
          className="text-right"
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="password">رمز عبور</Label>
        <PasswordInput value={password} onChange={setPassword} />
      </div>
      <ErrorLine error={error} />
      <Button type="submit" className="w-full" disabled={isLoading}>
        {isLoading ? "در حال ورود..." : "ورود"}
      </Button>
    </form>
  );
}

interface ClinicPerson { username: string; role: "admin" | "staff" | "laser_operator"; owner: boolean }
interface ClinicLookup { code: string; name: string; users: ClinicPerson[] }

function readSavedClinic(): { code: string; name: string } | null {
  try {
    const v = JSON.parse(localStorage.getItem(SAVED_CLINIC_KEY) ?? "null");
    return v && typeof v.code === "string" ? v : null;
  } catch {
    return null;
  }
}

const ROLE_LABEL: Record<ClinicPerson["role"], string> = { admin: "مدیر", staff: "کارمند", laser_operator: "اپراتور لیزر" };

/**
 * Online version: the clinic is found once on each device (owner's mobile or clinic code);
 * then everyone taps their own name and types only their password.
 * Two clinics can both have a «منشی» — the clinic is picked first.
 */
function ClinicPeopleLogin() {
  const { login, isLoading } = useAuth();
  const [, setLocation] = useLocation();
  const [saved, setSaved] = useState(readSavedClinic);
  const [clinicInput, setClinicInput] = useState("");
  const [clinic, setClinic] = useState<ClinicLookup | null>(null);
  const [picked, setPicked] = useState<ClinicPerson | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [typed, setTyped] = useState(false);

  async function lookup(value: string, quiet = false) {
    setBusy(true);
    setError(null);
    try {
      const r = await fetchJson<ClinicLookup>("/api/platform/clinic-lookup", { method: "POST", body: JSON.stringify({ clinic: toLatinDigits(value).trim() }) });
      setClinic(r);
      const v = { code: r.code, name: r.name };
      localStorage.setItem(SAVED_CLINIC_KEY, JSON.stringify(v));
      localStorage.setItem(CLINIC_CODE_KEY, r.code);
      setSaved(v);
      if (r.users.length === 1) setPicked(r.users[0]);
    } catch (err) {
      if (quiet && (err as { status?: number }).status === 404) forget();
      else setError(err instanceof Error ? err.message : "خطا در ارتباط با سرور");
    } finally {
      setBusy(false);
    }
  }

  // دستگاهی که قبلاً مطبش را شناخته: فهرست افراد را تازه می‌گیرد
  useEffect(() => {
    if (saved && !clinic) void lookup(saved.code, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function forget() {
    localStorage.removeItem(SAVED_CLINIC_KEY);
    setSaved(null);
    setClinic(null);
    setPicked(null);
    setPassword("");
    setError(null);
  }

  async function signIn(e: FormEvent) {
    e.preventDefault();
    if (!clinic || !picked) return;
    setError(null);
    try {
      await login(picked.username, password, clinic.code);
      localStorage.setItem(LOGIN_TAB_KEY, "staff");
      setLocation("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "خطا در ورود");
    }
  }

  if (typed) {
    return (
      <div className="space-y-3">
        <PasswordLogin withClinicCode />
        <button type="button" onClick={() => setTyped(false)} className="w-full text-center text-xs text-muted-foreground underline">
          برگشت به انتخاب از فهرست مطب
        </button>
      </div>
    );
  }

  // مرحلهٔ ۱: پیدا کردن مطب (فقط بار اول روی هر دستگاه)
  if (!saved) {
    return (
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void lookup(clinicInput);
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="clinic-find">شمارهٔ موبایل مدیر مطب یا کد مطب</Label>
          <Input id="clinic-find" inputMode="numeric" dir="ltr" className="text-right" value={clinicInput} onChange={(e) => setClinicInput(e.target.value)} placeholder="مثلاً ۰۹۱۲۳۴۵۶۷۸۹" required autoFocus />
          <p className="text-[11px] text-muted-foreground">فقط بار اول روی این گوشی یا کامپیوتر پرسیده می‌شود.</p>
        </div>
        <ErrorLine error={error} />
        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? "در حال جست‌وجو..." : "ادامه"}
        </Button>
        <button type="button" onClick={() => setTyped(true)} className="w-full text-center text-xs text-muted-foreground underline">
          نام کاربری‌ام را می‌دانم
        </button>
      </form>
    );
  }

  const name = clinic?.name ?? saved.name;
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 rounded-2xl bg-muted/60 px-3 py-2">
        <Building2 className="h-4 w-4 shrink-0 text-primary" />
        <span className="min-w-0 flex-1 truncate text-sm font-bold" data-testid="login-clinic-name">{name}</span>
        <button type="button" onClick={forget} className="shrink-0 text-xs text-muted-foreground underline">
          مطب دیگر
        </button>
      </div>

      {!picked ? (
        <div className="space-y-2">
          <Label>شما کدام هستید؟</Label>
          {!clinic ? (
            <div className="flex justify-center py-4">{error ? <ErrorLine error={error} /> : <Spinner className="size-6 text-muted-foreground" />}</div>
          ) : (
            <div className="grid grid-cols-2 gap-2" role="list">
              {clinic.users.map((u) => {
                const Icon = u.owner || u.role === "admin" ? Crown : u.role === "laser_operator" ? Zap : UserRound;
                return (
                  <button
                    key={u.username}
                    type="button"
                    role="listitem"
                    onClick={() => {
                      setPicked(u);
                      setPassword("");
                      setError(null);
                    }}
                    className="flex min-h-16 flex-col items-center justify-center gap-1 rounded-2xl border bg-background px-2 py-2 text-center shadow-sm transition hover:border-primary active:scale-[0.98]"
                  >
                    <Icon className="h-5 w-5 text-primary" />
                    <span className="w-full truncate text-sm font-bold">{u.owner ? "مدیر مطب" : u.username}</span>
                    <span className="text-[11px] text-muted-foreground">{u.owner ? "صاحب مطب" : ROLE_LABEL[u.role]}</span>
                  </button>
                );
              })}
            </div>
          )}
          {clinic && clinic.users.length === 0 && <p className="text-sm text-muted-foreground">هنوز کسی برای این مطب تعریف نشده است.</p>}
        </div>
      ) : (
        <form onSubmit={signIn} className="space-y-4">
          <div className="flex items-center gap-2">
            {clinic && clinic.users.length > 1 && (
              <button type="button" onClick={() => setPicked(null)} className="rounded-full p-1 text-muted-foreground hover:bg-muted" aria-label="انتخاب شخص دیگر">
                <ArrowRight className="h-4 w-4" />
              </button>
            )}
            <span className="text-sm">
              ورود به‌عنوان <b>{picked.owner ? "مدیر مطب" : picked.username}</b>
            </span>
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">رمز عبور</Label>
            <PasswordInput value={password} onChange={setPassword} />
          </div>
          <ErrorLine error={error} />
          <Button type="submit" className="w-full" disabled={isLoading}>
            {isLoading ? "در حال ورود..." : "ورود"}
          </Button>
        </form>
      )}
    </div>
  );
}

interface VerifyResult {
  needsSignup: boolean;
  signupToken?: string;
  token?: string;
  clinic?: { code: string; name: string };
}

/** Clinic owner: mobile number + SMS code; a new number goes on to name its clinic. */
function OwnerLogin() {
  const { loginWithToken } = useAuth();
  const [, setLocation] = useLocation();
  const [step, setStep] = useState<"phone" | "code" | "signup">("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [clinicName, setClinicName] = useState("");
  const [signupToken, setSignupToken] = useState("");
  const [resendIn, setResendIn] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const finish = (token: string, clinic?: { code: string; name?: string }) => {
    if (clinic?.code) {
      localStorage.setItem(CLINIC_CODE_KEY, clinic.code);
      localStorage.setItem(SAVED_CLINIC_KEY, JSON.stringify({ code: clinic.code, name: clinic.name ?? "" }));
    }
    loginWithToken(token);
    setLocation("/");
  };

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "خطا در ارتباط با سرور");
    } finally {
      setBusy(false);
    }
  }

  const requestCode = () =>
    run(async () => {
      const r = await fetchJson<{ resendIn: number }>("/api/platform/otp/request", {
        method: "POST",
        body: JSON.stringify({ phone: toLatinDigits(phone) }),
      });
      setResendIn(r.resendIn);
      setCode("");
      setStep("code");
    });

  const verify = () =>
    run(async () => {
      const r = await fetchJson<VerifyResult>("/api/platform/otp/verify", {
        method: "POST",
        body: JSON.stringify({ phone: toLatinDigits(phone), code: toLatinDigits(code) }),
      });
      if (r.needsSignup && r.signupToken) {
        setSignupToken(r.signupToken);
        setStep("signup");
      } else if (r.token) {
        finish(r.token, r.clinic);
      }
    });

  const signup = () =>
    run(async () => {
      const r = await fetchJson<{ token: string; clinic: { code: string } }>("/api/platform/signup", {
        method: "POST",
        body: JSON.stringify({ signupToken, clinicName: clinicName.trim() }),
      });
      finish(r.token, r.clinic);
    });

  if (step === "signup") {
    return (
      <form onSubmit={(e) => { e.preventDefault(); void signup(); }} className="space-y-4">
        <p className="text-sm text-muted-foreground">
          شماره تأیید شد. برای ساخت حساب مطب، نام آن را بنویسید.
        </p>
        <div className="space-y-2">
          <Label htmlFor="clinic-name">نام مطب</Label>
          <Input
            id="clinic-name"
            value={clinicName}
            onChange={(e) => setClinicName(e.target.value)}
            placeholder="مثلاً مطب زیبایی رز"
            required
            minLength={2}
            maxLength={80}
            autoFocus
          />
        </div>
        <ErrorLine error={error} />
        <Button type="submit" className="w-full" disabled={busy || clinicName.trim().length < 2}>
          {busy ? "در حال ساخت..." : "ساخت حساب مطب"}
        </Button>
      </form>
    );
  }

  if (step === "code") {
    return (
      <form onSubmit={(e) => { e.preventDefault(); void verify(); }} className="space-y-4">
        <p className="text-sm text-muted-foreground">
          کد پیامک‌شده به <span dir="ltr" className="font-medium text-foreground">{toLatinDigits(phone)}</span> را وارد کنید.
        </p>
        <div className="space-y-2">
          <Label htmlFor="otp">کد تأیید</Label>
          <Input
            id="otp"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="کد ۵ رقمی"
            required
            autoFocus
            dir="ltr"
            className="text-center tracking-[0.5em] text-lg"
          />
        </div>
        <ErrorLine error={error} />
        <Button type="submit" className="w-full" disabled={busy || toLatinDigits(code).trim().length < 4}>
          {busy ? "در حال بررسی..." : "ورود"}
        </Button>
        <div className="flex items-center justify-between text-sm">
          <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => { setStep("phone"); setError(null); }}>
            تغییر شماره
          </button>
          <button
            type="button"
            className="text-primary disabled:text-muted-foreground"
            disabled={resendIn > 0 || busy}
            onClick={() => void requestCode()}
          >
            {resendIn > 0 ? `ارسال دوباره (${resendIn.toLocaleString("fa-IR")})` : "ارسال دوبارهٔ کد"}
          </button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); void requestCode(); }} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="phone">شمارهٔ موبایل مدیر مطب</Label>
        <Input
          id="phone"
          type="tel"
          inputMode="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="09xxxxxxxxx"
          required
          autoFocus
          dir="ltr"
          className="text-left"
        />
        <p className="text-xs text-muted-foreground">اگر حساب ندارید، با همین شماره ثبت‌نام می‌شوید.</p>
      </div>
      <ErrorLine error={error} />
      <Button type="submit" className="w-full" disabled={busy || toLatinDigits(phone).replace(/\D/g, "").length < 10}>
        {busy ? "در حال ارسال..." : "دریافت کد ورود"}
      </Button>
    </form>
  );
}

function Shell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="relative min-h-screen overflow-hidden flex items-center justify-center bg-background" dir="rtl">
      <div aria-hidden className="pointer-events-none absolute -top-40 -right-40 h-[32rem] w-[32rem] rounded-full bg-gradient-to-bl from-[#7f1d1d] via-[#be185d] to-[#ec4899] opacity-90 blur-[2px]" />
      <div aria-hidden className="pointer-events-none absolute -bottom-32 -left-24 h-80 w-80 rounded-full bg-gradient-to-tr from-[#be185d] to-[#f9a8d4] opacity-50" />
      <div className="absolute left-3 top-3 z-10">
        <ThemeToggle className="rounded-full bg-card/70 backdrop-blur" />
      </div>
      <div className="relative w-full max-w-sm px-4">
        <div className="flex flex-col items-center gap-3 mb-6">
          <div className="w-16 h-16 rounded-full bg-gradient-to-br from-[#be185d] to-[#7f1d1d] flex items-center justify-center shadow-[0_12px_30px_-10px_rgba(127,29,29,0.6)] ring-4 ring-white">
            <Sparkles className="h-7 w-7 text-white" />
          </div>
          <div className="text-center">
            <h1 className="text-2xl font-bold text-foreground">{title}</h1>
            <p className="text-sm text-muted-foreground mt-1">{subtitle}</p>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

const cardClass = "rounded-3xl border-white/60 bg-card/95 backdrop-blur shadow-[0_20px_50px_-20px_rgba(127,29,29,0.45)]";

export default function Login() {
  const info = usePlatformInfo();
  const [tab, setTab] = useState<"owner" | "staff">(() => {
    // «شروع رایگان» در صفحهٔ معرفی: ثبت‌نام با پیامک
    if (new URLSearchParams(window.location.search).has("start")) return "owner";
    return localStorage.getItem(LOGIN_TAB_KEY) === "staff" || localStorage.getItem(CLINIC_CODE_KEY) ? "staff" : "owner";
  });

  if (info.isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner className="size-8 text-muted-foreground" />
      </div>
    );
  }

  if (!info.data?.multiTenant) {
    return (
      <Shell title={DEFAULT_CLINIC_NAME} subtitle="ورود به سیستم">
        <Card className={cardClass}>
          <CardHeader className="pb-4">
            <CardTitle className="text-lg text-center">ورود</CardTitle>
          </CardHeader>
          <CardContent>
            <PasswordLogin withClinicCode={false} />
          </CardContent>
        </Card>
      </Shell>
    );
  }

  const tabs = [
    { key: "owner" as const, label: "ورود با پیامک", icon: Smartphone },
    { key: "staff" as const, label: "ورود با رمز", icon: Users },
  ];
  return (
    <Shell title={info.data.appName ?? ""} subtitle="ورود یا ثبت‌نام مطب">
      <Card className={cardClass}>
        <CardHeader className="pb-3">
          <div className="grid grid-cols-2 gap-1 rounded-full bg-muted p-1" role="tablist">
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={tab === t.key}
                onClick={() => setTab(t.key)}
                className={cn(
                  "flex items-center justify-center gap-1.5 rounded-full py-1.5 text-sm transition",
                  tab === t.key ? "bg-background font-bold shadow" : "text-muted-foreground",
                )}
              >
                <t.icon className="h-4 w-4" />
                {t.label}
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {info.data.welcomeText && tab === "owner" && (
            <div className="flex items-center gap-2 rounded-2xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-900" role="note">
              <Gift className="h-4 w-4 shrink-0" />
              <span>{info.data.welcomeText}</span>
            </div>
          )}
          {tab === "owner" ? <OwnerLogin /> : <ClinicPeopleLogin />}
        </CardContent>
      </Card>
      <Link href="/" className="mt-4 block text-center text-xs text-muted-foreground underline-offset-4 hover:underline">
        آشنایی با نرم‌افزار و اشتراک‌ها
      </Link>
    </Shell>
  );
}
