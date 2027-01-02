import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";

// سازگاری با پشتیبان‌های نسخه‌های قبلی: فایل fixtures/backup-v8-desktop-1.2.0.json را خودِ
// نسخهٔ دسکتاپ ۱.۲.۰ (منتشرشده) ساخته است، با یک ماه کار نمونه: مراجع، نوبت، پرداخت با تخفیف،
// کمیسیون، کیف پول و باشگاه مشتریان، هزینه، انبار، خرید، لیزر، لیست انتظار و کاربر.
// نسخهٔ فعلی باید آن را بی‌کم‌وکاست بازیابی و ادغام کند و حساب‌ها همان عدد نسخهٔ قدیم را بدهند.

vi.mock("../src/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "../../../lib/db/migrations");
const FIXTURE = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/backup-v8-desktop-1.2.0.json"), "utf8"));
const F = FIXTURE.data as Record<string, any[]>;

// گزارش حسابداری همین داده در خودِ نسخهٔ ۱.۲.۰ (بازهٔ ۷۰ روز پیش تا ۱۰ روز بعد از تهیهٔ فایل)
const OLD_SUMMARY = {
  revenue: 132_780_000, laserRevenue: 13_200_000, expenses: 39_500_000, commissions: 1_385_000,
  laserCommissions: 1_320_000, totalCosts: 42_205_000, netProfit: 103_775_000,
};
const EXPORTED = Math.floor(Date.parse(FIXTURE.exportedAt) / 1000);
const RANGE = `from=${EXPORTED - 70 * 86_400}&to=${EXPORTED + 10 * 86_400}`;
const MONEY_KEYS = Object.keys(OLD_SUMMARY) as (keyof typeof OLD_SUMMARY)[];

let server: http.Server;
let base: string;
let adminToken = "";

beforeAll(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "old-backup-compat-"));
  process.env.SQLITE_DB_PATH = path.join(tmpDir, "clinic.db");
  const dbModule = await import("@workspace/db");
  await dbModule.runMigrations(MIGRATIONS_DIR);
  const auth = await import("../src/lib/auth");
  const { default: router } = await import("../src/routes");
  const [u] = await dbModule.db
    .insert(dbModule.usersTable)
    .values({ username: "boss", password: "x", role: "admin", permissions: "[]", isActive: true })
    .returning();
  adminToken = auth.signToken({ sub: u.id, username: "boss", role: "admin", permissions: [] });
  const app = express();
  app.use(express.json({ limit: "50mb" }));
  app.use("/api", router);
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

