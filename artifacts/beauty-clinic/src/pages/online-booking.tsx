// تنظیمات رزرو آنلاین نوبت (مدیر مطب) و رزروهای اخیر.
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { customFetch, useListServices } from "@workspace/api-client-react";
import { CalendarCheck2, Copy, ExternalLink, Save } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";
import { formatShamsiDate, toPersianDigits } from "@/lib/format";
import { jsonInit } from "@/lib/packages";
import { cn } from "@/lib/utils";

interface Settings {
  enabled: boolean; serviceIds: number[]; days: number[]; start: string; end: string; slotMinutes: number;
  capacity: number; daysAhead: number; minNoticeHours: number; message: string; closedDates: string[];
}
interface Recent { id: number; scheduledAt: number; status: string; createdAt: number; patientId: number; patientName: string; phone: string; serviceName: string | null }

// ترتیب هفتهٔ ایرانی؛ شماره = روز هفتهٔ میلادی
const WEEK = [[6, "شنبه"], [0, "یکشنبه"], [1, "دوشنبه"], [2, "سه‌شنبه"], [3, "چهارشنبه"], [4, "پنجشنبه"], [5, "جمعه"]] as const;
const SLOTS = [15, 20, 30, 45, 60, 90];
const digits = (s: string) => s.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/\D/g, "");
const STATUS: Record<string, string> = { scheduled: "رزرو شده", confirmed: "تأیید شده", arrived: "حاضر", completed: "انجام شده", cancelled: "لغو شده", no_show: "غیبت" };

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={cn("rounded-full border px-3 py-1.5 text-sm", on ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}>
      {children}
    </button>
  );
}

