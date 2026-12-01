import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";

// گزارش مالی روزانهٔ مدیر: عددها (همان حسابداری)، زمان‌بندی روزی یک‌بار، دسترسی فقط مدیر
// و پنهان ماندن متن گزارش در تاریخچهٔ پیامک برای غیرمدیر. ارسال واقعی با mock جایگزین شده است.

vi.mock("../src/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const { sent, sendResult } = vi.hoisted(() => ({
  sent: [] as Array<{ to: string; text: string; eventType: string; pattern?: { bodyId: string; args: string[] } }>,
  sendResult: { ok: true as boolean },
}));

vi.mock("../src/lib/sms", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/sms")>();
  return {
    ...actual,
    sendSms: vi.fn(async (input: (typeof sent)[number]) => {
      sent.push(input);
      return sendResult.ok ? { ok: true } : { ok: false, error: "offline" };
    }),
  };
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "../../../lib/db/migrations");

let dbm: typeof import("@workspace/db");
let mod: typeof import("../src/lib/owner-report");
let sched: typeof import("../src/lib/scheduled-sms");
let sms: typeof import("../src/lib/sms");
let auth: typeof import("../src/lib/auth");
let server: http.Server;
let base: string;
const tokens: Record<string, string> = {};

const MIN = 60_000;
// لحظه به وقت تهران (UTC+3:30)
const tehran = (y: number, m: number, d: number, h = 0, min = 0) => Date.UTC(y, m - 1, d, h, min) - 210 * MIN;
const sec = (ms: number) => Math.floor(ms / 1000);
// ۹ آذر ۱۴۰۵ = ۳۰ نوامبر ۲۰۲۶؛ ۱ آذر = ۲۲ نوامبر
const TODAY = (h = 0, min = 0) => tehran(2026, 11, 30, h, min);

async function setSettings(values: Record<string, string>) {
  for (const [k, v] of Object.entries(values)) await sms.setAppSetting(k, v);
}

let serviceId = 0;
let patientId = 0;
async function payment(amount: number, paidAtMs: number) {
  const [a] = await dbm.db
    .insert(dbm.appointmentsTable)
    .values({ patientId, serviceId, scheduledAt: paidAtMs, status: "completed" })
    .returning();
  await dbm.db.insert(dbm.paymentsTable).values({
    appointmentId: a.id, originalAmount: amount, amount, method: "cash", paidAt: sec(paidAtMs),
  });
}

beforeAll(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "owner-report-test-"));
  process.env.SQLITE_DB_PATH = path.join(tmpDir, "test-clinic.db");
  dbm = await import("@workspace/db");
  await dbm.runMigrations(MIGRATIONS_DIR);
  sms = await import("../src/lib/sms");
  mod = await import("../src/lib/owner-report");
  sched = await import("../src/lib/scheduled-sms");
  auth = await import("../src/lib/auth");

  for (const [username, role, permissions] of [
    ["admin", "admin", []],
    ["smsuser", "staff", ["sms"]],
  ] as const) {
    const [u] = await dbm.db
      .insert(dbm.usersTable)
      .values({ username, password: "x", role, permissions: JSON.stringify(permissions) })
      .returning();
    tokens[username] = auth.signToken({ sub: u.id, username, role, permissions: [...permissions] });
  }

  const { default: router } = await import("../src/routes");
  const app = express();
  app.use(express.json());
  app.use("/api", router);
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

beforeEach(async () => {
  sent.length = 0;
  sendResult.ok = true;
  const { db } = dbm;
  await db.delete(dbm.scheduledSmsTable);
  await db.delete(dbm.smsLogTable);
  await db.delete(dbm.paymentsTable);
  await db.delete(dbm.expensesTable);
  await db.delete(dbm.appointmentsTable);
  await db.delete(dbm.servicesTable);
  await db.delete(dbm.patientsTable);
  await db.delete(dbm.appSettingsTable);
  await setSettings({ sms_username: "u", sms_password: "p", sms_from: "3000" });
  const [s] = await db.insert(dbm.servicesTable).values({ name: "بوتاکس", price: 1 }).returning();
  const [p] = await db.insert(dbm.patientsTable).values({ name: "سارا", phone: "09121234567", fileNumber: `F-${Math.random()}` }).returning();
  serviceId = s.id;
  patientId = p.id;
});

