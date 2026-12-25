// پیامک هدفمند: انتخاب گروه بیماران با فیلتر، پیش‌نمایش تعداد و ارسال از سهمیهٔ پیامک مطب.
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { customFetch, useListServices } from "@workspace/api-client-react";
import { Megaphone, Send, Users } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";
import { formatShamsiDate, toPersianDigits } from "@/lib/format";
import { jsonInit } from "@/lib/packages";
import { SHAMSI_MONTHS, latinDigits } from "@/lib/panels";
import { cn } from "@/lib/utils";

interface Filter { inactiveDays?: number | null; neverVisited?: boolean; birthMonth?: number | null; serviceId?: number | null; gender?: "female" | "male" | null; minVisits?: number | null }
interface Campaign { id: number; title: string; text: string; recipients: number; sent: number; failed: number; status: string; createdAt: number; createdBy: string | null }

const thisShamsiMonth = () => Number(new Intl.DateTimeFormat("en-US-u-ca-persian", { month: "numeric", timeZone: "Asia/Tehran" }).format(new Date()));
const PRESETS: { key: string; label: string; title: string; filter: Filter; text: string }[] = [
  { key: "lapsed", label: "۳ ماه است نیامده‌اند", title: "دلتنگ شما هستیم", filter: { inactiveDays: 90 }, text: "{نام} عزیز، مدتی است شما را ندیده‌ایم! برای نوبت جدید با ما تماس بگیرید. {نام مطب}" },
  { key: "birthday", label: "متولدین این ماه", title: "تبریک ماه تولد", filter: { birthMonth: thisShamsiMonth() }, text: "{نام} عزیز، ماه تولدتان مبارک! به همین مناسبت تخفیف ویژه برایتان در نظر گرفته‌ایم. {نام مطب}" },
  { key: "never", label: "پرونده دارند ولی نیامده‌اند", title: "اولین مراجعه", filter: { neverVisited: true }, text: "{نام} عزیز، برای اولین مراجعه منتظر شما هستیم. {نام مطب}" },
  { key: "loyal", label: "مشتریان وفادار (۵+ مراجعه)", title: "قدردانی از مشتریان وفادار", filter: { minVisits: 5 }, text: "{نام} عزیز، از همراهی شما سپاسگزاریم. {نام مطب}" },
  { key: "all", label: "همهٔ بیماران", title: "", filter: {}, text: "" },
];
const STATUS: Record<string, { l: string; cls: string }> = {
  sending: { l: "در حال ارسال", cls: "bg-amber-50 text-amber-800" },
  done: { l: "ارسال شد", cls: "bg-emerald-50 text-emerald-700" },
  stopped: { l: "متوقف شد", cls: "bg-destructive/10 text-destructive" },
};
const num = (s: string) => { const n = Number(latinDigits(s).replace(/\D/g, "")); return n > 0 ? n : null; };
/** پیامک فارسی: ۷۰ نویسه در یک پیامک، ۶۷ در هر بخش پیامک چندبخشی */
const parts = (len: number) => (len <= 70 ? 1 : Math.ceil(len / 67));

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" aria-pressed={on} onClick={onClick} className={cn("rounded-full border px-3 py-1.5 text-sm", on ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}>{children}</button>;
}

