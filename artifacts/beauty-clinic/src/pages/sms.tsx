import { PageHeader } from "@/components/page-header";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetSmsSettings,
  useUpdateSmsSettings,
  useGetSmsTemplates,
  useUpdateSmsTemplates,
  useGetSmsCredit,
  useSendManualSms,
  useSendPatternSms,
  useListSmsLogs,
  useListPatients,
  useListSavedSmsPatterns,
  useCreateSavedSmsPattern,
  useUpdateSavedSmsPattern,
  useDeleteSavedSmsPattern,
  getGetSmsSettingsQueryKey,
  getGetSmsCreditQueryKey,
  getListSmsLogsQueryKey,
  getListSavedSmsPatternsQueryKey,
} from "@workspace/api-client-react";
import type { SmsTemplates } from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { SortableHead } from "@/components/sortable-head";
import { useTableSort } from "@/hooks/use-table-sort";
import { toPersianDigits, formatShamsiDate } from "@/lib/format";
import { useToast } from "@/hooks/use-toast";
import { toastApiError } from "@/lib/api-error";
import {
  MessageSquare, PlugZap, FileText, Send, History, Zap,
  CheckCircle2, XCircle, RotateCcw, Cake, Plus, Trash2,
  BookmarkPlus, Pencil, Check, X, Award, ChartNoAxesCombined,
} from "lucide-react";
import { LOYALTY_TIER_KEYS, LOYALTY_TIER_META, type LoyaltyTierKey } from "@/components/loyalty-tier-badge";
import { OwnerReportTab } from "@/components/owner-report-tab";
import { useAuth } from "@/hooks/use-auth";

// ─── Settings tab ──────────────────────────────────────────────────────────────

