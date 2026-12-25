// صفحهٔ رزرو آنلاین نوبت (بدون ورود): /b/<کد مطب>
// خدمت ← روز ← ساعت ← نام و موبایل ← کد پیامکی ← ثبت.
import { useEffect, useMemo, useState } from "react";
import { useParams } from "wouter";
import { ArrowRight, CalendarCheck2, CalendarDays, CheckCircle2, Clock, MessageSquareText, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { API_BASE } from "@/hooks/use-platform";
import { formatCurrency, toPersianDigits } from "@/lib/format";
import { cn } from "@/lib/utils";

interface Svc { id: number; name: string; price: number; durationMinutes: number | null; category: string | null }
interface Info { clinicName: string; services: Svc[]; dates: string[]; message: string }
interface Done { code: string | null; scheduledAt: number; serviceName: string; patientName: string }

const latin = (s: string) => s.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
const dayLabel = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  return {
    weekday: new Intl.DateTimeFormat("fa-IR", { weekday: "long", timeZone: "UTC" }).format(d),
    date: new Intl.DateTimeFormat("fa-IR-u-ca-persian", { day: "numeric", month: "long", timeZone: "UTC" }).format(d),
  };
};

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`${API_BASE}/api/platform/booking/${path}`, { ...init, headers: init?.body ? { "Content-Type": "application/json" } : undefined });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(body.message || "انجام نشد؛ دوباره تلاش کنید"), { status: r.status, code: body.code });
  return body as T;
}

type Step = "service" | "time" | "phone" | "code" | "done";

