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
import { toPersianDigits, formatShamsiDate } from "@/lib/format";
import { RotateCcw, Send, ChartNoAxesCombined } from "lucide-react";

// گزارش مالی روزانهٔ مدیر: هر روز سر ساعت تعیین‌شده درآمد و سود امروز و ماه جاری به
// شمارهٔ مدیر پیامک می‌شود. فقط برای مدیر نمایش داده می‌شود (سرور هم فقط به مدیر اجازه می‌دهد).

const VARS = ["{تاریخ}", "{ماه}", "{درآمد_امروز}", "{سود_امروز}", "{درآمد_ماه}", "{سود_ماه}", "{لیزر}"];

export function OwnerReportTab() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: s, isLoading } = useGetOwnerReportSettings();
  const { data: smsSettings } = useGetSmsSettings();

  const [phone, setPhone] = useState<string | null>(null);
  const [hour, setHour] = useState<string | null>(null);
  const [template, setTemplate] = useState<string | null>(null);
  const [bodyId, setBodyId] = useState<string | null>(null);

  const update = useUpdateOwnerReportSettings({
    mutation: {
      onSuccess: (res) => {
        queryClient.setQueryData(getGetOwnerReportSettingsQueryKey(), res);
        setPhone(null);
        setHour(null);
        setTemplate(null);
        setBodyId(null);
        toast({ title: "تنظیمات گزارش روزانه ذخیره شد" });
      },
      onError: (err) => toastApiError(err, "خطا در ذخیرهٔ تنظیمات گزارش"),
    },
  });

  const sendNow = useSendOwnerReportNow({
    mutation: {
      onSuccess: (res) => {
        queryClient.invalidateQueries({ queryKey: getListSmsLogsQueryKey() });
        if (res.ok) toast({ title: "گزارش همین الان به شمارهٔ شما فرستاده شد" });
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
  if (bodyId !== null && bodyId !== s.bodyId) draft.bodyId = bodyId;
  const dirty = Object.keys(draft).length > 0;
  const patternMode = smsSettings?.sendMode === "pattern";

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ChartNoAxesCombined className="size-5" />
            گزارش مالی روزانه به موبایل شما
          </CardTitle>
          <CardDescription>
            هر روز سر ساعتی که تعیین می‌کنید، درآمد و سود امروز و ماه جاری (همان اعداد صفحهٔ حسابداری) به شمارهٔ شما پیامک می‌شود.
            اگر برنامه آن ساعت باز نباشد، با باز شدن برنامه در همان روز فرستاده می‌شود. این بخش فقط برای مدیر است.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="font-medium">ارسال خودکار روزانه</div>
              <div className="text-sm text-muted-foreground">
                {s.lastSentAt
                  ? `آخرین ارسال: ${formatShamsiDate(s.lastSentAt, true)}`
                  : "هنوز گزارشی خودکار فرستاده نشده است"}
              </div>
            </div>
            <Switch
              checked={s.enabled}
              onCheckedChange={(v) => update.mutate({ data: { ...draft, enabled: v } })}
              disabled={update.isPending}
              data-testid="switch-owner-report"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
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
            <div className="space-y-1.5">
              <Label htmlFor="owner-report-hour">ساعت ارسال (۰ تا ۲۳، وقت تهران)</Label>
              <Input
                id="owner-report-hour"
                dir="ltr"
                inputMode="numeric"
                value={hour ?? String(s.hour)}
                onChange={(e) => setHour(e.target.value.replace(/[^0-9]/g, "").slice(0, 2))}
                data-testid="input-owner-report-hour"
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            پیشنهاد: ساعت پایان کار مطب (مثلاً {toPersianDigits(21)})، تا پرداخت‌های همهٔ روز در گزارش باشد.
          </p>

          {patternMode && (
            <div className="space-y-1.5 rounded-md border bg-muted/40 p-3">
              <Label htmlFor="owner-report-bodyid">کد پترن گزارش (ارسال خدماتی)</Label>
              <Input
                id="owner-report-bodyid"
                dir="ltr"
                inputMode="numeric"
                value={bodyId ?? s.bodyId}
                onChange={(e) => setBodyId(e.target.value.replace(/[^0-9]/g, ""))}
                data-testid="input-owner-report-bodyid"
              />
              <p className="text-xs text-muted-foreground">
                ترتیب متغیرها در پترن: {"{0}"} تاریخ، {"{1}"} درآمد امروز، {"{2}"} سود امروز، {"{3}"} درآمد ماه، {"{4}"} سود ماه
              </p>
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
              ارسال گزارش همین الان
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">متن پیامک</CardTitle>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {VARS.map((v) => (
              <Badge variant="secondary" className="text-xs" key={v}>
                {v}
              </Badge>
            ))}
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {!patternMode && (
            <>
              <Textarea
                value={template ?? s.template}
                onChange={(e) => setTemplate(e.target.value)}
                rows={5}
                data-testid="textarea-owner-report-template"
              />
              <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setTemplate(s.defaultTemplate)}>
                <RotateCcw className="size-3.5" />
                بازگشت به متن پیش‌فرض
              </Button>
            </>
          )}
          <div className="space-y-1.5">
            <div className="text-sm font-medium">پیش‌نمایش با اعداد همین لحظه</div>
            <div className="whitespace-pre-line rounded-md border bg-muted/40 p-3 text-sm leading-7" data-testid="owner-report-preview">
              {s.preview}
            </div>
            {template !== null && template !== s.template && (
              <p className="text-xs text-muted-foreground">پیش‌نمایش پس از ذخیره با متن جدید به‌روز می‌شود.</p>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
