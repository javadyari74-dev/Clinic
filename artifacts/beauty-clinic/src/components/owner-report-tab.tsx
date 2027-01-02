import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetOwnerReportSettings,
  useUpdateOwnerReportSettings,
  useSendOwnerReportNow,
  useGetSmsSettings,
  getGetOwnerReportSettingsQueryKey,
  getListSmsLogsQueryKey,
  type OwnerReportSettingsInput,
} from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/hooks/use-toast";
import { toastApiError } from "@/lib/api-error";
import { cn } from "@/lib/utils";
import { toPersianDigits, formatShamsiDate } from "@/lib/format";
import { RotateCcw, Send, ChartNoAxesCombined } from "lucide-react";

// گزارش مالی به موبایل مدیر: (۱) بعد از هر پرداخت خدمت: مبلغ و سود همان خدمت + درآمد و سود
// امروز و ماه تا همان لحظه؛ (۲) گزارش روزانه سر ساعت تعیین‌شده. فقط برای مدیر نمایش داده
// می‌شود (سرور هم فقط به مدیر اجازه می‌دهد).

const TOTAL_VARS = ["{درآمد_امروز}", "{سود_امروز}", "{درآمد_ماه}", "{سود_ماه}", "{ماه}"];
const MESSAGES = {
  payment: {
    label: "بعد از هر پرداخت",
    vars: ["{خدمت}", "{مراجع}", "{مبلغ}", "{سود_خدمت}", ...TOTAL_VARS],
    pattern: "{0} مبلغ خدمت، {1} سود خدمت، {2} درآمد امروز، {3} سود امروز، {4} درآمد ماه، {5} سود ماه (نام خدمت در پترن نیست)",
  },
  daily: {
    label: "گزارش روزانه",
    vars: ["{تاریخ}", ...TOTAL_VARS, "{لیزر}"],
    pattern: "{0} تاریخ (مثل ۱۴۰۵/۰۹/۱۰)، {1} درآمد امروز، {2} سود امروز، {3} درآمد ماه، {4} سود ماه",
  },
} as const;
type MessageKind = keyof typeof MESSAGES;

