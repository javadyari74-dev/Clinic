// رزرو آنلاین نوبت.
// عمومی (بدون ورود): /api/platform/booking/:code — کد ۶ رقمی مطب.
// داخل مطب: /api/online-booking/settings و فهرست رزروهای آنلاین.
import { Router, type IRouter, type Request, type Response } from "express";
import { and, desc, eq, gte, like, sql } from "drizzle-orm";
import { appointmentsTable, db, patientsTable, servicesTable } from "@workspace/db";
import { logActivity } from "../lib/activity";
import { signScoped, verifyScoped } from "../lib/auth";
import { fireAppointmentSms, normalizePhone } from "../lib/sms";
import { bookableDates, bookableServices, freeSlots, getBooking, saveBooking, slotInstant } from "./booking";
import { effectivePlan } from "./plans";
import { requestOtp, verifyOtp } from "./otp";
import { newAppointment } from "./section-routes";
import { getTenant, getTenantByCode, withClinic, type TenantRow } from "./tenants";
import { currentTenantId } from "@workspace/db";
import { publicBaseUrl } from "./forms";

export const publicBookingRouter: IRouter = Router();
export const clinicBookingRouter: IRouter = Router();

const ONLINE_NOTE = "رزرو آنلاین";
const MAX_OPEN_PER_PHONE = 3;
const latin = (v: unknown) => String(v ?? "").replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).trim();

async function openClinic(req: Request, res: Response): Promise<TenantRow | null> {
  const code = latin(req.params.code);
  const tenant = /^\d{4,10}$/.test(code) ? await getTenantByCode(code) : undefined;
  if (!tenant || tenant.status !== "active") return void res.status(404).json({ message: "مطب پیدا نشد" }), null;
  if (!(await effectivePlan(tenant)).features.has("online_booking")) return void res.status(404).json({ message: "رزرو آنلاین این مطب فعال نیست" }), null;
  const enabled = await withClinic(tenant.id, async () => (await getBooking()).enabled);
  if (!enabled) return void res.status(404).json({ message: "رزرو آنلاین این مطب فعال نیست" }), null;
  return tenant;
}

publicBookingRouter.get("/platform/booking/:code", async (req, res) => {
  const tenant = await openClinic(req, res);
  if (!tenant) return;
  const out = await withClinic(tenant.id, async () => {
    const s = await getBooking();
    return { services: await bookableServices(s), dates: bookableDates(s), message: s.message };
  });
  res.json({ clinicName: tenant.name, ...out, services: out.services.map(({ id, name, price, durationMinutes, category }) => ({ id, name, price, durationMinutes, category })) });
});

publicBookingRouter.get("/platform/booking/:code/slots", async (req, res) => {
  const tenant = await openClinic(req, res);
  if (!tenant) return;
  const slots = await withClinic(tenant.id, async () => {
    const s = await getBooking();
    const svc = (await bookableServices(s)).find((x) => x.id === Number(req.query.serviceId));
    return svc ? freeSlots(s, svc, String(req.query.date ?? "")) : null;
  });
  if (!slots) return void res.status(400).json({ message: "خدمت را انتخاب کنید" });
  res.json({ slots });
});

publicBookingRouter.post("/platform/booking/:code/otp", async (req, res) => {
  const tenant = await openClinic(req, res);
  if (!tenant) return;
  const phone = normalizePhone(latin(req.body?.phone));
  if (!phone) return void res.status(400).json({ message: "شمارهٔ موبایل معتبر نیست" });
  const r = await requestOtp(phone, req.ip || "unknown", tenant.name);
  if (!r.ok) return void res.status(r.status).json({ message: r.error, retryAfter: r.retryAfter ?? null });
  res.json({ ok: true, resendIn: r.resendIn });
});

type BookingToken = { tid: number; phone: string };

publicBookingRouter.post("/platform/booking/:code/verify", async (req, res) => {
  const tenant = await openClinic(req, res);
  if (!tenant) return;
  const phone = normalizePhone(latin(req.body?.phone));
  if (!phone) return void res.status(400).json({ message: "شمارهٔ موبایل معتبر نیست" });
  const v = await verifyOtp(phone, latin(req.body?.code));
  if (!v.ok) return void res.status(400).json({ message: v.error });
  const known = await withClinic(tenant.id, () =>
    db.select({ name: patientsTable.name }).from(patientsTable).where(eq(patientsTable.phone, phone)).orderBy(desc(patientsTable.id)).get(),
  );
  res.json({ token: signScoped("booking", { tid: tenant.id, phone }, 30 * 60), name: known?.name ?? "" });
});

/** شمارهٔ پروندهٔ بعدی (بزرگ‌ترین شمارهٔ عددی + ۱) */
async function nextFileNumber(): Promise<string> {
  const row = await db.get<{ n: number | null }>(sql`SELECT MAX(CAST(file_number AS INTEGER)) AS n FROM patients WHERE file_number GLOB '[0-9]*' AND file_number NOT GLOB '*[^0-9]*'`);
  return String(Number(row?.n ?? 0) + 1);
}

