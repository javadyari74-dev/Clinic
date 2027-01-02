// اجزای مشترک پکیج جلسات: کارت پکیج بیمار (صفحهٔ پکیج‌ها و پروندهٔ بیمار) و پنجرهٔ فروش.
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { CalendarClock, Check, ChevronDown, History, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PatientSearchSelect } from "@/components/patient-search-select";
import { PriceInput } from "@/components/price-input";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { apiErrorMessage } from "@/lib/api-error";
import { formatCurrency, formatShamsiDate, toPersianDigits } from "@/lib/format";
import { jsonInit, recordPackageSession, type PackageDef, type PatientPackage } from "@/lib/packages";
import { cn } from "@/lib/utils";

export const invalidatePackages = (qc: ReturnType<typeof useQueryClient>) => {
  void qc.invalidateQueries({ queryKey: ["patient-packages"] });
  void qc.invalidateQueries({ queryKey: ["packages"] });
};

/** جلسه‌ها به‌صورت خانه‌های کوچک: پر = استفاده‌شده */
function SessionDots({ used, total }: { used: number; total: number }) {
  if (total > 24) {
    return (
      <div className="h-2 w-full overflow-hidden rounded-full bg-muted" title={`${toPersianDigits(used)} از ${toPersianDigits(total)}`}>
        <div className="h-full rounded-full bg-primary" style={{ width: `${(used / total) * 100}%` }} />
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-1" aria-label={`${toPersianDigits(used)} جلسه از ${toPersianDigits(total)} استفاده شده`}>
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={cn("h-2.5 w-5 rounded-full", i < used ? "bg-primary" : "bg-muted ring-1 ring-inset ring-border")} />
      ))}
    </div>
  );
}

