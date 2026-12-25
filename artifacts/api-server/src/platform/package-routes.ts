// پکیج جلسات پیش‌پرداخت: تعریف پکیج (مثلاً ۶ جلسه لیزر)، فروش به بیمار با ثبت در صندوق،
// و کم کردن هر جلسه هنگام مراجعه.
import { Router, type IRouter } from "express";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  db, packageUsesTable, packagesTable, patientPackagesTable, patientsTable, servicesTable, appointmentsTable,
} from "@workspace/db";
import { logActivity } from "../lib/activity";
import { hiddenService } from "../lib/hidden-service";
import { recordPayment, sendPaymentError } from "../routes/payments";
import { newAppointment } from "./section-routes";

const router: IRouter = Router();
const PACKAGE_SALE = "فروش پکیج";
const num = (v: unknown) => Math.round(Number(String(v ?? "").replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[,٬\s]/g, "")));
const METHODS = new Set(["cash", "card", "transfer", "insurance"]);

function check(body: Record<string, unknown>) {
  const name = String(body.name ?? "").trim().slice(0, 80);
  const serviceId = num(body.serviceId);
  const sessions = num(body.sessions);
  const price = num(body.price);
  const validDays = body.validDays === null || body.validDays === "" || body.validDays === undefined ? null : num(body.validDays);
  if (name.length < 2) throw new Error("نام پکیج را بنویسید");
  if (!(serviceId > 0)) throw new Error("خدمت را انتخاب کنید");
  if (!(sessions >= 1 && sessions <= 100)) throw new Error("تعداد جلسات بین ۱ و ۱۰۰ باشد");
  if (!(price >= 0)) throw new Error("قیمت درست نیست");
  if (validDays !== null && !(validDays >= 1 && validDays <= 3650)) throw new Error("مدت اعتبار درست نیست");
  return { name, serviceId, sessions, price, validDays, active: body.active === undefined ? true : Boolean(body.active) };
}

router.get("/packages", async (_req, res) => {
  const rows = await db
    .select({ p: packagesTable, serviceName: servicesTable.name })
    .from(packagesTable)
    .leftJoin(servicesTable, eq(servicesTable.id, packagesTable.serviceId))
    .orderBy(desc(packagesTable.active), packagesTable.name)
    .all();
  const sold = await db.select({ packageId: patientPackagesTable.packageId }).from(patientPackagesTable).all();
  const count = new Map<number, number>();
  for (const s of sold) if (s.packageId) count.set(s.packageId, (count.get(s.packageId) ?? 0) + 1);
  res.json(rows.map((r) => ({ ...r.p, serviceName: r.serviceName, sold: count.get(r.p.id) ?? 0 })));
});

router.post("/packages", async (req, res) => {
  try {
    const v = check(req.body ?? {});
    const svc = await db.select({ id: servicesTable.id }).from(servicesTable).where(eq(servicesTable.id, v.serviceId)).get();
    if (!svc) throw new Error("خدمت پیدا نشد");
    const [row] = await db.insert(packagesTable).values(v).returning();
    res.status(201).json(row);
  } catch (err) {
    res.status(400).json({ message: (err as Error).message });
  }
});

router.put("/packages/:id", async (req, res) => {
  try {
    const v = check(req.body ?? {});
    const [row] = await db.update(packagesTable).set(v).where(eq(packagesTable.id, Number(req.params.id))).returning();
    if (!row) return void res.status(404).json({ message: "پیدا نشد" });
    res.json(row);
  } catch (err) {
    res.status(400).json({ message: (err as Error).message });
  }
});

// ── پکیج‌های بیماران ──
type PP = typeof patientPackagesTable.$inferSelect;
function present(pp: PP, extra: { patientName?: string; serviceName?: string | null; uses?: (typeof packageUsesTable.$inferSelect)[] }) {
  const now = Math.floor(Date.now() / 1000);
  const expired = pp.expiresAt !== null && pp.expiresAt < now;
  return { ...pp, ...extra, remaining: Math.max(0, pp.sessions - pp.used), debt: Math.max(0, pp.price - pp.paid), expired, active: !expired && pp.used < pp.sessions };
}