function SettingsTab() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: settings, isLoading } = useGetSmsSettings();

  const [username, setUsername] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [from, setFrom] = useState<string | null>(null);
  const [creditEnabled, setCreditEnabled] = useState(false);
  const [patternDraft, setPatternDraft] = useState<Record<string, string>>({});
  const [throttleDraft, setThrottleDraft] = useState<string | null>(null);
  const [hourDraft, setHourDraft] = useState<Partial<Record<"appointmentReminderHour" | "dailyAutoHour", string>>>({});

  const { data: credit, isFetching: creditFetching } = useGetSmsCredit({
    query: { enabled: creditEnabled, queryKey: getGetSmsCreditQueryKey() },
  });

  const update = useUpdateSmsSettings({
    mutation: {
      onSuccess: (res) => {
        queryClient.setQueryData(getGetSmsSettingsQueryKey(), res);
        setPassword("");
        toast({ title: "تنظیمات پنل پیامکی ذخیره شد" });
      },
      onError: (err) => toastApiError(err, "خطا در ذخیره تنظیمات"),
    },
  });

  if (isLoading || !settings) {
    return (
      <div className="flex justify-center py-12">
        <Spinner className="size-6" />
      </div>
    );
  }

  const usernameVal = username ?? settings.username;
  const fromVal = from ?? settings.from;
  // نسخهٔ آنلاین: همهٔ مطب‌ها از پنل مرکزی سامانه می‌فرستند؛ پنل و کدهای پترن اینجا تنظیم نمی‌شود
  const central = (settings as { centralPanel?: boolean }).centralPanel === true;

  function saveConnection() {
    update.mutate({
      data: { username: usernameVal, from: fromVal, ...(password ? { password } : {}) },
    });
  }

  async function checkCredit() {
    const dirty = username !== null || from !== null || password !== "";
    try {
      if (dirty) {
        await update.mutateAsync({
          data: { username: usernameVal, from: fromVal, ...(password ? { password } : {}) },
        });
      }
      setCreditEnabled(true);
      await queryClient.invalidateQueries({ queryKey: getGetSmsCreditQueryKey() });
    } catch {
      /* handled by onError */
    }
  }

  function toggleFlag(key: string, value: boolean) {
    update.mutate({ data: { [key]: value } });
  }

  function saveThrottle() {
    if (throttleDraft === null) return;
    const n = parseInt(throttleDraft, 10);
    setThrottleDraft(null);
    if (Number.isFinite(n) && n !== settings?.surveyThrottleDays) {
      update.mutate({ data: { surveyThrottleDays: n } });
    }
  }

  function saveHour(key: "appointmentReminderHour" | "dailyAutoHour") {
    const draft = hourDraft[key];
    if (draft === undefined) return;
    setHourDraft((prev) => ({ ...prev, [key]: undefined }));
    const n = parseInt(draft, 10);
    if (Number.isFinite(n) && n !== settings?.[key]) {
      update.mutate({ data: { [key]: Math.min(Math.max(n, 0), 23) } });
    }
  }

  function savePattern() {
    update.mutate({
      data: {
        bodyIdAppointment: patternDraft.bodyIdAppointment ?? settings?.bodyIdAppointment ?? "",
        bodyIdPayment: patternDraft.bodyIdPayment ?? settings?.bodyIdPayment ?? "",
        bodyIdCommission: patternDraft.bodyIdCommission ?? settings?.bodyIdCommission ?? "",
        bodyIdBirthday: patternDraft.bodyIdBirthday ?? settings?.bodyIdBirthday ?? "",
        bodyIdSurvey: patternDraft.bodyIdSurvey ?? settings?.bodyIdSurvey ?? "",
        bodyIdRecipientWelcome: patternDraft.bodyIdRecipientWelcome ?? settings?.bodyIdRecipientWelcome ?? "",
        bodyIdAppointmentReminder: patternDraft.bodyIdAppointmentReminder ?? settings?.bodyIdAppointmentReminder ?? "",
        bodyIdFollowupReminder: patternDraft.bodyIdFollowupReminder ?? settings?.bodyIdFollowupReminder ?? "",
        bodyIdLoyaltyWelcome: patternDraft.bodyIdLoyaltyWelcome ?? settings?.bodyIdLoyaltyWelcome ?? "",
        bodyIdLoyaltyTierUp: patternDraft.bodyIdLoyaltyTierUp ?? settings?.bodyIdLoyaltyTierUp ?? "",
        bodyIdLoyaltyExpiry: patternDraft.bodyIdLoyaltyExpiry ?? settings?.bodyIdLoyaltyExpiry ?? "",
        bodyIdLoyaltyReferral: patternDraft.bodyIdLoyaltyReferral ?? settings?.bodyIdLoyaltyReferral ?? "",
        bodyIdPaymentLoyalty: patternDraft.bodyIdPaymentLoyalty ?? settings?.bodyIdPaymentLoyalty ?? "",
        bodyIdLoyaltyNotify: patternDraft.bodyIdLoyaltyNotify ?? settings?.bodyIdLoyaltyNotify ?? "",
        bodyIdLoyaltyBalance: patternDraft.bodyIdLoyaltyBalance ?? settings?.bodyIdLoyaltyBalance ?? "",
      },
    });
  }

  const patternFields = [
    { key: "bodyIdAppointment", label: "کد متن نوبت" },
    { key: "bodyIdPayment", label: "کد متن پرداخت" },
    { key: "bodyIdCommission", label: "کد متن پورسانت" },
    { key: "bodyIdBirthday", label: "کد متن تولد" },
    { key: "bodyIdSurvey", label: "کد متن نظرسنجی" },
    { key: "bodyIdRecipientWelcome", label: "کد متن خوش‌آمد معرف" },
    { key: "bodyIdAppointmentReminder", label: "کد متن یادآوری نوبت (روز قبل)" },
    { key: "bodyIdFollowupReminder", label: "کد متن یادآوری برگشت" },
    { key: "bodyIdPaymentLoyalty", label: "کد متن پرداخت همراه با اعتبار باشگاه (اختیاری)" },
    { key: "bodyIdLoyaltyWelcome", label: "کد متن خوش‌آمد باشگاه" },
    { key: "bodyIdLoyaltyTierUp", label: "کد متن ارتقای سطح باشگاه" },
    { key: "bodyIdLoyaltyExpiry", label: "کد متن هشدار انقضای اعتبار" },
    { key: "bodyIdLoyaltyReferral", label: "کد متن اعتبار معرفی دوست" },
    { key: "bodyIdLoyaltyBalance", label: "کد متن پیام موجودی کیف پول (ارسال دستی)" },
    { key: "bodyIdLoyaltyNotify", label: "کد متن پیام دستی باشگاه (موجودی و انقضا)" },
  ] as const;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {central && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <PlugZap className="size-5" />
              پیامک از پنل سامانه
            </CardTitle>
            <CardDescription>
              پیامک‌های مطب از پنل مرکزی سامانه ارسال می‌شود و نیازی به خرید پنل جداگانه نیست. هر ماه به اندازهٔ سهمیهٔ اشتراک مطب می‌توانید پیامک بفرستید. پیامک فارسی بیش از ۷۰ نویسه چند پیامک حساب می‌شود (هر ۶۷ نویسه یک پیامک)، همان‌طور که اپراتور حساب می‌کند.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Button variant="outline" onClick={() => setCreditEnabled(true)} disabled={creditFetching} data-testid="button-check-credit">
              <Zap className="size-4" />
              {creditFetching ? "در حال بررسی..." : "باقی‌ماندهٔ سهمیهٔ این ماه"}
            </Button>
            {creditEnabled && credit && !creditFetching && (
              credit.ok ? (
                <div className="flex items-center gap-2 text-sm text-green-600 dark:text-green-500">
                  <CheckCircle2 className="size-4" />
                  {toPersianDigits(Math.round(credit.credit ?? 0).toLocaleString("en-US"))} پیامک تا پایان این ماه باقی مانده است
                </div>
              ) : (
                <div className="flex items-center gap-2 text-sm text-destructive">
                  <XCircle className="size-4" />
                  {credit.error ?? "بررسی انجام نشد"}
                </div>
              )
            )}
          </CardContent>
        </Card>
      )}

      {/* Connection */}
      {!central && <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <PlugZap className="size-5" />
            اتصال به پنل ملی‌پیامک
          </CardTitle>
          <CardDescription>
            نام کاربری، رمز عبور و شماره خط اختصاصی پنل ملی‌پیامک خود را وارد کنید. این اطلاعات فقط روی همین دستگاه ذخیره می‌شود.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="sms-username">نام کاربری پنل</Label>
            <Input
              id="sms-username"
              dir="ltr"
              value={usernameVal}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="09xxxxxxxxx"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="sms-password">کلید وب‌سرویس (API Key)</Label>
            <Input
              id="sms-password"
              dir="ltr"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={
                settings.hasPassword
                  ? "•••••••• (برای تغییر، کلید جدید وارد کنید)"
                  : "کلید وب‌سرویس"
              }
            />
            <p className="text-xs text-muted-foreground">
              رمز عبور معمولی پنل کار نمی‌کند — کلید وب‌سرویس را از پنل ملی‌پیامک، بخش «تنظیمات ← وب‌سرویس» کپی کنید.
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="sms-from">شماره فرستنده (خط اختصاصی)</Label>
            <Input
              id="sms-from"
              dir="ltr"
              value={fromVal}
              onChange={(e) => setFrom(e.target.value)}
              placeholder="مثلاً 50004001..."
            />
          </div>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Button onClick={saveConnection} disabled={update.isPending} data-testid="button-save-sms-settings">
              {update.isPending ? <Spinner className="size-4" /> : null}
              ذخیره تنظیمات
            </Button>
            <Button
              variant="outline"
              onClick={checkCredit}
              disabled={creditFetching || update.isPending}
              data-testid="button-check-credit"
            >
              <Zap className="size-4" />
              {creditFetching || update.isPending ? "در حال بررسی..." : "تست اتصال و اعتبار"}
            </Button>
          </div>
          {creditEnabled && credit && !creditFetching && (
            credit.ok ? (
              <div className="flex items-center gap-2 text-sm text-green-600 dark:text-green-500">
                <CheckCircle2 className="size-4" />
                اتصال برقرار است — اعتبار پنل: {toPersianDigits(Math.round(credit.credit ?? 0).toLocaleString("en-US"))} پیامک
              </div>
            ) : (
              <div className="flex items-center gap-2 text-sm text-destructive">
                <XCircle className="size-4" />
                {credit.error ?? "اتصال برقرار نشد"}
              </div>
            )
          )}
        </CardContent>
      </Card>}

      {/* Automatic SMS */}
      <Card>
        <CardHeader>
          <CardTitle>پیامک‌های خودکار</CardTitle>
          <CardDescription>
            در صورت فعال بودن، پس از هر رویداد به‌صورت خودکار پیامک ارسال می‌شود. اگر اینترنت در دسترس نباشد، کار برنامه مختل نمی‌شود و فقط در تاریخچه «ناموفق» ثبت می‌شود.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="font-medium">ثبت نوبت</div>
              <div className="text-sm text-muted-foreground">پیامک تأیید نوبت برای بیمار</div>
            </div>
            <Switch
              checked={settings.enabledAppointment}
              onCheckedChange={(v) => toggleFlag("enabledAppointment", v)}
              data-testid="switch-sms-appointment"
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="font-medium">ثبت پرداخت</div>
              <div className="text-sm text-muted-foreground">پیامک رسید پرداخت برای بیمار</div>
            </div>
            <Switch
              checked={settings.enabledPayment}
              onCheckedChange={(v) => toggleFlag("enabledPayment", v)}
              data-testid="switch-sms-payment"
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="font-medium">پورسانت معرف</div>
              <div className="text-sm text-muted-foreground">
                پیامک اطلاع پورسانت برای معرف (کارمند، کمیسیون‌گیرنده یا بیمار معرف)
              </div>
            </div>
            <Switch
              checked={settings.enabledCommission}
              onCheckedChange={(v) => toggleFlag("enabledCommission", v)}
              data-testid="switch-sms-commission"
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="font-medium">خوش‌آمد معرف جدید</div>
              <div className="text-sm text-muted-foreground">
                پیامک اطلاع‌رسانی به فردی که به عنوان معرف (کمیسیون‌گیرنده) ثبت می‌شود
              </div>
            </div>
            <Switch
              checked={settings.enabledRecipientWelcome}
              onCheckedChange={(v) => toggleFlag("enabledRecipientWelcome", v)}
              data-testid="switch-sms-recipient-welcome"
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="font-medium">نظرسنجی پس از مراجعه</div>
              <div className="text-sm text-muted-foreground">
                پیامک نظرسنجی رضایت پس از ثبت پرداخت؛ امتیاز (۱ تا ۵) را منشی در تماس بعدی ثبت می‌کند
              </div>
            </div>
            <Switch
              checked={settings.enabledSurvey}
              onCheckedChange={(v) => toggleFlag("enabledSurvey", v)}
              data-testid="switch-sms-survey"
            />
          </div>
          {settings.enabledSurvey && (
            <div className="flex items-center justify-between gap-4 rounded-md border bg-muted/40 p-3">
              <Label htmlFor="sms-survey-throttle" className="text-sm font-normal leading-6">
                حداقل فاصله بین دو پیامک نظرسنجی برای هر مراجع (روز)
              </Label>
              <Input
                id="sms-survey-throttle"
                dir="ltr"
                inputMode="numeric"
                className="w-24 shrink-0"
                value={throttleDraft ?? String(settings.surveyThrottleDays)}
                onChange={(e) => setThrottleDraft(e.target.value.replace(/[^0-9]/g, ""))}
                onBlur={saveThrottle}
                data-testid="input-survey-throttle-days"
              />
            </div>
          )}
        </CardContent>
      </Card>

      {/* Scheduled SMS */}
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>پیامک‌های زمان‌بندی‌شده</CardTitle>
          <CardDescription>
            این پیامک‌ها بدون نیاز به کاری از طرف شما، سر وقت خودشان فرستاده می‌شوند (تا وقتی برنامه روی کامپیوتر مطب باز است). اگر برنامه سر ساعت باز نباشد، با باز شدن برنامه فرستاده می‌شوند. هیچ پیامکی دوبار فرستاده نمی‌شود و همه در «تاریخچه» ثبت می‌شوند.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="font-medium">یادآوری نوبت (یک روز قبل)</div>
              <div className="text-sm text-muted-foreground">
                برای نوبت‌های «رزرو شده» و «تایید شده»؛ نوبت لغوشده یادآوری نمی‌شود و اگر نوبت جابه‌جا شود، برای تاریخ جدید دوباره یادآوری می‌شود
              </div>
            </div>
            <Switch
              checked={settings.enabledAppointmentReminder}
              onCheckedChange={(v) => toggleFlag("enabledAppointmentReminder", v)}
              data-testid="switch-sms-appointment-reminder"
            />
          </div>
          {settings.enabledAppointmentReminder && (
            <div className="flex items-center justify-between gap-4 rounded-md border bg-muted/40 p-3">
              <Label htmlFor="sms-appointment-reminder-hour" className="text-sm font-normal leading-6">
                ساعت ارسال در روز قبل از نوبت (۰ تا ۲۳)
              </Label>
              <Input
                id="sms-appointment-reminder-hour"
                dir="ltr"
                inputMode="numeric"
                className="w-24 shrink-0"
                value={hourDraft.appointmentReminderHour ?? String(settings.appointmentReminderHour)}
                onChange={(e) => setHourDraft((prev) => ({ ...prev, appointmentReminderHour: e.target.value.replace(/[^0-9]/g, "") }))}
                onBlur={() => saveHour("appointmentReminderHour")}
                data-testid="input-appointment-reminder-hour"
              />
            </div>
          )}
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="font-medium">یادآوری برگشت مراجع</div>
              <div className="text-sm text-muted-foreground">
                در روز سررسید یادآوری‌های «پیگیری» (مثل یادآوری‌ای که هنگام پرداخت در صندوق برای دور بعدی تعیین می‌کنید)
              </div>
            </div>
            <Switch
              checked={settings.enabledFollowupReminder}
              onCheckedChange={(v) => toggleFlag("enabledFollowupReminder", v)}
              data-testid="switch-sms-followup-reminder"
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="font-medium">تبریک تولد خودکار</div>
              <div className="text-sm text-muted-foreground">در روز تولد مراجعینی که تاریخ تولدشان ثبت شده است</div>
            </div>
            <Switch
              checked={settings.enabledBirthdayAuto}
              onCheckedChange={(v) => toggleFlag("enabledBirthdayAuto", v)}
              data-testid="switch-sms-birthday-auto"
            />
          </div>
          {(settings.enabledFollowupReminder || settings.enabledBirthdayAuto) && (
            <div className="flex items-center justify-between gap-4 rounded-md border bg-muted/40 p-3">
              <Label htmlFor="sms-daily-auto-hour" className="text-sm font-normal leading-6">
                ساعت ارسال یادآوری برگشت و تبریک تولد (۰ تا ۲۳)
              </Label>
              <Input
                id="sms-daily-auto-hour"
                dir="ltr"
                inputMode="numeric"
                className="w-24 shrink-0"
                value={hourDraft.dailyAutoHour ?? String(settings.dailyAutoHour)}
                onChange={(e) => setHourDraft((prev) => ({ ...prev, dailyAutoHour: e.target.value.replace(/[^0-9]/g, "") }))}
                onBlur={() => saveHour("dailyAutoHour")}
                data-testid="input-daily-auto-hour"
              />
            </div>
          )}
          {!settings.hasPassword && (
            <p className="text-sm text-amber-700">ابتدا اتصال به پنل ملی‌پیامک را تنظیم کنید؛ بدون آن پیامکی فرستاده نمی‌شود.</p>
          )}
        </CardContent>
      </Card>

      {/* Loyalty club SMS */}
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Award className="size-5 text-amber-600" /> پیامک‌های باشگاه مشتریان</CardTitle>
          <CardDescription>
            فقط وقتی باشگاه مشتریان فعال است فرستاده می‌شوند. اعتبار سودِ هر خرید و موجودی کیف پول، داخل همان پیامک پرداخت گفته می‌شود (متغیر {"{باشگاه}"} در قالب پرداخت). مراجعینی که هنگام فعال‌سازی باشگاه یک‌جا عضو می‌شوند پیامک خوش‌آمد نمی‌گیرند.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2">
          {([
            ["enabledLoyaltyWelcome", "خوش‌آمد عضویت", "وقتی مراجع با اولین پرداختش عضو باشگاه می‌شود"],
            ["enabledLoyaltyTierUp", "ارتقای سطح", "وقتی سطح عضو (نقره‌ای، طلایی، الماسی) بالا می‌رود"],
            ["enabledLoyaltyExpiry", "هشدار انقضای اعتبار", "یک هفته پیش از منقضی شدن اعتبار هدیه، در ساعت ارسال روزانه"],
            ["enabledLoyaltyReferral", "اعتبار معرفی دوست", "به معرف، وقتی دوستش اولین پرداخت را انجام می‌دهد"],
          ] as const).map(([key, title, desc]) => (
            <div key={key} className="flex items-center justify-between gap-4">
              <div>
                <div className="font-medium">{title}</div>
                <div className="text-sm text-muted-foreground">{desc}</div>
              </div>
              <Switch
                checked={settings[key]}
                onCheckedChange={(v) => toggleFlag(key, v)}
                data-testid={`switch-sms-${key}`}
              />
            </div>
          ))}
        </CardContent>
      </Card>

      {/* Pattern (service) send */}
      {!central && <Card className="lg:col-span-2">
        <CardHeader>
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1.5">
              <CardTitle>ارسال خدماتی (پترن)</CardTitle>
              <CardDescription>
                برای ارسال به شماره‌هایی که پیامک تبلیغاتی‌شان مسدود است، از خط خدماتی اشتراکی ملی‌پیامک با «متن پیش‌فرض (پترن)» استفاده کنید. ابتدا متن هر رویداد را در پنل ملی‌پیامک (بخش ارسال ← متن پیش‌فرض) ثبت کنید و پس از تأیید، «کد متن» هر کدام را اینجا وارد کنید.
              </CardDescription>
            </div>
            <Switch
              checked={settings.sendMode === "pattern"}
              onCheckedChange={(v) => update.mutate({ data: { sendMode: v ? "pattern" : "normal" } })}
              data-testid="switch-sms-pattern-mode"
            />
          </div>
        </CardHeader>
        {settings.sendMode === "pattern" && (
          <CardContent className="space-y-5">
            <div className="rounded-md border bg-muted/40 p-3 text-xs leading-6 text-muted-foreground space-y-1">
              <div>در متن پترن، متغیرها را دقیقاً با همین ترتیب و به شکل {"{0}"}، {"{1}"}، ... ثبت کنید:</div>
              <div>• نوبت: {"{0}"} نام — {"{1}"} تاریخ — {"{2}"} ساعت</div>
              <div>• پرداخت: {"{0}"} نام — {"{1}"} مبلغ — {"{2}"} خدمت</div>
              <div>• پورسانت: {"{0}"} نام — {"{1}"} پورسانت — {"{2}"} درصد — {"{3}"} مبلغ</div>
              <div>• تولد: {"{0}"} نام</div>
              <div>• نظرسنجی: {"{0}"} نام — {"{1}"} خدمت</div>
              <div>• خوش‌آمد معرف: {"{0}"} نام</div>
              <div>• یادآوری نوبت (روز قبل): {"{0}"} نام — {"{1}"} تاریخ — {"{2}"} ساعت</div>
              <div>• یادآوری برگشت: {"{0}"} نام</div>
              <div>• پرداخت همراه با اعتبار باشگاه: {"{0}"} نام — {"{1}"} مبلغ — {"{2}"} خدمت — {"{3}"} اعتبار این خرید (تومان) — {"{4}"} موجودی کیف پول (اگر خالی بماند، پترن پرداخت معمولی استفاده می‌شود)</div>
              <div>• خوش‌آمد باشگاه: {"{0}"} نام — {"{1}"} موجودی کیف پول</div>
              <div>• ارتقای سطح: {"{0}"} نام — {"{1}"} سطح</div>
              <div>• هشدار انقضا: {"{0}"} نام — {"{1}"} مبلغ اعتبار — {"{2}"} تاریخ</div>
              <div>• اعتبار معرفی: {"{0}"} نام — {"{1}"} مبلغ اعتبار — {"{2}"} موجودی کیف پول</div>
              <div>• پیام موجودی کیف پول (ارسال دستی): {"{0}"} نام — {"{1}"} موجودی کیف پول</div>
              <div>• پیام دستی باشگاه: {"{0}"} نام — {"{1}"} موجودی کیف پول — {"{2}"} مبلغ در حال انقضا — {"{3}"} تاریخ انقضا</div>
              <div>• پیام دستیِ «یادآوری انقضا» از همان الگوی «هشدار انقضای اعتبار» استفاده می‌کند.</div>
              <div className="pt-1">
                نمونه متن پترن نوبت: «{"{0}"} عزیز، نوبت شما در مطب زیبایی دکتر یاری برای {"{1}"} ساعت {"{2}"} ثبت شد. منتظر حضور شما هستیم. www.drjavadyari.ir»
              </div>
              <div>
                توجه: در این حالت، پیامک‌های خودکار و تبریک تولد با پترن ارسال می‌شوند؛ ولی «ارسال متن آزاد به مراجعین» همچنان با خط عادی (تبلیغاتی) می‌رود و به شماره‌های مسدود نمی‌رسد.
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {patternFields.map((f) => (
                <div className="space-y-2" key={f.key}>
                  <Label htmlFor={`sms-${f.key}`}>{f.label}</Label>
                  <Input
                    id={`sms-${f.key}`}
                    dir="ltr"
                    inputMode="numeric"
                    value={patternDraft[f.key] ?? settings[f.key]}
                    onChange={(e) =>
                      setPatternDraft((prev) => ({ ...prev, [f.key]: e.target.value.replace(/[^0-9]/g, "") }))
                    }
                    placeholder="مثلاً 123456"
                    data-testid={`input-${f.key}`}
                  />
                </div>
              ))}
            </div>
            <Button onClick={savePattern} disabled={update.isPending} data-testid="button-save-pattern-settings">
              {update.isPending ? <Spinner className="size-4" /> : null}
              ذخیره کدهای پترن
            </Button>
          </CardContent>
        )}
      </Card>}
    </div>
  );
}

