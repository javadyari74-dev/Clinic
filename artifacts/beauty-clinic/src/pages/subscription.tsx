import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/hooks/use-toast";
import { toastApiError } from "@/lib/api-error";
import { formatShamsiDate, toPersianDigits } from "@/lib/format";
import { FEATURE_LABELS, useClinic, usePlatformInfo, type PlanSummary } from "@/hooks/use-platform";
import { Crown, Check, Copy, MessageSquare, Users, Phone } from "lucide-react";
import { cn } from "@/lib/utils";

const toman = (n: number) => toPersianDigits(Math.round(n).toLocaleString("en-US"));

function PlanCard({ plan, current }: { plan: PlanSummary; current: boolean }) {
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
            : `${toman(plan.priceToman)} تومان / ${plan.durationDays >= 365 ? "سالانه" : `${toPersianDigits(plan.durationDays)} روز`}`}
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
        {!plan.isFree && !current && (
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

export default function Subscription() {
  const { data, isLoading } = useClinic();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [name, setName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (isLoading || !data?.clinic || !data.plan) {
    return (
      <div className="flex justify-center py-24">
        <Spinner className="size-8 text-muted-foreground" />
      </div>
    );
  }
  const { clinic, plan } = data;
  const nameVal = name ?? clinic.name;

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

  const copyCode = () => {
    void navigator.clipboard?.writeText(clinic.code).then(() => toast({ title: "کد مطب کپی شد" }));
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Crown className="h-6 w-6 text-primary" />
        <h1 className="text-2xl font-bold">اشتراک و حساب مطب</h1>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">حساب مطب</CardTitle>
            <CardDescription>کارمندان با «کد مطب» و نام کاربری خودشان وارد می‌شوند.</CardDescription>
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

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">اشتراک فعلی: {plan.name}</CardTitle>
            <CardDescription>
              {plan.paid
                ? plan.expiresAt
                  ? `تا ${formatShamsiDate(plan.expiresAt)}`
                  : "بدون تاریخ پایان"
                : "امکانات پایه رایگان است؛ برای باز شدن بقیهٔ بخش‌ها اشتراک بخرید."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            <div>
              پیامک این ماه: {toPersianDigits(plan.smsUsedThisMonth)} از {toPersianDigits(plan.smsMonthlyQuota)}
            </div>
            <div>حداکثر کاربر: {toPersianDigits(plan.maxUsers)}</div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {(data.plans ?? []).map((p) => (
          <PlanCard key={p.key} plan={p} current={p.key === plan.key} />
        ))}
      </div>
    </div>
  );
}
