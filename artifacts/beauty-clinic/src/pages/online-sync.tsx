// نسخهٔ آفلاین: «دریافت از نسخهٔ آنلاین» — اطلاعات سایت فقط اضافه می‌شود؛ هیچ اطلاعاتی از این
// کامپیوتر پاک یا عوض نمی‌شود.
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { CheckCircle2, CloudDownload, KeyRound, Loader2, ShieldCheck } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiErrorMessage } from "@/lib/api-error";
import { formatShamsiDate, toPersianDigits } from "@/lib/format";

type Memo = { serverUrl: string; clinicCode: string; username: string; lastAt: number | null; lastAdded: number | null };
type Result = {
  added: number;
  skipped: number;
  sectionsAdded: number;
  report: Record<string, { added: number; skipped: number }>;
  files: { downloaded: number; failed: number };
  notes: string[];
  safetyBackup?: string;
};

const LABELS: Record<string, string> = {
  patients: "مراجعین",
  services: "خدمات",
  staff: "کارکنان",
  appointments: "نوبت‌ها",
  payments: "پرداخت‌ها",
  discounts: "تخفیف‌ها",
  inventory: "انبار",
  commissions: "کمیسیون‌ها",
  recipients: "معرف‌ها",
  reminders: "یادآوری‌ها",
  notes: "یادداشت‌ها",
  activityLog: "تاریخچهٔ تغییرات",
  expenses: "هزینه‌ها",
  users: "کاربران",
  accountTransactions: "حساب مراجعین",
  waitingList: "لیست انتظار",
  surveys: "نظرسنجی‌ها",
  loyaltyTransactions: "باشگاه مشتریان",
  servicePriceHistory: "تاریخچهٔ قیمت",
  purchases: "خریدها",
  purchaseProducts: "محصولات خرید",
  customRecords: "رکوردهای بخش‌های ویژه",
  packages: "پکیج‌ها",
  patientPackages: "پکیج‌های مراجعین",
  packageUses: "جلسه‌های پکیج",
  staffAttendance: "حضور و غیاب",
  staffPay: "حقوق پایه",
  payrollPayments: "پرداخت حقوق",
  staffAdvances: "مساعده",
  leads: "مشتریان بالقوه",
  smsCampaigns: "پیامک‌های هدفمند",
  smsSavedPatterns: "پترن‌های پیامک",
  appSettings: "تنظیمات",
  laserClients: "مراجعین لیزر",
  laserServices: "خدمات لیزر",
  laserAppointments: "نوبت‌های لیزر",
  laserPayments: "پرداخت‌های لیزر",
};

const fa = (n: number) => toPersianDigits(n.toLocaleString("en-US"));

