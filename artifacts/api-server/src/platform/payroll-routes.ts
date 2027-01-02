// حضور و غیاب پرسنل و حقوق ماهانه (نسخهٔ آنلاین).
// حقوق = حقوق ثابت + ساعت کار × نرخ ساعتی + کمیسیون‌های تسویه‌نشدهٔ ماه − مساعده‌ها.
// هزینهٔ حسابداری: مساعده هنگام پرداخت هزینه می‌شود و پرداخت حقوق فقط «ثابت + ساعتی − مساعده»؛
// کمیسیون‌ها از قبل (هنگام ثبت) در سود و زیان آمده‌اند و دوباره هزینه نمی‌شوند.
import { Router, type IRouter } from "express";
import { and, asc, desc, eq, gte, inArray, lt, lte } from "drizzle-orm";
import {
  commissionsTable, db, expensesTable, payrollPaymentsTable, staffAdvancesTable, staffAttendanceTable, staffPayTable, staffTable,
} from "@workspace/db";
import { logActivity } from "../lib/activity";
import { currentShamsiMonth, shamsiMonthLabel, shamsiMonthRange, tehranTodayAndTime } from "../lib/shamsi-month";

const router: IRouter = Router();
const SALARY = "حقوق و دستمزد";
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const num = (v: unknown) => Math.round(Number(String(v ?? "").replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[,٬\s]/g, "")));
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const worked = (a: { checkIn: string | null; checkOut: string | null }) =>
  a.checkIn && a.checkOut && mins(a.checkOut) > mins(a.checkIn) ? mins(a.checkOut) - mins(a.checkIn) : 0;

// ── حضور و غیاب ──
router.get("/attendance", async (req, res) => {
  const date = DATE.test(String(req.query.date)) ? String(req.query.date) : tehranTodayAndTime().date;
  const staff = await db.select({ id: staffTable.id, name: staffTable.name, role: staffTable.role }).from(staffTable).where(eq(staffTable.isActive, true)).orderBy(asc(staffTable.name)).all();
  const rows = await db.select().from(staffAttendanceTable).where(eq(staffAttendanceTable.date, date)).all();
  res.json({ date, staff: staff.map((s) => ({ ...s, attendance: rows.find((r) => r.staffId === s.id) ?? null })) });
});

// ورود/خروج با ساعت همین الان: {staffId, kind: "in" | "out"}
router.post("/attendance/clock", async (req, res) => {
  const staffId = num(req.body?.staffId);
  const kind = req.body?.kind === "out" ? "out" : "in";
  const s = await db.select({ id: staffTable.id }).from(staffTable).where(eq(staffTable.id, staffId)).get();
  if (!s) return void res.status(400).json({ message: "کارمند پیدا نشد" });
  const { date, time } = tehranTodayAndTime();
  const row = await db.select().from(staffAttendanceTable).where(and(eq(staffAttendanceTable.staffId, staffId), eq(staffAttendanceTable.date, date))).get();
  if (kind === "in") {
    if (row?.checkIn) return void res.status(400).json({ message: "ورود امروز قبلاً ثبت شده است" });
    if (row) await db.update(staffAttendanceTable).set({ checkIn: time }).where(eq(staffAttendanceTable.id, row.id));
    else await db.insert(staffAttendanceTable).values({ staffId, date, checkIn: time });
  } else {
    if (!row?.checkIn) return void res.status(400).json({ message: "اول ورود را ثبت کنید" });
    await db.update(staffAttendanceTable).set({ checkOut: time }).where(eq(staffAttendanceTable.id, row.id));
  }
  res.json(await db.select().from(staffAttendanceTable).where(and(eq(staffAttendanceTable.staffId, staffId), eq(staffAttendanceTable.date, date))).get());
});

