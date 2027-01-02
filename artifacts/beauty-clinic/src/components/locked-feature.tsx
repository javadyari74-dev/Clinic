import { useEffect, type ReactNode } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Crown, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FEATURE_LABELS, useClinic } from "@/hooks/use-platform";
import { useAuth } from "@/hooks/use-auth";
import { setFeaturePreview } from "@/lib/feature-preview";

/** What each locked section offers, so the clinic sees what it would get. */
const FEATURE_DETAILS: Record<string, string[]> = {
  reminders: ["یادآوری خودکار نوبت روز قبل", "یادآوری جلسهٔ بعدی بعد از هر خدمت"],
  discounts: ["تعریف تخفیف درصدی یا مبلغی", "اعمال تخفیف هنگام پرداخت"],
  backup: ["پشتیبان‌گیری و بازیابی اطلاعات", "خروجی اکسل از مراجعین و پرداخت‌ها"],
  accounting: ["درآمد، هزینه‌ها و سود خالص هر ماه", "هزینهٔ مواد و پورسانت‌ها در حساب سود"],
  reports: ["نمودار درآمد و تعداد نوبت‌ها", "خدمات پرفروش و مراجعین وفادار"],
  sms: ["پیامک تأیید و یادآوری نوبت", "رسید پرداخت، تبریک تولد و پیامک گروهی"],
  laser: ["پروندهٔ لیزر هر مراجع با ناحیه و تعداد شات", "درآمد و گزارش جدای بخش لیزر"],
  inventory: ["موجودی مواد و هشدار کمبود", "ثبت خریدها و هزینهٔ هر خرید"],
  commissions: ["محاسبهٔ پورسانت پرسنل", "معرف‌ها و پورسانت معرفی مشتری"],
  loyalty: ["کیف پول اعتبار برای مشتری", "سطح‌بندی مشتریان و اعتبار معرفی دوست"],
  surveys: ["نظرسنجی بعد از هر خدمت", "گزارش رضایت مراجعین"],
  multi_user: ["حساب جدا برای منشی و پرسنل", "تعیین دسترسی هر کاربر"],
  section_builder: ["ساخت فرم و بخش دلخواه مطب", "فیلدهای امضا، عکس، جدول و نقشهٔ بدن"],
  online_booking: ["صفحهٔ رزرو آنلاین برای مراجعین", "تأیید نوبت با کد پیامکی"],
  packages: ["فروش پکیج چندجلسه‌ای پیش‌پرداخت", "کسر خودکار جلسه از پکیج"],
  payroll: ["ثبت ورود و خروج پرسنل", "محاسبهٔ حقوق، مساعده و ثبت در هزینه‌ها"],
  leads: ["پیگیری مشتریان اینستاگرام و تلفن", "تبدیل مشتری بالقوه به مراجع"],
  campaigns: ["پیامک هدفمند به گروهی از مراجعین", "انتخاب گروه بر اساس خدمت یا آخرین مراجعه"],
};

/**
 * A section the clinic's plan doesn't include: the real page is drawn (empty,
 * from the server's sample clinic), dimmed and untouchable, under a lock card.
 */
export function LockedPreview({ feature, label: labelProp, children }: { feature: string; label?: string; children: ReactNode }) {
  const { data } = useClinic();
  const { user } = useAuth();
  const qc = useQueryClient();
  const plans = (data?.plans ?? []).filter((p) => !p.isFree && p.features.includes(feature));
  const label = labelProp ?? FEATURE_LABELS[feature] ?? feature;
  const details = FEATURE_DETAILS[feature] ?? [];
  // درخواست‌های خواندن صفحهٔ زیر قفل از «مطب نمونه» جواب می‌گیرند (سرآیند پیش‌نمایش)
  setFeaturePreview(true);
  useEffect(() => {
    const since = Date.now();
    setFeaturePreview(true);
    return () => {
      setFeaturePreview(false);
      // دادهٔ نمونه در حافظه نماند تا بعد از خرید اشتراک، صفحه دادهٔ واقعی را بخواند
      setTimeout(() => qc.removeQueries({ predicate: (q) => q.getObserversCount() === 0 && q.state.dataUpdatedAt >= since - 1000 }), 0);
    };
  }, [qc]);

  return (
    <div className="relative min-h-full" data-testid="locked-preview">
      <div inert aria-hidden className="pointer-events-none select-none opacity-45 grayscale-[60%]">
        {children}
      </div>
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-background/0 via-background/25 to-background/70" />
      <div className="pointer-events-none absolute left-1/2 top-24 -translate-x-1/2 rotate-[-8deg] rounded-xl border-4 border-amber-500/70 px-4 py-1 text-2xl font-black text-amber-600/80">
        قفل
      </div>
      <div className="sticky bottom-3 z-30 mx-auto mt-6 w-full max-w-md">
        <div className="space-y-2.5 rounded-3xl border-2 border-amber-300 bg-card/95 p-3 shadow-2xl backdrop-blur sm:space-y-3 sm:p-4">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-amber-500 text-white shadow">
              <Lock className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <div className="truncate font-bold">«{label}» قفل است</div>
              <div className="text-xs font-medium text-amber-700 dark:text-amber-400 sm:text-sm">تا اشتراک تهیه نکنید، این بخش قابل استفاده نیست.</div>
            </div>
          </div>
          {details.length > 0 && (
            <ul className="hidden space-y-1 text-sm sm:block">
              {details.map((d) => (
                <li key={d} className="flex items-start gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-green-600" />
                  <span>{d}</span>
                </li>
              ))}
            </ul>
          )}
          {user?.role === "admin" ? (
            <>
              {plans.length > 0 && <p className="hidden text-xs text-muted-foreground sm:block">با اشتراک {plans.map((p) => `«${p.name}»`).join(" یا ")} باز می‌شود.</p>}
              <Link href="/subscription">
                <Button className="w-full"><Crown className="h-4 w-4" /> مشاهده و خرید اشتراک</Button>
              </Link>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">برای باز شدن این بخش، مدیر مطب باید اشتراک تهیه کند.</p>
          )}
        </div>
      </div>
    </div>
  );
}