export default function PublicBooking() {
  const { code } = useParams<{ code: string }>();
  const [info, setInfo] = useState<Info | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("service");
  const [svc, setSvc] = useState<Svc | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [slots, setSlots] = useState<string[] | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const [done, setDone] = useState<Done | null>(null);

  useEffect(() => {
    call<Info>(code)
      .then((i) => { setInfo(i); document.title = `رزرو نوبت — ${i.clinicName}`; })
      .catch((e: Error) => setFatal(e.message));
  }, [code]);

  const [slotsVersion, setSlotsVersion] = useState(0);
  useEffect(() => {
    if (!svc || !date) return;
    setSlots(null);
    setTime(null);
    call<{ slots: string[] }>(`${code}/slots?serviceId=${svc.id}&date=${date}`).then((r) => setSlots(r.slots)).catch(() => setSlots([]));
  }, [code, svc, date, slotsVersion]);
  /** زمان انتخاب‌شده را کس دیگری گرفته: برگشت به انتخاب زمان با فهرست تازه */
  const slotTaken = (e: unknown) => {
    if ((e as { status?: number }).status !== 409) return;
    setStep("time");
    setSlotsVersion((v) => v + 1);
  };

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const categories = useMemo(() => {
    const m = new Map<string, Svc[]>();
    for (const s of info?.services ?? []) m.set(s.category || "", [...(m.get(s.category || "") ?? []), s]);
    return [...m.entries()];
  }, [info]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try { await fn(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const sendCode = () => run(async () => {
    const r = await call<{ resendIn: number }>(`${code}/otp`, { method: "POST", body: JSON.stringify({ phone: latin(phone) }) });
    setResendIn(r.resendIn ?? 60);
    setOtp("");
    setStep("code");
  });

  const book = (tok: string) => call<Done>(code, { method: "POST", body: JSON.stringify({ token: tok, name, serviceId: svc!.id, date, time }) });

  const verify = () => run(async () => {
    const v = await call<{ token: string; name: string }>(`${code}/verify`, { method: "POST", body: JSON.stringify({ phone: latin(phone), code: latin(otp) }) });
    setToken(v.token);
    try {
      setDone(await book(v.token));
      setStep("done");
    } catch (e) {
      slotTaken(e);
      throw e;
    }
  });

  const rebook = () => run(async () => {
    if (!token) return setStep("phone");
    try {
      setDone(await book(token));
      setStep("done");
    } catch (e) {
      if ((e as { status?: number }).status === 401) { setToken(null); setStep("phone"); }
      slotTaken(e);
      throw e;
    }
  });

  const shell = (children: React.ReactNode) => (
    <div dir="rtl" className="min-h-screen bg-gradient-to-b from-primary/10 to-background px-4 py-6">
      <div className="mx-auto max-w-lg">{children}</div>
    </div>
  );

  if (fatal) {
    return shell(
      <div className="mt-16 space-y-3 rounded-3xl border bg-card p-6 text-center">
        <CalendarDays className="mx-auto h-10 w-10 text-muted-foreground" />
        <p className="font-bold">{fatal}</p>
      </div>,
    );
  }
  if (!info) return shell(<Spinner className="mx-auto mt-24 size-8" />);

  if (step === "done" && done) {
    const when = new Date(done.scheduledAt);
    return shell(
      <div className="mt-10 space-y-4 rounded-3xl border bg-card p-6 text-center shadow-sm">
        <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-600" />
        <div>
          <p className="text-xl font-extrabold">نوبت شما ثبت شد</p>
          <p className="mt-1 text-sm text-muted-foreground">{done.patientName} عزیز، منتظر شما هستیم.</p>
        </div>
        <div className="space-y-2 rounded-2xl bg-muted/50 p-4 text-sm">
          <div className="flex justify-between"><span className="text-muted-foreground">خدمت</span><b>{done.serviceName}</b></div>
          <div className="flex justify-between"><span className="text-muted-foreground">روز</span><b>{new Intl.DateTimeFormat("fa-IR-u-ca-persian", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Tehran" }).format(when)}</b></div>
          <div className="flex justify-between"><span className="text-muted-foreground">ساعت</span><b>{toPersianDigits(time ?? "")}</b></div>
          {done.code && <div className="flex justify-between"><span className="text-muted-foreground">کد نوبت</span><b dir="ltr">{toPersianDigits(done.code)}</b></div>}
        </div>
        <p className="text-xs text-muted-foreground">برای لغو یا تغییر نوبت با {info.clinicName} تماس بگیرید.</p>
      </div>,
    );
  }

  const back = (to: Step) => (
    <button type="button" onClick={() => { setErr(null); setStep(to); }} className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ArrowRight className="h-4 w-4" /> بازگشت
    </button>
  );

  const summary = svc && (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="rounded-full bg-primary/10 px-2.5 py-1 font-medium text-primary">{svc.name}</span>
      {date && time && (step === "phone" || step === "code") && (
        <span className="rounded-full bg-primary/10 px-2.5 py-1 font-medium text-primary">{dayLabel(date).weekday} {dayLabel(date).date} · ساعت {toPersianDigits(time)}</span>
      )}
    </div>
  );

  return shell(
    <div className="space-y-4">
      <div className="rounded-3xl bg-primary p-5 text-primary-foreground shadow-lg">
        <div className="text-xs opacity-80">رزرو آنلاین نوبت</div>
        <h1 className="mt-1 flex items-center gap-2 text-xl font-bold"><CalendarCheck2 className="h-5 w-5" />{info.clinicName}</h1>
        {info.message && <p className="mt-1 whitespace-pre-line text-sm opacity-90">{info.message}</p>}
      </div>

      <ol className="flex items-center justify-center gap-2 text-[11px] text-muted-foreground" aria-label="مراحل رزرو">
        {[["service", "خدمت"], ["time", "زمان"], ["phone", "مشخصات"], ["code", "تأیید"]].map(([k, l], i) => {
          const order = ["service", "time", "phone", "code"];
          const cur = order.indexOf(step);
          return (
            <li key={k} className="flex items-center gap-2">
              {i > 0 && <span className="h-px w-5 bg-border" />}
              <span className={cn("flex items-center gap-1", i <= cur && "font-bold text-primary")} aria-current={i === cur ? "step" : undefined}>
                <span className={cn("grid h-5 w-5 place-items-center rounded-full text-[10px]", i <= cur ? "bg-primary text-primary-foreground" : "bg-muted")}>{toPersianDigits(i + 1)}</span>{l}
              </span>
            </li>
          );
        })}
      </ol>

      {step === "service" && (
        <div className="space-y-3 rounded-3xl border bg-card p-4">
          <h2 className="font-bold">چه خدمتی می‌خواهید؟</h2>
          {info.services.length === 0 && <p className="text-sm text-muted-foreground">فعلاً خدمتی برای رزرو آنلاین نیست.</p>}
          {categories.map(([cat, list]) => (
            <div key={cat} className="space-y-2">
              {cat && categories.length > 1 && <div className="text-xs font-medium text-muted-foreground">{cat}</div>}
              {list.map((s) => (
                <button key={s.id} type="button" onClick={() => { setSvc(s); setDate(info.dates[0] ?? null); setStep("time"); }}
                  className={cn("flex w-full items-center justify-between gap-3 rounded-2xl border p-3 text-right transition-colors hover:border-primary hover:bg-primary/5", svc?.id === s.id && "border-primary bg-primary/5")}>
                  <span className="flex items-center gap-2 font-medium"><Sparkles className="h-4 w-4 text-primary" />{s.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {s.durationMinutes ? `${toPersianDigits(s.durationMinutes)} دقیقه · ` : ""}{s.price > 0 ? formatCurrency(s.price) : ""}
                  </span>
                </button>
              ))}
            </div>
          ))}
        </div>
      )}

      {step === "time" && svc && (
        <div className="space-y-4 rounded-3xl border bg-card p-4">
          <div className="flex items-center justify-between">{back("service")}{summary}</div>
          <div className="space-y-2">
            <h2 className="font-bold">روز</h2>
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
              {info.dates.map((d) => {
                const l = dayLabel(d);
                return (
                  <button key={d} type="button" onClick={() => setDate(d)} aria-pressed={date === d}
                    className={cn("flex min-w-[76px] shrink-0 flex-col items-center rounded-2xl border px-3 py-2 text-xs", date === d ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}>
                    <span className="opacity-80">{l.weekday}</span>
                    <span className="mt-0.5 text-sm font-bold">{l.date}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="space-y-2">
            <h2 className="font-bold">ساعت</h2>
            {slots === null ? <Spinner className="mx-auto size-6" /> : slots.length === 0 ? (
              <p className="rounded-2xl bg-muted/50 p-4 text-center text-sm text-muted-foreground">این روز زمان آزادی ندارد؛ روز دیگری را انتخاب کنید.</p>
            ) : (
              <div className="grid grid-cols-4 gap-2">
                {slots.map((t) => (
                  <button key={t} type="button" onClick={() => setTime(t)} aria-pressed={time === t}
                    className={cn("rounded-xl border py-2 text-sm font-medium", time === t ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}>
                    {toPersianDigits(t)}
                  </button>
                ))}
              </div>
            )}
          </div>
          {err && <p className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive">{err}</p>}
          <Button className="h-12 w-full text-base" disabled={!time || busy} onClick={() => (token ? void rebook() : (setErr(null), setStep("phone")))}>
            {busy ? <Spinner className="size-5" /> : token ? "ثبت نوبت" : "ادامه"}
          </Button>
        </div>
      )}

      {step === "phone" && (
        <div className="space-y-4 rounded-3xl border bg-card p-4">
          <div className="flex items-center justify-between">{back("time")}</div>
          {summary}
          <div className="space-y-1.5">
            <Label htmlFor="bk-name">نام و نام خانوادگی</Label>
            <Input id="bk-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bk-phone">شمارهٔ موبایل</Label>
            <Input id="bk-phone" dir="ltr" inputMode="tel" autoComplete="tel" placeholder="09xxxxxxxxx" value={phone} onChange={(e) => setPhone(e.target.value)} className="text-left" />
            <p className="text-[11px] text-muted-foreground">کد تأیید به این شماره پیامک می‌شود.</p>
          </div>
          {err && <p className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive">{err}</p>}
          <Button className="h-12 w-full text-base" disabled={busy || name.trim().length < 3 || latin(phone).replace(/\D/g, "").length < 10} onClick={() => void sendCode()}>
            {busy ? <Spinner className="size-5" /> : <><MessageSquareText className="h-5 w-5" /> دریافت کد تأیید</>}
          </Button>
        </div>
      )}

      {step === "code" && (
        <div className="space-y-4 rounded-3xl border bg-card p-4">
          <div className="flex items-center justify-between">{back("phone")}</div>
          {summary}
          <div className="space-y-1.5">
            <Label htmlFor="bk-otp">کد پیامک‌شده به <span dir="ltr">{toPersianDigits(latin(phone))}</span></Label>
            <Input id="bk-otp" dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value)} className="text-center text-2xl tracking-[0.5em]" />
          </div>
          {err && <p className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive">{err}</p>}
          <Button className="h-12 w-full text-base" disabled={busy || latin(otp).replace(/\D/g, "").length < 4} onClick={() => void verify()}>
            {busy ? <Spinner className="size-5" /> : "تأیید و ثبت نوبت"}
          </Button>
          <button type="button" disabled={resendIn > 0 || busy} onClick={() => void sendCode()} className="flex w-full items-center justify-center gap-1 text-sm text-muted-foreground disabled:opacity-60">
            <Clock className="h-4 w-4" /> {resendIn > 0 ? `ارسال دوباره تا ${toPersianDigits(resendIn)} ثانیهٔ دیگر` : "ارسال دوبارهٔ کد"}
          </button>
        </div>
      )}
    </div>,
  );
}
