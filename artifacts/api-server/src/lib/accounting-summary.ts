import { sql, gte, lt, and } from "drizzle-orm";
import { db, paymentsTable, commissionsTable, expensesTable, laserPaymentsTable } from "@workspace/db";
import { appointmentCostSql, costPartSql, unitsSql, PRICE_VERSION_JOIN } from "./service-cost";

// ── قاعدهٔ هزینهٔ خدمت (مشترک بین summary، by-service و chart) ──
// هزینهٔ خدمت هر نوبت فقط یک‌بار شمرده می‌شود: در بازه‌ای که «اولین پرداخت غیربیعانهٔ» آن نوبت
// (روی همهٔ پرداخت‌هایش، نه فقط پرداخت‌های داخل بازه) در آن است. پس پرداخت قسطی در چند ماه
// هزینه را چند بار کم نمی‌کند و جمع سود ماه‌ها با سود کل بازهٔ ترکیبی برابر است.
// فرمول هزینه همان appointmentServiceCost در lib/loyalty.ts است (ستون‌های خالی = صفر).
// هزینه با «نسخهٔ قیمتِ» معتبر در روز ارائهٔ خدمت (lib/service-cost.ts)، نه قیمت امروز خدمت.
const UNITS = unitsSql();
const APPT_COST = appointmentCostSql();
const FIRST_PAID = sql`(SELECT min(p.paid_at) FROM payments p
  WHERE p.appointment_id = a.id AND coalesce(p.notes, '') <> 'بیعانه')`;

/** نوبت‌های ارائه‌شده‌ای که هزینه‌شان در [start, end) شمرده می‌شود، با هزینه و واحد مصرفی */
export function servedAppointmentsSql(start: number, end: number) {
  return sql`
    SELECT a.id AS appointment_id, a.service_id AS service_id, first_paid,
           cost, units, doctor_cost, material_cost, other_cost
    FROM (
      SELECT a.id, a.service_id, ${FIRST_PAID} AS first_paid, ${APPT_COST} AS cost, ${UNITS} AS units,
        ${costPartSql("doctor")} AS doctor_cost, ${costPartSql("material")} AS material_cost, ${costPartSql("other")} AS other_cost
      FROM appointments a
      INNER JOIN services s ON s.id = a.service_id
      ${PRICE_VERSION_JOIN}
    ) a
    WHERE first_paid >= ${start} AND first_paid < ${end}
  `;
}

export async function laserTotals(start: number, end: number) {
  const [row] = await db
    .select({
      revenue: sql<number>`coalesce(sum(${laserPaymentsTable.amount}), 0)`,
      commissions: sql<number>`coalesce(sum(${laserPaymentsTable.commissionAmount}), 0)`,
    })
    .from(laserPaymentsTable)
    .where(sql`${laserPaymentsTable.paidAt} >= ${start} AND ${laserPaymentsTable.paidAt} < ${end}`);
  return { revenue: Number(row?.revenue ?? 0), commissions: Number(row?.commissions ?? 0) };
}

export interface AccountingSummary {
  revenue: number;
  laserRevenue: number;
  expenses: number;
  commissions: number;
  laserCommissions: number;
  serviceCosts: number;
  totalCosts: number;
  netProfit: number;
  expensesByCategory: Record<string, number>;
}

/**
 * خلاصهٔ مالی بازهٔ [start, end) (ثانیه): همان اعداد صفحهٔ حسابداری.
 * revenue = درآمد نقدی مطب؛ لیزر جدا (laserRevenue / laserCommissions) ولی در سود خالص لحاظ می‌شود:
 *   سود خالص = درآمد + درآمد لیزر − هزینه خدمات − هزینه‌های ثابت − پورسانت − پورسانت لیزر
 * (گزارش پیامکی روزانهٔ مدیر هم از همین تابع استفاده می‌کند تا عددها یکی باشد.)
 */