// ─── Templates tab ───────────────────────────────────────────────────────────

const TEMPLATE_DEFS = [
  { key: "appointment", title: "تأیید نوبت", vars: ["{نام}", "{تاریخ}", "{ساعت}", "{خدمت}"] },
  { key: "payment", title: "رسید پرداخت", vars: ["{نام}", "{مبلغ}", "{خدمت}", "{باشگاه}", "{اعتبار}", "{موجودی}", "{سطح}"] },
  { key: "commission", title: "پورسانت معرف", vars: ["{نام}", "{پورسانت}", "{درصد}", "{مبلغ}"] },
  { key: "birthday", title: "تبریک تولد", vars: ["{نام}", "{هدیه_باشگاه}"] },
  { key: "survey", title: "نظرسنجی پس از مراجعه", vars: ["{نام}", "{خدمت}"] },
  { key: "recipientWelcome", title: "خوش‌آمد معرف جدید", vars: ["{نام}"] },
  { key: "appointmentReminder", title: "یادآوری نوبت (یک روز قبل)", vars: ["{نام}", "{تاریخ}", "{ساعت}", "{خدمت}"] },
  { key: "followupReminder", title: "یادآوری برگشت مراجع", vars: ["{نام}", "{تاریخ}"] },
  { key: "loyaltyWelcome", title: "باشگاه: خوش‌آمد عضویت", vars: ["{نام}", "{موجودی}"] },
  { key: "loyaltyTierUp", title: "باشگاه: ارتقای سطح", vars: ["{نام}", "{سطح}"] },
  { key: "loyaltyExpiry", title: "باشگاه: هشدار انقضای اعتبار", vars: ["{نام}", "{اعتبار}", "{تاریخ}"] },
  { key: "loyaltyReferral", title: "باشگاه: اعتبار معرفی دوست", vars: ["{نام}", "{اعتبار}", "{موجودی}"] },
] as const;

