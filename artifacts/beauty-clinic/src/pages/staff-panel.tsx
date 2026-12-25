// حضور و غیاب پرسنل (مسئول پرسنل) و حقوق ماهانه (فقط مدیر).
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { ChevronLeft, ChevronRight, Clock3, LogIn, LogOut, Pencil, Settings2, Undo2, Wallet } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { PriceInput } from "@/components/price-input";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";
import { formatCurrency, toPersianDigits } from "@/lib/format";
import { jsonInit } from "@/lib/packages";
import { dayTitle, minutesText, monthLabel, shiftDay, shiftMonth } from "@/lib/panels";
import { tehranTodayISO } from "@/lib/tehran-date";
import { cn } from "@/lib/utils";

interface Att { id: number; staffId: number; date: string; checkIn: string | null; checkOut: string | null; note: string | null }
interface DayStaff { id: number; name: string; role: string | null; attendance: Att | null }
interface Advance { id: number; amount: number; date: string; note: string | null; payrollId: number | null }
interface PayRow {
  staffId: number; name: string; role: string | null;
  settings: { monthlySalary: number; hourlyRate: number; includeCommissions: boolean };
  daysPresent: number; minutes: number; salary: number; hourly: number; commissions: number; commissionsEarned: number;
  advances: number; advanceList: Advance[]; net: number;
  payment: { id: number; amount: number; paidAt: number; details: { salary: number; hourly: number; commissions: number; advances: number } } | null;
}

const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const span = (a: Att | null) => (a?.checkIn && a.checkOut && mins(a.checkOut) > mins(a.checkIn) ? mins(a.checkOut) - mins(a.checkIn) : 0);

function Stepper({ label, onPrev, onNext, nextDisabled }: { label: string; onPrev: () => void; onNext: () => void; nextDisabled?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-2xl border bg-card p-1.5">
      <Button size="icon" variant="ghost" aria-label="قبلی" onClick={onPrev}><ChevronRight className="h-5 w-5" /></Button>
      <div className="font-bold">{label}</div>
      <Button size="icon" variant="ghost" aria-label="بعدی" onClick={onNext} disabled={nextDisabled}><ChevronLeft className="h-5 w-5" /></Button>
    </div>
  );
}