async function call(method: string, p: string, body?: unknown) {
  const h: Record<string, string> = { authorization: `Bearer ${adminToken}` };
  if (body) h["content-type"] = "application/json";
  const res = await fetch(`${base}${p}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
}
const exportNow = async () => (await call("GET", "/backup/download")).json.data as Record<string, any[]>;
const summary = async () => (await call("GET", `/accounting/summary?${RANGE}`)).json as Record<string, number>;

/** ارجاع‌ها با uuid بیان می‌شوند تا ردیف‌های ادغام‌شده (با شناسهٔ جدید) هم مقایسه شوند */
function meaning(d: Record<string, any[]>) {
  const idx = (k: string) => new Map((d[k] ?? []).map((r) => [r.id, r.uuid]));
  const P = idx("patients"), A = idx("appointments"), SV = idx("services"), ST = idx("staff"), PAY = idx("payments");
  const R = idx("recipients"), DS = idx("discounts"), LC = idx("laserClients"), LS = idx("laserServices"), LA = idx("laserAppointments");
  const u = (m: Map<number, string>, id: number | null) => (id == null ? null : m.get(id) ?? `missing:${id}`);
  return {
    patients: (d.patients ?? []).map((r) => [r.uuid, r.name, r.birthdate, r.gender, r.accountBalance]),
    appointments: (d.appointments ?? []).map((r) => [r.uuid, u(P, r.patientId), u(SV, r.serviceId), u(ST, r.staffId), r.scheduledAt, r.status, r.price, u(DS, r.discountId)]),
    payments: (d.payments ?? []).map((r) => [r.uuid, u(A, r.appointmentId), r.amount, r.originalAmount, r.method, u(DS, r.discountId)]),
    commissions: (d.commissions ?? []).map((r) => [r.uuid, r.recipientType, r.recipientType === "staff" ? u(ST, r.recipientId) : u(R, r.recipientId), u(A, r.appointmentId), u(PAY, r.paymentId), r.amount, r.status]),
    accountTransactions: (d.accountTransactions ?? []).map((r) => [r.uuid, u(P, r.patientId), r.amount, r.type, u(PAY, r.paymentId)]),
    loyaltyTransactions: (d.loyaltyTransactions ?? []).map((r) => [r.uuid, u(P, r.patientId), u(PAY, r.paymentId), r.delta, r.amount, r.type]),
    loyaltyMembers: (d.loyaltyMembers ?? []).map((r) => [u(P, r.patientId), r.tier]),
    notes: (d.notes ?? []).map((r) => [r.uuid, u(P, r.patientId), r.content]),
    waitingList: (d.waitingList ?? []).map((r) => [r.uuid, u(P, r.patientId), u(SV, r.serviceId), r.status]),
    expenses: (d.expenses ?? []).map((r) => [r.uuid, r.category, r.amount, r.date]),
    inventory: (d.inventory ?? []).map((r) => [r.uuid, r.name, r.quantity]),
    purchases: (d.purchases ?? []).map((r) => [r.uuid, r.productName, r.price]),
    reminders: (d.reminders ?? []).map((r) => [r.uuid, r.title, r.dueAt]),
    laserClients: (d.laserClients ?? []).map((r) => [r.uuid, r.name]),
    laserAppointments: (d.laserAppointments ?? []).map((r) => [r.uuid, u(LC, r.clientId), u(LS, r.serviceId), r.scheduledAt, r.status, r.price]),
    laserPayments: (d.laserPayments ?? []).map((r) => [r.uuid, u(LA, r.appointmentId), r.amount, r.commissionAmount]),
  };
}
function expectContains(label: string, want: Record<string, any[]>, got: Record<string, any[]>) {
  const W = meaning(want), G = meaning(got);
  for (const k of Object.keys(W) as (keyof typeof W)[]) {
    const have = new Map(G[k].map((r) => [JSON.stringify(r[0]), r]));
    for (const row of W[k]) expect(have.get(JSON.stringify(row[0])), `${label} ${k} ${JSON.stringify(row[0])}`).toEqual(row);
    const ids = G[k].map((r) => JSON.stringify(r[0]));
    expect(new Set(ids).size, `${label} ${k} has duplicates`).toBe(ids.length);
  }
}

describe("a backup made by desktop 1.2.0 (format 8)", () => {
  it("merges into a clinic that already has its own work, without losing or doubling anything", async () => {
    const svc = (await call("POST", "/services", { name: "بوتاکس", price: 4_800_000, category: "تزریقات" })).json;
    const own = (await call("POST", "/patients", { fileNumber: "1001", name: "بیمار نسخهٔ جدید", phone: "09350000001" })).json;
    const appt = (await call("POST", "/appointments", { patientId: own.id, serviceId: svc.id, scheduledAt: EXPORTED - 5 * 86_400, status: "completed", price: 4_800_000 })).json;
    expect((await call("POST", "/payments", { appointmentId: appt.id, originalAmount: 4_800_000, amount: 4_800_000, method: "card" })).status).toBe(201);
    const before = await exportNow();
    const sumBefore = await summary();

    const r = await call("POST", "/backup/merge", FIXTURE);
    expect(r.status).toBe(200);
    const after = await exportNow();
    for (const k of ["patients", "appointments", "payments", "commissions", "notes", "expenses", "inventory", "purchases", "laserClients", "laserAppointments", "laserPayments", "waitingList", "reminders", "accountTransactions", "loyaltyTransactions"])
      expect(after[k].length, k).toBe(before[k].length + F[k].length);
    expectContains("merged old data", F, after);
    expectContains("own data kept", before, after);
    // شمارهٔ پروندهٔ تکراری (۱۰۰۱) دو پرونده نشد
    const nums = after.patients.map((p) => p.fileNumber);
    expect(new Set(nums).size).toBe(nums.length);
    // کاربر منشی با همان کارمند نسخهٔ قدیم پیوند دارد
    const monshi = after.users.find((x) => x.username === "monshi");
    const oldStaff = F.staff.find((s) => s.id === F.users.find((x) => x.username === "monshi")!.staffId)!;
    expect(after.staff.find((s) => s.id === monshi?.staffId)?.uuid).toBe(oldStaff.uuid);
    const sumAfter = await summary();
    for (const k of MONEY_KEYS) expect(sumAfter[k], k).toBe(sumBefore[k] + OLD_SUMMARY[k]);

    // ادغام دوبارهٔ همان فایل: هیچ چیز اضافه نمی‌شود
    expect((await call("POST", "/backup/merge", FIXTURE)).status).toBe(200);
    const again = await exportNow();
    for (const k of Object.keys(after)) if (Array.isArray(after[k]) && k !== "activityLog") expect(again[k]?.length, k).toBe(after[k].length);
    const sumAgain = await summary();
    for (const k of MONEY_KEYS) expect(sumAgain[k], k).toBe(sumAfter[k]);
  });

  it("restores completely: every row and column, and the same accounting figures as the old version", async () => {
    const r = await call("POST", "/backup/restore", FIXTURE);
    expect(r.status).toBe(200);
    const now = await exportNow();
    const norm = (v: unknown) => (typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v) ? Math.floor(Date.parse(v) / 1000) : v ?? null);
    for (const [k, rows] of Object.entries(F)) {
      if (!Array.isArray(rows) || ["activityLog", "smsLog", "appSettings", "users"].includes(k)) continue;
      const key = (x: any) => x.uuid ?? x.id ?? x.patientId ?? x.key;
      const got = new Map((now[k] ?? []).map((x) => [key(x), x]));
      expect(now[k]?.length ?? 0, k).toBe(rows.length);
      for (const row of rows) {
        const g = got.get(key(row));
        expect(g, `${k} ${key(row)}`).toBeTruthy();
        for (const c of Object.keys(row)) if (c !== "updatedAt") expect(norm(g[c]), `${k}#${key(row)}.${c}`).toEqual(norm(row[c]));
      }
    }
    // کاربران نسخهٔ قدیم اضافه می‌شوند و کاربر فعلی (مدیر) می‌ماند
    expect(now.users.map((x) => x.username).sort()).toEqual(["admin", "boss", "monshi"]);
    expect((await call("GET", "/loyalty/settings")).json.enabled).toBe(true);
    const sum = await summary();
    for (const k of MONEY_KEYS) expect(sum[k], k).toBe(OLD_SUMMARY[k]);
  });
});