// ثبت/اصلاح دستی: {staffId, date, checkIn, checkOut, note}
router.put("/attendance", async (req, res) => {
  const staffId = num(req.body?.staffId);
  const date = String(req.body?.date ?? "");
  const checkIn = req.body?.checkIn ? String(req.body.checkIn) : null;
  const checkOut = req.body?.checkOut ? String(req.body.checkOut) : null;
  if (!DATE.test(date)) return void res.status(400).json({ message: "تاریخ درست نیست" });
  if ((checkIn && !TIME.test(checkIn)) || (checkOut && !TIME.test(checkOut))) return void res.status(400).json({ message: "ساعت درست نیست" });
  if (checkIn && checkOut && mins(checkOut) <= mins(checkIn)) return void res.status(400).json({ message: "ساعت خروج باید بعد از ورود باشد" });
  const note = req.body?.note ? String(req.body.note).slice(0, 200) : null;
  const existing = await db.select().from(staffAttendanceTable).where(and(eq(staffAttendanceTable.staffId, staffId), eq(staffAttendanceTable.date, date))).get();
  if (!checkIn && !checkOut && !note) {
    if (existing) await db.delete(staffAttendanceTable).where(eq(staffAttendanceTable.id, existing.id));
    return void res.json(null);
  }
  if (existing) await db.update(staffAttendanceTable).set({ checkIn, checkOut, note }).where(eq(staffAttendanceTable.id, existing.id));
  else await db.insert(staffAttendanceTable).values({ staffId, date, checkIn, checkOut, note });
  res.json(await db.select().from(staffAttendanceTable).where(and(eq(staffAttendanceTable.staffId, staffId), eq(staffAttendanceTable.date, date))).get());
});

// ── حقوق ──
type StaffRow = { id: number; name: string; role: string | null; isActive: boolean };

async function monthSummary(month: string) {
  const range = shamsiMonthRange(month);
  if (!range) return null;
  const staff = (await db.select({ id: staffTable.id, name: staffTable.name, role: staffTable.role, isActive: staffTable.isActive }).from(staffTable).orderBy(asc(staffTable.name)).all()) as StaffRow[];
  const pay = await db.select().from(staffPayTable).all();
  const att = await db.select().from(staffAttendanceTable).where(and(gte(staffAttendanceTable.date, range.firstISO), lte(staffAttendanceTable.date, range.lastISO))).all();
  const startSec = Math.floor(range.startMs / 1000);
  const endSec = Math.floor(range.endMs / 1000);
  const comms = await db.select({ id: commissionsTable.id, recipientId: commissionsTable.recipientId, amount: commissionsTable.amount, isPaid: commissionsTable.isPaid })
    .from(commissionsTable)
    .where(and(eq(commissionsTable.recipientType, "staff"), gte(commissionsTable.createdAt, startSec), lt(commissionsTable.createdAt, endSec)))
    .all();
  const advances = await db.select().from(staffAdvancesTable).where(and(gte(staffAdvancesTable.date, range.firstISO), lte(staffAdvancesTable.date, range.lastISO))).orderBy(desc(staffAdvancesTable.date)).all();
  const paid = await db.select().from(payrollPaymentsTable).where(eq(payrollPaymentsTable.month, month)).all();
  const rows = staff
    .map((s) => {
      const p = pay.find((x) => x.staffId === s.id);
      const days = att.filter((a) => a.staffId === s.id);
      const minutes = days.reduce((acc, a) => acc + worked(a), 0);
      const salary = p?.monthlySalary ?? 0;
      const hourlyRate = p?.hourlyRate ?? 0;
      const hourly = Math.round((minutes / 60) * hourlyRate);
      const includeCommissions = p?.includeCommissions ?? true;
      const myComms = comms.filter((c) => c.recipientId === s.id);
      const openComms = includeCommissions ? myComms.filter((c) => !c.isPaid) : [];
      const myAdv = advances.filter((a) => a.staffId === s.id);
      const openAdv = myAdv.filter((a) => a.payrollId === null);
      const commissions = openComms.reduce((a, c) => a + c.amount, 0);
      const advanceTotal = openAdv.reduce((a, c) => a + c.amount, 0);
      const payment = paid.find((x) => x.staffId === s.id) ?? null;
      return {
        staffId: s.id, name: s.name, role: s.role, isActive: s.isActive,
        settings: { monthlySalary: salary, hourlyRate, includeCommissions },
        daysPresent: days.filter((a) => a.checkIn).length, minutes,
        salary, hourly, commissions, commissionIds: openComms.map((c) => c.id), commissionsEarned: myComms.reduce((a, c) => a + c.amount, 0),
        advances: advanceTotal, advanceIds: openAdv.map((a) => a.id), advanceList: myAdv,
        net: salary + hourly + commissions - advanceTotal,
        payment: payment ? { ...payment, details: JSON.parse(payment.details || "{}") } : null,
      };
    })
    // کارمند غیرفعالی که در این ماه چیزی ندارد نشان داده نمی‌شود
    .filter((r) => r.isActive || r.payment || r.minutes || r.commissions || r.advances);
  return { month, range, rows };
}