type TemplateKey = (typeof TEMPLATE_DEFS)[number]["key"];

function TemplatesTab() {
  const { toast } = useToast();
  const { data: templates, isLoading, refetch } = useGetSmsTemplates();
  const [drafts, setDrafts] = useState<Partial<Record<TemplateKey, string>>>({});

  const update = useUpdateSmsTemplates({
    mutation: {
      onSuccess: () => {
        setDrafts({});
        refetch();
        toast({ title: "قالب‌های پیامک ذخیره شد" });
      },
      onError: (err) => toastApiError(err, "خطا در ذخیره قالب‌ها"),
    },
  });

  if (isLoading || !templates) {
    return (
      <div className="flex justify-center py-12">
        <Spinner className="size-6" />
      </div>
    );
  }

  const dirty = Object.keys(drafts).length > 0;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        {TEMPLATE_DEFS.map(({ key, title, vars }) => {
          const value = drafts[key] ?? (templates as SmsTemplates)[key];
          return (
            <Card key={key}>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">{title}</CardTitle>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {vars.map((v) => (
                    <Badge variant="secondary" className="font-mono text-xs" dir="ltr" key={v}>
                      {v}
                    </Badge>
                  ))}
                </div>
              </CardHeader>
              <CardContent className="space-y-2">
                <Textarea
                  value={value}
                  onChange={(e) => setDrafts((prev) => ({ ...prev, [key]: e.target.value }))}
                  rows={4}
                  data-testid={`textarea-template-${key}`}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                  onClick={() => setDrafts((prev) => ({ ...prev, [key]: templates.defaults[key] }))}
                >
                  <RotateCcw className="size-3.5" />
                  بازگشت به قالب پیش‌فرض
                </Button>
              </CardContent>
            </Card>
          );
        })}
      </div>
      <Button
        onClick={() => update.mutate({ data: drafts })}
        disabled={!dirty || update.isPending}
        data-testid="button-save-templates"
      >
        {update.isPending ? <Spinner className="size-4" /> : null}
        ذخیره قالب‌ها
      </Button>
    </div>
  );
}