async function call(user: string, method: string, p: string, body?: unknown) {
  const headers: Record<string, string> = { authorization: `Bearer ${tokens[user]}` };
  if (body) headers["content-type"] = "application/json";
  const res = await fetch(`${base}${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => null) };
}

describe("figures", () => {
  it("uses the same revenue and profit as accounting, with losses written out", async () => {
    await payment(5_000_000, TODAY(10));
    await payment(3_000_000, tehran(2026, 11, 22, 12)); // ۱ آذر
    await payment(9_000_000, tehran(2026, 11, 10, 12)); // آبان: جزو این ماه نیست
    await dbm.db.insert(dbm.expensesTable).values({ category: "اجاره", amount: 7_000_000, description: "اجاره", date: sec(TODAY(9)) });

    const s = await mod.getOwnerReportSettings();
    const { text, vars } = await mod.buildOwnerReportText(s, TODAY(21));
    expect(vars["درآمد_امروز"]).toBe("۵,۰۰۰,۰۰۰");
    expect(vars["سود_امروز"]).toBe("منفی ۲,۰۰۰,۰۰۰");
    expect(vars["درآمد_ماه"]).toBe("۸,۰۰۰,۰۰۰");
    expect(vars["سود_ماه"]).toBe("۱,۰۰۰,۰۰۰");
    expect(text).toContain("۹ آذر ۱۴۰۵");
    expect(text).toContain("سود آذر: ۱,۰۰۰,۰۰۰ تومان");
    expect(text).not.toContain("لیزر");
  });
});

describe("daily schedule", () => {
  it("is off by default", async () => {
    await setSettings({ sms_owner_report_phone: "09351112233" });
    await sched.runScheduledSms(TODAY(22));
    expect(sent).toHaveLength(0);
  });

  it("sends once a day from the chosen hour, and again the next day", async () => {
    await setSettings({ sms_enabled_owner_report: "true", sms_owner_report_phone: "09351112233", sms_owner_report_hour: "20" });
    await payment(5_000_000, TODAY(10));

    expect((await sched.runScheduledSms(TODAY(19, 59))).ownerReport).toBe(0);
    expect((await sched.runScheduledSms(TODAY(20, 5))).ownerReport).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "09351112233", eventType: "owner_report" });
    expect(sent[0].text).toContain("درآمد امروز: ۵,۰۰۰,۰۰۰ تومان");

    await sched.runScheduledSms(TODAY(20, 10));
    await sched.runScheduledSms(TODAY(23, 50));
    expect(sent).toHaveLength(1);

    // روز بعد (۱۰ آذر) قبل از ساعت نه، بعد از ساعت بله
    await sched.runScheduledSms(tehran(2026, 12, 1, 9));
    expect(sent).toHaveLength(1);
    await sched.runScheduledSms(tehran(2026, 12, 1, 20, 1));
    expect(sent).toHaveLength(2);
    expect(sent[1].text).toContain("درآمد امروز: ۰ تومان");
    expect(sent[1].text).toContain("درآمد آذر: ۵,۰۰۰,۰۰۰ تومان");
  });

  it("retries a failed send later the same day", async () => {
    await setSettings({ sms_enabled_owner_report: "true", sms_owner_report_phone: "09351112233", sms_owner_report_hour: "20" });
    sendResult.ok = false;
    await sched.runScheduledSms(TODAY(20));
    expect(sent).toHaveLength(1);
    sendResult.ok = true;
    await sched.runScheduledSms(TODAY(20, 10)); // کمتر از ۳۰ دقیقه
    expect(sent).toHaveLength(1);
    await sched.runScheduledSms(TODAY(20, 31));
    expect(sent).toHaveLength(2);
    await sched.runScheduledSms(TODAY(21, 30));
    expect(sent).toHaveLength(2);
  });

  it("uses the pattern code and variable order in pattern mode", async () => {
    await setSettings({
      sms_enabled_owner_report: "true", sms_owner_report_phone: "09351112233", sms_owner_report_hour: "20",
      sms_send_mode: "pattern", sms_bodyid_owner_report: "778899",
    });
    await payment(1_000_000, TODAY(10));
    await sched.runScheduledSms(TODAY(20));
    expect(sent[0].pattern).toEqual({ bodyId: "778899", args: ["۱۴۰۵/۰۹/۰۹", "۱,۰۰۰,۰۰۰", "۱,۰۰۰,۰۰۰", "۱,۰۰۰,۰۰۰", "۱,۰۰۰,۰۰۰"] });
  });

  it("'send now' works at any hour and does not use up today's automatic report", async () => {
    await setSettings({ sms_enabled_owner_report: "true", sms_owner_report_phone: "09351112233", sms_owner_report_hour: "20" });
    const r = await mod.sendOwnerReportNow(await sms.getSmsSettings(), TODAY(11));
    expect(r.ok).toBe(true);
    await sched.runScheduledSms(TODAY(20, 1));
    expect(sent).toHaveLength(2);
  });
});

describe("API", () => {
  it("is admin-only", async () => {
    expect((await call("smsuser", "GET", "/sms/owner-report")).status).toBe(403);
    expect((await call("smsuser", "PUT", "/sms/owner-report", { phone: "09351112233" })).status).toBe(403);
    expect((await call("smsuser", "POST", "/sms/owner-report/send-now")).status).toBe(403);
    // بقیهٔ صفحهٔ پیامک برای کاربر پیامک باز است
    expect((await call("smsuser", "GET", "/sms/settings")).status).toBe(200);
    expect((await call("admin", "GET", "/sms/owner-report")).status).toBe(200);
  });

  it("validates and normalizes the phone, and needs a phone before turning on", async () => {
    expect((await call("admin", "PUT", "/sms/owner-report", { enabled: true })).status).toBe(400);
    expect((await call("admin", "PUT", "/sms/owner-report", { phone: "12345" })).status).toBe(400);
    const ok = await call("admin", "PUT", "/sms/owner-report", { phone: "+989351112233", enabled: true, hour: 30 });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ phone: "09351112233", enabled: true, hour: 23 });
    expect(ok.body.preview).toContain("درآمد امروز");
    // قالب خالی = برگشت به پیش‌فرض
    const t = await call("admin", "PUT", "/sms/owner-report", { template: "  " });
    expect(t.body.template).toBe(t.body.defaultTemplate);
  });

  it("hides the report text from non-admins in the SMS log", async () => {
    await dbm.db.insert(dbm.smsLogTable).values({
      recipientPhone: "09351112233", recipientName: "گزارش مدیر", eventType: "owner_report",
      message: "درآمد امروز: ۵,۰۰۰,۰۰۰ تومان", status: "sent",
    });
    const asUser = await call("smsuser", "GET", "/sms/logs");
    expect(asUser.body.data[0].message).not.toContain("۵,۰۰۰,۰۰۰");
    const asAdmin = await call("admin", "GET", "/sms/logs");
    expect(asAdmin.body.data[0].message).toContain("۵,۰۰۰,۰۰۰");
  });
});

describe("after each payment", () => {
  async function servicePayment(amount: number) {
    const [svc] = await dbm.db
      .insert(dbm.servicesTable)
      .values({ name: "فیلر لب", price: 8_000_000, doctorFee: 3_000_000, materialCost: 2_500_000 })
      .returning();
    const [a] = await dbm.db
      .insert(dbm.appointmentsTable)
      .values({ patientId, serviceId: svc.id, scheduledAt: Date.now() - 3600_000, status: "scheduled" })
      .returning();
    const r = await call("admin", "POST", "/payments", {
      appointmentId: a.id, originalAmount: 8_000_000, amount, method: "cash",
    });
    expect(r.status).toBe(201);
    return { appointmentId: a.id, paymentId: r.body.id as number };
  }
  const ownerSent = () => sent.filter((m) => m.eventType === "owner_report");
  async function waitForOwnerSms(n: number) {
    for (let i = 0; i < 50 && ownerSent().length < n; i++) await new Promise((r) => setTimeout(r, 20));
  }

  it("is off by default", async () => {
    await setSettings({ sms_owner_report_phone: "09351112233" });
    await servicePayment(8_000_000);
    await new Promise((r) => setTimeout(r, 300));
    expect(ownerSent()).toHaveLength(0);
  });

  it("texts this service's amount and profit with today's and this month's totals", async () => {
    await setSettings({ sms_enabled_owner_report_per_payment: "true", sms_owner_report_phone: "09351112233" });
    await servicePayment(8_000_000);
    await waitForOwnerSms(1);
    expect(ownerSent()).toHaveLength(1);
    const m = ownerSent()[0];
    expect(m.to).toBe("09351112233");
    expect(m.text).toContain("خدمت فیلر لب (سارا) با مبلغ ۸,۰۰۰,۰۰۰ تومان انجام شد، سود ۲,۵۰۰,۰۰۰ تومان");
    expect(m.text).toContain("درآمد امروز تا الان: ۸,۰۰۰,۰۰۰ تومان، سود: ۲,۵۰۰,۰۰۰ تومان");
    expect(m.text).toMatch(/درآمد \S+ تا الان: ۸,۰۰۰,۰۰۰ تومان، سود: ۲,۵۰۰,۰۰۰ تومان/);
  });

  it("sends only numbers to the pattern (no service name), losses with a minus sign", async () => {
    await setSettings({
      sms_enabled_owner_report_per_payment: "true", sms_owner_report_phone: "09351112233",
      sms_send_mode: "pattern", sms_bodyid_owner_report_payment: "556677",
    });
    await servicePayment(5_000_000); // هزینه ۵,۵۰۰,۰۰۰ → زیان ۵۰۰,۰۰۰
    await waitForOwnerSms(1);
    expect(ownerSent()[0].pattern).toEqual({
      bodyId: "556677",
      args: ["۵,۰۰۰,۰۰۰", "-۵۰۰,۰۰۰", "۵,۰۰۰,۰۰۰", "-۵۰۰,۰۰۰", "۵,۰۰۰,۰۰۰", "-۵۰۰,۰۰۰"],
    });
  });

  it("counts the service cost only once when a visit is paid in instalments", async () => {
    const { appointmentId } = await servicePayment(5_000_000);
    const r = await call("admin", "POST", "/payments", {
      appointmentId, originalAmount: 3_000_000, amount: 3_000_000, method: "card",
    });
    expect(r.status).toBe(201);
    const first = await (await import("../src/lib/accounting-summary")).computePaymentProfit(r.body.id - 1);
    const second = await (await import("../src/lib/accounting-summary")).computePaymentProfit(r.body.id);
    expect(first?.profit).toBe(5_000_000 - 5_500_000);
    expect(second?.profit).toBe(3_000_000);
  });

  it("needs a phone before it can be turned on, and is admin-only", async () => {
    expect((await call("admin", "PUT", "/sms/owner-report", { perPaymentEnabled: true })).status).toBe(400);
    expect((await call("smsuser", "PUT", "/sms/owner-report", { perPaymentEnabled: false })).status).toBe(403);
    const ok = await call("admin", "PUT", "/sms/owner-report", { phone: "09351112233", perPaymentEnabled: true });
    expect(ok.body).toMatchObject({ perPaymentEnabled: true, enabled: false });
    expect(ok.body.perPaymentPreview).toContain("درآمد امروز تا الان");
  });
});

