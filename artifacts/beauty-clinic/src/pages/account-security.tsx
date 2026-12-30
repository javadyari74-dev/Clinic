// امنیت حساب (نسخهٔ آنلاین): هر کس برای خودش — شمارهٔ موبایل، ورود دو مرحله‌ای با کد پیامکی، تغییر رمز.
import { useEffect, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";
import { toPersianDigits } from "@/lib/format";
import { usePlatformInfo } from "@/hooks/use-platform";
import { Gift, KeyRound, ShieldCheck, Smartphone, TriangleAlert } from "lucide-react";

interface Security {
  username: string;
  isOwner: boolean;
  phone: string | null;
  twoFactor: boolean;
  welcomePending: boolean;
}

const KEY = ["/api/clinic/security"];
const latin = (s: string) =>
  s.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
const post = (url: string, body: unknown, method = "POST") =>
  customFetch<Record<string, unknown>>(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

function PhoneCard({ s }: { s: Security }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const info = usePlatformInfo();
  const [editing, setEditing] = useState(!s.phone);
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [wait, setWait] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((x) => x - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(apiErrorMessage(err) ?? "انجام نشد؛ دوباره تلاش کنید");
    } finally {
      setBusy(false);
    }
  }

  const request = () =>
    run(async () => {
      const r = await post("/api/clinic/security/phone/request", { phone: latin(phone) });
      setSent(true);
      setCode("");
      setWait(Number(r.resendIn ?? 60));
    });

  const verify = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const r = await post("/api/clinic/security/phone/verify", { phone: latin(phone), code: latin(code) });
      await qc.invalidateQueries({ queryKey: KEY });
      await qc.invalidateQueries({ queryKey: ["/api/clinic/me"] });
      setEditing(false);
      setSent(false);
      setPhone("");
      const days = Number(r.welcomeDays ?? 0);
      toast({ title: "شمارهٔ موبایل تأیید و ثبت شد", description: days > 0 ? `دورهٔ رایگان ${toPersianDigits(days)} روزه برای مطب شما فعال شد.` : undefined });
    });
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Smartphone className="h-4 w-4 text-primary" />
          شمارهٔ موبایل
        </CardTitle>
        <CardDescription>
          {s.isOwner
            ? "با این شماره وارد می‌شوید (با کد پیامکی یا با شماره و رمز)، و کد ورود دو مرحله‌ای به آن پیامک می‌شود."
            : "کد ورود دو مرحله‌ای به این شماره پیامک می‌شود."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {s.welcomePending && info.data?.welcomeText && (
          <div className="flex items-center gap-2 rounded-2xl border border-emerald-300 bg-emerald-50 px-3 py-2 font-medium text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200" role="note">
            <Gift className="h-4 w-4 shrink-0" />
            <span>با تأیید شمارهٔ موبایل، «{info.data.welcomeText}» برای مطب شما فعال می‌شود.</span>
          </div>
        )}
        {!s.phone && (
          <div className="flex gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200" role="note">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>هنوز شماره‌ای ثبت نکرده‌اید. بدون شماره، اگر رمز را فراموش کنید راه بازیابی خودکار ندارید.</span>
          </div>
        )}
        {s.phone && !editing && (
          <div className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2">
            <span dir="ltr" className="font-medium">{s.phone}</span>
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>تغییر شماره</Button>
          </div>
        )}
        {editing && (
          <form onSubmit={sent ? verify : (e) => { e.preventDefault(); void request(); }} className="space-y-2">
            <Label htmlFor="sec-phone">{s.phone ? "شمارهٔ جدید" : "شمارهٔ موبایل"}</Label>
            <Input id="sec-phone" type="tel" inputMode="tel" dir="ltr" className="text-left" placeholder="09xxxxxxxxx" value={phone} onChange={(e) => { setPhone(e.target.value); setSent(false); }} disabled={busy} />
            {sent && (
              <>
                <Label htmlFor="sec-code">کد تأیید پیامک‌شده</Label>
                <Input id="sec-code" inputMode="numeric" autoComplete="one-time-code" dir="ltr" className="text-center tracking-[0.5em] text-lg" placeholder="کد ۵ رقمی" value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
              </>
            )}
            {error && <p className="text-xs text-destructive">{error}</p>}
            <div className="flex flex-wrap gap-2">
              {sent ? (
                <>
                  <Button type="submit" size="sm" disabled={busy || latin(code).trim().length < 4}>تأیید شماره</Button>
                  <Button type="button" size="sm" variant="ghost" disabled={busy || wait > 0} onClick={() => void request()}>
                    {wait > 0 ? `ارسال دوباره (${toPersianDigits(wait)})` : "ارسال دوبارهٔ کد"}
                  </Button>
                </>
              ) : (
                <Button type="submit" size="sm" disabled={busy || latin(phone).replace(/\D/g, "").length < 10}>دریافت کد تأیید</Button>
              )}
              {s.phone && (
                <Button type="button" size="sm" variant="ghost" onClick={() => { setEditing(false); setSent(false); setError(null); }}>انصراف</Button>
              )}
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

function TwoFactorCard({ s }: { s: Security }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [want, setWant] = useState<boolean | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (want === null) return;
    setBusy(true);
    setError(null);
    try {
      await post("/api/clinic/security/two-factor", { enabled: want, password }, "PUT");
      await qc.invalidateQueries({ queryKey: KEY });
      toast({ title: want ? "ورود دو مرحله‌ای روشن شد" : "ورود دو مرحله‌ای خاموش شد" });
      setWant(null);
      setPassword("");
    } catch (err) {
      setError(apiErrorMessage(err) ?? "انجام نشد؛ دوباره تلاش کنید");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center justify-between gap-2 text-base">
          <span className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-primary" />
            ورود دو مرحله‌ای
          </span>
          <Badge variant={s.twoFactor ? "default" : "secondary"}>{s.twoFactor ? "روشن" : "خاموش"}</Badge>
        </CardTitle>
        <CardDescription>وقتی روشن باشد، بعد از رمز عبور یک کد هم به موبایل شما پیامک می‌شود؛ کسی که فقط رمز شما را بداند نمی‌تواند وارد شود.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2">
          <Label htmlFor="sec-2fa" className="cursor-pointer">ورود با رمز + کد پیامکی</Label>
          <Switch
            id="sec-2fa"
            checked={want ?? s.twoFactor}
            disabled={!s.phone && !s.twoFactor}
            onCheckedChange={(v) => { setWant(v === s.twoFactor ? null : v); setError(null); }}
          />
        </div>
        {!s.phone && <p className="text-xs text-muted-foreground">برای روشن کردن، اول شمارهٔ موبایل خود را در بالا ثبت کنید.</p>}
        {want !== null && (
          <form onSubmit={save} className="space-y-2">
            <Label htmlFor="sec-2fa-pass">برای {want ? "روشن" : "خاموش"} کردن، رمز فعلی را بنویسید</Label>
            <Input id="sec-2fa-pass" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
            {error && <p className="text-xs text-destructive">{error}</p>}
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={busy || !password}>ذخیره</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => { setWant(null); setPassword(""); setError(null); }}>انصراف</Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

function PasswordCard() {
  const { toast } = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (next !== repeat) return setError("رمز جدید و تکرار آن یکی نیستند");
    setBusy(true);
    setError(null);
    try {
      await post("/api/clinic/security/password", { current, next }, "PUT");
      toast({ title: "رمز عبور عوض شد" });
      setCurrent("");
      setNext("");
      setRepeat("");
    } catch (err) {
      setError(apiErrorMessage(err) ?? "انجام نشد؛ دوباره تلاش کنید");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <KeyRound className="h-4 w-4 text-primary" />
          تغییر رمز عبور
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={save} className="space-y-2 text-sm">
          <Label htmlFor="sec-cur">رمز فعلی</Label>
          <Input id="sec-cur" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
          <Label htmlFor="sec-new">رمز جدید</Label>
          <Input id="sec-new" type="password" autoComplete="new-password" placeholder="دست‌کم ۸ حرف" value={next} onChange={(e) => setNext(e.target.value)} />
          <Label htmlFor="sec-rep">تکرار رمز جدید</Label>
          <Input id="sec-rep" type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} />
          {error && <p className="text-xs text-destructive">{error}</p>}
          <Button type="submit" size="sm" disabled={busy || !current || next.length < 8 || !repeat}>ذخیرهٔ رمز جدید</Button>
        </form>
      </CardContent>
    </Card>
  );
}

export default function AccountSecurity() {
  const q = useQuery({ queryKey: KEY, queryFn: () => customFetch<Security>("/api/clinic/security") });
  return (
    <div className="mx-auto max-w-xl space-y-4" dir="rtl">
      <div>
        <h1 className="text-2xl font-bold">امنیت حساب</h1>
        {q.data && (
          <p className="mt-1 text-sm text-muted-foreground">
            حساب: <span dir="ltr" className="font-medium text-foreground">{q.data.username}</span>
            {q.data.isOwner && " (مدیر مطب)"}
          </p>
        )}
      </div>
      {q.isLoading && <div className="flex justify-center py-10"><Spinner className="size-6 text-muted-foreground" /></div>}
      {q.error && <p className="text-sm text-destructive">{apiErrorMessage(q.error)}</p>}
      {q.data && (
        <>
          <PhoneCard key={q.data.phone ?? "none"} s={q.data} />
          <TwoFactorCard s={q.data} />
          <PasswordCard />
        </>
      )}
    </div>
  );
}