// ─── کدهای پترن ذخیره‌شده (پرکاربرد) ─────────────────────────────────────────
// فهرست کدهای bodyId که کاربر با نام دلخواه ذخیره کرده است؛ با کلیک روی هر
// کدام، کد در فیلد «کد پترن» قرار می‌گیرد. ویرایش و حذف هم همین‌جا انجام می‌شود.

function SavedPatternsPicker({
  currentBodyId,
  onPick,
}: {
  currentBodyId: string;
  onPick: (bodyId: string) => void;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: savedRes } = useListSavedSmsPatterns();
  const saved = savedRes?.data ?? [];

  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [editBodyId, setEditBodyId] = useState("");

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: getListSavedSmsPatternsQueryKey() });

  const onApiError = (title: string) => (err: unknown) => {
    const msg = (err as { data?: { error?: string } } | null)?.data?.error;
    toast({ title, description: msg, variant: "destructive" });
  };

  const create = useCreateSavedSmsPattern({
    mutation: {
      onSuccess: () => {
        invalidate();
        setSaveOpen(false);
        setSaveName("");
        toast({ title: "کد پترن ذخیره شد" });
      },
      onError: onApiError("خطا در ذخیره کد پترن"),
    },
  });

  const update = useUpdateSavedSmsPattern({
    mutation: {
      onSuccess: () => {
        invalidate();
        setEditingId(null);
        toast({ title: "کد پترن ویرایش شد" });
      },
      onError: onApiError("خطا در ویرایش کد پترن"),
    },
  });

  const remove = useDeleteSavedSmsPattern({
    mutation: {
      onSuccess: () => {
        invalidate();
        toast({ title: "کد پترن حذف شد" });
      },
      onError: onApiError("خطا در حذف کد پترن"),
    },
  });

  function handleSave() {
    if (!saveName.trim()) {
      toast({ title: "نام کد پترن را وارد کنید", variant: "destructive" });
      return;
    }
    if (!/^\d+$/.test(currentBodyId.trim())) {
      toast({ title: "ابتدا کد پترن معتبر (فقط عدد) را وارد کنید", variant: "destructive" });
      return;
    }
    create.mutate({ data: { name: saveName.trim(), bodyId: currentBodyId.trim() } });
  }

  function handleUpdate(id: number) {
    if (!editName.trim()) {
      toast({ title: "نام کد پترن را وارد کنید", variant: "destructive" });
      return;
    }
    if (!/^\d+$/.test(editBodyId.trim())) {
      toast({ title: "کد پترن باید فقط عدد باشد", variant: "destructive" });
      return;
    }
    update.mutate({ id, data: { name: editName.trim(), bodyId: editBodyId.trim() } });
  }

  return (
    <div className="space-y-2 rounded-md border bg-muted/40 p-3">
      <div className="flex items-center justify-between gap-2">
        <Label className="text-sm">کدهای پترن ذخیره‌شده</Label>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setSaveOpen((v) => !v)}
          data-testid="button-toggle-save-pattern"
        >
          <BookmarkPlus className="size-4" />
          ذخیره کد فعلی
        </Button>
      </div>

      {saveOpen && (
        <div className="flex gap-2">
          <Input
            placeholder="نام دلخواه — مثلاً یادآوری نوبت لیزر"
            value={saveName}
            onChange={(e) => setSaveName(e.target.value)}
            data-testid="input-save-pattern-name"
          />
          <Button
            size="sm"
            onClick={handleSave}
            disabled={create.isPending}
            data-testid="button-save-pattern"
          >
            {create.isPending ? <Spinner className="size-4" /> : <Check className="size-4" />}
            ذخیره
          </Button>
        </div>
      )}

      {saved.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          هنوز کدی ذخیره نشده است. کد پترن را وارد کنید و با «ذخیره کد فعلی» یک نام برای آن انتخاب کنید.
        </p>
      ) : (
        <div className="space-y-1">
          {saved.map((p) =>
            editingId === p.id ? (
              <div className="flex items-center gap-2" key={p.id}>
                <Input
                  className="h-8"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="نام"
                  data-testid={`input-edit-pattern-name-${p.id}`}
                />
                <Input
                  className="h-8 w-32 shrink-0"
                  dir="ltr"
                  inputMode="numeric"
                  value={editBodyId}
                  onChange={(e) => setEditBodyId(e.target.value.replace(/[^0-9]/g, ""))}
                  placeholder="کد"
                  data-testid={`input-edit-pattern-bodyid-${p.id}`}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8 shrink-0"
                  onClick={() => handleUpdate(p.id)}
                  disabled={update.isPending}
                  data-testid={`button-confirm-edit-pattern-${p.id}`}
                >
                  <Check className="size-4 text-green-600" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8 shrink-0"
                  onClick={() => setEditingId(null)}
                  data-testid={`button-cancel-edit-pattern-${p.id}`}
                >
                  <X className="size-4 text-muted-foreground" />
                </Button>
              </div>
            ) : (
              <div className="flex items-center gap-1" key={p.id}>
                <button
                  type="button"
                  onClick={() => onPick(p.bodyId)}
                  className={`flex min-w-0 flex-1 items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-right text-sm transition-colors ${
                    currentBodyId.trim() === p.bodyId
                      ? "border-primary bg-primary/10"
                      : "bg-background hover:bg-muted"
                  }`}
                  data-testid={`button-pick-pattern-${p.id}`}
                >
                  <span className="truncate">{p.name}</span>
                  <span className="shrink-0 font-mono text-xs text-muted-foreground" dir="ltr">
                    {p.bodyId}
                  </span>
                </button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8 shrink-0"
                  onClick={() => {
                    setEditingId(p.id);
                    setEditName(p.name);
                    setEditBodyId(p.bodyId);
                  }}
                  data-testid={`button-edit-pattern-${p.id}`}
                >
                  <Pencil className="size-3.5 text-muted-foreground" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8 shrink-0"
                  onClick={() => remove.mutate({ id: p.id })}
                  disabled={remove.isPending}
                  data-testid={`button-delete-pattern-${p.id}`}
                >
                  <Trash2 className="size-3.5 text-muted-foreground" />
                </Button>
              </div>
            ),
          )}
        </div>
      )}
    </div>
  );
}

