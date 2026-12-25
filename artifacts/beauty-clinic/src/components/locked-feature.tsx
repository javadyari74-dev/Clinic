import { Link } from "wouter";
import { Check, Crown, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FEATURE_LABELS, useClinic } from "@/hooks/use-platform";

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

/** Shown in place of a section the clinic's plan doesn't include: visible, explained, not usable. */
export function LockedFeature({ feature }: { feature: string }) {
  const { data } = useClinic();
  const plans = (data?.plans ?? []).filter((p) => !p.isFree && p.features.includes(feature));
  const label = FEATURE_LABELS[feature] ?? feature;
  const details = FEATURE_DETAILS[feature] ?? [];
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 py-12 text-center">
      <div className="relative grid h-16 w-16 place-items-center rounded-full bg-primary/10">
        <Crown className="h-8 w-8 text-primary" />
        <span className="absolute -bottom-1 -left-1 grid h-7 w-7 place-items-center rounded-full bg-amber-500 text-white shadow">
          <Lock className="h-3.5 w-3.5" />
        </span>
      </div>
      <div className="space-y-1">
        <h2 className="text-xl font-bold">«{label}»</h2>
        <p className="text-sm font-medium text-amber-700 dark:text-amber-400">تا اشتراک تهیه نکنید، این بخش قابل استفاده نیست.</p>
      </div>
      {details.length > 0 && (
        <ul className="w-full max-w-xs space-y-1.5 rounded-2xl border bg-card p-3 text-right text-sm">
          {details.map((d) => (
            <li key={d} className="flex items-start gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-green-600" />
              <span>{d}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        {plans.length > 0
          ? `با اشتراک ${plans.map((p) => p.name).join(" یا ")} باز می‌شود.`
          : "برای باز شدن این بخش اشتراک مطب را ارتقا دهید."}
      </p>
      <Link href="/subscription">
        <Button>مشاهده و خرید اشتراک</Button>
      </Link>
    </div>
  );
}