export function PatientPackageCard({ pp, showPatient = true }: { pp: PatientPackage; showPatient?: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { hasPermission } = useAuth();
  const [open, setOpen] = useState(false);
  const use = useMutation({
    mutationFn: () => recordPackageSession(pp.id),
    onSuccess: (r) => {
      invalidatePackages(qc);
      toast({ title: "یک جلسه ثبت شد", description: r.remaining > 0 ? `${toPersianDigits(r.remaining)} جلسه مانده` : "همهٔ جلسات این پکیج استفاده شد" });
    },
    onError: (err) => toast({ title: "ثبت نشد", description: apiErrorMessage(err), variant: "destructive" }),
  });
  const undo = useMutation({
    mutationFn: (useId: number) => customFetch(`/api/patient-packages/${pp.id}/uses/${useId}`, { method: "DELETE" }),
    onSuccess: () => { invalidatePackages(qc); toast({ title: "جلسه برگشت خورد" }); },
    onError: (err) => toast({ title: "انجام نشد", description: apiErrorMessage(err), variant: "destructive" }),
  });
  const state = pp.expired ? { label: "منقضی", cls: "bg-zinc-100 text-zinc-600" } : pp.remaining === 0 ? { label: "تمام‌شده", cls: "bg-zinc-100 text-zinc-600" } : { label: "فعال", cls: "bg-emerald-50 text-emerald-700" };
  return (
    <div className="rounded-2xl border bg-card p-3 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          {showPatient && <div className="truncate font-bold">{pp.patientName}</div>}
          <div className={cn("truncate", showPatient ? "text-sm text-muted-foreground" : "font-bold")}>{pp.name}</div>
        </div>
        <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-medium", state.cls)}>{state.label}</span>
      </div>
      <div className="mt-3 space-y-1.5">
        <SessionDots used={pp.used} total={pp.sessions} />
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span><b className="text-foreground">{toPersianDigits(pp.remaining)}</b> از {toPersianDigits(pp.sessions)} جلسه مانده</span>
          {pp.expiresAt && <span className="flex items-center gap-1"><CalendarClock className="h-3.5 w-3.5" /> تا {formatShamsiDate(pp.expiresAt)}</span>}
        </div>
        {pp.debt > 0 && <div className="text-xs font-medium text-amber-700">بدهی: {formatCurrency(pp.debt)}</div>}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <Button size="sm" className="flex-1" disabled={!pp.active || use.isPending} onClick={() => use.mutate()}>
          <Check className="h-4 w-4" /> ثبت یک جلسه
        </Button>
        {pp.uses.length > 0 && (
          <Button size="sm" variant="outline" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <History className="h-4 w-4" /> سابقه <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} />
          </Button>
        )}
      </div>
      {open && (
        <ul className="mt-2 divide-y rounded-xl border text-xs">
          {pp.uses.map((u, i) => (
            <li key={u.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
              <span>جلسهٔ {toPersianDigits(pp.uses.length - i)} — {formatShamsiDate(u.usedAt, true)}{u.note ? ` · ${u.note}` : ""}</span>
              {hasPermission("payments") && (
                <button type="button" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground" title="برگرداندن این جلسه" aria-label="برگرداندن این جلسه" disabled={undo.isPending} onClick={() => undo.mutate(u.id)}>
                  <Undo2 className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const METHODS = [
  { v: "cash", l: "نقد" },
  { v: "card", l: "کارتخوان" },
  { v: "transfer", l: "کارت به کارت" },
];

export function SellPackageDialog({ open, onClose, patientId: fixedPatient }: { open: boolean; onClose: () => void; patientId?: number }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const defs = useQuery({ queryKey: ["packages"], queryFn: () => customFetch<PackageDef[]>("/api/packages"), enabled: open });
  const [patientId, setPatientId] = useState<number | null>(fixedPatient ?? null);
  const [packageId, setPackageId] = useState<string>("");
  const [amount, setAmount] = useState(0);
  const [method, setMethod] = useState("cash");
  useEffect(() => { if (open) { setPatientId(fixedPatient ?? null); setPackageId(""); setAmount(0); setMethod("cash"); } }, [open, fixedPatient]);
  const pkg = defs.data?.find((d) => String(d.id) === packageId);
  const sell = useMutation({
    mutationFn: () => customFetch<PatientPackage>("/api/patient-packages", jsonInit("POST", { patientId, packageId: Number(packageId), amount, method })),
    onSuccess: () => {
      invalidatePackages(qc);
      void qc.invalidateQueries({ queryKey: ["/api/payments"] });
      toast({ title: "پکیج فروخته شد", description: amount > 0 ? `${formatCurrency(amount)} در صندوق ثبت شد` : undefined });
      onClose();
    },
    onError: (err) => toast({ title: "ثبت نشد", description: apiErrorMessage(err), variant: "destructive" }),
  });
  const active = (defs.data ?? []).filter((d) => d.active);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>فروش پکیج</DialogTitle></DialogHeader>
        <div className="space-y-3">
          {!fixedPatient && (
            <div className="space-y-1.5"><Label>بیمار</Label><PatientSearchSelect value={patientId} onChange={(id) => setPatientId(id ?? null)} /></div>
          )}
          <div className="space-y-1.5">
            <Label>پکیج</Label>
            <Select value={packageId} onValueChange={(v) => { setPackageId(v); setAmount(defs.data?.find((d) => String(d.id) === v)?.price ?? 0); }}>
              <SelectTrigger><SelectValue placeholder={active.length ? "انتخاب پکیج" : "اول یک پکیج تعریف کنید"} /></SelectTrigger>
              <SelectContent>
                {active.map((d) => <SelectItem key={d.id} value={String(d.id)}>{d.name} — {formatCurrency(d.price)}</SelectItem>)}
              </SelectContent>
            </Select>
            {pkg && <p className="text-xs text-muted-foreground">{toPersianDigits(pkg.sessions)} جلسه {pkg.serviceName}{pkg.validDays ? ` · اعتبار ${toPersianDigits(pkg.validDays)} روز` : " · بدون انقضا"}</p>}
          </div>
          {pkg && pkg.price > 0 && (
            <>
              <div className="space-y-1.5">
                <Label>مبلغ پرداختی الان</Label>
                <PriceInput value={amount} onChange={setAmount} />
                {amount < pkg.price && <p className="text-xs text-amber-700">باقی‌مانده ({formatCurrency(pkg.price - amount)}) بدهی بیمار می‌شود.</p>}
              </div>
              <div className="space-y-1.5">
                <Label>روش پرداخت</Label>
                <div className="flex flex-wrap gap-2">
                  {METHODS.map((m) => (
                    <button key={m.v} type="button" onClick={() => setMethod(m.v)} className={cn("rounded-full border px-3 py-1 text-sm", method === m.v ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}>{m.l}</button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
        <DialogFooter>
          <Button disabled={!patientId || !pkg || amount > (pkg?.price ?? 0) || sell.isPending} onClick={() => sell.mutate()}>ثبت فروش</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