router.get("/payroll", async (req, res) => {
  const month = typeof req.query.month === "string" && req.query.month ? req.query.month : currentShamsiMonth();
  const s = await monthSummary(month);
  if (!s) return void res.status(400).json({ message: "ماه درست نیست" });
  res.json(s);
});

router.put("/staff-pay/:staffId", async (req, res) => {
  const staffId = Number(req.params.staffId);
  const s = await db.select({ id: staffTable.id }).from(staffTable).where(eq(staffTable.id, staffId)).get();
  if (!s) return void res.status(404).json({ message: "کارمند پیدا نشد" });
  const monthlySalary = Math.max(0, num(req.body?.monthlySalary) || 0);
  const hourlyRate = Math.max(0, num(req.body?.hourlyRate) || 0);
  const includeCommissions = req.body?.includeCommissions === undefined ? true : Boolean(req.body.includeCommissions);
  const now = Math.floor(Date.now() / 1000);
  await db.insert(staffPayTable).values({ staffId, monthlySalary, hourlyRate, includeCommissions, updatedAt: now })
    .onConflictDoUpdate({ target: staffPayTable.staffId, set: { monthlySalary, hourlyRate, includeCommissions, updatedAt: now } });
  res.json({ staffId, monthlySalary, hourlyRate, includeCommissions });
});

// مساعده: پول همان روز داده می‌شود، پس همان روز هزینه است
router.post("/staff-advances", async (req, res) => {
  const staffId = num(req.body?.staffId);
  const amount = num(req.body?.amount);
  const date = DATE.test(String(req.body?.date)) ? String(req.body.date) : tehranTodayAndTime().date;
  const s = await db.select({ id: staffTable.id, name: staffTable.name }).from(staffTable).where(eq(staffTable.id, staffId)).get();
  if (!s) return void res.status(400).json({ message: "کارمند پیدا نشد" });
  if (!(amount > 0)) return void res.status(400).json({ message: "مبلغ را بنویسید" });
  const note = req.body?.note ? String(req.body.note).slice(0, 200) : null;
  const [y, m, d] = date.split("-").map(Number);
  const [exp] = await db.insert(expensesTable).values({ category: SALARY, amount, description: `مساعدهٔ ${s.name}${note ? ` — ${note}` : ""}`, date: Math.floor(Date.UTC(y, m - 1, d, 8, 30) / 1000), staffId }).returning({ id: expensesTable.id });
  const [row] = await db.insert(staffAdvancesTable).values({ staffId, amount, date, note, expenseId: exp.id }).returning();
  await logActivity("create", "staff_advance", row.id, `مساعده به "${s.name}"`);
  res.status(201).json(row);
});

