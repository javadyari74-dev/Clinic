// مشتریان بالقوه: پیام‌ها و تماس‌های اینستاگرام، تلفن، واتساپ و … تا وقتی بیمار شوند.
import { useMemo, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { customFetch, useListStaff } from "@workspace/api-client-react";
import { CalendarClock, ChevronDown, MessageSquarePlus, Pencil, Phone, Plus, Search, Trash2, UserCheck, UserRoundPlus } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { PersianDatePicker } from "@/components/persian-date-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";
import { formatShamsiDate, toPersianDigits } from "@/lib/format";
import { jsonInit } from "@/lib/packages";
import { dayTitle } from "@/lib/panels";
import { tehranTodayISO } from "@/lib/tehran-date";
import { cn } from "@/lib/utils";

interface Lead {
  id: number; name: string; phone: string | null; source: string; interest: string | null; status: string;
  nextFollowUp: string | null; notes: string | null; history: { at: number; by: string | null; text: string }[];
  patientId: number | null; assigneeId: number | null; assigneeName?: string | null; overdue: boolean; dueToday: boolean; createdAt: number;
}

export const LEAD_STATUS: { key: string; label: string; cls: string }[] = [
  { key: "new", label: "جدید", cls: "bg-sky-50 text-sky-700 ring-sky-200" },
  { key: "contacted", label: "تماس گرفته شد", cls: "bg-violet-50 text-violet-700 ring-violet-200" },
  { key: "consult", label: "مشاوره / نوبت", cls: "bg-amber-50 text-amber-800 ring-amber-200" },
  { key: "won", label: "مراجعه کرد", cls: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  { key: "lost", label: "منصرف شد", cls: "bg-zinc-100 text-zinc-600 ring-zinc-200" },
];
const SOURCES: Record<string, string> = { instagram: "اینستاگرام", phone: "تلفن", whatsapp: "واتساپ", telegram: "تلگرام", referral: "معرفی دوستان", website: "سایت", walk_in: "حضوری", other: "سایر" };
const statusOf = (k: string) => LEAD_STATUS.find((s) => s.key === k) ?? LEAD_STATUS[0];

type Filter = "open" | "follow" | string;
const EMPTY = { name: "", phone: "", source: "instagram", interest: "", nextFollowUp: "", notes: "", assigneeId: "" };

function LeadDialog({ open, onClose, lead }: { open: boolean; onClose: () => void; lead: Lead | null }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const staff = useListStaff();
  const [f, setF] = useState(EMPTY);
  const [loaded, setLoaded] = useState<number | "new" | null>(null);
  const key = open ? (lead?.id ?? "new") : null;
  if (key !== loaded) {
    setLoaded(key);
    setF(lead ? { name: lead.name, phone: lead.phone ?? "", source: lead.source, interest: lead.interest ?? "", nextFollowUp: lead.nextFollowUp ?? "", notes: lead.notes ?? "", assigneeId: lead.assigneeId ? String(lead.assigneeId) : "" } : { ...EMPTY, nextFollowUp: tehranTodayISO() });
  }
  const save = useMutation({
    mutationFn: () => customFetch(lead ? `/api/leads/${lead.id}` : "/api/leads", jsonInit(lead ? "PUT" : "POST", { ...f, nextFollowUp: f.nextFollowUp || null, assigneeId: f.assigneeId ? Number(f.assigneeId) : null })),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["leads"] }); toast({ title: "ذخیره شد" }); onClose(); },
    onError: (err) => toast({ title: "ذخیره نشد", description: apiErrorMessage(err), variant: "destructive" }),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{lead ? "ویرایش" : "مشتری بالقوهٔ جدید"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2 space-y-1.5 sm:col-span-1"><Label>نام</Label><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="نام یا آیدی پیج" /></div>
            <div className="col-span-2 space-y-1.5 sm:col-span-1"><Label>موبایل</Label><Input dir="ltr" inputMode="tel" className="text-left" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="09…" /></div>
          </div>
          <div className="space-y-1.5">
            <Label>از کجا آمده؟</Label>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(SOURCES).map(([k, l]) => (
                <button key={k} type="button" aria-pressed={f.source === k} onClick={() => setF({ ...f, source: k })} className={cn("rounded-full border px-2.5 py-1 text-xs", f.source === k ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}>{l}</button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5"><Label>دنبال چه خدمتی است؟</Label><Input value={f.interest} onChange={(e) => setF({ ...f, interest: e.target.value })} placeholder="مثلاً لیزر موهای زائد" /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label>پیگیری بعدی</Label><PersianDatePicker value={f.nextFollowUp} onChange={(v) => setF({ ...f, nextFollowUp: v })} /></div>
            <div className="space-y-1.5">
              <Label>مسئول پیگیری</Label>
              <Select value={f.assigneeId || "none"} onValueChange={(v) => setF({ ...f, assigneeId: v === "none" ? "" : v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">—</SelectItem>
                  {(staff.data ?? []).filter((s) => s.isActive !== false).map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5"><Label>توضیح</Label><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></div>
        </div>
        <DialogFooter><Button disabled={f.name.trim().length < 2 || save.isPending} onClick={() => save.mutate()}>ذخیره</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function NoteDialog({ lead, onClose }: { lead: Lead | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [text, setText] = useState("");
  const [next, setNext] = useState("");
  const [loaded, setLoaded] = useState<number | null>(null);
  if ((lead?.id ?? null) !== loaded) { setLoaded(lead?.id ?? null); setText(""); setNext(""); }
  const save = useMutation({
    mutationFn: () => customFetch(`/api/leads/${lead!.id}/notes`, jsonInit("POST", { text, nextFollowUp: next || null })),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["leads"] }); toast({ title: "یادداشت ثبت شد" }); onClose(); },
    onError: (err) => toast({ title: "ثبت نشد", description: apiErrorMessage(err), variant: "destructive" }),
  });
  return (
    <Dialog open={!!lead} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>ثبت تماس / پیگیری — {lead?.name}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {["جواب نداد", "قیمت پرسید", "نوبت مشاوره گرفت", "بعداً تماس می‌گیرد"].map((t) => (
              <button key={t} type="button" onClick={() => setText(t)} className="rounded-full border bg-card px-2.5 py-1 text-xs hover:bg-muted">{t}</button>
            ))}
          </div>
          <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="نتیجهٔ تماس یا پیام" />
          <div className="space-y-1.5"><Label>پیگیری بعدی (اختیاری)</Label><PersianDatePicker value={next} onChange={setNext} /></div>
        </div>
        <DialogFooter><Button disabled={!text.trim() || save.isPending} onClick={() => save.mutate()}>ثبت</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LeadCard({ l, onEdit, onNote, onDelete }: { l: Lead; onEdit: () => void; onNote: () => void; onDelete: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const st = statusOf(l.status);
  const move = useMutation({
    mutationFn: (status: string) => customFetch(`/api/leads/${l.id}`, jsonInit("PUT", { status })),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["leads"] }),
    onError: (err) => toast({ title: "انجام نشد", description: apiErrorMessage(err), variant: "destructive" }),
  });
  const convert = useMutation({
    mutationFn: () => customFetch<{ created: boolean; patientId: number }>(`/api/leads/${l.id}/convert`, jsonInit("POST", {})),
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ["leads"] }); toast({ title: r.created ? "پروندهٔ بیمار ساخته شد" : "به پروندهٔ موجود وصل شد" }); },
    onError: (err) => toast({ title: "انجام نشد", description: apiErrorMessage(err), variant: "destructive" }),
  });
  return (
    <div className="rounded-2xl border bg-card p-3 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate font-bold">{l.name}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            <span>{SOURCES[l.source] ?? l.source}</span>
            {l.interest && <span>· {l.interest}</span>}
            {l.assigneeName && <span>· {l.assigneeName}</span>}
          </div>
        </div>
        <Select value={l.status} onValueChange={(v) => move.mutate(v)}>
          <SelectTrigger aria-label="وضعیت" className={cn("h-7 w-auto shrink-0 gap-1 rounded-full border-0 px-2.5 text-xs font-medium ring-1 ring-inset", st.cls)}><SelectValue /></SelectTrigger>
          <SelectContent>{LEAD_STATUS.map((s) => <SelectItem key={s.key} value={s.key}>{s.label}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        {l.phone && <a href={`tel:${l.phone}`} dir="ltr" className="flex items-center gap-1 rounded-full bg-muted px-2 py-1 font-medium hover:bg-muted/70"><Phone className="h-3 w-3" />{toPersianDigits(l.phone)}</a>}
        {l.nextFollowUp && l.status !== "won" && l.status !== "lost" && (
          <span className={cn("flex items-center gap-1 rounded-full px-2 py-1", l.overdue ? "bg-destructive/10 font-medium text-destructive" : l.dueToday ? "bg-amber-50 font-medium text-amber-800" : "bg-muted text-muted-foreground")}>
            <CalendarClock className="h-3 w-3" /> {l.overdue ? "عقب افتاده: " : l.dueToday ? "امروز: " : ""}{dayTitle(l.nextFollowUp)}
          </span>
        )}
        {l.patientId && <Link href={`/patients/${l.patientId}`} className="flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-1 font-medium text-emerald-700"><UserCheck className="h-3 w-3" /> پروندهٔ بیمار</Link>}
      </div>
      {l.notes && <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">{l.notes}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={onNote}><MessageSquarePlus className="h-4 w-4" /> ثبت تماس</Button>
        {!l.patientId && <Button size="sm" variant="outline" disabled={convert.isPending} onClick={() => convert.mutate()}><UserRoundPlus className="h-4 w-4" /> بیمار شد</Button>}
        <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="ویرایش" onClick={onEdit}><Pencil className="h-4 w-4" /></Button>
        <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive" aria-label="حذف" onClick={onDelete}><Trash2 className="h-4 w-4" /></Button>
        {l.history.length > 0 && (
          <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="mr-auto flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            سابقه ({toPersianDigits(l.history.length)}) <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} />
          </button>
        )}
      </div>
      {open && (
        <ol className="mt-2 space-y-1 border-r-2 pr-3 text-xs">
          {l.history.map((h, i) => (
            <li key={i}><span className="text-muted-foreground">{formatShamsiDate(h.at, true)}{h.by ? ` · ${h.by}` : ""}:</span> {h.text}</li>
          ))}
        </ol>
      )}
    </div>
  );
}

export default function LeadsPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const q = useQuery({ queryKey: ["leads"], queryFn: () => customFetch<Lead[]>("/api/leads") });
  const [filter, setFilter] = useState<Filter>("open");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Lead | "new" | null>(null);
  const [noting, setNoting] = useState<Lead | null>(null);
  const [deleting, setDeleting] = useState<Lead | null>(null);
  const del = useMutation({
    mutationFn: (id: number) => customFetch(`/api/leads/${id}`, { method: "DELETE" }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["leads"] }); setDeleting(null); toast({ title: "حذف شد" }); },
  });
  const all = q.data ?? [];
  const isOpen = (l: Lead) => l.status !== "won" && l.status !== "lost";
  const counts = useMemo(() => {
    const c: Record<string, number> = { open: 0, follow: 0 };
    for (const l of all) {
      c[l.status] = (c[l.status] ?? 0) + 1;
      if (isOpen(l)) c.open++;
      if (l.overdue || l.dueToday) c.follow++;
    }
    return c;
  }, [all]);
  const rows = all.filter((l) => {
    if (filter === "open" ? !isOpen(l) : filter === "follow" ? !(l.overdue || l.dueToday) : l.status !== filter) return false;
    const t = search.trim();
    return !t || l.name.includes(t) || (l.phone ?? "").includes(t) || (l.interest ?? "").includes(t);
  });
  const closed = (counts.won ?? 0) + (counts.lost ?? 0);
  const rate = closed ? Math.round(((counts.won ?? 0) / closed) * 100) : null;
  const chips: { key: Filter; label: string }[] = [
    { key: "open", label: "در جریان" },
    { key: "follow", label: "پیگیری امروز" },
    ...LEAD_STATUS.map((s) => ({ key: s.key, label: s.label })),
  ];
  return (
    <div className="space-y-4">
      <PageHeader
        title="مشتریان بالقوه"
        icon={<UserRoundPlus />}
        description="پیام‌های اینستاگرام و تماس‌ها را ثبت و پیگیری کنید تا بیمار شوند"
        actions={<Button onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> ثبت مشتری</Button>}
      />
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        {[
          { label: "در جریان", value: toPersianDigits(counts.open) },
          { label: "پیگیری امروز", value: toPersianDigits(counts.follow) },
          { label: "نرخ تبدیل", value: rate === null ? "—" : `${toPersianDigits(rate)}٪` },
        ].map((t) => (
          <div key={t.label} className="rounded-2xl border bg-card p-3 shadow-sm">
            <div className="text-xs text-muted-foreground">{t.label}</div>
            <div className="mt-1 text-lg font-extrabold">{t.value}</div>
          </div>
        ))}
      </div>
      <div className="relative">
        <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input className="pr-9" placeholder="جست‌وجوی نام، موبایل یا خدمت" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {chips.map((c) => (
          <button key={c.key} type="button" aria-pressed={filter === c.key} onClick={() => setFilter(c.key)}
            className={cn("shrink-0 rounded-full border px-3 py-1.5 text-sm", filter === c.key ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}>
            {c.label} <span className="opacity-70">{toPersianDigits(counts[c.key] ?? 0)}</span>
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <div className="rounded-2xl border border-dashed p-10 text-center text-muted-foreground">
          {q.isLoading ? "در حال بارگذاری…" : all.length === 0 ? "هر کس در دایرکت یا تلفنی قیمت پرسید، اینجا ثبت کنید تا پیگیری‌اش یادتان نرود" : "موردی نیست"}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((l) => <LeadCard key={l.id} l={l} onEdit={() => setEditing(l)} onNote={() => setNoting(l)} onDelete={() => setDeleting(l)} />)}
        </div>
      )}
      <LeadDialog open={editing !== null} lead={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      <NoteDialog lead={noting} onClose={() => setNoting(null)} />
      <ConfirmDeleteDialog open={!!deleting} onCancel={() => setDeleting(null)} title={`حذف «${deleting?.name ?? ""}»؟`} onConfirm={() => deleting && del.mutate(deleting.id)} />
    </div>
  );
}