export async function computeAccountingSummary(start: number, end: number): Promise<AccountingSummary> {
  const [{ revenue }] = await db
    .select({ revenue: sql<number>`coalesce(sum(${paymentsTable.amount}), 0)` })
    .from(paymentsTable)
    .where(and(gte(paymentsTable.paidAt, start), lt(paymentsTable.paidAt, end)));

  const [{ commissions }] = await db
    .select({ commissions: sql<number>`coalesce(sum(${commissionsTable.amount}), 0)` })
    .from(commissionsTable)
    .where(and(gte(commissionsTable.createdAt, start), lt(commissionsTable.createdAt, end)));

  const expenseRows = await db
    .select({
      category: expensesTable.category,
      total: sql<number>`coalesce(sum(${expensesTable.amount}), 0)`,
    })
    .from(expensesTable)
    .where(and(gte(expensesTable.date, start), lt(expensesTable.date, end)))
    .groupBy(expensesTable.category);

  const [{ serviceCosts }] = await db.all<{ serviceCosts: number }>(sql`
    SELECT coalesce(sum(cost), 0) AS serviceCosts FROM (${servedAppointmentsSql(start, end)})
  `);

  const laser = await laserTotals(start, end);

  const totalExpenses = expenseRows.reduce((s, r) => s + Number(r.total), 0);
  const totalCommissions = Number(commissions);
  const totalRevenue = Number(revenue);
  const totalServiceCosts = Number(serviceCosts);
  const totalCosts = totalExpenses + totalCommissions + totalServiceCosts + laser.commissions;
  const netProfit = totalRevenue + laser.revenue - totalCosts;

  const expensesByCategory: Record<string, number> = {};
  for (const r of expenseRows) {
    expensesByCategory[r.category] = Number(r.total);
  }

  return {
    revenue: totalRevenue,
    laserRevenue: laser.revenue,
    expenses: totalExpenses,
    commissions: totalCommissions,
    laserCommissions: laser.commissions,
    serviceCosts: totalServiceCosts,
    totalCosts,
    netProfit,
    expensesByCategory,
  };
}

export interface PaymentProfit {
  amount: number;
  serviceCost: number;
  commissions: number;
  profit: number;
  // نام خدمت و مراجع از نوبت (برای وقتی که روی ردیف پرداخت ذخیره نشده)
  serviceName: string | null;
  patientName: string | null;
}

/**
 * سود یک پرداخت با همان قاعدهٔ حسابداری: مبلغ دریافتی − هزینهٔ خدمت (فقط اگر این پرداخت
 * اولین پرداخت غیربیعانهٔ نوبت باشد؛ هزینه یک‌بار شمرده می‌شود) − پورسانت‌های همین پرداخت.
 */
export async function computePaymentProfit(paymentId: number): Promise<PaymentProfit | null> {
  const [row] = await db.all<{
    amount: number; appointment_id: number; first_id: number | null; commissions: number;
    service_name: string | null; patient_name: string | null;
  }>(sql`
    SELECT p.amount, p.appointment_id,
      coalesce(p.service_name, (SELECT s.name FROM appointments a JOIN services s ON s.id = a.service_id WHERE a.id = p.appointment_id)) AS service_name,
      coalesce(p.patient_name, (SELECT pt.name FROM appointments a JOIN patients pt ON pt.id = a.patient_id WHERE a.id = p.appointment_id)) AS patient_name,
      (SELECT p2.id FROM payments p2
        WHERE p2.appointment_id = p.appointment_id AND coalesce(p2.notes, '') <> 'بیعانه'
        ORDER BY p2.paid_at, p2.id LIMIT 1) AS first_id,
      (SELECT coalesce(sum(c.amount), 0) FROM commissions c WHERE c.payment_id = p.id) AS commissions
    FROM payments p WHERE p.id = ${paymentId}
  `);
  if (!row) return null;
  let serviceCost = 0;
  if (row.first_id === paymentId) {
    const [c] = await db.all<{ cost: number }>(sql`
      SELECT ${APPT_COST} AS cost
      FROM appointments a
      INNER JOIN services s ON s.id = a.service_id
      ${PRICE_VERSION_JOIN}
      WHERE a.id = ${row.appointment_id}
    `);
    serviceCost = Number(c?.cost ?? 0);
  }
  const amount = Number(row.amount);
  const commissions = Number(row.commissions);
  return {
    amount, serviceCost, commissions, profit: amount - serviceCost - commissions,
    serviceName: row.service_name, patientName: row.patient_name,
  };
}
