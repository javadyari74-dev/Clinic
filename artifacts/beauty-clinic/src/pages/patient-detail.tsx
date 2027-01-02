import { PageHeader } from "@/components/page-header";
import { UserRound } from "lucide-react";
import { useState } from "react";
import { PersianDatePicker } from "@/components/persian-date-picker";
import { useParams, useLocation, Link } from "wouter";
import {
  useGetPatient, useListPatients, useListPatientAppointments, useListPatientNotes,
  useCreatePatientNote, useDeletePatientNote, getListPatientNotesQueryKey,
  useListServices, useListStaff, useListCommissionRecipients,
  useCreateAppointment, getListAppointmentsQueryKey, getListPatientAppointmentsQueryKey,
  useCreateReminder, getListRemindersQueryKey,
  useUpdatePatient, getGetPatientQueryKey, getListPatientsQueryKey,
  useGetPatientLoyalty, customFetch,
} from "@workspace/api-client-react";
import { PatientFinancialSummary } from "@/components/patient-financial-summary";
import { PatientRemindersCard } from "@/components/patient-reminders-card";
import { PatientSectionsCard } from "@/components/patient-sections-card";
import { PatientPackagesCard } from "@/components/patient-packages-card";
import { LoyaltyTierBadge, loyaltyTierLabel } from "@/components/loyalty-tier-badge";
import { useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { formatCurrency, formatShamsiDate, toPersianDigits } from "@/lib/format";
import { onApiError } from "@/lib/api-error";

// زمان نوبت میلی‌ثانیه است؛ ردیف‌های قدیمیِ ثانیه‌ای هم درست مقایسه می‌شوند
const toMs = (ts: number) => (ts > 1e11 ? ts : ts * 1000);

// قیمت / پرداخت‌شده / ماندهٔ هر نوبت (از پرداخت‌های واقعی)
function ApptMoney({ a }: { a: { price?: number | null; paidTotal?: number | null; remaining?: number | null } }) {
  const paid = a.paidTotal ?? 0;
  if (a.price == null && paid <= 0) return <>—</>;
  return (
    <div className="space-y-0.5">
      {a.price != null && <div>{formatCurrency(a.price)}</div>}
      {paid > 0 && <div className="text-xs text-green-700">پرداخت: {formatCurrency(paid)}</div>}
      {(a.remaining ?? 0) > 0 && <div className="text-xs text-red-600 font-bold">مانده: {formatCurrency(a.remaining)}</div>}
    </div>
  );
}
import { PATIENT_TIERS } from "@/lib/tiers";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  ArrowRight, Plus, Trash2, Phone, FileText, StickyNote,
  CalendarDays, CalendarPlus, Mail, User, AlertCircle, Clock, Bell, Pencil, Award, MessageSquare,
  Check, X, Wallet,
} from "lucide-react";
import { LoyaltyNotifyDialog } from "@/components/loyalty-notify-dialog";
import { useAuth } from "@/hooks/use-auth";
import { TierBadge } from "@/components/tier-badge";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { ErrorNotice } from "@/components/error-notice";
import { SortableHead } from "@/components/sortable-head";
import { useTableSort } from "@/hooks/use-table-sort";
import { txSign, txAmountText } from "@/lib/loyalty-format";
import { useToast } from "@/hooks/use-toast";

const editSchema = z.object({
  name: z.string().min(2, "نام الزامی است"),
  phone: z.string().min(10, "شماره تماس معتبر نیست"),
  fileNumber: z.string().min(1, "شماره پرونده الزامی است"),
  email: z.string().email("ایمیل معتبر نیست").optional().or(z.literal("")),
  birthdate: z.string().optional(),
  gender: z.string().optional(),
  notes: z.string().optional(),
  tier: z.string().optional(),
  referrerType: z.string().optional(),
  referrerId: z.string().optional(),
  referrerRate: z.string().optional(),
});

const statuses: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  scheduled: { label: "رزرو شده", variant: "secondary" },
  confirmed: { label: "تایید شده", variant: "outline" },
  arrived: { label: "حاضر شده", variant: "outline" },
  in_progress: { label: "در حال انجام", variant: "outline" },
  completed: { label: "تکمیل شده", variant: "default" },
  cancelled: { label: "لغو شده", variant: "destructive" },
  no_show: { label: "غیبت", variant: "destructive" },
};