async function findOrCreatePatient(phone: string, name: string): Promise<{ id: number; name: string; phone: string; created: boolean }> {
  const found = await db.select({ id: patientsTable.id, name: patientsTable.name, phone: patientsTable.phone }).from(patientsTable)
    .where(eq(patientsTable.phone, phone)).orderBy(desc(patientsTable.id)).get();
  if (found) return { ...found, created: false };
  for (let i = 0; i < 5; i++) {
    try {
      const [row] = await db.insert(patientsTable).values({ fileNumber: await nextFileNumber(), name, phone, notes: "ثبت‌نام از رزرو آنلاین" })
        .returning({ id: patientsTable.id, name: patientsTable.name, phone: patientsTable.phone });
      return { ...row, created: true };
    } catch (err) {
      if (!String((err as Error).message).includes("UNIQUE")) throw err;
    }
  }
  throw new Error("could not allocate a file number");
}

publicBookingRouter.post("/platform/booking/:code", async (req, res) => {
  const tenant = await openClinic(req, res);
  if (!tenant) return;
  const tok = verifyScoped<BookingToken>("booking", String(req.body?.token ?? ""));
  if (!tok || tok.tid !== tenant.id) return void res.status(401).json({ code: "verify", message: "شماره موبایل را دوباره تأیید کنید" });
  const name = String(req.body?.name ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
  const date = latin(req.body?.date);
  const time = latin(req.body?.time);
  if (name.length < 3) return void res.status(400).json({ message: "نام و نام خانوادگی را کامل بنویسید" });
  const result = await withClinic(tenant.id, async () => {
    const s = await getBooking();
    const svc = (await bookableServices(s)).find((x) => x.id === Number(req.body?.serviceId));
    if (!svc) return { status: 400, message: "خدمت را انتخاب کنید" } as const;
    const at = slotInstant(date, time);
    if (at === null || !(await freeSlots(s, svc, date)).includes(time)) return { status: 409, message: "این زمان دیگر آزاد نیست؛ زمان دیگری انتخاب کنید" } as const;
    const open = await db.select({ n: sql<number>`count(*)` }).from(appointmentsTable)
      .innerJoin(patientsTable, eq(patientsTable.id, appointmentsTable.patientId))
      .where(and(eq(patientsTable.phone, tok.phone), gte(appointmentsTable.scheduledAt, Date.now()), eq(appointmentsTable.status, "scheduled"), like(appointmentsTable.notes, `${ONLINE_NOTE}%`)))
      .get();
    if (Number(open?.n ?? 0) >= MAX_OPEN_PER_PHONE) return { status: 429, message: "با این شماره چند نوبت باز دارید؛ برای نوبت بیشتر با مطب تماس بگیرید" } as const;
    const patient = await findOrCreatePatient(tok.phone, name);
    const appt = await newAppointment({ patientId: patient.id, serviceId: svc.id, staffId: null, scheduledAt: at, price: svc.price, notes: `${ONLINE_NOTE}${patient.created ? "" : ` — نام واردشده: ${name}`}`.slice(0, 200) });
    await logActivity("create", "appointment", appt.id, `رزرو آنلاین: "${patient.name}" برای ${svc.name}`);
    fireAppointmentSms({ patientId: patient.id, patientName: patient.name, phone: patient.phone, scheduledAt: at, serviceName: svc.name });
    return { status: 201, appointment: { code: appt.appointmentCode, scheduledAt: at, serviceName: svc.name, patientName: patient.name } } as const;
  });
  if ("message" in result) return void res.status(result.status).json({ message: result.message });
  res.status(201).json(result.appointment);
});

// ── داخل مطب ──
const thisClinic = async () => {
  const tid = currentTenantId();
  return tid === null ? undefined : getTenant(tid);
};

clinicBookingRouter.get("/online-booking/settings", async (req, res) => {
  const tenant = await thisClinic();
  const base = await publicBaseUrl(req, typeof req.query.origin === "string" ? req.query.origin : undefined);
  res.json({ settings: await getBooking(), url: tenant ? `${base}/b/${tenant.code}` : null });
});

clinicBookingRouter.put("/online-booking/settings", async (req, res) => {
  const s = await saveBooking(req.body ?? {});
  res.json({ settings: s });
});

clinicBookingRouter.get("/online-booking/recent", async (_req, res) => {
  const rows = await db
    .select({ id: appointmentsTable.id, scheduledAt: appointmentsTable.scheduledAt, status: appointmentsTable.status, createdAt: appointmentsTable.createdAt, notes: appointmentsTable.notes, patientId: patientsTable.id, patientName: patientsTable.name, phone: patientsTable.phone, serviceName: servicesTable.name })
    .from(appointmentsTable)
    .innerJoin(patientsTable, eq(patientsTable.id, appointmentsTable.patientId))
    .leftJoin(servicesTable, eq(servicesTable.id, appointmentsTable.serviceId))
    .where(like(appointmentsTable.notes, `${ONLINE_NOTE}%`))
    .orderBy(desc(appointmentsTable.createdAt))
    .limit(50)
    .all();
  res.json(rows);
});