router.delete("/staff-advances/:id", async (req, res) => {
  const row = await db.select().from(staffAdvancesTable).where(eq(staffAdvancesTable.id, Number(req.params.id))).get();
  if (!row) return void res.status(404).json({ message: "پیدا نشد" });
  if (row.payrollId) return void res.status(400).json({ message: "این مساعده در حقوق کم شده؛ اول پرداخت حقوق را برگردانید" });
  await db.delete(staffAdvancesTable).where(eq(staffAdvancesTable.id, row.id));
  if (row.expenseId) await db.delete(expensesTable).where(eq(expensesTable.id, row.expenseId));
  res.status(204).end();
});

// پرداخت حقوق ماه: {staffId, month}
router.post("/payroll/pay", async (req, res) => {
  const staffId = num(req.body?.staffId);
  const month = String(req.body?.month ?? "");
  const s = await monthSummary(month);
  if (!s) return void res.status(400).json({ message: "ماه درست نیست" });
  const r = s.rows.find((x) => x.staffId === staffId);
  if (!r) return void res.status(404).json({ message: "کارمند پیدا نشد" });
  if (r.payment) return void res.status(409).json({ message: "حقوق این ماه قبلاً پرداخت شده است" });
  if (r.net <= 0 && r.salary + r.hourly + r.commissions === 0) return void res.status(400).json({ message: "مبلغی برای پرداخت نیست" });
  const now = Math.floor(Date.now() / 1000);
  const expenseAmount = Math.max(0, r.salary + r.hourly - r.advances);
  const out = await db.transaction(async (tx) => {
    let expenseId: number | null = null;
    if (expenseAmount > 0) {
      const [e] = await tx.insert(expensesTable).values({ category: SALARY, amount: expenseAmount, description: `حقوق ${shamsiMonthLabel(month)} — ${r.name}`, date: now, staffId }).returning({ id: expensesTable.id });
      expenseId = e.id;
    }
    const details = { salary: r.salary, hourly: r.hourly, minutes: r.minutes, commissions: r.commissions, commissionIds: r.commissionIds, advances: r.advances, advanceIds: r.advanceIds, expenseAmount };
    const [p] = await tx.insert(payrollPaymentsTable).values({ staffId, month, amount: r.net, details: JSON.stringify(details), expenseId, paidAt: now, createdBy: req.jwtUser?.username ?? null }).returning();
    if (r.advanceIds.length) await tx.update(staffAdvancesTable).set({ payrollId: p.id }).where(inArray(staffAdvancesTable.id, r.advanceIds));
    if (r.commissionIds.length) await tx.update(commissionsTable).set({ isPaid: true, status: "paid", paidAt: now }).where(and(inArray(commissionsTable.id, r.commissionIds), eq(commissionsTable.isPaid, false)));
    return p;
  });
  await logActivity("create", "payroll", out.id, `پرداخت حقوق ${month} به "${r.name}"`);
  res.status(201).json(out);
});

router.delete("/payroll/:id", async (req, res) => {
  const p = await db.select().from(payrollPaymentsTable).where(eq(payrollPaymentsTable.id, Number(req.params.id))).get();
  if (!p) return void res.status(404).json({ message: "پیدا نشد" });
  const details = JSON.parse(p.details || "{}") as { commissionIds?: number[] };
  await db.transaction(async (tx) => {
    if (p.expenseId) await tx.delete(expensesTable).where(eq(expensesTable.id, p.expenseId));
    await tx.update(staffAdvancesTable).set({ payrollId: null }).where(eq(staffAdvancesTable.payrollId, p.id));
    if (details.commissionIds?.length) await tx.update(commissionsTable).set({ isPaid: false, status: "pending", paidAt: null }).where(and(inArray(commissionsTable.id, details.commissionIds), eq(commissionsTable.paidAt, p.paidAt)));
    await tx.delete(payrollPaymentsTable).where(eq(payrollPaymentsTable.id, p.id));
  });
  res.status(204).end();
});

export default router;
