import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage, toastApiError } from "@/lib/api-error";
import { formatShamsiDate, toPersianDigits } from "@/lib/format";
import { FEATURE_LABELS, useClinic, usePlatformInfo, type PlanSummary, type SmsPackSummary } from "@/hooks/use-platform";
import { Crown, Check, Copy, Gift, MessageSquare, Users, Phone } from "lucide-react";
import { cn } from "@/lib/utils";
import { periodLabel } from "@/lib/plan-period";
import { buyInBazaar, inBazaarApp, redeemOwned } from "@/lib/bazaar";

const toman = (n: number) => toPersianDigits(Math.round(n).toLocaleString("en-US"));

function PlanCard({ plan, current, onBuy, buyLabel, busy }: { plan: PlanSummary; current: boolean; onBuy?: () => void; buyLabel?: string; busy?: boolean }) {
  const info = usePlatformInfo();
  const support = info.data?.supportPhone;
  const features = plan.features.filter((f) => FEATURE_LABELS[f]);
  return (
    <Card className={cn("flex flex-col", current && "border-primary ring-2 ring-primary/30")}>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center justify-between text-base">
          {plan.name}
          {current && <Badge>اشتراک فعلی</Badge>}
        </CardTitle>
        <CardDescription>
          {plan.isFree
            ? "رایگان"
            : `${toman(plan.priceToman)} تومان / ${periodLabel(plan.durationDays)}`}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-2 text-sm">
        <div className="flex flex-wrap gap-1">
          {features.map((f) => (
            <span key={f} className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs">
              <Check className="h-3 w-3 text-green-600" />
              {FEATURE_LABELS[f]}
            </span>
          ))}
        </div>
        <div className="flex gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1"><MessageSquare className="h-3 w-3" />{toPersianDigits(plan.smsMonthlyQuota)} پیامک در ماه</span>
          <span className="inline-flex items-center gap-1"><Users className="h-3 w-3" />{toPersianDigits(plan.maxUsers)} کاربر</span>
        </div>
        {!plan.isFree && onBuy && (
          <Button className="mt-auto" size="sm" variant={current ? "outline" : "default"} onClick={onBuy} disabled={busy}>
            {busy ? <Spinner className="size-4" /> : buyLabel ?? (current ? "تمدید" : "خرید اشتراک")}
          </Button>
        )}
        {!plan.isFree && !current && !onBuy && (
          <div className="mt-auto pt-2 text-xs text-muted-foreground">
            {support ? (
              <a href={`tel:${support}`} className="inline-flex items-center gap-1 text-primary">
                <Phone className="h-3 w-3" /> خرید / تمدید: {toPersianDigits(support)}
              </a>
            ) : (
              "برای خرید با پشتیبانی تماس بگیرید"
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

interface PurchaseRequest {
  id: number;
  plan_name: string | null;
  plan_key: string;
  discount_code: string | null;
  price: number;
  final_price: number;
  status: "pending" | "approved" | "rejected";
  admin_note: string | null;
  created_at: number;
}

const STATUS_LABEL = { pending: "در انتظار تأیید", approved: "تأیید شد", rejected: "رد شد" } as const;

// خرید با کارت‌به‌کارت: مطب درخواست می‌دهد، مدیر سامانه پس از دیدن واریز تأیید می‌کند و اشتراک فعال می‌شود
type Purchase = { kind: "plan"; plan: PlanSummary } | { kind: "sms"; pack: SmsPackSummary };

function BuyDialog({ item, paymentInfo, supportPhone, onClose }: { item: Purchase | null; paymentInfo?: string; supportPhone?: string; onClose: () => void }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const [checked, setChecked] = useState<{ code: string | null; finalPrice: number } | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  if (!item) return null;
  const plan = item.kind === "plan" ? item.plan : null;
  const basePrice = item.kind === "plan" ? item.plan.priceToman : item.pack.priceToman;
  const title = item.kind === "plan" ? `خرید اشتراک «${item.plan.name}»` : `خرید «${item.pack.name}»`;
  const finalPrice = checked?.finalPrice ?? basePrice;
  async function check() {
    setBusy(true);
    try {
      const r = await customFetch<{ code: string | null; finalPrice: number }>("/api/clinic/discount-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planKey: plan!.key, code }),
      });
      setChecked(r);
      toast({ title: "کد تخفیف اعمال شد" });
    } catch (err) {
      setChecked(null);
      toast({ title: "کد تخفیف قبول نشد", description: apiErrorMessage(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }
  async function submit() {
    setBusy(true);
    try {
      await customFetch("/api/clinic/purchase-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(item!.kind === "plan"
          ? { planKey: item!.plan.key, discountCode: checked?.code ?? null, note }
          : { smsPackKey: item!.pack.key, note }),
      });
      await qc.invalidateQueries({ queryKey: ["/api/clinic/purchase-requests"] });
      toast({
        title: "درخواست ثبت شد",
        description: item!.kind === "plan" ? "پس از تأیید واریز، اشتراک خودکار فعال می‌شود." : "پس از تأیید واریز، پیامک‌ها به حساب مطب اضافه می‌شود.",
      });
      onClose();
    } catch (err) {
      toastApiError(err, "ثبت درخواست ناموفق بود");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent dir="rtl" className="flex max-h-[92vh] max-w-md flex-col overflow-hidden">
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        <div className="-mx-1 min-h-0 flex-1 space-y-3 overflow-y-auto px-1 text-sm">
          <div className="rounded-2xl bg-muted/50 p-3 text-center">
            <div className="text-xs text-muted-foreground">مبلغ قابل پرداخت</div>
            <div className="text-2xl font-extrabold">{toman(finalPrice)} <span className="text-sm font-normal">تومان</span></div>
            {checked?.code && finalPrice !== basePrice && (
              <div className="text-xs text-muted-foreground line-through">{toman(basePrice)} تومان</div>
            )}
          </div>
          {plan && (
            <div className="flex gap-2">
              <Input dir="ltr" value={code} onChange={(e) => { setCode(e.target.value.toUpperCase()); setChecked(null); }} placeholder="کد تخفیف (اختیاری)" />
              <Button variant="outline" disabled={busy || !code.trim()} onClick={check}>اعمال</Button>
            </div>
          )}
          <div className="space-y-1 rounded-2xl border p-3">
            <div className="font-bold">۱. واریز</div>
            {paymentInfo ? (
              <p className="whitespace-pre-line text-sm" dir="auto">{paymentInfo}</p>
            ) : (
              <p className="text-xs text-muted-foreground">برای دریافت شمارهٔ کارت با پشتیبانی تماس بگیرید{supportPhone ? `: ${toPersianDigits(supportPhone)}` : "."}</p>
            )}
          </div>
          <div className="space-y-1 rounded-2xl border p-3">
            <div className="font-bold">۲. ثبت درخواست</div>
            <Label className="text-xs">شمارهٔ پیگیری یا ۴ رقم آخر کارت واریزکننده</Label>
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
          </div>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={onClose}>انصراف</Button>
          <Button disabled={busy} onClick={submit}>ثبت درخواست</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RequestsHistory() {
  const list = useQuery({
    queryKey: ["/api/clinic/purchase-requests"],
    queryFn: () => customFetch<PurchaseRequest[]>("/api/clinic/purchase-requests"),
  });
  if (!list.data?.length) return null;
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">درخواست‌های خرید</CardTitle></CardHeader>
      <CardContent className="space-y-2 text-sm">
        {list.data.map((r) => (
          <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-2">
            <div>
              <div className="font-medium">{r.plan_name ?? r.plan_key} · {toman(r.final_price)} تومان</div>
              <div className="text-xs text-muted-foreground">{formatShamsiDate(r.created_at, true)}{r.admin_note ? ` · ${r.admin_note}` : ""}</div>
            </div>
            <Badge variant={r.status === "approved" ? "default" : r.status === "rejected" ? "destructive" : "secondary"}>{STATUS_LABEL[r.status]}</Badge>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export default function Subscription() {
  const { data, isLoading } = useClinic();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [name, setName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [buying, setBuying] = useState<Purchase | null>(null);
  // برنامهٔ بازار: فقط پرداخت درون‌برنامه‌ای بازار (قانون بازار)
  const bazaar = inBazaarApp();
  const [bazaarBusy, setBazaarBusy] = useState<string | null>(null);
  const busyWith = (sku?: string | null) => Boolean(sku) && bazaarBusy === sku;
  useEffect(() => {
    if (!bazaar) return;
    // خریدی که پولش در بازار پرداخت شده ولی به مطب داده نشده (مثلاً برنامه وسط کار بسته شد)
    void redeemOwned().then((n) => {
      if (n > 0) {
        void queryClient.invalidateQueries({ queryKey: ["/api/clinic/me"] });
        toast({ title: "خرید قبلی شما از بازار ثبت شد" });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bazaar]);

  if (isLoading || !data?.clinic || !data.plan) {
    return (
      <div className="flex justify-center py-24">
        <Spinner className="size-8 text-muted-foreground" />
      </div>
    );
  }
  const { clinic, plan } = data;
  // در برنامهٔ بازار فقط چیزهایی که در بازار محصول دارند
  const plansForSale = (data.plans ?? []).filter((p) => !bazaar || p.isFree || p.bazaarSku);
  const packsForSale = (data.smsPacks ?? []).filter((p) => !bazaar || p.bazaarSku);
  const nameVal = name ?? clinic.name;
  const trial = plan.paid && plan.forSale === false;
  const smsExtra = plan.smsExtra ?? 0;
  const daysLeft = plan.paid && plan.expiresAt ? Math.max(0, Math.ceil((plan.expiresAt * 1000 - Date.now()) / 86_400_000)) : null;

  async function saveName() {
    setSaving(true);
    try {
      await customFetch("/api/clinic/me", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: nameVal.trim() }),
      });
      await queryClient.invalidateQueries({ queryKey: ["/api/clinic/me"] });
      setName(null);
      toast({ title: "نام مطب ذخیره شد" });
    } catch (err) {
      toastApiError(err, "ذخیرهٔ نام مطب ناموفق بود");
    } finally {
      setSaving(false);
    }
  }

  async function buyBazaar(sku: string, what: string) {
    if (!data?.bazaarPayload) return;
    setBazaarBusy(sku);
    try {
      const r = await buyInBazaar(sku, data.bazaarPayload);
      if (r.ok) {
        await queryClient.invalidateQueries({ queryKey: ["/api/clinic/me"] });
        toast({ title: `${what} فعال شد`, description: "پرداخت از کافه‌بازار انجام شد." });
      } else if (!("cancelled" in r && r.cancelled)) {
        toast({ title: "خرید انجام نشد", description: r.message, variant: "destructive" });
      }
    } finally {
      setBazaarBusy(null);
    }
  }

  const copyCode = () => {
    void navigator.clipboard?.writeText(clinic.code).then(() => toast({ title: "کد مطب کپی شد" }));
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Crown className="h-6 w-6 text-primary" />
        <h1 className="text-2xl font-bold">اشتراک و حساب مطب</h1>
      </div>
      {data.accessClosed && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200" data-testid="access-closed-note">
          <b>اشتراک مطب فعال نیست.</b> بخش‌های برنامه تا خرید اشتراک بسته‌اند؛ اطلاعات مطب سر جایش محفوظ است. از پایین همین صفحه یک اشتراک انتخاب کنید.
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">حساب مطب</CardTitle>
            <CardDescription>هر کارمند حساب خودش را دارد (از بخش «کاربران» بسازید). در صفحهٔ ورود، بار اول موبایل شما یا این کد را می‌زند؛ بعد روی نام خودش می‌زند و فقط رمزش را می‌نویسد.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground">کد مطب:</span>
              <span dir="ltr" className="font-mono text-lg font-bold tracking-widest">{clinic.code}</span>
              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={copyCode} title="کپی">
                <Copy className="h-4 w-4" />
              </Button>
            </div>
            <div className="flex items-end gap-2">
              <div className="flex-1 space-y-1">
                <Label htmlFor="clinic-name">نام مطب</Label>
                <Input id="clinic-name" value={nameVal} onChange={(e) => setName(e.target.value)} maxLength={80} />
              </div>
              <Button onClick={saveName} disabled={saving || name === null || nameVal.trim().length < 2}>
                ذخیره
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card className={cn(trial && "border-emerald-400 ring-2 ring-emerald-400/30")}>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              {trial && <Gift className="h-4 w-4 text-emerald-600" />}
              اشتراک فعلی: {plan.name}
            </CardTitle>
            <CardDescription>
              {trial
                ? `همهٔ امکانات باز است تا ${plan.expiresAt ? formatShamsiDate(plan.expiresAt) : "—"}${daysLeft !== null ? ` (${toPersianDigits(daysLeft)} روز مانده)` : ""}؛ بعد از آن برای ادامه اشتراک بخرید.`
                : plan.paid
                  ? plan.expiresAt
                    ? `تا ${formatShamsiDate(plan.expiresAt)}${daysLeft !== null && daysLeft <= 14 ? ` (${toPersianDigits(daysLeft)} روز مانده)` : ""}`
                    : "بدون تاریخ پایان"
                  : "امکانات پایه رایگان است؛ برای باز شدن بقیهٔ بخش‌ها اشتراک بخرید."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            <div>
              {plan.smsMonthlyQuota > 0
                ? `پیامک این ماه: ${toPersianDigits(plan.smsUsedThisMonth)} از ${toPersianDigits(plan.smsMonthlyQuota)}`
                : "این اشتراک سهمیهٔ پیامک ماهانه ندارد"}
            </div>
            <div>پیامک خریداری‌شده: {toPersianDigits(smsExtra)}</div>
            <div>حداکثر کاربر: {toPersianDigits(plan.maxUsers)}</div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {plansForSale.map((p) => (
          <PlanCard
            key={p.key}
            plan={p}
            current={p.key === plan.key}
            onBuy={bazaar ? () => void buyBazaar(p.bazaarSku!, `اشتراک «${p.name}»`) : () => setBuying({ kind: "plan", plan: p })}
            buyLabel={bazaar ? (p.key === plan.key ? "تمدید از بازار" : "خرید از بازار") : undefined}
            busy={busyWith(p.bazaarSku)}
          />
        ))}
      </div>
      {bazaar && plansForSale.length === 0 && (
        <p className="rounded-xl border p-3 text-sm text-muted-foreground" data-testid="bazaar-none">
          فعلاً اشتراکی برای خرید از داخل برنامه تعریف نشده است.
        </p>
      )}
      {packsForSale.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base"><MessageSquare className="h-4 w-4 text-primary" /> خرید بستهٔ پیامک</CardTitle>
            <CardDescription>
              پیامک‌های خریداری‌شده تاریخ انقضا ندارند و بعد از تمام شدن سهمیهٔ ماهانهٔ اشتراک مصرف می‌شوند.
              {!plan.features.includes("sms") && " پیامک در اشتراک فعلی فعال نیست؛ بسته بعد از تهیهٔ اشتراک قابل استفاده است."}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {packsForSale.map((pk) => (
              <div key={pk.key} className="flex items-center justify-between gap-2 rounded-2xl border p-3">
                <div>
                  <div className="font-bold">{pk.name}</div>
                  <div className="text-xs text-muted-foreground">{toPersianDigits(pk.count)} پیامک · {toman(pk.priceToman)} تومان</div>
                </div>
                <Button
                  size="sm"
                  disabled={busyWith(pk.bazaarSku)}
                  onClick={bazaar ? () => void buyBazaar(pk.bazaarSku!, `${toPersianDigits(pk.count)} پیامک`) : () => setBuying({ kind: "sms", pack: pk })}
                >
                  {busyWith(pk.bazaarSku) ? <Spinner className="size-4" /> : bazaar ? "خرید از بازار" : "خرید"}
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      {!bazaar && <RequestsHistory />}
      {!bazaar && buying && <BuyDialog item={buying} paymentInfo={data.paymentInfo} supportPhone={data.supportPhone} onClose={() => setBuying(null)} />}
    </div>
  );
}