export default function OnlineBookingPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const origin = typeof window !== "undefined" && window.location.origin.startsWith("http") ? window.location.origin : "";
  const q = useQuery({
    queryKey: ["online-booking"],
    queryFn: () => customFetch<{ settings: Settings; url: string | null }>(`/api/online-booking/settings${origin ? `?origin=${encodeURIComponent(origin)}` : ""}`),
  });
  const recent = useQuery({ queryKey: ["online-booking", "recent"], queryFn: () => customFetch<Recent[]>("/api/online-booking/recent") });
  const services = useListServices();
  const [s, setS] = useState<Settings | null>(null);
  useEffect(() => { if (q.data && !s) setS(q.data.settings); }, [q.data, s]);
  const save = useMutation({
    mutationFn: (next: Settings) => customFetch<{ settings: Settings }>("/api/online-booking/settings", jsonInit("PUT", next)),
    onSuccess: (r) => { setS(r.settings); void qc.invalidateQueries({ queryKey: ["online-booking"] }); toast({ title: "تنظیمات رزرو ذخیره شد" }); },
    onError: (err) => toast({ title: "ذخیره نشد", description: apiErrorMessage(err), variant: "destructive" }),
  });
  if (!s) return <div className="p-10 text-center text-muted-foreground">در حال بارگذاری…</div>;
  const set = (patch: Partial<Settings>) => setS({ ...s, ...patch });
  const toggle = (list: number[], v: number) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const url = q.data?.url;
  const active = (services.data ?? []).filter((x) => x.isActive !== false);

  return (
    <div className="space-y-4">
      <PageHeader
        title="رزرو آنلاین نوبت"
        icon={<CalendarCheck2 />}
        description="بیماران با یک لینک، خودشان زمان آزاد را انتخاب و با کد پیامکی نوبت می‌گیرند"
        actions={<Button onClick={() => save.mutate(s)} disabled={save.isPending}><Save className="h-4 w-4" /> ذخیره</Button>}
      />

      <Card>
        <CardContent className="space-y-3 pt-6">
          <label className="flex items-center justify-between gap-3">
            <span>
              <span className="block font-bold">رزرو آنلاین روشن باشد</span>
              <span className="text-xs text-muted-foreground">وقتی خاموش است، لینک رزرو پیام «فعال نیست» نشان می‌دهد.</span>
            </span>
            <Switch className="shrink-0" checked={s.enabled} onCheckedChange={(v) => set({ enabled: v })} />
          </label>
          {url && (
            <div className="space-y-2 rounded-2xl border bg-muted/40 p-3">
              <div className="text-xs text-muted-foreground">لینک رزرو مطب (در اینستاگرام، واتساپ یا پیامک بگذارید)</div>
              <div dir="ltr" className="break-all text-left text-sm font-medium">{url}</div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard?.writeText(url); toast({ title: "لینک کپی شد" }); }}><Copy className="h-4 w-4" /> کپی لینک</Button>
                <a href={url} target="_blank" rel="noreferrer"><Button size="sm" variant="outline"><ExternalLink className="h-4 w-4" /> دیدن صفحه</Button></a>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">خدمات قابل رزرو</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {active.length === 0 && <p className="text-sm text-muted-foreground">اول در بخش خدمات، خدمت تعریف کنید.</p>}
            <div className="flex flex-wrap gap-2">
              {active.map((x) => <Chip key={x.id} on={s.serviceIds.includes(x.id)} onClick={() => set({ serviceIds: toggle(s.serviceIds, x.id) })}>{x.name}</Chip>)}
            </div>
            <p className="text-xs text-muted-foreground">مدت هر نوبت از «مدت خدمت» در بخش خدمات خوانده می‌شود؛ اگر خالی باشد، فاصلهٔ نوبت‌ها.</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">روزها و ساعت کاری</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {WEEK.map(([d, l]) => <Chip key={d} on={s.days.includes(d)} onClick={() => set({ days: toggle(s.days, d) })}>{l}</Chip>)}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5"><Label>از ساعت</Label><Input type="time" dir="ltr" value={s.start} onChange={(e) => set({ start: e.target.value })} /></div>
              <div className="space-y-1.5"><Label>تا ساعت</Label><Input type="time" dir="ltr" value={s.end} onChange={(e) => set({ end: e.target.value })} /></div>
            </div>
            <div className="space-y-1.5">
              <Label>فاصلهٔ زمان‌ها</Label>
              <div className="flex flex-wrap gap-2">{SLOTS.map((m) => <Chip key={m} on={s.slotMinutes === m} onClick={() => set({ slotMinutes: m })}>{toPersianDigits(m)} دقیقه</Chip>)}</div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">قوانین</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5"><Label className="text-xs">نوبت هم‌زمان</Label><Input inputMode="numeric" value={toPersianDigits(s.capacity)} onChange={(e) => set({ capacity: Number(digits(e.target.value)) || 1 })} /></div>
            <div className="space-y-1.5"><Label className="text-xs">تا چند روز آینده</Label><Input inputMode="numeric" value={toPersianDigits(s.daysAhead)} onChange={(e) => set({ daysAhead: Number(digits(e.target.value)) || 1 })} /></div>
            <div className="space-y-1.5"><Label className="text-xs">حداقل فاصله (ساعت)</Label><Input inputMode="numeric" value={toPersianDigits(s.minNoticeHours)} onChange={(e) => set({ minNoticeHours: Number(digits(e.target.value)) || 0 })} /></div>
            <p className="col-span-3 text-xs text-muted-foreground">«نوبت هم‌زمان» یعنی چند بیمار در یک ساعت (مثلاً تعداد اتاق یا پرسنل). نوبت‌های ثبت‌شده در مطب هم زمان را پر می‌کنند.</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">پیام بالای صفحه</CardTitle></CardHeader>
          <CardContent>
            <Textarea rows={3} maxLength={300} value={s.message} onChange={(e) => set({ message: e.target.value })} placeholder="مثلاً: لطفاً ۱۰ دقیقه زودتر تشریف بیاورید." />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">رزروهای آنلاین اخیر</CardTitle></CardHeader>
        <CardContent>
          {(recent.data ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">هنوز رزرو آنلاینی ثبت نشده است.</p>
          ) : (
            <ul className="divide-y">
              {(recent.data ?? []).map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span className="min-w-0">
                    <Link href={`/patients/${r.patientId}`} className="font-medium hover:underline">{r.patientName}</Link>
                    <span className="text-muted-foreground"> · {r.serviceName}</span>
                  </span>
                  <span className="flex items-center gap-2 text-xs text-muted-foreground">
                    {formatShamsiDate(r.scheduledAt, true)}
                    <span className={cn("rounded-full px-2 py-0.5", r.status === "cancelled" ? "bg-zinc-100" : "bg-primary/10 text-primary")}>{STATUS[r.status] ?? r.status}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