export default function PatientDetail() {
  const params = useParams<{ id: string }>();
  const [, navigate] = useLocation();
  const id = Number(params.id);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [deleteTarget, setDeleteTarget] = useState<{ id: number; label: string } | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [notifyOpen, setNotifyOpen] = useState(false);
  const { hasPermission, user } = useAuth();
  const isAdmin = user?.role === "admin";
  // حذف نوبت از سابقهٔ پرونده (فقط مدیر): همراه با پرداخت‌هایش؛ سرور درآمد، کیف پول و اعتبار سود،
  // کمیسیون و امتیاز را کامل برمی‌گرداند
  const [apptDelete, setApptDelete] = useState<{ id: number; label: string; paid: number } | null>(null);
  const [apptDeleting, setApptDeleting] = useState(false);
  async function deleteApptWithPayments(target: { id: number; paid: number }) {
    setApptDeleting(true);
    try {
      const token = localStorage.getItem("clinic_auth_token");
      const base = import.meta.env.BASE_URL.replace(/\/$/, "");
      const res = await fetch(`${base}/api/appointments/${target.id}?withPayments=1`, {
        method: "DELETE",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null) as { error?: string } | null;
        toast({ title: "حذف نوبت ناموفق بود", description: data?.error ?? `خطای ${res.status}`, variant: "destructive" });
        return;
      }
      // پرداخت، کیف پول، باشگاه و حسابداری همه تغییر کرده‌اند
      await queryClient.invalidateQueries();
      toast({ title: target.paid > 0 ? "نوبت همراه با پرداخت‌هایش حذف شد" : "نوبت حذف شد" });
    } finally {
      setApptDeleting(false);
      setApptDelete(null);
    }
  }
  const [noteText, setNoteText] = useState("");
  // ویرایش درجای یادداشت (PUT /patient-notes/:id)
  const [noteEdit, setNoteEdit] = useState<{ id: number; content: string } | null>(null);
  const [noteSaving, setNoteSaving] = useState(false);
  const [apptOpen, setApptOpen] = useState(false);
  const [apptServiceId, setApptServiceId] = useState("");
  const [apptStaffId, setApptStaffId] = useState("");
  const [apptDate, setApptDate] = useState("");
  const [apptTime, setApptTime] = useState("10:00");
  const [apptNotes, setApptNotes] = useState("");
  const [reminderOpen, setReminderOpen] = useState(false);
  const [reminderTitle, setReminderTitle] = useState("");
  const [reminderDate, setReminderDate] = useState("");

  const { data: patient, isLoading, isError, refetch } = useGetPatient(id);
  const { data: loyalty } = useGetPatientLoyalty(id);
  const { data: appointments } = useListPatientAppointments(id);
  const { data: notes } = useListPatientNotes(id);
  const { data: services } = useListServices();
  const { data: staff } = useListStaff();
  const { data: recipients } = useListCommissionRecipients();
  const { data: allPatients } = useListPatients({ limit: 1000 });

  const editForm = useForm<z.infer<typeof editSchema>>({
    resolver: zodResolver(editSchema),
    defaultValues: { name: "", phone: "", fileNumber: "", email: "", birthdate: "", gender: "", notes: "", tier: "", referrerType: "", referrerId: "", referrerRate: "" },
  });
  const editReferrerType = editForm.watch("referrerType");

  const updatePatient = useUpdatePatient({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetPatientQueryKey(id) });
        queryClient.invalidateQueries({ queryKey: getListPatientsQueryKey() });
        setEditOpen(false);
        toast({ title: "اطلاعات مراجع با موفقیت ویرایش شد" });
      },
      onError: (error) => {
        const msg = (error as any)?.data?.error ?? (error as any)?.data?.message;
        toast({ title: "ویرایش ناموفق بود", description: typeof msg === "string" ? msg : undefined, variant: "destructive" });
      },
    },
  });

  function openEditDialog() {
    if (!patient) return;
    editForm.reset({
      name: patient.name ?? "",
      phone: patient.phone ?? "",
      fileNumber: patient.fileNumber ?? "",
      email: patient.email ?? "",
      birthdate: patient.birthdate ?? "",
      gender: patient.gender ?? "",
      notes: patient.notes ?? "",
      tier: patient.tier ?? "",
      referrerType: patient.referrerType ?? "",
      referrerId: patient.referrerId ? String(patient.referrerId) : "",
      referrerRate: patient.referrerRate ? String(patient.referrerRate) : "",
    });
    setEditOpen(true);
  }

  function onEditSubmit(values: z.infer<typeof editSchema>) {
    const hasReferrer = !!values.referrerType && !!values.referrerId;
    updatePatient.mutate({
      id,
      data: {
        name: values.name,
        phone: values.phone,
        fileNumber: values.fileNumber,
        email: values.email || null,
        birthdate: values.birthdate || null,
        gender: values.gender || null,
        notes: values.notes || null,
        tier: values.tier || null,
        referrerType: hasReferrer ? values.referrerType : null,
        referrerId: hasReferrer ? Number(values.referrerId) : null,
        referrerRate: hasReferrer && values.referrerRate ? Number(values.referrerRate) : null,
      },
    });
  }

  const createNote = useCreatePatientNote({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListPatientNotesQueryKey(id) });
        setNoteText("");
        toast({ title: "یادداشت ثبت شد" });
      },
      onError: onApiError("ثبت یادداشت ناموفق بود"),
    },
  });

  const deleteNote = useDeletePatientNote({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListPatientNotesQueryKey(id) });
        toast({ title: "یادداشت حذف شد" });
      },
      onError: onApiError("حذف یادداشت ناموفق بود"),
    },
  });

  async function saveNoteEdit() {
    if (!noteEdit) return;
    const content = noteEdit.content.trim();
    if (!content) {
      toast({ title: "متن یادداشت خالی است", variant: "destructive" });
      return;
    }
    setNoteSaving(true);
    try {
      await customFetch(`/api/patient-notes/${noteEdit.id}`, {
        method: "PUT",
        body: JSON.stringify({ content }),
        headers: { "content-type": "application/json" },
      });
      await queryClient.invalidateQueries({ queryKey: getListPatientNotesQueryKey(id) });
      setNoteEdit(null);
      toast({ title: "یادداشت ویرایش شد" });
    } catch (err) {
      onApiError("ویرایش یادداشت ناموفق بود")(err);
    } finally {
      setNoteSaving(false);
    }
  }

  const createAppt = useCreateAppointment({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListAppointmentsQueryKey() });
        queryClient.invalidateQueries({ queryKey: getListPatientAppointmentsQueryKey(id) });
        toast({ title: "نوبت با موفقیت ثبت شد" });
        setApptOpen(false);
        setApptServiceId(""); setApptStaffId(""); setApptDate(""); setApptTime("10:00"); setApptNotes("");
      },
      onError: onApiError("ثبت نوبت ناموفق بود"),
    },
  });

  const createReminder = useCreateReminder({
    mutation: {
      onSuccess: () => {
        // پیشوند `/api/reminders` ⇒ کارت یادآوری‌های همین پرونده هم تازه می‌شود
        queryClient.invalidateQueries({ queryKey: getListRemindersQueryKey() });
        toast({ title: "یادآوری ثبت شد" });
        setReminderOpen(false);
      },
      onError: () => {
        toast({ title: "خطا در ثبت یادآوری", variant: "destructive" });
      },
    },
  });

  function openReminderDialog(serviceName?: string | null) {
    const base = patient?.name ? `پیگیری ${patient.name}` : "پیگیری مراجع";
    setReminderTitle(serviceName ? `${base} — ${serviceName}` : base);
    setReminderDate("");
    setReminderOpen(true);
  }

  function submitReminder() {
    if (!reminderTitle.trim() || !reminderDate) {
      toast({ title: "عنوان و تاریخ سررسید الزامی است", variant: "destructive" });
      return;
    }
    const [y, m, d] = reminderDate.split("-").map(Number);
    const dt = new Date(y, m - 1, d, 12, 0);
    createReminder.mutate({
      data: {
        title: reminderTitle.trim(),
        type: "followup",
        patientId: id,
        dueAt: Math.floor(dt.getTime() / 1000),
        status: "pending",
      },
    });
  }

  function submitAppt() {
    if (!apptServiceId || !apptDate) {
      toast({ title: "خدمت و تاریخ الزامی است", variant: "destructive" });
      return;
    }
    const [y, m, d] = apptDate.split("-").map(Number);
    const [h, min] = apptTime.split(":").map(Number);
    const dt = new Date(y, m - 1, d, h, min);
    createAppt.mutate({
      data: {
        patientId: id,
        serviceId: Number(apptServiceId),
        staffId: apptStaffId ? Number(apptStaffId) : undefined,
        // زمان نوبت به میلی‌ثانیه (قرارداد سرور)
        scheduledAt: dt.getTime(),
        status: "scheduled",
        notes: apptNotes || undefined,
      },
    });
  }

  const apptList = appointments?.data ?? [];
  const nowMs = Date.now();
  const upcoming = apptList.filter(a => toMs(a.scheduledAt) > nowMs);
  const past = apptList.filter(a => toMs(a.scheduledAt) <= nowMs);
  const apptSort = useTableSort([...upcoming, ...past], {
    date: (a) => a.scheduledAt,
    service: (a) => a.serviceName,
    staff: (a) => a.staffName,
    price: (a) => a.price ?? ((a.paidTotal ?? 0) > 0 ? a.paidTotal : null),
    status: (a) => statuses[a.status]?.label ?? a.status,
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64 text-muted-foreground">
        <Clock className="h-5 w-5 ml-2 animate-spin" />
        در حال بارگذاری...
      </div>
    );
  }
  if (isError) {
    return (
      <div className="max-w-3xl mx-auto py-8">
        <ErrorNotice onRetry={() => refetch()} />
      </div>
    );
  }
  if (!patient) {
    return (
      <div className="flex items-center justify-center h-64 text-muted-foreground">
        مراجع یافت نشد
      </div>
    );
  }

  // تسویه/دریافت مانده از پرونده → صندوق با همین نوبت (فقط با دسترسی صندوق)
  const canSettle = hasPermission("payments");
  // ویرایش/حذف یادداشت (PUT/DELETE /patient-notes) با دسترسی «مراجعان»
  const canEditNotes = hasPermission("patients");

  return (
    <div className="space-y-5 max-w-3xl mx-auto">
      <ConfirmDeleteDialog
        open={!!deleteTarget}
        title="حذف یادداشت"
        description="آیا از حذف این یادداشت مطمئن هستید؟ این عمل قابل بازگشت نیست."
        onConfirm={() => { deleteNote.mutate({ id: deleteTarget!.id }); setDeleteTarget(null); }}
        onCancel={() => setDeleteTarget(null)}
      />
      {/* Header */}
      <PageHeader
        icon={<UserRound />}
        title={patient.name}
        description="پرونده مراجع"
        actions={<>
          <Button size="sm" className="gap-1" onClick={() => navigate("/patients")}>
            <ArrowRight className="h-4 w-4" />
            بازگشت
          </Button>
          <Button size="sm" className="gap-2" onClick={openEditDialog}>
            <Pencil className="h-4 w-4" />
            ویرایش اطلاعات
          </Button>
          <Button size="sm" className="gap-2" onClick={() => setApptOpen(true)}>
            <CalendarPlus className="h-4 w-4" />
            دریافت نوبت
          </Button>
        </>}
      >
        {patient.tier && <TierBadge tier={patient.tier} showLabel />}
      </PageHeader>

      {/* خلاصهٔ مالی پرونده: کل پرداختی، بدهی (با دریافت بدهی)، کیف پول، آخرین مراجعه */}
      <PatientFinancialSummary
        appointments={apptList}
        walletBalance={patient.accountBalance}
        canSettle={canSettle}
      />

      {/* Edit Patient Dialog */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>ویرایش پرونده مراجع</DialogTitle>
          </DialogHeader>
          <Form {...editForm}>
            <form onSubmit={editForm.handleSubmit(onEditSubmit)} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <FormField control={editForm.control} name="name" render={({ field }) => (
                  <FormItem className="col-span-2">
                    <FormLabel>نام و نام خانوادگی *</FormLabel>
                    <FormControl><Input placeholder="مثلا: زهرا محمدی" {...field} /></FormControl>
                    <FormMessage />
                  </FormItem>
                )} />
                <FormField control={editForm.control} name="phone" render={({ field }) => (
                  <FormItem>
                    <FormLabel>شماره تماس *</FormLabel>
                    <FormControl><Input placeholder="0912..." dir="ltr" {...field} /></FormControl>
                    <FormMessage />
                  </FormItem>
                )} />
                <FormField control={editForm.control} name="fileNumber" render={({ field }) => (
                  <FormItem>
                    <FormLabel>شماره پرونده *</FormLabel>
                    <FormControl><Input placeholder="P-001" dir="ltr" {...field} /></FormControl>
                    <FormMessage />
                  </FormItem>
                )} />
                <FormField control={editForm.control} name="email" render={({ field }) => (
                  <FormItem className="col-span-2">
                    <FormLabel>ایمیل</FormLabel>
                    <FormControl><Input placeholder="email@example.com" dir="ltr" {...field} /></FormControl>
                    <FormMessage />
                  </FormItem>
                )} />
                <FormField control={editForm.control} name="birthdate" render={({ field }) => (
                  <FormItem>
                    <FormLabel>تاریخ تولد</FormLabel>
                    <FormControl>
                      <PersianDatePicker value={field.value} onChange={field.onChange} placeholder="انتخاب تاریخ تولد..." minYear={1330} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )} />
                <FormField control={editForm.control} name="gender" render={({ field }) => (
                  <FormItem>
                    <FormLabel>جنسیت</FormLabel>
                    <FormControl>
                      <select className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background" {...field}>
                        <option value="">انتخاب نکنید</option>
                        <option value="female">خانم</option>
                        <option value="male">آقا</option>
                      </select>
                    </FormControl>
                  </FormItem>
                )} />
                <FormField control={editForm.control} name="notes" render={({ field }) => (
                  <FormItem className="col-span-2">
                    <FormLabel>توضیحات / هشدار پزشکی</FormLabel>
                    <FormControl><Input placeholder="مثلا: حساسیت به پنی‌سیلین" {...field} /></FormControl>
                    <FormMessage />
                  </FormItem>
                )} />
                <FormField control={editForm.control} name="tier" render={({ field }) => (
                  <FormItem className="col-span-2">
                    <FormLabel>سطح‌بندی مراجع</FormLabel>
                    <FormControl>
                      <select className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background" {...field}>
                        <option value="">بدون سطح‌بندی</option>
                        {PATIENT_TIERS.map(t => (
                          <option key={t.key} value={t.key}>{t.emoji} {t.label}</option>
                        ))}
                      </select>
                    </FormControl>
                  </FormItem>
                )} />
                <FormField control={editForm.control} name="referrerType" render={({ field }) => (
                  <FormItem>
                    <FormLabel>نوع معرف</FormLabel>
                    <FormControl>
                      <select
                        className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background"
                        {...field}
                        onChange={(e) => { field.onChange(e); editForm.setValue("referrerId", ""); }}
                      >
                        <option value="">بدون معرف</option>
                        <option value="patient">مراجع</option>
                        <option value="recipient">کمیسیون‌گیرنده</option>
                        <option value="staff">کارمند</option>
                        <option value="laser">لیزر</option>
                      </select>
                    </FormControl>
                  </FormItem>
                )} />
                <FormField control={editForm.control} name="referrerRate" render={({ field }) => (
                  <FormItem>
                    <FormLabel>درصد پورسانت</FormLabel>
                    <FormControl><Input type="number" dir="ltr" min={0} max={100} placeholder="مثلاً ۱۰" disabled={!editReferrerType} {...field} /></FormControl>
                  </FormItem>
                )} />
                {editReferrerType && (
                  <FormField control={editForm.control} name="referrerId" render={({ field }) => (
                    <FormItem className="col-span-2">
                      <FormLabel>انتخاب معرف</FormLabel>
                      <FormControl>
                        <select className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background" {...field}>
                          <option value="">انتخاب معرف...</option>
                          {editReferrerType === "patient" && (allPatients?.data ?? []).filter(p => p.id !== id).map(p => (
                            <option key={p.id} value={p.id}>{p.name} ({p.fileNumber})</option>
                          ))}
                          {editReferrerType === "staff" && (staff ?? []).map(s => (
                            <option key={s.id} value={s.id}>{s.name}</option>
                          ))}
                          {(editReferrerType === "recipient" || editReferrerType === "laser") && (recipients ?? []).map(r => (
                            <option key={r.id} value={r.id}>{r.name}</option>
                          ))}
                        </select>
                      </FormControl>
                    </FormItem>
                  )} />
                )}
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setEditOpen(false)}>انصراف</Button>
                <Button type="submit" disabled={updatePatient.isPending}>
                  {updatePatient.isPending ? "در حال ذخیره..." : "ذخیره تغییرات"}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      {/* Patient Info Card */}
      <Card>
        <CardContent className="pt-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
                <FileText className="h-4 w-4 text-primary" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">شماره پرونده</p>
                <p className="font-mono font-bold">{patient.fileNumber}</p>
              </div>
            </div>
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
                <Phone className="h-4 w-4 text-primary" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">تماس</p>
                <p className="font-mono">{patient.phone}</p>
              </div>
            </div>
            {patient.email && (
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full bg-muted flex items-center justify-center flex-shrink-0">
                  <Mail className="h-4 w-4 text-muted-foreground" />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">ایمیل</p>
                  <p className="text-sm">{patient.email}</p>
                </div>
              </div>
            )}
            {patient.birthdate && (
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full bg-muted flex items-center justify-center flex-shrink-0">
                  <User className="h-4 w-4 text-muted-foreground" />
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">تاریخ تولد</p>
                  <p className="text-sm">{patient.birthdate}</p>
                </div>
              </div>
            )}
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-full bg-muted flex items-center justify-center flex-shrink-0">
                <CalendarDays className="h-4 w-4 text-muted-foreground" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">تاریخ ثبت</p>
                <p className="text-sm">{formatShamsiDate(patient.createdAt)}</p>
              </div>
            </div>
            {patient.gender && (
              <div className="flex items-center gap-2.5">
                <Badge variant="outline" className="h-8 px-3">{patient.gender === "female" ? "خانم" : patient.gender === "male" ? "آقا" : patient.gender}</Badge>
              </div>
            )}
          </div>
          {patient.notes && (
            <div className="mt-4 flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-lg p-3">
              <AlertCircle className="h-4 w-4 text-amber-600 mt-0.5 flex-shrink-0" />
              <p className="text-sm text-amber-800"><strong>هشدار: </strong>{patient.notes}</p>
            </div>
          )}
        </CardContent>
      </Card>

      {patient && (
        <LoyaltyNotifyDialog
          open={notifyOpen}
          onOpenChange={setNotifyOpen}
          target={{ patientId: patient.id, patientName: patient.name }}
        />
      )}

      {/* Loyalty Card */}
      {loyalty?.settings?.enabled && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Award className="h-4 w-4 text-amber-600" />
              باشگاه مشتریان
              {loyalty.member && <LoyaltyTierBadge tier={loyalty.member.tier} />}
              {loyalty.member && hasPermission("loyalty") && (
                <Button variant="outline" size="sm" className="gap-1 mr-auto" onClick={() => setNotifyOpen(true)}>
                  <MessageSquare className="h-3.5 w-3.5" /> ارسال پیام موجودی
                </Button>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {!loyalty.member ? (
              <p className="text-sm text-muted-foreground">هنوز عضو نیست — با اولین پرداخت خودکار عضو می‌شود.</p>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-3 text-sm">
                  <div>
                    <div className="text-muted-foreground text-xs">کیف پول</div>
                    <div className="text-xl font-bold text-amber-700">{formatCurrency(loyalty.walletBalance)}</div>
                    <div className="text-xs text-muted-foreground">
                      اعتبار هدیه‌شده تا امروز: {formatCurrency(loyalty.totalRewards)}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground text-xs">خرید ۱۲ ماه اخیر</div>
                    <div className="font-bold">{formatCurrency(loyalty.member.spend12m)}</div>
                  </div>
                  <div>
                    <div className="text-muted-foreground text-xs">عضویت از</div>
                    <div className="font-bold">{formatShamsiDate(loyalty.member.joinedAt)}</div>
                  </div>
                </div>
                {loyalty.member.nextTier && (
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>تا سطح {loyaltyTierLabel(loyalty.member.nextTier.tier)}</span>
                      <span>{formatCurrency(loyalty.member.nextTier.remaining)} خرید دیگر</span>
                    </div>
                    <div className="h-2 rounded-full bg-muted">
                      <div
                        className="h-2 rounded-full bg-amber-500"
                        style={{ width: `${Math.min(100, Math.round((loyalty.member.spend12m / loyalty.member.nextTier.min) * 100))}%` }}
                      />
                    </div>
                  </div>
                )}
                {loyalty.transactions.length > 0 && (
                  <div className="divide-y rounded-md border text-sm">
                    {loyalty.transactions.slice(0, 5).map((t) => (
                      <div key={t.id} className="flex items-center justify-between gap-3 px-3 py-1.5">
                        <span className="truncate text-muted-foreground">{t.description ?? "—"}</span>
                        <span className={`font-bold shrink-0 whitespace-nowrap ${
                          txSign(t) > 0 ? "text-emerald-600" : "text-rose-600"
                        }`}>
                          {txAmountText(t)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      )}

      {/* Notes Card */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <StickyNote className="h-4 w-4 text-primary" />
            یادداشت‌های پرونده
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex gap-2 mb-4">
            <Button
              size="sm"
              className="h-10 w-10 flex-shrink-0 p-0"
              onClick={() => noteText.trim() && createNote.mutate({ id, data: { content: noteText } })}
              disabled={createNote.isPending || !noteText.trim()}
            >
              <Plus className="h-4 w-4" />
            </Button>
            <Input
              placeholder="یادداشت جدید..."
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && noteText.trim()) {
                  createNote.mutate({ id, data: { content: noteText } });
                }
              }}
            />
          </div>
          <div className="space-y-2 max-h-56 overflow-y-auto">
            {(notes as any[])?.map((n) => noteEdit?.id === n.id ? (
              <div key={n.id} className="flex items-center gap-2 p-2 bg-muted/50 rounded-lg text-sm border border-primary/40">
                <Input
                  autoFocus
                  aria-label="ویرایش یادداشت"
                  value={noteEdit?.content ?? ""}
                  onChange={(e) => setNoteEdit({ id: n.id, content: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") { e.preventDefault(); void saveNoteEdit(); }
                    if (e.key === "Escape") setNoteEdit(null);
                  }}
                />
                <Button size="icon" className="h-8 w-8 shrink-0" title="ذخیره" aria-label="ذخیرهٔ یادداشت" disabled={noteSaving || !noteEdit?.content.trim()} onClick={() => void saveNoteEdit()}>
                  <Check className="h-4 w-4" />
                </Button>
                <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" title="انصراف" aria-label="انصراف از ویرایش" onClick={() => setNoteEdit(null)}>
                  <X className="h-4 w-4" />
                </Button>
              </div>
            ) : (
              <div key={n.id} className="flex items-start justify-between gap-2 p-3 bg-muted/50 rounded-lg text-sm border">
                <div className="flex-1">
                  <p className="whitespace-pre-wrap">{n.content}</p>
                  <p className="text-xs text-muted-foreground mt-1">{formatShamsiDate(n.createdAt, true)}</p>
                </div>
                {canEditNotes && (
                  <div className="flex shrink-0 items-center gap-0.5">
                    <Button variant="ghost" size="sm" className="h-6 w-6 p-0 text-muted-foreground hover:text-primary" title="ویرایش یادداشت" aria-label="ویرایش یادداشت" onClick={() => setNoteEdit({ id: n.id, content: n.content ?? "" })}>
                      <Pencil className="h-3 w-3" />
                    </Button>
                    <Button variant="ghost" size="sm" className="text-destructive h-6 w-6 p-0" title="حذف یادداشت" aria-label="حذف یادداشت" onClick={() => setDeleteTarget({ id: n.id, label: 'این یادداشت' })}>
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                )}
              </div>
            ))}
            {!notes?.length && (
              <p className="text-center text-muted-foreground text-sm py-6">یادداشتی ثبت نشده</p>
            )}
          </div>
        </CardContent>
      </Card>

      {/* یادآوری‌های مراجع */}
      {/* بخش‌های ویژه (نسخهٔ آنلاین) */}
      <PatientPackagesCard patientId={id} />
      <PatientSectionsCard patientId={id} />

      <PatientRemindersCard
        patientId={id}
        canEdit={hasPermission("reminders")}
        onAdd={hasPermission("reminders") || hasPermission("patients") || hasPermission("payments") ? () => openReminderDialog() : undefined}
      />

      {/* Appointments Card */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-base flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-primary" />
              سابقه نوبت‌ها
              {apptList.length > 0 && (
                <Badge variant="secondary" className="text-xs">{toPersianDigits(apptList.length)}</Badge>
              )}
            </CardTitle>
            <Button size="sm" variant="outline" className="gap-1 h-7 text-xs" onClick={() => setApptOpen(true)}>
              <Plus className="h-3 w-3" />
              نوبت جدید
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/30">
                <SortableHead {...apptSort.head("date")}>تاریخ</SortableHead>
                <SortableHead {...apptSort.head("service")}>خدمت</SortableHead>
                <SortableHead {...apptSort.head("staff")}>پزشک</SortableHead>
                <SortableHead {...apptSort.head("price")}>قیمت / پرداخت</SortableHead>
                <SortableHead {...apptSort.head("status")}>وضعیت</SortableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {apptList.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">نوبتی ثبت نشده</TableCell>
                </TableRow>
              )}
              {apptSort.sorted.map((a) => {
                const isUpcoming = toMs(a.scheduledAt) > nowMs;
                return (
                  <TableRow key={a.id} className={isUpcoming ? "bg-blue-50/50" : undefined}>
                    <TableCell className={isUpcoming ? "font-medium text-sm" : "text-sm text-muted-foreground"}>{formatShamsiDate(a.scheduledAt, true)}</TableCell>
                    <TableCell>{a.serviceName}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">{a.staffName || "—"}</TableCell>
                    <TableCell className="text-sm"><ApptMoney a={a} /></TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        <Badge variant={statuses[a.status]?.variant ?? "secondary"} className="text-xs">
                          {statuses[a.status]?.label ?? a.status}
                        </Badge>
                        {canSettle && a.status !== "cancelled" && (!a.hasCheckoutPayment || (a.remaining ?? 0) > 0) && (
                          <Button asChild size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs whitespace-nowrap">
                            <Link href={`/payments?appointmentId=${a.id}`} data-testid={`link-settle-appt-${a.id}`}>
                              <Wallet className="h-3.5 w-3.5" />
                              {(a.remaining ?? 0) > 0 ? "دریافت مانده" : "تسویه"}
                            </Link>
                          </Button>
                        )}
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 text-muted-foreground hover:text-primary"
                          title="ثبت یادآوری"
                          onClick={() => openReminderDialog(a.serviceName)}
                          data-testid={`button-reminder-appt-${a.id}`}
                        >
                          <Bell className="h-3.5 w-3.5" />
                        </Button>
                        {isAdmin && (
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7 text-muted-foreground hover:text-destructive"
                            title="حذف نوبت"
                            aria-label="حذف نوبت"
                            disabled={apptDeleting}
                            onClick={() => setApptDelete({ id: a.id, label: `${a.serviceName ?? "نوبت"} — ${formatShamsiDate(a.scheduledAt)}`, paid: a.paidTotal ?? 0 })}
                            data-testid={`button-delete-appt-${a.id}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <ConfirmDeleteDialog
        open={!!apptDelete}
        title={`حذف نوبت «${apptDelete?.label ?? ""}»`}
        description={apptDelete && apptDelete.paid > 0
          ? `این نوبت ${formatCurrency(apptDelete.paid)} پرداخت دارد. با حذف، پرداخت‌ها هم حذف و از مجموع پرداخت‌ها و درآمد کم می‌شوند و اعتبار سود کیف پول، کمیسیون و امتیازِ آن‌ها کامل برگردانده می‌شود. این کار قابل بازگشت نیست.`
          : "این نوبت حذف می‌شود. این کار قابل بازگشت نیست."}
        onConfirm={() => { if (apptDelete) void deleteApptWithPayments(apptDelete); }}
        onCancel={() => setApptDelete(null)}
      />

      {/* Quick Reminder Dialog */}
      <Dialog open={reminderOpen} onOpenChange={setReminderOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Bell className="h-5 w-5 text-primary" />
              یادآوری پیگیری — {patient.name}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label className="text-sm mb-1.5 block">عنوان *</Label>
              <Input
                value={reminderTitle}
                onChange={(e) => setReminderTitle(e.target.value)}
                data-testid="input-reminder-title"
              />
            </div>
            <div>
              <Label className="text-sm mb-1.5 block">تاریخ سررسید *</Label>
              <PersianDatePicker
                value={reminderDate}
                onChange={setReminderDate}
                placeholder="انتخاب تاریخ سررسید"
              />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setReminderOpen(false)}>انصراف</Button>
            <Button onClick={submitReminder} disabled={createReminder.isPending} data-testid="button-submit-reminder">
              {createReminder.isPending ? "در حال ثبت..." : "ثبت یادآوری"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* New Appointment Dialog */}
      <Dialog open={apptOpen} onOpenChange={setApptOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CalendarPlus className="h-5 w-5 text-primary" />
              دریافت نوبت — {patient.name}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label className="text-sm mb-1.5 block">خدمت *</Label>
              <Select value={apptServiceId} onValueChange={setApptServiceId}>
                <SelectTrigger>
                  <SelectValue placeholder="انتخاب خدمت..." />
                </SelectTrigger>
                <SelectContent>
                  {services?.map(s => (
                    <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-sm mb-1.5 block">پزشک / متخصص</Label>
              <Select value={apptStaffId} onValueChange={setApptStaffId}>
                <SelectTrigger>
                  <SelectValue placeholder="انتخاب..." />
                </SelectTrigger>
                <SelectContent>
                  {staff?.map(s => (
                    <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-sm mb-1.5 block">تاریخ *</Label>
                <PersianDatePicker value={apptDate} onChange={setApptDate} placeholder="انتخاب تاریخ" />
              </div>
              <div>
                <Label className="text-sm mb-1.5 block">ساعت</Label>
                <Input type="time" dir="ltr" value={apptTime} onChange={e => setApptTime(e.target.value)} />
              </div>
            </div>
            <div>
              <Label className="text-sm mb-1.5 block">یادداشت</Label>
              <Input placeholder="توضیحات اضافی..." value={apptNotes} onChange={e => setApptNotes(e.target.value)} />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setApptOpen(false)}>انصراف</Button>
            <Button onClick={submitAppt} disabled={createAppt.isPending}>
              {createAppt.isPending ? "در حال ثبت..." : "ثبت نوبت"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