router.get("/patient-packages", async (req, res) => {
  const patientId = Number(req.query.patientId);
  const onlyActive = req.query.active === "1";
  const conds = Number.isFinite(patientId) && patientId > 0 ? [eq(patientPackagesTable.patientId, patientId)] : [];
  const rows = await db
    .select({ pp: patientPackagesTable, patientName: patientsTable.name, serviceName: servicesTable.name })
    .from(patientPackagesTable)
    .leftJoin(patientsTable, eq(patientsTable.id, patientPackagesTable.patientId))
    .leftJoin(servicesTable, eq(servicesTable.id, patientPackagesTable.serviceId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(patientPackagesTable.purchasedAt))
    .limit(500)
    .all();
  const ids = rows.map((r) => r.pp.id);
  const uses = ids.length ? await db.select().from(packageUsesTable).where(inArray(packageUsesTable.patientPackageId, ids)).orderBy(desc(packageUsesTable.usedAt)).all() : [];
  const out = rows.map((r) => present(r.pp, { patientName: r.patientName ?? "", serviceName: r.serviceName, uses: uses.filter((u) => u.patientPackageId === r.pp.id) }));
  res.json(onlyActive ? out.filter((x) => x.active) : out);
});

// فروش پکیج: {patientId, packageId, amount, method}؛ پرداخت در صندوق (باقی‌مانده = بدهی)
router.post("/patient-packages", async (req, res) => {
  const patientId = num(req.body?.patientId);
  const pkg = await db.select().from(packagesTable).where(eq(packagesTable.id, num(req.body?.packageId))).get();
  const patient = patientId > 0 ? await db.select({ id: patientsTable.id, name: patientsTable.name }).from(patientsTable).where(eq(patientsTable.id, patientId)).get() : undefined;
  if (!patient) return void res.status(400).json({ message: "بیمار را انتخاب کنید" });
  if (!pkg || !pkg.active) return void res.status(400).json({ message: "پکیج را انتخاب کنید" });
  const amount = req.body?.amount === undefined ? pkg.price : num(req.body.amount);
  const method = METHODS.has(String(req.body?.method)) ? String(req.body.method) : "cash";
  if (!(amount >= 0) || amount > pkg.price) return void res.status(400).json({ message: "مبلغ پرداخت درست نیست" });
  const svc = await db.select({ name: servicesTable.name }).from(servicesTable).where(eq(servicesTable.id, pkg.serviceId)).get();
  const sale = await hiddenService(PACKAGE_SALE, "فروش", "برای فروش پکیج جلسات");
  const now = Math.floor(Date.now() / 1000);
  const label = `${PACKAGE_SALE}: ${pkg.name}${svc && !pkg.name.includes(svc.name) ? ` — ${svc.name}` : ""}`.slice(0, 200);
  const appt = await newAppointment({ patientId, serviceId: sale.id, staffId: null, scheduledAt: Date.now(), price: pkg.price, notes: label });
  let paymentId: number | null = null;
  let paid = 0;
  try {
    if (pkg.price > 0) {
      const payment = await recordPayment(
        { appointmentId: appt.id, originalAmount: pkg.price, amount, method, patientName: patient.name, serviceName: label, notes: label },
        now,
      );
      paymentId = payment.id;
      paid = payment.amount;
    } else {
      await db.update(appointmentsTable).set({ status: "completed" }).where(eq(appointmentsTable.id, appt.id));
    }
  } catch (err) {
    await db.delete(appointmentsTable).where(eq(appointmentsTable.id, appt.id));
    if (sendPaymentError(err, res)) return;
    throw err;
  }
  const [row] = await db
    .insert(patientPackagesTable)
    .values({
      patientId, packageId: pkg.id, name: pkg.name, serviceId: pkg.serviceId, sessions: pkg.sessions, price: pkg.price, paid,
      appointmentId: appt.id, paymentId, purchasedAt: now, expiresAt: pkg.validDays ? now + pkg.validDays * 86400 : null,
      notes: req.body?.notes ? String(req.body.notes).slice(0, 300) : null, createdBy: req.jwtUser?.username ?? null,
    })
    .returning();
  await logActivity("create", "patient_package", row.id, `پکیج «${pkg.name}» به "${patient.name}" فروخته شد`);
  res.status(201).json(present(row, { patientName: patient.name, serviceName: svc?.name ?? null, uses: [] }));
});

// استفاده از یک جلسه: {note?, appointmentId?}
router.post("/patient-packages/:id/use", async (req, res) => {
  const pp = await db.select().from(patientPackagesTable).where(eq(patientPackagesTable.id, Number(req.params.id))).get();
  if (!pp) return void res.status(404).json({ message: "پیدا نشد" });
  const now = Math.floor(Date.now() / 1000);
  if (pp.expiresAt !== null && pp.expiresAt < now) return void res.status(400).json({ message: "اعتبار این پکیج تمام شده است" });
  const appointmentId = req.body?.appointmentId ? num(req.body.appointmentId) : null;
  // کم کردن اتمی: دو درخواست هم‌زمان بیش از تعداد جلسات کم نمی‌کنند
  const done = await db.$client.execute({ sql: "UPDATE patient_packages SET used = used + 1 WHERE id = ? AND used < sessions", args: [pp.id] });
  if (done.rowsAffected !== 1) return void res.status(400).json({ message: "همهٔ جلسات این پکیج استفاده شده است" });
  const [use] = await db
    .insert(packageUsesTable)
    .values({ patientPackageId: pp.id, appointmentId, usedAt: now, note: req.body?.note ? String(req.body.note).slice(0, 200) : null, createdBy: req.jwtUser?.username ?? null })
    .returning();
  await logActivity("update", "patient_package", pp.id, `یک جلسه از پکیج «${pp.name}» استفاده شد (${pp.used + 1} از ${pp.sessions})`);
  res.status(201).json({ use, used: pp.used + 1, remaining: pp.sessions - pp.used - 1 });
});

// برگرداندن یک جلسهٔ ثبت‌شده (اشتباهی)
router.delete("/patient-packages/:id/uses/:useId", async (req, res) => {
  const use = await db.select().from(packageUsesTable)
    .where(and(eq(packageUsesTable.id, Number(req.params.useId)), eq(packageUsesTable.patientPackageId, Number(req.params.id)))).get();
  if (!use) return void res.status(404).json({ message: "پیدا نشد" });
  await db.delete(packageUsesTable).where(eq(packageUsesTable.id, use.id));
  await db.$client.execute({ sql: "UPDATE patient_packages SET used = MAX(0, used - 1) WHERE id = ?", args: [use.patientPackageId] });
  res.status(204).end();
});

export default router;
