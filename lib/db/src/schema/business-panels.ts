import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import { randomUUID } from "node:crypto";

const now = () => Math.floor(Date.now() / 1000);

// ── پکیج جلسات پیش‌پرداخت ──
/** تعریف پکیج: مثلاً «۶ جلسه لیزر صورت» با قیمت یکجا */
export const packagesTable = sqliteTable("packages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  uuid: text("uuid").notNull().unique().$defaultFn(() => randomUUID()),
  name: text("name").notNull(),
  serviceId: integer("service_id").notNull(),
  sessions: integer("sessions").notNull(),
  price: integer("price").notNull(),
  /** اعتبار پس از خرید (روز)؛ خالی = بدون انقضا */
  validDays: integer("valid_days"),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  createdAt: integer("created_at").notNull().$defaultFn(now),
});

/** پکیج خریده‌شدهٔ هر بیمار (نام و تعداد هنگام خرید ثابت می‌ماند) */
export const patientPackagesTable = sqliteTable("patient_packages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  uuid: text("uuid").notNull().unique().$defaultFn(() => randomUUID()),
  patientId: integer("patient_id").notNull(),
  packageId: integer("package_id"),
  name: text("name").notNull(),
  serviceId: integer("service_id").notNull(),
  sessions: integer("sessions").notNull(),
  used: integer("used").notNull().default(0),
  price: integer("price").notNull(),
  paid: integer("paid").notNull().default(0),
  appointmentId: integer("appointment_id"),
  paymentId: integer("payment_id"),
  purchasedAt: integer("purchased_at").notNull().$defaultFn(now),
  expiresAt: integer("expires_at"),
  notes: text("notes"),
  createdBy: text("created_by"),
}, (t) => [index("patient_packages_patient_idx").on(t.patientId)]);

export const packageUsesTable = sqliteTable("package_uses", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  patientPackageId: integer("patient_package_id").notNull(),
  appointmentId: integer("appointment_id"),
  usedAt: integer("used_at").notNull().$defaultFn(now),
  note: text("note"),
  createdBy: text("created_by"),
}, (t) => [index("package_uses_pp_idx").on(t.patientPackageId)]);

// ── حضور و غیاب و حقوق ──
export const staffAttendanceTable = sqliteTable("staff_attendance", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  staffId: integer("staff_id").notNull(),
  /** تاریخ میلادی YYYY-MM-DD (وقت تهران) */
  date: text("date").notNull(),
  checkIn: text("check_in"),
  checkOut: text("check_out"),
  note: text("note"),
  createdAt: integer("created_at").notNull().$defaultFn(now),
}, (t) => [uniqueIndex("staff_attendance_day_unique").on(t.staffId, t.date)]);

export const staffPayTable = sqliteTable("staff_pay", {
  staffId: integer("staff_id").primaryKey(),
  monthlySalary: integer("monthly_salary").notNull().default(0),
  hourlyRate: integer("hourly_rate").notNull().default(0),
  includeCommissions: integer("include_commissions", { mode: "boolean" }).notNull().default(true),
  updatedAt: integer("updated_at").notNull().$defaultFn(now),
});

/** مساعده (پیش‌پرداخت حقوق) */
export const staffAdvancesTable = sqliteTable("staff_advances", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  staffId: integer("staff_id").notNull(),
  amount: integer("amount").notNull(),
  date: text("date").notNull(),
  note: text("note"),
  /** پرداخت حقوقی که این مساعده از آن کم شد */
  payrollId: integer("payroll_id"),
  /** هزینهٔ حسابداری همین مساعده */
  expenseId: integer("expense_id"),
  createdAt: integer("created_at").notNull().$defaultFn(now),
});

export const payrollPaymentsTable = sqliteTable("payroll_payments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  staffId: integer("staff_id").notNull(),
  /** ماه شمسی «1405/10» */
  month: text("month").notNull(),
  amount: integer("amount").notNull(),
  details: text("details").notNull().default("{}"),
  expenseId: integer("expense_id"),
  paidAt: integer("paid_at").notNull().$defaultFn(now),
  createdBy: text("created_by"),
}, (t) => [uniqueIndex("payroll_staff_month_unique").on(t.staffId, t.month)]);

// ── مشتریان بالقوه (اینستاگرام، تلفن، …) ──
export const leadsTable = sqliteTable("leads", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  uuid: text("uuid").notNull().unique().$defaultFn(() => randomUUID()),
  name: text("name").notNull(),
  phone: text("phone"),
  source: text("source").notNull().default("instagram"),
  interest: text("interest"),
  status: text("status").notNull().default("new"),
  nextFollowUp: text("next_follow_up"),
  notes: text("notes"),
  /** [{at, by, text}] */
  history: text("history").notNull().default("[]"),
  patientId: integer("patient_id"),
  assigneeId: integer("assignee_id"),
  createdBy: text("created_by"),
  createdAt: integer("created_at").notNull().$defaultFn(now),
  updatedAt: integer("updated_at").notNull().$defaultFn(now),
}, (t) => [index("leads_status_idx").on(t.status)]);

// ── پیامک هدفمند ──
export const smsCampaignsTable = sqliteTable("sms_campaigns", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  filter: text("filter").notNull().default("{}"),
  text: text("text").notNull(),
  recipients: integer("recipients").notNull().default(0),
  sent: integer("sent").notNull().default(0),
  failed: integer("failed").notNull().default(0),
  status: text("status").notNull().default("sending"),
  createdBy: text("created_by"),
  createdAt: integer("created_at").notNull().$defaultFn(now),
});