// ─── Send tab ────────────────────────────────────────────────────────────────

function SendTab() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"manual" | "birthday" | "pattern" | "members">("manual");
  // اعضای باشگاه: سطح‌های انتخاب‌شده (خالی = همهٔ اعضا)
  const [memberTiers, setMemberTiers] = useState<LoyaltyTierKey[]>([]);
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Map<number, string>>(new Map());
  const [birthdayDays, setBirthdayDays] = useState("7");
  // ── حالت خدماتی (پترن) ──
  const [patternBodyId, setPatternBodyId] = useState("");
  const [patternArgs, setPatternArgs] = useState<string[]>([""]);
  const [patternRecipientMode, setPatternRecipientMode] = useState<"patient" | "phone">("patient");
  const [patternPatient, setPatternPatient] = useState<{ id: number; name: string } | null>(null);
  const [patternPhone, setPatternPhone] = useState("");

  const { data: patientsRes } = useListPatients({ q: search || undefined, limit: 20 });
  const patients = patientsRes?.data ?? [];
  const { data: templates } = useGetSmsTemplates();
  const { data: settings } = useGetSmsSettings();

  const send = useSendManualSms({
    mutation: {
      onSuccess: (res) => {
        queryClient.invalidateQueries({ queryKey: getListSmsLogsQueryKey() });
        toast({
          title: `ارسال انجام شد: ${toPersianDigits(res.sent)} موفق، ${toPersianDigits(res.failed)} ناموفق`,
          description: res.errors && res.errors.length > 0 ? res.errors.join("؛ ") : undefined,
          variant: res.failed > 0 && res.sent === 0 ? "destructive" : undefined,
        });
        if (res.sent > 0) setSelected(new Map());
      },
      onError: (err) => toastApiError(err, "خطا در ارسال پیامک"),
    },
  });

  const sendPattern = useSendPatternSms({
    mutation: {
      onSuccess: (res) => {
        queryClient.invalidateQueries({ queryKey: getListSmsLogsQueryKey() });
        if (res.ok) {
          toast({ title: "پیامک خدماتی با موفقیت ارسال شد" });
        } else {
          toast({ title: "ارسال ناموفق", description: res.error ?? undefined, variant: "destructive" });
        }
      },
      onError: (err: unknown) => {
        const msg = (err as { data?: { error?: string } } | null)?.data?.error;
        toast({ title: "خطا در ارسال پیامک خدماتی", description: msg, variant: "destructive" });
      },
    },
  });

  function handleSendPattern() {
    if (!/^\d+$/.test(patternBodyId.trim())) {
      toast({ title: "کد پترن باید فقط عدد باشد (مثلاً 465123)", variant: "destructive" });
      return;
    }
    const args = patternArgs.map((a) => a.trim()).filter((a) => a.length > 0);
    if (patternRecipientMode === "patient") {
      if (!patternPatient) {
        toast({ title: "یک مراجع انتخاب کنید", variant: "destructive" });
        return;
      }
      sendPattern.mutate({ data: { bodyId: patternBodyId.trim(), args, patientId: patternPatient.id } });
    } else {
      if (!patternPhone.trim()) {
        toast({ title: "شماره موبایل را وارد کنید", variant: "destructive" });
        return;
      }
      sendPattern.mutate({ data: { bodyId: patternBodyId.trim(), args, phone: patternPhone.trim() } });
    }
  }

  function toggleRecipient(id: number, name: string) {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(id)) next.delete(id);
      else next.set(id, name);
      return next;
    });
  }

  function handleSend() {
    if (!message.trim()) {
      toast({ title: "متن پیام را وارد کنید", variant: "destructive" });
      return;
    }
    if (mode === "manual") {
      if (selected.size === 0) {
        toast({ title: "حداقل یک گیرنده انتخاب کنید", variant: "destructive" });
        return;
      }
      send.mutate({ data: { message, patientIds: Array.from(selected.keys()) } });
    } else if (mode === "members") {
      send.mutate({ data: { message, loyaltyTiers: memberTiers } });
    } else {
      const days = Math.max(0, parseInt(birthdayDays, 10) || 0);
      send.mutate({ data: { message, birthdayDays: days, eventType: "birthday" } });
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Send className="size-5" />
            ارسال پیامک
          </CardTitle>
          <CardDescription>
            می‌توانید از متغیر {"{نام}"} در متن استفاده کنید تا نام هر گیرنده جایگزین شود.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Button
              variant={mode === "manual" ? "default" : "outline"}
              size="sm"
              onClick={() => setMode("manual")}
              data-testid="button-mode-manual"
            >
              <MessageSquare className="size-4" />
              انتخاب مراجعین
            </Button>
            <Button
              variant={mode === "birthday" ? "default" : "outline"}
              size="sm"
              onClick={() => setMode("birthday")}
              data-testid="button-mode-birthday"
            >
              <Cake className="size-4" />
              تبریک تولد
            </Button>
            <Button
              variant={mode === "members" ? "default" : "outline"}
              size="sm"
              onClick={() => setMode("members")}
              data-testid="button-mode-members"
            >
              <Award className="size-4" />
              اعضای باشگاه
            </Button>
            {!(settings as { centralPanel?: boolean } | undefined)?.centralPanel && (
              <Button
                variant={mode === "pattern" ? "default" : "outline"}
                size="sm"
                onClick={() => setMode("pattern")}
                data-testid="button-mode-pattern"
              >
                <Zap className="size-4" />
                پیامک خدماتی
              </Button>
            )}
          </div>

          {mode === "birthday" && (
            <div className="space-y-2">
              <Label htmlFor="birthday-days">ارسال برای بیماران دارای تولد در چند روز آینده؟</Label>
              <Input
                id="birthday-days"
                type="number"
                min={0}
                max={90}
                value={birthdayDays}
                onChange={(e) => setBirthdayDays(e.target.value)}
                className="w-32"
                data-testid="input-birthday-days"
              />
              {templates && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                  onClick={() => setMessage(templates.birthday)}
                >
                  <RotateCcw className="size-3.5" />
                  استفاده از قالب تبریک تولد
                </Button>
              )}
            </div>
          )}

          {mode === "members" && (
            <div className="space-y-2">
              <Label>ارسال به اعضای کدام سطح‌ها؟</Label>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant={memberTiers.length === 0 ? "default" : "outline"} onClick={() => setMemberTiers([])}>
                  همهٔ اعضا
                </Button>
                {LOYALTY_TIER_KEYS.map((t) => (
                  <Button
                    key={t}
                    size="sm"
                    variant={memberTiers.includes(t) ? "default" : "outline"}
                    onClick={() =>
                      setMemberTiers((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]))
                    }
                    data-testid={`button-member-tier-${t}`}
                  >
                    {LOYALTY_TIER_META[t].emoji} {LOYALTY_TIER_META[t].label}
                  </Button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                در متن می‌توانید از {"{نام}"}، {"{اعتبار}"} (موجودی کیف پول هر نفر به تومان) و {"{سطح}"} استفاده کنید؛ مثلاً «{"{نام}"} عزیز، {"{اعتبار}"} تومان اعتبار در کیف پول شما منتظر است».
              </p>
            </div>
          )}

          {mode !== "pattern" && (
            <div className="space-y-2">
              <Label htmlFor="sms-message">متن پیام</Label>
              <Textarea
                id="sms-message"
                rows={5}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="مثلاً: {نام} عزیز، ..."
                data-testid="textarea-sms-message"
              />
              <div className="text-xs text-muted-foreground">{toPersianDigits(message.length)} حرف</div>
            </div>
          )}

          {mode === "pattern" && (
            <div className="space-y-4">
              <SavedPatternsPicker currentBodyId={patternBodyId} onPick={setPatternBodyId} />
              <div className="space-y-2">
                <Label htmlFor="pattern-body-id">کد پترن (bodyId)</Label>
                <Input
                  id="pattern-body-id"
                  dir="ltr"
                  placeholder="مثلاً 465123"
                  value={patternBodyId}
                  onChange={(e) => setPatternBodyId(e.target.value)}
                  data-testid="input-pattern-body-id"
                />
                <p className="text-xs text-muted-foreground">
                  کد پیامک آماده‌شده در پنل ملی‌پیامک (بخش ارسال خدماتی). متن پیام همان متن ثبت‌شده در پنل است.
                </p>
              </div>

              <div className="space-y-2">
                <Label>متغیرهای پترن (به ترتیب {"{0}"}، {"{1}"}، ...)</Label>
                {patternArgs.map((arg, i) => (
                  <div className="flex gap-2" key={i}>
                    <Input
                      placeholder={`متغیر ${toPersianDigits(i)} — مثلاً نام مراجع`}
                      value={arg}
                      onChange={(e) =>
                        setPatternArgs((prev) => prev.map((a, j) => (j === i ? e.target.value : a)))
                      }
                      data-testid={`input-pattern-arg-${i}`}
                    />
                    {patternArgs.length > 1 && (
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => setPatternArgs((prev) => prev.filter((_, j) => j !== i))}
                        data-testid={`button-remove-pattern-arg-${i}`}
                      >
                        <Trash2 className="size-4 text-muted-foreground" />
                      </Button>
                    )}
                  </div>
                ))}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPatternArgs((prev) => [...prev, ""])}
                  data-testid="button-add-pattern-arg"
                >
                  <Plus className="size-4" />
                  افزودن متغیر
                </Button>
                <p className="text-xs text-muted-foreground">
                  اگر پترن شما متغیر ندارد، فیلدها را خالی بگذارید.
                </p>
              </div>

              <div className="space-y-2">
                <Label>گیرنده</Label>
                <div className="flex gap-2">
                  <Button
                    variant={patternRecipientMode === "patient" ? "default" : "outline"}
                    size="sm"
                    onClick={() => setPatternRecipientMode("patient")}
                    data-testid="button-pattern-recipient-patient"
                  >
                    انتخاب مراجع
                  </Button>
                  <Button
                    variant={patternRecipientMode === "phone" ? "default" : "outline"}
                    size="sm"
                    onClick={() => setPatternRecipientMode("phone")}
                    data-testid="button-pattern-recipient-phone"
                  >
                    شماره دلخواه
                  </Button>
                </div>
                {patternRecipientMode === "phone" && (
                  <Input
                    dir="ltr"
                    placeholder="مثلاً 09121234567"
                    value={patternPhone}
                    onChange={(e) => setPatternPhone(e.target.value)}
                    data-testid="input-pattern-phone"
                  />
                )}
                {patternRecipientMode === "patient" && patternPatient && (
                  <Badge
                    variant="secondary"
                    className="cursor-pointer"
                    onClick={() => setPatternPatient(null)}
                    data-testid="badge-pattern-patient"
                  >
                    {patternPatient.name} ✕
                  </Badge>
                )}
              </div>

              <Button
                onClick={handleSendPattern}
                disabled={sendPattern.isPending}
                data-testid="button-send-pattern-sms"
              >
                {sendPattern.isPending ? <Spinner className="size-4" /> : <Zap className="size-4" />}
                ارسال پیامک خدماتی
              </Button>
            </div>
          )}

          {settings?.sendMode === "pattern" && mode !== "pattern" && (
            <div className="rounded-md border bg-muted/40 p-3 text-xs leading-6 text-muted-foreground">
              {mode === "birthday"
                ? "حالت خدماتی (پترن) فعال است: تبریک تولد با پترن تولد ارسال می‌شود و متن بالا فقط برای ثبت در تاریخچه استفاده خواهد شد — متن واقعی همان پترن ثبت‌شده در پنل ملی‌پیامک است."
                : "حالت خدماتی (پترن) فعال است، اما ارسال متن آزاد همیشه با خط عادی (تبلیغاتی) انجام می‌شود و به شماره‌های مسدودشده نمی‌رسد."}
            </div>
          )}

          {mode !== "pattern" && (
            <Button onClick={handleSend} disabled={send.isPending} data-testid="button-send-sms">
              {send.isPending ? <Spinner className="size-4" /> : <Send className="size-4" />}
              {mode === "birthday"
                ? "ارسال تبریک تولد"
                : mode === "members"
                  ? memberTiers.length === 0
                    ? "ارسال به همهٔ اعضای باشگاه"
                    : `ارسال به اعضای ${memberTiers.map((t) => LOYALTY_TIER_META[t].label).join("، ")}`
                  : `ارسال به ${toPersianDigits(selected.size)} نفر`}
            </Button>
          )}
        </CardContent>
      </Card>

      {mode === "pattern" && patternRecipientMode === "patient" && (
        <Card>
          <CardHeader>
            <CardTitle>انتخاب مراجع</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Input
              placeholder="جستجوی نام یا شماره..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              data-testid="input-pattern-patient-search"
            />
            <div className="max-h-80 space-y-1 overflow-y-auto">
              {patients.map((p) => (
                <button
                  type="button"
                  onClick={() => {
                    setPatternPatient({ id: p.id, name: p.name });
                    // نام مراجع به‌عنوان متغیر اول پیشنهاد می‌شود (اگر خالی باشد)
                    setPatternArgs((prev) =>
                      prev.length > 0 && prev[0].trim() === "" ? [p.name, ...prev.slice(1)] : prev,
                    );
                  }}
                  className={`flex w-full items-center justify-between rounded-md border px-3 py-2 text-right text-sm transition-colors ${
                    patternPatient?.id === p.id ? "border-primary bg-primary/10" : "hover:bg-muted"
                  }`}
                  data-testid={`button-pattern-select-patient-${p.id}`}
                  key={p.id}
                >
                  <span>{p.name}</span>
                  <span className="text-muted-foreground" dir="ltr">
                    {toPersianDigits(p.phone)}
                  </span>
                </button>
              ))}
              {patients.length === 0 && (
                <div className="py-6 text-center text-sm text-muted-foreground">موردی یافت نشد</div>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {mode === "manual" && (
        <Card>
          <CardHeader>
            <CardTitle>انتخاب گیرندگان</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Input
              placeholder="جستجوی نام یا شماره..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              data-testid="input-patient-search"
            />
            {selected.size > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {Array.from(selected.entries()).map(([id, name]) => (
                  <Badge
                    variant="secondary"
                    className="cursor-pointer"
                    onClick={() => toggleRecipient(id, name)}
                    key={id}
                  >
                    {name} ✕
                  </Badge>
                ))}
              </div>
            )}
            <div className="max-h-80 space-y-1 overflow-y-auto">
              {patients.map((p) => (
                <button
                  type="button"
                  onClick={() => toggleRecipient(p.id, p.name)}
                  className={`flex w-full items-center justify-between rounded-md border px-3 py-2 text-right text-sm transition-colors ${
                    selected.has(p.id) ? "border-primary bg-primary/10" : "hover:bg-muted"
                  }`}
                  data-testid={`button-select-patient-${p.id}`}
                  key={p.id}
                >
                  <span>{p.name}</span>
                  <span className="text-muted-foreground" dir="ltr">
                    {toPersianDigits(p.phone)}
                  </span>
                </button>
              ))}
              {patients.length === 0 && (
                <div className="py-6 text-center text-sm text-muted-foreground">موردی یافت نشد</div>
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

// ─── Logs tab ────────────────────────────────────────────────────────────────

const EVENT_TYPE_LABELS: Record<string, string> = {
  appointment: "نوبت",
  payment: "پرداخت",
  commission: "پورسانت",
  birthday: "تولد",
  survey: "نظرسنجی",
  manual: "دستی",
  waiting_list: "لیست انتظار",
  recipient_welcome: "ثبت معرف",
  appointment_reminder: "یادآوری نوبت",
  followup_reminder: "یادآوری برگشت",
  loyalty_welcome: "خوش‌آمد باشگاه",
  loyalty_tier_up: "ارتقای سطح",
  loyalty_expiry: "انقضای امتیاز",
  loyalty_referral: "معرفی دوست",
  loyalty_bulk: "گروهی باشگاه",
  campaign: "پیامک هدفمند",
  owner_report: "گزارش مدیر",
};

function LogsTab() {
  const [page, setPage] = useState(1);
  const limit = 30;
  const { data, isLoading } = useListSmsLogs({ page, limit });
  const logsSort = useTableSort(data?.data, {
    recipient: (log) => log.recipientName,
    phone: (log) => log.recipientPhone,
    type: (log) => EVENT_TYPE_LABELS[log.eventType] ?? log.eventType,
    message: (log) => log.message,
    status: (log) => (log.status === "sent" ? "ارسال شد" : "ناموفق"),
    time: (log) => log.createdAt,
  });

  if (isLoading) {
    return (
      <div className="flex justify-center py-12">
        <Spinner className="size-6" />
      </div>
    );
  }

  const logs = data?.data ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <History className="size-5" />
          تاریخچه ارسال
        </CardTitle>
        <CardDescription>{toPersianDigits(total)} پیامک ثبت شده</CardDescription>
      </CardHeader>
      <CardContent>
        {logs.length === 0 ? (
          <div className="py-10 text-center text-muted-foreground">هنوز پیامکی ارسال نشده است</div>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHead {...logsSort.head("recipient")} className="text-right">گیرنده</SortableHead>
                  <SortableHead {...logsSort.head("phone")} className="text-right">شماره</SortableHead>
                  <SortableHead {...logsSort.head("type")} className="text-right">نوع</SortableHead>
                  <SortableHead {...logsSort.head("message")} className="text-right">متن</SortableHead>
                  <SortableHead {...logsSort.head("status")} className="text-right">وضعیت</SortableHead>
                  <SortableHead {...logsSort.head("time")} className="text-right">زمان</SortableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logsSort.sorted.map((log) => (
                  <TableRow data-testid={`row-sms-log-${log.id}`} key={log.id}>
                    <TableCell>{log.recipientName ?? "—"}</TableCell>
                    <TableCell dir="ltr" className="text-right">
                      {toPersianDigits(log.recipientPhone)}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{EVENT_TYPE_LABELS[log.eventType] ?? log.eventType}</Badge>
                    </TableCell>
                    <TableCell className="max-w-[280px]">
                      <span className="line-clamp-2 text-sm">{log.message}</span>
                    </TableCell>
                    <TableCell>
                      {log.status === "sent" ? (
                        <Badge className="bg-green-600 hover:bg-green-600">ارسال شد</Badge>
                      ) : (
                        <Badge variant="destructive" title={log.error ?? undefined}>ناموفق</Badge>
                      )}
                      {log.status !== "sent" && log.error && (
                        <div className="mt-1 text-xs text-muted-foreground">{log.error}</div>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm">
                      {formatShamsiDate(log.createdAt, true)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {totalPages > 1 && (
              <div className="mt-4 flex items-center justify-center gap-3">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  قبلی
                </Button>
                <span className="text-sm text-muted-foreground">
                  صفحه {toPersianDigits(page)} از {toPersianDigits(totalPages)}
                </span>
                <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
                  بعدی
                </Button>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

// ─── Main page ───────────────────────────────────────────────────────────────

export default function Sms() {
  // گزارش مالی به موبایل مدیر (بعد از هر پرداخت و روزانه) فقط برای مدیر
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  return (
    <div className="space-y-6">
      <PageHeader
        icon={<MessageSquare />}
        title="پنل پیامکی"
        description="ارسال خودکار و دستی پیامک از طریق پنل ملی‌پیامک"
      />

      <Tabs defaultValue="settings" dir="rtl">
        <TabsList>
          <TabsTrigger value="settings" data-testid="tab-settings">
            <PlugZap className="size-4" />
            تنظیمات
          </TabsTrigger>
          <TabsTrigger value="templates" data-testid="tab-templates">
            <FileText className="size-4" />
            قالب‌ها
          </TabsTrigger>
          <TabsTrigger value="send" data-testid="tab-send">
            <Send className="size-4" />
            ارسال
          </TabsTrigger>
          <TabsTrigger value="logs" data-testid="tab-logs">
            <History className="size-4" />
            تاریخچه
          </TabsTrigger>
          {isAdmin && (
            <TabsTrigger value="owner-report" data-testid="tab-owner-report">
              <ChartNoAxesCombined className="size-4" />
              گزارش مالی
            </TabsTrigger>
          )}
        </TabsList>
        <TabsContent value="settings" className="mt-6">
          <SettingsTab />
        </TabsContent>
        <TabsContent value="templates" className="mt-6">
          <TemplatesTab />
        </TabsContent>
        <TabsContent value="send" className="mt-6">
          <SendTab />
        </TabsContent>
        <TabsContent value="logs" className="mt-6">
          <LogsTab />
        </TabsContent>
        {isAdmin && (
          <TabsContent value="owner-report" className="mt-6">
            <OwnerReportTab />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
