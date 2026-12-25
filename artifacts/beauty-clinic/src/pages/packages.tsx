// پکیج جلسات پیش‌پرداخت: پکیج‌های فروخته‌شده (با ثبت جلسه) و تعریف پکیج‌ها.
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { customFetch, useListServices } from "@workspace/api-client-react";
import { Package, Pencil, Plus, Search, ShoppingBag } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PriceInput } from "@/components/price-input";
import { PatientPackageCard, SellPackageDialog, invalidatePackages } from "@/components/package-ui";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";
import { formatCurrency, toPersianDigits } from "@/lib/format";
import { jsonInit, type PackageDef, type PatientPackage } from "@/lib/packages";
import { cn } from "@/lib/utils";

const digits = (s: string) => s.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/\D/g, "");

function PackageDialog({ open, onClose, editing }: { open: boolean; onClose: () => void; editing: PackageDef | null }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const services = useListServices();
  const [name, setName] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [sessions, setSessions] = useState("6");
  const [price, setPrice] = useState(0);
  const [validDays, setValidDays] = useState("");
  const [active, setActive] = useState(true);
  const [loadedFor, setLoadedFor] = useState<number | "new" | null>(null);
  const key = open ? (editing?.id ?? "new") : null;
  if (key !== loadedFor) {
    setLoadedFor(key);
    setName(editing?.name ?? "");
    setServiceId(editing ? String(editing.serviceId) : "");
    setSessions(editing ? String(editing.sessions) : "6");
    setPrice(editing?.price ?? 0);
    setValidDays(editing?.validDays ? String(editing.validDays) : "");
    setActive(editing?.active ?? true);
  }
  const svc = (services.data ?? []).find((s) => String(s.id) === serviceId);
  const n = Number(digits(sessions)) || 0;
  const save = useMutation({
    mutationFn: () =>
      customFetch(editing ? `/api/packages/${editing.id}` : "/api/packages", jsonInit(editing ? "PUT" : "POST", {
        name: name.trim(), serviceId: Number(serviceId), sessions: n, price, validDays: digits(validDays) ? Number(digits(validDays)) : null, active,
      })),
    onSuccess: () => { invalidatePackages(qc); toast({ title: "پکیج ذخیره شد" }); onClose(); },
    onError: (err) => toast({ title: "ذخیره نشد", description: apiErrorMessage(err), variant: "destructive" }),
  });
  const full = svc && n ? svc.price * n : 0;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{editing ? "ویرایش پکیج" : "پکیج جدید"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>خدمت</Label>
            <Select value={serviceId} onValueChange={(v) => { setServiceId(v); if (!name.trim()) { const s = services.data?.find((x) => String(x.id) === v); if (s) setName(`${toPersianDigits(n || 6)} جلسه ${s.name}`); } }}>
              <SelectTrigger><SelectValue placeholder="انتخاب خدمت" /></SelectTrigger>
              <SelectContent>{(services.data ?? []).filter((s) => s.isActive !== false).map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5"><Label>نام پکیج</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="مثلاً ۶ جلسه لیزر صورت" /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label>تعداد جلسات</Label><Input inputMode="numeric" value={toPersianDigits(sessions)} onChange={(e) => setSessions(digits(e.target.value))} /></div>
            <div className="space-y-1.5"><Label>اعتبار (روز)</Label><Input inputMode="numeric" value={toPersianDigits(validDays)} onChange={(e) => setValidDays(digits(e.target.value))} placeholder="بدون انقضا" /></div>
          </div>
          <div className="space-y-1.5">
            <Label>قیمت کل پکیج</Label>
            <PriceInput value={price} onChange={setPrice} />
            {full > 0 && price > 0 && price < full && (
              <p className="text-xs text-emerald-700">{toPersianDigits(Math.round((1 - price / full) * 100))}٪ ارزان‌تر از {toPersianDigits(n)} جلسهٔ تکی ({formatCurrency(full)})</p>
            )}
          </div>
          {editing && <label className="flex items-center justify-between rounded-xl border px-3 py-2 text-sm">قابل فروش <Switch checked={active} onCheckedChange={setActive} /></label>}
        </div>
        <DialogFooter><Button disabled={!serviceId || name.trim().length < 2 || !n || save.isPending} onClick={() => save.mutate()}>ذخیره</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function PackagesPage() {
  const { hasPermission } = useAuth();
  const canSell = hasPermission("payments");
  const [tab, setTab] = useState("sold");
  const [filter, setFilter] = useState<"active" | "all">("active");
  const [q, setQ] = useState("");
  const [selling, setSelling] = useState(false);
  const [editing, setEditing] = useState<PackageDef | "new" | null>(null);
  const sold = useQuery({ queryKey: ["patient-packages", "all"], queryFn: () => customFetch<PatientPackage[]>("/api/patient-packages") });
  const defs = useQuery({ queryKey: ["packages"], queryFn: () => customFetch<PackageDef[]>("/api/packages") });
  const rows = useMemo(() => {
    const term = q.trim();
    return (sold.data ?? []).filter((p) => (filter === "all" || p.active) && (!term || p.patientName.includes(term) || p.name.includes(term)));
  }, [sold.data, filter, q]);
  const activeCount = (sold.data ?? []).filter((p) => p.active).length;
  const sessionsLeft = (sold.data ?? []).filter((p) => p.active).reduce((a, p) => a + p.remaining, 0);
  const debt = (sold.data ?? []).reduce((a, p) => a + p.debt, 0);

  return (
    <div className="space-y-4">
      <PageHeader
        title="پکیج جلسات"
        icon={<Package />}
        description="فروش چند جلسه با یک پرداخت و کم کردن هر جلسه هنگام مراجعه"
        actions={canSell ? (
          <>
            <Button variant="outline" onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> پکیج جدید</Button>
            <Button onClick={() => setSelling(true)}><ShoppingBag className="h-4 w-4" /> فروش پکیج</Button>
          </>
        ) : undefined}
      />

      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        {[
          { label: "پکیج فعال", value: toPersianDigits(activeCount) },
          { label: "جلسهٔ پیش‌فروش‌شده", value: toPersianDigits(sessionsLeft) },
          { label: "بدهی (تومان)", value: toPersianDigits(debt.toLocaleString("en-US")) },
        ].map((t) => (
          <div key={t.label} className="rounded-2xl border bg-card p-3 shadow-sm">
            <div className="text-xs text-muted-foreground">{t.label}</div>
            <div className="mt-1 truncate text-lg font-extrabold">{t.value}</div>
          </div>
        ))}
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="sold">پکیج‌های بیماران</TabsTrigger>
          <TabsTrigger value="defs">تعریف پکیج‌ها</TabsTrigger>
        </TabsList>
        <TabsContent value="sold" className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input className="pr-9" placeholder="جست‌وجوی نام بیمار یا پکیج" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <div className="flex gap-2">
              {(["active", "all"] as const).map((f) => (
                <button key={f} type="button" onClick={() => setFilter(f)} className={cn("rounded-full border px-3 py-1.5 text-sm", filter === f ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}>
                  {f === "active" ? "فعال" : "همه"}
                </button>
              ))}
            </div>
          </div>
          {rows.length === 0 ? (
            <div className="rounded-2xl border border-dashed p-10 text-center text-muted-foreground">
              {sold.isLoading ? "در حال بارگذاری…" : (sold.data ?? []).length === 0 ? "هنوز پکیجی فروخته نشده است" : "موردی پیدا نشد"}
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{rows.map((p) => <PatientPackageCard key={p.id} pp={p} />)}</div>
          )}
        </TabsContent>
        <TabsContent value="defs" className="space-y-3">
          {(defs.data ?? []).length === 0 ? (
            <div className="rounded-2xl border border-dashed p-10 text-center text-muted-foreground">
              {defs.isLoading ? "در حال بارگذاری…" : "هنوز پکیجی تعریف نشده؛ مثلاً «۶ جلسه لیزر صورت» با قیمت یکجا"}
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {(defs.data ?? []).map((d) => (
                <div key={d.id} className={cn("rounded-2xl border bg-card p-3 shadow-sm", !d.active && "opacity-60")}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate font-bold">{d.name}</div>
                      <div className="text-sm text-muted-foreground">{toPersianDigits(d.sessions)} جلسه {d.serviceName}</div>
                    </div>
                    {canSell && (
                      <Button size="icon" variant="ghost" aria-label="ویرایش" onClick={() => setEditing(d)}><Pencil className="h-4 w-4" /></Button>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="font-extrabold">{formatCurrency(d.price)}</span>
                    <span className="text-xs text-muted-foreground">
                      {d.validDays ? `اعتبار ${toPersianDigits(d.validDays)} روز` : "بدون انقضا"} · {toPersianDigits(d.sold)} فروش{d.active ? "" : " · غیرفعال"}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      <SellPackageDialog open={selling} onClose={() => setSelling(false)} />
      <PackageDialog open={editing !== null} editing={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
    </div>
  );
}