function AttendanceTab() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const today = tehranTodayISO();
  const [date, setDate] = useState(today);
  const [edit, setEdit] = useState<DayStaff | null>(null);
  const [form, setForm] = useState({ checkIn: "", checkOut: "", note: "" });
  const q = useQuery({ queryKey: ["attendance", date], queryFn: () => customFetch<{ date: string; staff: DayStaff[] }>(`/api/attendance?date=${date}`) });
  const done = () => void qc.invalidateQueries({ queryKey: ["attendance"] });
  const clock = useMutation({
    mutationFn: (v: { staffId: number; kind: "in" | "out" }) => customFetch<Att>("/api/attendance/clock", jsonInit("POST", v)),
    onSuccess: (a, v) => { done(); toast({ title: v.kind === "in" ? `ورود ساعت ${toPersianDigits(a.checkIn ?? "")} ثبت شد` : `خروج ساعت ${toPersianDigits(a.checkOut ?? "")} ثبت شد` }); },
    onError: (err) => toast({ title: "ثبت نشد", description: apiErrorMessage(err), variant: "destructive" }),
  });
  const save = useMutation({
    mutationFn: () => customFetch("/api/attendance", jsonInit("PUT", { staffId: edit!.id, date, ...form })),
    onSuccess: () => { done(); setEdit(null); toast({ title: "ذخیره شد" }); },
    onError: (err) => toast({ title: "ذخیره نشد", description: apiErrorMessage(err), variant: "destructive" }),
  });
  const staff = q.data?.staff ?? [];
  const present = staff.filter((s) => s.attendance?.checkIn).length;
  return (
    <div className="space-y-3">
      <Stepper label={`${dayTitle(date)}${date === today ? " (امروز)" : ""}`} onPrev={() => setDate(shiftDay(date, -1))} onNext={() => setDate(shiftDay(date, 1))} nextDisabled={date >= today} />
      <p className="text-sm text-muted-foreground">{toPersianDigits(present)} نفر از {toPersianDigits(staff.length)} نفر حاضر</p>
      {staff.length === 0 && <div className="rounded-2xl border border-dashed p-10 text-center text-muted-foreground">{q.isLoading ? "در حال بارگذاری…" : "اول در بخش کارمندان، پرسنل را تعریف کنید"}</div>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {staff.map((s) => {
          const a = s.attendance;
          const w = span(a);
          return (
            <div key={s.id} className="rounded-2xl border bg-card p-3 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-bold">{s.name}</div>
                  {s.role && <div className="text-xs text-muted-foreground">{s.role}</div>}
                </div>
                <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-medium", a?.checkIn ? (a.checkOut ? "bg-zinc-100 text-zinc-600" : "bg-emerald-50 text-emerald-700") : "bg-amber-50 text-amber-700")}>
                  {a?.checkIn ? (a.checkOut ? "رفته" : "حاضر") : "ثبت نشده"}
                </span>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-center text-sm">
                <div className="rounded-xl bg-muted/50 py-2"><div className="text-[11px] text-muted-foreground">ورود</div><div className="font-bold">{a?.checkIn ? toPersianDigits(a.checkIn) : "—"}</div></div>
                <div className="rounded-xl bg-muted/50 py-2"><div className="text-[11px] text-muted-foreground">خروج</div><div className="font-bold">{a?.checkOut ? toPersianDigits(a.checkOut) : "—"}</div></div>
              </div>
              {w > 0 && <div className="mt-2 flex items-center gap-1 text-xs text-muted-foreground"><Clock3 className="h-3.5 w-3.5" /> {minutesText(w)}</div>}
              {a?.note && <div className="mt-1 text-xs text-muted-foreground">{a.note}</div>}
              <div className="mt-3 flex gap-2">
                {date === today && !a?.checkIn && <Button size="sm" className="flex-1" disabled={clock.isPending} onClick={() => clock.mutate({ staffId: s.id, kind: "in" })}><LogIn className="h-4 w-4" /> ثبت ورود</Button>}
                {date === today && a?.checkIn && !a.checkOut && <Button size="sm" variant="secondary" className="flex-1" disabled={clock.isPending} onClick={() => clock.mutate({ staffId: s.id, kind: "out" })}><LogOut className="h-4 w-4" /> ثبت خروج</Button>}
                <Button size="sm" variant="outline" className={cn(!(date === today && (!a?.checkIn || !a.checkOut)) && "flex-1")} onClick={() => { setEdit(s); setForm({ checkIn: a?.checkIn ?? "", checkOut: a?.checkOut ?? "", note: a?.note ?? "" }); }}>
                  <Pencil className="h-4 w-4" /> اصلاح
                </Button>
              </div>
            </div>
          );
        })}
      </div>
      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>{edit?.name} — {dayTitle(date)}</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label>ورود</Label><Input type="time" dir="ltr" value={form.checkIn} onChange={(e) => setForm({ ...form, checkIn: e.target.value })} /></div>
            <div className="space-y-1.5"><Label>خروج</Label><Input type="time" dir="ltr" value={form.checkOut} onChange={(e) => setForm({ ...form, checkOut: e.target.value })} /></div>
            <div className="col-span-2 space-y-1.5"><Label>یادداشت</Label><Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="مثلاً مرخصی ساعتی" /></div>
          </div>
          <DialogFooter><Button disabled={save.isPending} onClick={() => save.mutate()}>ذخیره</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Line({ label, value, minus, strong }: { label: string; value: number; minus?: boolean; strong?: boolean }) {
  return (
    <div className={cn("flex items-center justify-between gap-2 text-sm", strong && "border-t pt-2 font-extrabold")}>
      <span className={strong ? "" : "text-muted-foreground"}>{label}</span>
      <span className={cn(minus && value > 0 && "text-destructive")}>{minus && value > 0 ? "− " : ""}{formatCurrency(value)}</span>
    </div>
  );
}

function PayrollTab() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [month, setMonth] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["payroll", month], queryFn: () => customFetch<{ month: string; rows: PayRow[] }>(`/api/payroll${month ? `?month=${month}` : ""}`) });
  const cur = month ?? q.data?.month ?? "";
  const [settings, setSettings] = useState<PayRow | null>(null);
  const [sForm, setSForm] = useState({ monthlySalary: 0, hourlyRate: 0, includeCommissions: true });
  const [adv, setAdv] = useState<PayRow | null>(null);
  const [advForm, setAdvForm] = useState({ amount: 0, note: "" });
  const [paying, setPaying] = useState<PayRow | null>(null);
  const done = () => { void qc.invalidateQueries({ queryKey: ["payroll"] }); };
  const err = (title: string) => (e: unknown) => toast({ title, description: apiErrorMessage(e), variant: "destructive" });
  const saveSettings = useMutation({
    mutationFn: () => customFetch(`/api/staff-pay/${settings!.staffId}`, jsonInit("PUT", sForm)),
    onSuccess: () => { done(); setSettings(null); toast({ title: "تنظیم حقوق ذخیره شد" }); },
    onError: err("ذخیره نشد"),
  });
  const addAdvance = useMutation({
    mutationFn: () => customFetch("/api/staff-advances", jsonInit("POST", { staffId: adv!.staffId, amount: advForm.amount, note: advForm.note })),
    onSuccess: () => { done(); setAdv(null); toast({ title: "مساعده ثبت شد و در هزینه‌ها آمد" }); },
    onError: err("ثبت نشد"),
  });
  const delAdvance = useMutation({ mutationFn: (id: number) => customFetch(`/api/staff-advances/${id}`, { method: "DELETE" }), onSuccess: done, onError: err("حذف نشد") });
  const pay = useMutation({
    mutationFn: (r: PayRow) => customFetch("/api/payroll/pay", jsonInit("POST", { staffId: r.staffId, month: cur })),
    onSuccess: () => { done(); setPaying(null); toast({ title: "حقوق پرداخت شد", description: "در هزینه‌های حسابداری ثبت شد" }); },
    onError: err("پرداخت نشد"),
  });
  const undo = useMutation({ mutationFn: (id: number) => customFetch(`/api/payroll/${id}`, { method: "DELETE" }), onSuccess: () => { done(); toast({ title: "پرداخت برگشت خورد" }); }, onError: err("انجام نشد") });
  const rows = q.data?.rows ?? [];
  const total = rows.reduce((a, r) => a + (r.payment ? r.payment.amount : r.net), 0);
  return (
    <div className="space-y-3">
      {cur && <Stepper label={monthLabel(cur)} onPrev={() => setMonth(shiftMonth(cur, -1))} onNext={() => setMonth(shiftMonth(cur, 1))} />}
      <p className="text-sm text-muted-foreground">جمع حقوق این ماه: <b className="text-foreground">{formatCurrency(total)}</b></p>
      {rows.length === 0 && <div className="rounded-2xl border border-dashed p-10 text-center text-muted-foreground">{q.isLoading ? "در حال بارگذاری…" : "کارمندی تعریف نشده است"}</div>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {rows.map((r) => {
          const p = r.payment;
          const shown = p ? p.details : r;
          return (
            <div key={r.staffId} className="flex flex-col rounded-2xl border bg-card p-3 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-bold">{r.name}</div>
                  <div className="text-xs text-muted-foreground">{toPersianDigits(r.daysPresent)} روز حضور{r.minutes ? ` · ${minutesText(r.minutes)}` : ""}</div>
                </div>
                <Button size="icon" variant="ghost" aria-label="تنظیم حقوق" title="تنظیم حقوق" onClick={() => { setSettings(r); setSForm(r.settings); }}><Settings2 className="h-4 w-4" /></Button>
              </div>
              <div className="mt-3 space-y-1.5 rounded-xl bg-muted/40 p-3">
                <Line label="حقوق ثابت" value={shown.salary} />
                {(shown.hourly > 0 || r.settings.hourlyRate > 0) && <Line label="کارکرد ساعتی" value={shown.hourly} />}
                {shown.commissions > 0 && <Line label="کمیسیون" value={shown.commissions} />}
                {shown.advances > 0 && <Line label="مساعده" value={shown.advances} minus />}
                <Line label={p ? "پرداخت شد" : "خالص پرداختی"} value={p ? p.amount : r.net} strong />
              </div>
              {r.advanceList.length > 0 && (
                <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                  {r.advanceList.map((a) => (
                    <li key={a.id} className="flex items-center justify-between gap-2">
                      <span>مساعده {formatCurrency(a.amount)} · {dayTitle(a.date)}{a.note ? ` · ${a.note}` : ""}</span>
                      {!a.payrollId && (
                        <button type="button" className="rounded p-1 hover:bg-muted" aria-label="حذف مساعده" title="حذف مساعده" onClick={() => delAdvance.mutate(a.id)}><Undo2 className="h-3.5 w-3.5" /></button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-auto flex gap-2 pt-3">
                {p ? (
                  <Button size="sm" variant="outline" className="flex-1" disabled={undo.isPending} onClick={() => undo.mutate(p.id)}><Undo2 className="h-4 w-4" /> برگرداندن پرداخت</Button>
                ) : (
                  <>
                    <Button size="sm" variant="outline" onClick={() => { setAdv(r); setAdvForm({ amount: 0, note: "" }); }}>مساعده</Button>
                    <Button size="sm" className="flex-1" disabled={r.net <= 0 && r.salary + r.hourly + r.commissions === 0} onClick={() => setPaying(r)}><Wallet className="h-4 w-4" /> پرداخت حقوق</Button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <Dialog open={!!settings} onOpenChange={(o) => !o && setSettings(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>حقوق {settings?.name}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5"><Label>حقوق ثابت ماهانه</Label><PriceInput value={sForm.monthlySalary} onChange={(v) => setSForm({ ...sForm, monthlySalary: v })} /></div>
            <div className="space-y-1.5"><Label>نرخ هر ساعت کار</Label><PriceInput value={sForm.hourlyRate} onChange={(v) => setSForm({ ...sForm, hourlyRate: v })} /><p className="text-[11px] text-muted-foreground">برای پرسنل ساعتی؛ از ساعت ورود و خروج حضور و غیاب حساب می‌شود.</p></div>
            <label className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-sm">
              <span>کمیسیون‌های تسویه‌نشدهٔ ماه با حقوق پرداخت شود</span>
              <Switch className="shrink-0" checked={sForm.includeCommissions} onCheckedChange={(v) => setSForm({ ...sForm, includeCommissions: v })} />
            </label>
          </div>
          <DialogFooter><Button disabled={saveSettings.isPending} onClick={() => saveSettings.mutate()}>ذخیره</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!adv} onOpenChange={(o) => !o && setAdv(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>مساعده به {adv?.name}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5"><Label>مبلغ</Label><PriceInput value={advForm.amount} onChange={(v) => setAdvForm({ ...advForm, amount: v })} /></div>
            <div className="space-y-1.5"><Label>توضیح</Label><Input value={advForm.note} onChange={(e) => setAdvForm({ ...advForm, note: e.target.value })} /></div>
            <p className="text-[11px] text-muted-foreground">امروز در هزینه‌ها ثبت می‌شود و هنگام پرداخت حقوق همین ماه کم می‌شود.</p>
          </div>
          <DialogFooter><Button disabled={!advForm.amount || addAdvance.isPending} onClick={() => addAdvance.mutate()}>ثبت مساعده</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!paying} onOpenChange={(o) => !o && setPaying(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>پرداخت حقوق {paying?.name}؟</AlertDialogTitle>
            <AlertDialogDescription>
              {formatCurrency(paying?.net ?? 0)} برای {cur && monthLabel(cur)}. در هزینه‌ها ثبت می‌شود{paying?.commissions ? " و کمیسیون‌های این ماه تسویه می‌شوند" : ""}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>انصراف</AlertDialogCancel>
            <AlertDialogAction onClick={() => paying && pay.mutate(paying)}>پرداخت</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default function StaffPanelPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  return (
    <div className="space-y-4">
      <PageHeader title="حضور و غیاب و حقوق" icon={<Clock3 />} description="ورود و خروج روزانهٔ پرسنل، مساعده و پرداخت حقوق ماهانه" />
      {isAdmin ? (
        <Tabs defaultValue="attendance">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="attendance">حضور و غیاب</TabsTrigger>
            <TabsTrigger value="payroll">حقوق ماه</TabsTrigger>
          </TabsList>
          <TabsContent value="attendance"><AttendanceTab /></TabsContent>
          <TabsContent value="payroll"><PayrollTab /></TabsContent>
        </Tabs>
      ) : (
        <AttendanceTab />
      )}
    </div>
  );
}