export default function CampaignsPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const services = useListServices();
  const [preset, setPreset] = useState("lapsed");
  const [filter, setFilter] = useState<Filter>(PRESETS[0].filter);
  const [title, setTitle] = useState(PRESETS[0].title);
  const [text, setText] = useState(PRESETS[0].text);
  const [confirm, setConfirm] = useState(false);
  const [debounced, setDebounced] = useState(filter);
  useEffect(() => { const t = setTimeout(() => setDebounced(filter), 300); return () => clearTimeout(t); }, [filter]);
  const preview = useQuery({
    queryKey: ["campaign-preview", debounced],
    queryFn: () => customFetch<{ count: number; sample: string[]; max: number }>("/api/campaigns/preview", jsonInit("POST", { filter: debounced })),
  });
  const history = useQuery({
    queryKey: ["campaigns"],
    queryFn: () => customFetch<Campaign[]>("/api/campaigns"),
    refetchInterval: (q) => ((q.state.data ?? []).some((c) => c.status === "sending") ? 2000 : false),
  });
  const send = useMutation({
    mutationFn: () => customFetch<Campaign>("/api/campaigns", jsonInit("POST", { title, text, filter })),
    onSuccess: (c) => { void qc.invalidateQueries({ queryKey: ["campaigns"] }); toast({ title: "ارسال شروع شد", description: `${toPersianDigits(c.recipients)} پیامک در صف` }); },
    onError: (err) => toast({ title: "ارسال نشد", description: apiErrorMessage(err), variant: "destructive" }),
  });
  const pick = (k: string) => {
    const p = PRESETS.find((x) => x.key === k)!;
    setPreset(k);
    setFilter(p.filter);
    if (p.title) setTitle(p.title);
    if (p.text) setText(p.text);
  };
  const set = (patch: Partial<Filter>) => { setPreset(""); setFilter((f) => ({ ...f, ...patch })); };
  const count = preview.data?.count ?? 0;
  const sampleLen = text.replace(/\{نام\}/g, "مریم کاظمی").replace(/\{نام مطب\}/g, "مطب").length;
  const smsEach = parts(sampleLen);

  return (
    <div className="space-y-4">
      <PageHeader title="پیامک هدفمند" icon={<Megaphone />} description="به گروه مشخصی از بیماران پیامک بزنید؛ مثلاً کسانی که ۳ ماه است نیامده‌اند" />

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">۱. گیرندگان</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">{PRESETS.map((p) => <Chip key={p.key} on={preset === p.key} onClick={() => pick(p.key)}>{p.label}</Chip>)}</div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5"><Label className="text-xs">نیامده در … روز اخیر</Label><Input inputMode="numeric" value={filter.inactiveDays ? toPersianDigits(filter.inactiveDays) : ""} onChange={(e) => set({ inactiveDays: num(e.target.value) })} placeholder="مثلاً ۹۰" /></div>
            <div className="space-y-1.5">
              <Label className="text-xs">ماه تولد</Label>
              <Select value={filter.birthMonth ? String(filter.birthMonth) : "any"} onValueChange={(v) => set({ birthMonth: v === "any" ? null : Number(v) })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="any">فرقی نمی‌کند</SelectItem>{SHAMSI_MONTHS.map((m, i) => <SelectItem key={m} value={String(i + 1)}>{m}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">خدمتی که گرفته‌اند</Label>
              <Select value={filter.serviceId ? String(filter.serviceId) : "any"} onValueChange={(v) => set({ serviceId: v === "any" ? null : Number(v) })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="any">فرقی نمی‌کند</SelectItem>{(services.data ?? []).map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">جنسیت</Label>
              <div className="flex gap-1.5">
                {([[null, "همه"], ["female", "خانم"], ["male", "آقا"]] as const).map(([v, l]) => <Chip key={l} on={(filter.gender ?? null) === v} onClick={() => set({ gender: v })}>{l}</Chip>)}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-3 rounded-2xl bg-primary/5 p-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary/10"><Users className="h-5 w-5 text-primary" /></span>
            <div className="min-w-0">
              <div className="font-bold">{preview.isFetching && !preview.data ? "…" : `${toPersianDigits(count)} بیمار`}</div>
              <div className="truncate text-xs text-muted-foreground">{(preview.data?.sample ?? []).join("، ")}{count > (preview.data?.sample.length ?? 0) ? "، …" : ""}</div>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">۲. متن پیامک</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1.5"><Label>عنوان (فقط برای خودتان)</Label><Input value={title} onChange={(e) => setTitle(e.target.value)} /></div>
          <Textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} maxLength={600} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-1.5">
              {["{نام}", "{نام مطب}"].map((v) => <button key={v} type="button" onClick={() => setText((t) => `${t}${t.endsWith(" ") || !t ? "" : " "}${v}`)} className="rounded-full border bg-card px-2.5 py-1 text-xs hover:bg-muted">{v}</button>)}
            </div>
            <span className="text-xs text-muted-foreground">حدود {toPersianDigits(sampleLen)} نویسه · {toPersianDigits(smsEach)} پیامک برای هر نفر</span>
          </div>
          <Button className="w-full sm:w-auto" disabled={!count || title.trim().length < 2 || text.trim().length < 5 || send.isPending} onClick={() => setConfirm(true)}>
            <Send className="h-4 w-4" /> ارسال به {toPersianDigits(count)} نفر
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">ارسال‌های قبلی</CardTitle></CardHeader>
        <CardContent>
          {(history.data ?? []).length === 0 ? <p className="text-sm text-muted-foreground">هنوز پیامک هدفمندی فرستاده نشده است.</p> : (
            <ul className="divide-y">
              {(history.data ?? []).map((c) => {
                const st = STATUS[c.status] ?? STATUS.done;
                return (
                  <li key={c.id} className="space-y-1 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">{c.title}</span>
                      <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs", st.cls)}>{st.l}</span>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {formatShamsiDate(c.createdAt, true)} · {toPersianDigits(c.recipients)} نفر · {toPersianDigits(c.sent)} موفق{c.failed ? ` · ${toPersianDigits(c.failed)} ناموفق` : ""}
                    </div>
                    {c.status === "sending" && (
                      <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary transition-all" style={{ width: `${((c.sent + c.failed) / Math.max(1, c.recipients)) * 100}%` }} /></div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>ارسال به {toPersianDigits(count)} نفر؟</AlertDialogTitle>
            <AlertDialogDescription>حدود {toPersianDigits(count * smsEach)} پیامک از سهمیهٔ پیامک مطب کم می‌شود. پس از شروع، ارسال قابل برگشت نیست.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>انصراف</AlertDialogCancel>
            <AlertDialogAction onClick={() => send.mutate()}>ارسال</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