export function OwnerReportTab() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: s, isLoading } = useGetOwnerReportSettings();
  const { data: smsSettings } = useGetSmsSettings();

  const [kind, setKind] = useState<MessageKind>("payment");
  const [phone, setPhone] = useState<string | null>(null);
  const [hour, setHour] = useState<string | null>(null);
  const [template, setTemplate] = useState<string | null>(null);
  const [perPaymentTemplate, setPerPaymentTemplate] = useState<string | null>(null);
  const [bodyId, setBodyId] = useState<string | null>(null);
  const [perPaymentBodyId, setPerPaymentBodyId] = useState<string | null>(null);

  const update = useUpdateOwnerReportSettings({
    mutation: {
      onSuccess: (res) => {
        queryClient.setQueryData(getGetOwnerReportSettingsQueryKey(), res);
        setPhone(null);
        setHour(null);
        setTemplate(null);
        setPerPaymentTemplate(null);
        setBodyId(null);
        setPerPaymentBodyId(null);
        toast({ title: "تنظیمات گزارش ذخیره شد" });
      },
      onError: (err) => toastApiError(err, "خطا در ذخیرهٔ تنظیمات گزارش"),
    },
  });

  const sendNow = useSendOwnerReportNow({
    mutation: {
      onSuccess: (res) => {
        queryClient.invalidateQueries({ queryKey: getListSmsLogsQueryKey() });
        if (res.ok) toast({ title: "گزارش روزانه همین الان به شمارهٔ شما فرستاده شد" });
        else toast({ title: "ارسال گزارش ناموفق بود", description: res.error, variant: "destructive" });
      },
      onError: (err) => toastApiError(err, "خطا در ارسال گزارش"),
    },
  });

  if (isLoading || !s) {
    return (
      <div className="flex justify-center py-12">
        <Spinner className="size-6" />
      </div>
    );
  }

  const draft: OwnerReportSettingsInput = {};
  if (phone !== null && phone !== s.phone) draft.phone = phone;
  if (hour !== null && hour !== "" && Number(hour) !== s.hour) draft.hour = Math.min(Math.max(parseInt(hour, 10), 0), 23);
  if (template !== null && template !== s.template) draft.template = template;
  if (perPaymentTemplate !== null && perPaymentTemplate !== s.perPaymentTemplate) draft.perPaymentTemplate = perPaymentTemplate;
  if (bodyId !== null && bodyId !== s.bodyId) draft.bodyId = bodyId;
  if (perPaymentBodyId !== null && perPaymentBodyId !== s.perPaymentBodyId) draft.perPaymentBodyId = perPaymentBodyId;
  const dirty = Object.keys(draft).length > 0;
  const patternMode = smsSettings?.sendMode === "pattern";

  const isPayment = kind === "payment";
  const templateValue = isPayment ? perPaymentTemplate ?? s.perPaymentTemplate : template ?? s.template;
  const templateDirty = isPayment ? draft.perPaymentTemplate !== undefined : draft.template !== undefined;
  const setTemplateValue = isPayment ? setPerPaymentTemplate : setTemplate;
  const defaultTemplate = isPayment ? s.defaultPerPaymentTemplate : s.defaultTemplate;
  const preview = isPayment ? s.perPaymentPreview : s.preview;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader className="pb-4">
          <CardTitle className="flex items-center gap-2">
            <ChartNoAxesCombined className="size-5" />
            گزارش مالی به موبایل شما
          </CardTitle>
          <CardDescription>
            درآمد و سود (همان اعداد صفحهٔ حسابداری) به شمارهٔ شما پیامک می‌شود. این بخش فقط برای مدیر است.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="owner-report-phone">شمارهٔ موبایل شما</Label>
            <Input
              id="owner-report-phone"
              dir="ltr"
              inputMode="tel"
              placeholder="09121234567"
              value={phone ?? s.phone}
              onChange={(e) => setPhone(e.target.value)}
              data-testid="input-owner-report-phone"
            />
          </div>

          <div className="flex items-center justify-between gap-4 rounded-md border p-3">
            <div>
              <div className="font-medium">بعد از هر پرداخت خدمت</div>
              <div className="text-sm text-muted-foreground">
                با ثبت هر پرداخت در صندوق: نام خدمت، مبلغ و سود همان خدمت، و درآمد و سود امروز و این ماه تا همان لحظه
              </div>
            </div>
            <Switch
              checked={s.perPaymentEnabled}
              onCheckedChange={(v) => update.mutate({ data: { ...draft, perPaymentEnabled: v } })}
              disabled={update.isPending}
              data-testid="switch-owner-report-per-payment"
            />
          </div>

          <div className="space-y-3 rounded-md border p-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="font-medium">گزارش روزانه سر ساعت</div>
                <div className="text-sm text-muted-foreground">
                  {s.lastSentAt
                    ? `آخرین ارسال: ${formatShamsiDate(s.lastSentAt, true)}`
                    : "روزی یک‌بار؛ اگر برنامه آن ساعت باز نباشد، با باز شدنش در همان روز"}
                </div>
              </div>
              <Switch
                checked={s.enabled}
                onCheckedChange={(v) => update.mutate({ data: { ...draft, enabled: v } })}
                disabled={update.isPending}
                data-testid="switch-owner-report"
              />
            </div>
            {s.enabled && (
              <div className="flex items-center justify-between gap-4">
                <Label htmlFor="owner-report-hour" className="text-sm font-normal">
                  ساعت ارسال (۰ تا ۲۳، وقت تهران؛ مثلاً {toPersianDigits(21)})
                </Label>
                <Input
                  id="owner-report-hour"
                  dir="ltr"
                  inputMode="numeric"
                  className="w-24 shrink-0"
                  value={hour ?? String(s.hour)}
                  onChange={(e) => setHour(e.target.value.replace(/[^0-9]/g, "").slice(0, 2))}
                  data-testid="input-owner-report-hour"
                />
              </div>
            )}
          </div>

          {patternMode && !(smsSettings as { centralPanel?: boolean } | undefined)?.centralPanel && (
            <div className="grid gap-3 rounded-md border bg-muted/40 p-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="owner-report-payment-bodyid">کد پترن «بعد از هر پرداخت»</Label>
                <Input
                  id="owner-report-payment-bodyid"
                  dir="ltr"
                  inputMode="numeric"
                  value={perPaymentBodyId ?? s.perPaymentBodyId}
                  onChange={(e) => setPerPaymentBodyId(e.target.value.replace(/[^0-9]/g, ""))}
                  data-testid="input-owner-report-payment-bodyid"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="owner-report-bodyid">کد پترن «گزارش روزانه»</Label>
                <Input
                  id="owner-report-bodyid"
                  dir="ltr"
                  inputMode="numeric"
                  value={bodyId ?? s.bodyId}
                  onChange={(e) => setBodyId(e.target.value.replace(/[^0-9]/g, ""))}
                  data-testid="input-owner-report-bodyid"
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <Button onClick={() => update.mutate({ data: draft })} disabled={!dirty || update.isPending} data-testid="button-save-owner-report">
              {update.isPending ? <Spinner className="size-4" /> : null}
              ذخیره
            </Button>
            <Button
              variant="outline"
              onClick={() => sendNow.mutate()}
              disabled={sendNow.isPending || !s.phone || dirty}
              title={dirty ? "ابتدا تغییرات را ذخیره کنید" : undefined}
              data-testid="button-owner-report-send-now"
            >
              {sendNow.isPending ? <Spinner className="size-4" /> : <Send className="size-4" />}
              ارسال گزارش روزانه همین الان
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-3">
            <CardTitle className="text-base">متن پیامک</CardTitle>
            <div className="flex rounded-full bg-muted p-1 text-sm">
              {(Object.keys(MESSAGES) as MessageKind[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setKind(k)}
                  className={cn(
                    "rounded-full px-3 py-1 transition-colors",
                    kind === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                  data-testid={`button-owner-message-${k}`}
                >
                  {MESSAGES[k].label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5 pt-2">
            {MESSAGES[kind].vars.map((v) => (
              <Badge variant="secondary" className="text-xs" key={v}>
                {v}
              </Badge>
            ))}
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {patternMode ? (
            <p className="text-sm text-muted-foreground">
              در حالت خدماتی متن در پنل ملی‌پیامک ساخته می‌شود. ترتیب متغیرهای پترن: {MESSAGES[kind].pattern}
            </p>
          ) : (
            <>
              <Textarea
                value={templateValue}
                onChange={(e) => setTemplateValue(e.target.value)}
                rows={4}
                data-testid="textarea-owner-report-template"
              />
              <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setTemplateValue(defaultTemplate)}>
                <RotateCcw className="size-3.5" />
                بازگشت به متن پیش‌فرض
              </Button>
            </>
          )}
          <div className="space-y-1.5">
            <div className="text-sm font-medium">
              پیش‌نمایش {isPayment ? "(با آخرین پرداخت ثبت‌شده)" : "(با اعداد همین لحظه)"}
            </div>
            <div className="whitespace-pre-line rounded-md border bg-muted/40 p-3 text-sm leading-7" data-testid="owner-report-preview">
              {preview}
            </div>
            {templateDirty && (
              <p className="text-xs text-muted-foreground">پیش‌نمایش پس از ذخیره با متن جدید به‌روز می‌شود.</p>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