export default function OnlineSync() {
  const qc = useQueryClient();
  const memo = useQuery({ queryKey: ["online-sync"], queryFn: () => customFetch<Memo>("/api/online-sync") });
  const [serverUrl, setServerUrl] = useState("");
  const [clinicCode, setClinicCode] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [codeHint, setCodeHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    if (!memo.data) return;
    setServerUrl((v) => v || memo.data.serverUrl);
    setClinicCode((v) => v || memo.data.clinicCode);
    setUsername((v) => v || memo.data.username);
  }, [memo.data]);

  const pull = useMutation({
    mutationFn: () =>
      customFetch<Result>("/api/online-sync/pull", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ serverUrl, clinicCode, username, password, ...(codeHint !== null && code ? { twoFactorCode: code } : {}) }),
      }),
    onMutate: () => {
      setError(null);
      setResult(null);
    },
    onSuccess: (r) => {
      setResult(r);
      setPassword("");
      setCode("");
      setCodeHint(null);
      // همهٔ صفحه‌ها اطلاعات تازه را ببینند
      void qc.invalidateQueries();
    },
    onError: (err) => {
      const data = (err as { data?: { code?: string; message?: string } }).data;
      if (data?.code === "two_factor_required") {
        setCodeHint(data.message ?? "کد ورود پیامک شد؛ آن را وارد کنید.");
        return;
      }
      if (data?.code === "two_factor_invalid") setCode("");
      setError(apiErrorMessage(err) ?? "دریافت اطلاعات انجام نشد؛ دوباره امتحان کنید.");
    },
  });

  const rows = result
    ? Object.entries(result.report)
        .filter(([k, v]) => k !== "totals" && v.added > 0)
        .sort((a, b) => b[1].added - a[1].added)
    : [];
  const canSend = username.trim() && password && (codeHint === null || code.trim().length >= 4) && !pull.isPending;

  return (
    <div className="space-y-6">
      <PageHeader
        title="دریافت از نسخهٔ آنلاین"
        description="هرچه در سایت هست و روی این کامپیوتر نیست، اضافه می‌شود"
        icon={<CloudDownload className="h-6 w-6" />}
      />

      <Card className="border-emerald-200 bg-emerald-50/60 dark:border-emerald-900 dark:bg-emerald-950/30">
        <CardContent className="space-y-2 pt-5 text-sm leading-7">
          <p className="flex items-center gap-2 font-semibold text-emerald-800 dark:text-emerald-300">
            <ShieldCheck className="h-5 w-5" /> اطلاعات این کامپیوتر دست نمی‌خورد
          </p>
          <ul className="list-disc space-y-1 pr-5 text-muted-foreground">
            <li>فقط اطلاعاتی که این‌جا نیست از سایت اضافه می‌شود (مراجع، نوبت، پرداخت، پکیج، بخش‌های ویژه و عکس‌هایشان و …).</li>
            <li>چیزی که این‌جا هست پاک یا عوض نمی‌شود؛ حتی اگر در سایت ویرایش یا حذف شده باشد، یا سایت اطلاعات کمتری داشته باشد.</li>
            <li>پیش از دریافت، خودکار یک پشتیبان ایمنی از همین کامپیوتر گرفته می‌شود.</li>
            <li>هر چند بار بزنید، چیزی دوبار اضافه نمی‌شود.</li>
            <li>یادآوری نوبت و تبریک تولدِ اطلاعاتی که از سایت می‌آید را خود سایت می‌فرستد؛ این کامپیوتر دوباره نمی‌فرستد.</li>
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">ورود به سایت</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-4 md:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (canSend) pull.mutate();
            }}
          >
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="sync-url">نشانی سایت</Label>
              <Input id="sync-url" dir="ltr" value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} placeholder="https://cosmeticdoctors.ir" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sync-user">نام کاربری یا موبایل مدیر مطب در سایت</Label>
              <Input id="sync-user" dir="ltr" autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sync-pass">رمز سایت</Label>
              <Input id="sync-pass" dir="ltr" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
              <p className="text-xs text-muted-foreground">رمز جایی ذخیره نمی‌شود.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sync-code">کد مطب (اختیاری)</Label>
              <Input id="sync-code" dir="ltr" value={clinicCode} onChange={(e) => setClinicCode(e.target.value)} />
              <p className="text-xs text-muted-foreground">فقط اگر سایت گفت این نام کاربری در چند مطب هست.</p>
            </div>
            {codeHint !== null && (
              <div className="space-y-1.5 rounded-xl border border-primary/30 bg-primary/5 p-3 md:col-span-2">
                <Label htmlFor="sync-otp" className="flex items-center gap-1.5"><KeyRound className="h-4 w-4" /> کد پیامکی</Label>
                <p className="text-sm text-muted-foreground">{codeHint}</p>
                <Input id="sync-otp" dir="ltr" inputMode="numeric" autoFocus value={code} onChange={(e) => setCode(e.target.value)} className="max-w-48" />
              </div>
            )}
            {error && <p className="text-sm text-destructive md:col-span-2" role="alert">{error}</p>}
            <div className="flex flex-wrap items-center gap-3 md:col-span-2">
              <Button type="submit" disabled={!canSend}>
                {pull.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudDownload className="h-4 w-4" />}
                {pull.isPending ? "در حال دریافت…" : codeHint !== null ? "تأیید کد و دریافت" : "دریافت و افزودن اطلاعات"}
              </Button>
              {memo.data?.lastAt && !result && (
                <span className="text-xs text-muted-foreground">
                  آخرین دریافت: {formatShamsiDate(memo.data.lastAt, true)} — {fa(memo.data.lastAdded ?? 0)} مورد تازه
                </span>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      {result && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <CheckCircle2 className="h-5 w-5 text-emerald-600" />
              {result.added > 0 ? `${fa(result.added)} مورد تازه از سایت اضافه شد` : "همه‌چیز از قبل این‌جا بود؛ چیزی اضافه نشد"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {rows.length > 0 && (
              <ul className="grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
                {rows.map(([k, v]) => (
                  <li key={k} className="flex justify-between border-b border-dashed py-1">
                    <span>{LABELS[k] ?? k}</span>
                    <span className="font-semibold">{fa(v.added)}</span>
                  </li>
                ))}
                {result.sectionsAdded > 0 && (
                  <li className="flex justify-between border-b border-dashed py-1">
                    <span>بخش‌های ویژه</span>
                    <span className="font-semibold">{fa(result.sectionsAdded)}</span>
                  </li>
                )}
                {result.files.downloaded > 0 && (
                  <li className="flex justify-between border-b border-dashed py-1">
                    <span>عکس و امضا</span>
                    <span className="font-semibold">{fa(result.files.downloaded)}</span>
                  </li>
                )}
              </ul>
            )}
            <p className="text-muted-foreground">
              {fa(result.skipped)} مورد از قبل روی این کامپیوتر بود و دست‌نخورده ماند.
              {result.safetyBackup ? ` پشتیبان ایمنی: ${result.safetyBackup}` : ""}
            </p>
            {result.files.failed > 0 && <p className="text-amber-700">{fa(result.files.failed)} عکس دریافت نشد؛ دفعهٔ بعد دوباره امتحان می‌شود.</p>}
            {result.notes.map((n) => (
              <p key={n} className="text-amber-700">{n}</p>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
