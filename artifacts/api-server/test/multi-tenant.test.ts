import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";

// نسخهٔ آنلاین (چندمطبی): ثبت‌نام با کد پیامکی، جدا بودن کامل دادهٔ مطب‌ها،
// قفل امکانات اشتراک، سهمیهٔ پیامک پنل مرکزی و پنل مدیر سامانه.

vi.mock("../src/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), child: () => ({}) },
}));

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "../../../lib/db/migrations");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "multi-tenant-test-"));
process.env.MULTI_TENANT = "1";
process.env.PLATFORM_DATA_DIR = tmpDir;
process.env.JWT_SECRET = "test-secret-for-multi-tenant";
process.env.PLATFORM_ADMIN_USERNAME = "owner";
process.env.PLATFORM_ADMIN_PASSWORD = "very-long-password";

let server: http.Server;
let base: string;
let otp: typeof import("../src/platform/otp");
let store: typeof import("../src/platform/store");

// پنل ملی‌پیامک جعلی: هر ارسال موفق است و ثبت می‌شود
const panelCalls: { endpoint: string; body: Record<string, unknown> }[] = [];
let creditValue = "100000";
const realFetch = globalThis.fetch;

beforeAll(async () => {
  vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    if (u.includes("payamak-panel.com")) {
      const endpoint = u.split("/").pop()!;
      panelCalls.push({ endpoint, body: JSON.parse(String(init?.body ?? "{}")) });
      const Value = endpoint === "GetCredit" ? creditValue : "12345678901234";
      return new Response(JSON.stringify({ RetStatus: 1, Value, StrRetStatus: "Ok" }), { status: 200 });
    }
    return realFetch(url, init);
  });

  store = await import("../src/platform/store");
  const plans = await import("../src/platform/plans");
  const tenants = await import("../src/platform/tenants");
  const central = await import("../src/platform/central-sms");
  const admin = await import("../src/platform/admin-routes");
  otp = await import("../src/platform/otp");
  await store.ensurePlatformSchema();
  await (await import("../src/platform/logins")).ensureLoginsSchema();
  await (await import("../src/platform/sections")).ensureSectionsSchema();
  await (await import("../src/platform/extras")).ensureExtrasSchema();
  await (await import("../src/platform/bazaar")).ensureBazaarSchema();
  await plans.seedDefaultPlans();
  await admin.ensurePlatformAdmin();
  tenants.setMigrationsFolder(MIGRATIONS_DIR);
  central.installCentralSmsHooks();

  const { default: platformRouter, resolveClinic } = await import("../src/platform/routes");
  const { default: router } = await import("../src/routes");
  const app = express();
  app.use(express.json({ limit: "10mb" }));
  app.use("/api", resolveClinic);
  app.use("/api", platformRouter);
  app.use("/api", (await import("../src/platform/extras-routes")).default);
  app.use("/api", admin.default);
  app.use("/api", router);
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await new Promise<void>((r) => server.close(() => r()));
});

async function api(method: string, p: string, body?: unknown, token?: string, extra: Record<string, string> = {}) {
  const headers: Record<string, string> = { ...extra };
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await realFetch(`${base}${p}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, body: json };
}

let ipCounter = 0;
async function getCode(phone: string): Promise<string> {
  // هر درخواست کد از یک آی‌پی متفاوت تا سقف آی‌پی در آزمون اثر نکند
  await store.exec("DELETE FROM otp_codes WHERE phone = ?", [phone]);
  const r = await api("POST", "/platform/otp/request", { phone, _ip: ipCounter++ });
  expect(r.status).toBe(200);
  expect(otp.lastOtpForTests?.phone).toBe(phone);
  return otp.lastOtpForTests!.code;
}

async function signUp(phone: string, clinicName: string) {
  const code = await getCode(phone);
  const v = await api("POST", "/platform/otp/verify", { phone, code });
  expect(v.status).toBe(200);
  expect(v.body.needsSignup).toBe(true);
  const s = await api("POST", "/platform/signup", { signupToken: v.body.signupToken, clinicName });
  expect(s.status).toBe(201);
  return s.body as { token: string; clinic: { code: string; name: string } };
}

let clinicA: { token: string; clinic: { code: string; name: string } };
let clinicB: { token: string; clinic: { code: string; name: string } };

describe("sign-up and login by SMS code", () => {
  it("signs up a new clinic and logs its owner in", async () => {
    clinicA = await signUp("09120000001", "مطب الف");
    expect(clinicA.clinic.code).toMatch(/^\d{6}$/);
    const me = await api("GET", "/clinic/me", undefined, clinicA.token);
    expect(me.status).toBe(200);
    expect(me.body.clinic.name).toBe("مطب الف");
    expect(me.body.plan.key).toBe("free");
    expect(me.body.plan.paid).toBe(false);
  });

  it("logs an existing owner in with a new code", async () => {
    const code = await getCode("09120000001");
    const v = await api("POST", "/platform/otp/verify", { phone: "۰۹۱۲۰۰۰۰۰۰۱", code });
    expect(v.status).toBe(200);
    expect(v.body.needsSignup).toBe(false);
    expect(v.body.clinic.code).toBe(clinicA.clinic.code);
    expect(typeof v.body.token).toBe("string");
  });

  it("rejects a wrong code, and a used code", async () => {
    const code = await getCode("09120000009");
    const wrong = await api("POST", "/platform/otp/verify", { phone: "09120000009", code: code === "11111" ? "22222" : "11111" });
    expect(wrong.status).toBe(401);
    const ok = await api("POST", "/platform/otp/verify", { phone: "09120000009", code });
    expect(ok.status).toBe(200);
    const again = await api("POST", "/platform/otp/verify", { phone: "09120000009", code });
    expect(again.status).toBe(401);
  });

  it("limits how often a code can be requested", async () => {
    await store.exec("DELETE FROM otp_codes WHERE phone = ?", ["09120000008"]);
    expect((await api("POST", "/platform/otp/request", { phone: "09120000008" })).status).toBe(200);
    expect((await api("POST", "/platform/otp/request", { phone: "09120000008" })).status).toBe(429);
  });

  it("refuses a sign-up without a verified number", async () => {
    const s = await api("POST", "/platform/signup", { signupToken: "nope", clinicName: "مطب جعلی" });
    expect(s.status).toBe(401);
  });
});

describe("each clinic sees only its own data", () => {
  it("keeps patients apart", async () => {
    clinicB = await signUp("09120000002", "مطب ب");
    const p = await api("POST", "/patients", { fileNumber: "1", name: "بیمار مطب الف", phone: "09121111111" }, clinicA.token);
    expect(p.status).toBe(201);
    const listA = await api("GET", "/patients", undefined, clinicA.token);
    const listB = await api("GET", "/patients", undefined, clinicB.token);
    const names = (r: { body: any }) => (Array.isArray(r.body) ? r.body : r.body.data ?? []).map((x: any) => x.name);
    expect(names(listA)).toContain("بیمار مطب الف");
    expect(names(listB)).not.toContain("بیمار مطب الف");
  });

  it("keeps each clinic's database in its own file", () => {
    const dirs = fs.readdirSync(path.join(tmpDir, "clinics"));
    expect(dirs.length).toBeGreaterThanOrEqual(2);
    for (const d of dirs) expect(fs.existsSync(path.join(tmpDir, "clinics", d, "clinic.db"))).toBe(true);
  });

  it("logs staff in with the clinic code", async () => {
    // مدیر مطب الف یک کاربر می‌سازد؟ در پلن رایگان فقط ۱ کاربر مجاز است
    const add = await api("POST", "/users", { username: "reception", password: "pass1234", role: "staff", permissions: [] }, clinicA.token);
    expect(add.status).toBe(402);
    expect(add.body.feature).toBe("multi_user");

    const wrongClinic = await api("POST", "/auth/login", { clinicCode: "000000", username: "x", password: "y" });
    expect(wrongClinic.status).toBe(401);
    const noClinic = await api("POST", "/auth/login", { username: "x", password: "y" });
    expect(noClinic.status).toBe(401);
  });

  it("refuses the desktop's default admin password online (it arrives with a laptop backup)", async () => {
    const bcrypt = (await import("bcryptjs")).default;
    const tenants = await import("../src/platform/tenants");
    const { db, usersTable } = await import("@workspace/db");
    const a = (await store.q1<{ id: number }>("SELECT id FROM tenants WHERE code = ?", [clinicA.clinic.code]))!;
    await tenants.withClinic(a.id, async () => {
      await db.insert(usersTable).values({ username: "admin", password: await bcrypt.hash("admin123", 10), role: "admin", permissions: "[]", isActive: true });
    });
    const r = await api("POST", "/auth/login", { clinicCode: clinicA.clinic.code, username: "admin", password: "admin123" });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("default_password");
    expect(r.body.token).toBeUndefined();
    await tenants.withClinic(a.id, async () => {
      const { eq } = await import("drizzle-orm");
      await db.delete(usersTable).where(eq(usersTable.username, "admin"));
    });
  });

  it("rejects a token without a clinic", async () => {
    const auth = await import("../src/lib/auth");
    const stray = auth.signToken({ sub: 1, username: "x", role: "admin", permissions: [] });
    expect((await api("GET", "/patients", undefined, stray)).status).toBe(401);
  });
});

describe("plan locks", () => {
  it("locks paid sections on the free plan and keeps shared reads open", async () => {
    expect((await api("GET", "/inventory", undefined, clinicA.token)).status).toBe(402);
    expect((await api("GET", "/accounting/summary", undefined, clinicA.token)).status).toBe(402);
    expect((await api("GET", "/discounts", undefined, clinicA.token)).status).toBe(200);
    expect((await api("GET", "/commission-recipients", undefined, clinicA.token)).status).toBe(200);
    expect((await api("GET", "/sms/settings", undefined, clinicA.token)).status).toBe(200);
  });

  it("opens them once the platform admin grants a paid plan", async () => {
    const login = await api("POST", "/platform-admin/login", { username: "owner", password: "very-long-password" });
    expect(login.status).toBe(200);
    const adminToken = login.body.token as string;
    expect((await api("GET", "/platform-admin/tenants", undefined, clinicA.token)).status).toBe(401);

    const list = await api("GET", "/platform-admin/tenants", undefined, adminToken);
    const a = list.body.find((t: any) => t.code === clinicA.clinic.code);
    const upd = await api("PUT", `/platform-admin/tenants/${a.id}`, { planKey: "pro_monthly", extendDays: 30, note: "کارت به کارت" }, adminToken);
    expect(upd.status).toBe(200);
    expect(upd.body.effectivePlan).toBe("pro_monthly");

    expect((await api("GET", "/inventory", undefined, clinicA.token)).status).toBe(200);
    expect((await api("GET", "/inventory", undefined, clinicB.token)).status).toBe(402);
    const add = await api("POST", "/users", { username: "reception", password: "pass1234", role: "staff", permissions: [] }, clinicA.token);
    expect(add.status).toBe(201);

    // ورود کارمند با کد مطب
    const staff = await api("POST", "/auth/login", { clinicCode: clinicA.clinic.code, username: "reception", password: "pass1234" });
    expect(staff.status).toBe(200);
    const other = await api("POST", "/auth/login", { clinicCode: clinicB.clinic.code, username: "reception", password: "pass1234" });
    expect(other.status).toBe(401);
  });

  it("suspends a clinic", async () => {
    const adminToken = (await api("POST", "/platform-admin/login", { username: "owner", password: "very-long-password" })).body.token;
    const list = await api("GET", "/platform-admin/tenants", undefined, adminToken);
    const b = list.body.find((t: any) => t.code === clinicB.clinic.code);
    await api("PUT", `/platform-admin/tenants/${b.id}`, { status: "suspended" }, adminToken);
    expect((await api("GET", "/patients", undefined, clinicB.token)).status).toBe(403);
    await api("PUT", `/platform-admin/tenants/${b.id}`, { status: "active" }, adminToken);
    expect((await api("GET", "/patients", undefined, clinicB.token)).status).toBe(200);
  });
});

describe("central SMS panel", () => {
  it("hides the platform panel from clinics and counts each clinic's quota", async () => {
    const adminToken = (await api("POST", "/platform-admin/login", { username: "owner", password: "very-long-password" })).body.token;
    const set = await api("PUT", "/platform-admin/settings", {
      smsUsername: "platform-user", smsPassword: "platform-key", smsFrom: "5000123", smsSendMode: "normal",
    }, adminToken);
    expect(set.status).toBe(200);
    expect(set.body.smsHasPassword).toBe(true);
    expect(JSON.stringify(set.body)).not.toContain("platform-key");

    const s = await api("GET", "/sms/settings", undefined, clinicA.token);
    expect(s.body.centralPanel).toBe(true);
    expect(s.body.username).toBe("");
    // مطب نمی‌تواند پنل را عوض کند
    await api("PUT", "/sms/settings", { username: "hacker", password: "x", from: "1" }, clinicA.token);
    expect((await store.getPlatformSetting("sms_username"))).toBe("platform-user");

    // پلن ماهانه: ۳۰۰ پیامک؛ سهمیه را به مرز می‌رسانیم
    const patients = await api("GET", "/patients", undefined, clinicA.token);
    const ids = (Array.isArray(patients.body) ? patients.body : patients.body.data).map((x: any) => x.id);
    panelCalls.length = 0;
    const send = await api("POST", "/sms/send", { message: "سلام", patientIds: ids }, clinicA.token);
    expect(send.status).toBe(200);
    expect(send.body.errors ?? []).toEqual([]);
    expect(send.body.sent).toBe(1);
    expect(panelCalls[0].body.username).toBe("platform-user");

    const credit = await api("GET", "/sms/credit", undefined, clinicA.token);
    expect(credit.body).toEqual({ ok: true, credit: 299 });

    const central = await import("../src/platform/central-sms");
    const a = (await store.q1<{ id: number }>("SELECT id FROM tenants WHERE code = ?", [clinicA.clinic.code]))!;
    await store.exec("UPDATE sms_usage SET sent = 300 WHERE tenant_id = ? AND month = ?", [a.id, central.currentMonth()]);
    const blocked = await api("POST", "/sms/send", { message: "سلام", patientIds: ids }, clinicA.token);
    expect(blocked.body.sent).toBe(0);
  });

  it("counts a long Persian message as several SMS and refuses it when the quota can't cover it", async () => {
    const central = await import("../src/platform/central-sms");
    const { smsParts } = await import("../src/lib/sms");
    expect(smsParts("سلام")).toBe(1);
    expect(smsParts("س".repeat(70))).toBe(1);
    expect(smsParts("س".repeat(71))).toBe(2);
    expect(smsParts("س".repeat(150))).toBe(3);
    expect(smsParts("a".repeat(160))).toBe(1);
    expect(smsParts("a".repeat(161))).toBe(2);

    const a = (await store.q1<{ id: number }>("SELECT id FROM tenants WHERE code = ?", [clinicA.clinic.code]))!;
    await store.exec("UPDATE sms_usage SET sent = 290 WHERE tenant_id = ? AND month = ?", [a.id, central.currentMonth()]);
    const patients = await api("GET", "/patients", undefined, clinicA.token);
    const ids = (Array.isArray(patients.body) ? patients.body : patients.body.data).map((x: any) => x.id);
    const long = "پیام ".repeat(30); // ۱۵۰ نویسه = ۳ پیامک
    expect((await api("POST", "/sms/send", { message: long, patientIds: ids }, clinicA.token)).body.sent).toBe(1);
    expect(await central.smsUsedThisMonth(a.id)).toBe(293);

    await store.exec("UPDATE sms_usage SET sent = 298 WHERE tenant_id = ? AND month = ?", [a.id, central.currentMonth()]);
    const refused = await api("POST", "/sms/send", { message: long, patientIds: ids }, clinicA.token);
    expect(refused.body.sent).toBe(0);
    expect(JSON.stringify(refused.body)).toContain("بخشی");
    // پیامک کوتاه هنوز جا دارد
    expect((await api("POST", "/sms/send", { message: "سلام", patientIds: ids }, clinicA.token)).body.sent).toBe(1);
    expect(await central.smsUsedThisMonth(a.id)).toBe(299);
  });

  it("shows the contact address and email the owner sets on the site's contact page", async () => {
    const adminToken = (await api("POST", "/platform-admin/login", { username: "owner", password: "very-long-password" })).body.token;
    expect((await api("PUT", "/platform-admin/settings", { contactEmail: "not-an-email" }, adminToken)).status).toBe(400);
    const set = await api("PUT", "/platform-admin/settings", { contactAddress: " تهران، خیابان نمونه ", contactEmail: "info@example.ir" }, adminToken);
    expect(set.status).toBe(200);
    expect(set.body).toMatchObject({ contactAddress: "تهران، خیابان نمونه", contactEmail: "info@example.ir" });
    expect((await api("GET", "/platform/info")).body).toMatchObject({ contactAddress: "تهران، خیابان نمونه", contactEmail: "info@example.ir" });
    await api("PUT", "/platform-admin/settings", { contactAddress: "", contactEmail: "" }, adminToken);
    expect((await api("GET", "/platform/info")).body).toMatchObject({ contactAddress: "", contactEmail: "" });
  });

  it("texts the owner once a day while the panel credit is below the alert line", async () => {
    const central = await import("../src/platform/central-sms");
    const adminToken = (await api("POST", "/platform-admin/login", { username: "owner", password: "very-long-password" })).body.token;
    expect((await api("PUT", "/platform-admin/settings", { smsCreditAlertPhone: "123" }, adminToken)).status).toBe(400);
    const set = await api("PUT", "/platform-admin/settings", { smsCreditAlertBelow: "۱۰۰۰", smsCreditAlertPhone: "۰۹۱۲۷۷۷۸۸۸۸" }, adminToken);
    expect(set.status).toBe(200);
    expect(set.body.smsCreditAlertBelow).toBe(1000);
    expect(set.body.smsCreditAlertPhone).toBe("09127778888");

    const alerts = () => panelCalls.filter((c) => c.endpoint === "SendSMS" && c.body.to === "09127778888");
    panelCalls.length = 0;
    creditValue = "500";
    // دکمهٔ «استعلام» پنل: فقط عدد را نشان می‌دهد، پیامک نمی‌فرستد
    const checked = await api("POST", "/platform-admin/settings/check-credit", {}, adminToken);
    expect(checked.body).toMatchObject({ credit: 500, low: true, threshold: 1000 });
    expect(alerts()).toHaveLength(0);
    expect((await api("GET", "/platform-admin/stats", undefined, adminToken)).body.smsCredit.low).toBe(true);

    const now = Math.floor(Date.now() / 1000);
    await central.checkPanelCredit({ nowSec: now });
    expect(alerts()).toHaveLength(1);
    expect(String(alerts()[0].body.text)).toContain("500");
    await central.checkPanelCredit({ nowSec: now + 3600 });
    expect(alerts()).toHaveLength(1);
    await central.checkPanelCredit({ nowSec: now + 25 * 3600 });
    expect(alerts()).toHaveLength(2);

    // شارژ شد: هشدار پاک می‌شود و دفعهٔ بعد دوباره خبر می‌دهد
    creditValue = "50000";
    const ok = await central.checkPanelCredit({ nowSec: now + 26 * 3600 });
    expect(ok).toMatchObject({ low: false, alertedAt: null });
    creditValue = "900";
    await central.checkPanelCredit({ nowSec: now + 27 * 3600 });
    expect(alerts()).toHaveLength(3);
    creditValue = "100000";
  });

  it("tells the owner whether sign-up codes can go out at all", async () => {
    const adminToken = (await api("POST", "/platform-admin/login", { username: "owner", password: "very-long-password" })).body.token;
    expect((await api("GET", "/platform-admin/settings", undefined, adminToken)).body.otp.via).toBe("line");
    await api("PUT", "/platform-admin/settings", { smsFrom: "" }, adminToken);
    const none = (await api("GET", "/platform-admin/stats", undefined, adminToken)).body.otp;
    expect(none.via).toBe("none");
    expect(none.reason).toContain("پترن");
    // ارسال ناموفق کد ثبت می‌شود تا مالک دلیلش را ببیند
    await api("POST", "/platform/otp/request", { phone: "09125550000" });
    const failed = (await api("GET", "/platform-admin/settings", undefined, adminToken)).body.otp;
    expect(failed.lastError.error).toContain("فرستنده");
    await api("PUT", "/platform-admin/settings", { patterns: { otp: "445566" } }, adminToken);
    expect((await api("GET", "/platform-admin/settings", undefined, adminToken)).body.otp.via).toBe("pattern");
    await api("POST", "/platform/otp/request", { phone: "09125550001" });
    expect((await api("GET", "/platform-admin/settings", undefined, adminToken)).body.otp.lastError).toBeNull();
    await api("PUT", "/platform-admin/settings", { smsFrom: "5000123", patterns: { otp: "" } }, adminToken);
  });

  it("adds the clinic's name as the last variable of shared patterns", async () => {
    const adminToken = (await api("POST", "/platform-admin/login", { username: "owner", password: "very-long-password" })).body.token;
    await api("PUT", "/platform-admin/settings", { smsSendMode: "pattern", patterns: { birthday: "778899" } }, adminToken);
    const tenantsMod = await import("../src/platform/tenants");
    const { sendSms: send } = await import("../src/lib/sms");
    const aId = (await store.q1<{ id: number }>("SELECT id FROM tenants WHERE code = ?", [clinicA.clinic.code]))!.id;
    // کلید خاموش (پیش‌فرض): پترن‌های قدیمی مالک همان متغیرهای خودشان را می‌گیرند
    panelCalls.length = 0;
    await tenantsMod.withClinic(aId, () => send({ to: "09121112222", text: "تولد", eventType: "birthday", pattern: { bodyId: "778899", args: ["مریم"] } }));
    expect(panelCalls.find((c) => c.endpoint === "BaseServiceNumber")!.body.text).toBe("مریم");
    await api("PUT", "/platform-admin/settings", { smsPatternClinicVar: true }, adminToken);
    const a = (await store.q1<{ id: number }>("SELECT id FROM tenants WHERE code = ?", [clinicA.clinic.code]))!;
    const central = await import("../src/platform/central-sms");
    await store.exec("UPDATE sms_usage SET sent = 0 WHERE tenant_id = ? AND month = ?", [a.id, central.currentMonth()]);
    const tenants = await import("../src/platform/tenants");
    const { sendSms } = await import("../src/lib/sms");
    panelCalls.length = 0;
    const r = await tenants.withClinic(a.id, () => sendSms({ to: "09121112222", text: "تولدت مبارک", eventType: "birthday", pattern: { bodyId: "778899", args: ["مریم"] } }));
    expect(r.ok).toBe(true);
    const call = panelCalls.find((c) => c.endpoint === "BaseServiceNumber")!;
    expect(call.body.bodyId).toBe(778899);
    expect(call.body.text).toBe(`مریم;${clinicA.clinic.name}`);
    // پیامک دستی: متغیرها همان است که کاربر داده
    panelCalls.length = 0;
    await tenants.withClinic(a.id, () => sendSms({ to: "09121112222", text: "دستی", eventType: "manual", pattern: { bodyId: "111", args: ["الف"] } }));
    expect(panelCalls[0].body.text).toBe("الف");
    await api("PUT", "/platform-admin/settings", { smsSendMode: "normal", smsPatternClinicVar: false, patterns: { birthday: "" } }, adminToken);
  });

  it("does not let a free clinic send SMS", async () => {
    expect((await api("POST", "/sms/send", { message: "سلام", patientIds: [1] }, clinicB.token)).status).toBe(402);
  });
});

describe("platform admin management", () => {
  async function adminLogin(username = "owner", password = "very-long-password") {
    return (await api("POST", "/platform-admin/login", { username, password })).body.token as string;
  }

  it("creates a clinic for a customer, who then logs in with an SMS code", async () => {
    const t = await adminLogin();
    const r = await api("POST", "/platform-admin/tenants", { name: "مطب مشتری", ownerPhone: "۰۹۱۲۰۰۰۰۰۰۳" }, t);
    expect(r.status).toBe(201);
    expect(r.body.code).toMatch(/^\d{6}$/);
    expect((await api("POST", "/platform-admin/tenants", { name: "تکراری", ownerPhone: "09120000003" }, t)).status).toBe(409);

    const code = await getCode("09120000003");
    const v = await api("POST", "/platform/otp/verify", { phone: "09120000003", code });
    expect(v.body.needsSignup).toBe(false);
    expect(v.body.clinic.name).toBe("مطب مشتری");
  });

  it("creates a clinic with a password, so its owner can log in without any SMS", async () => {
    const t = await adminLogin();
    expect((await api("POST", "/platform-admin/tenants", { name: "کوتاه", ownerPhone: "09120000044", password: "123" }, t)).status).toBe(400);
    expect((await api("POST", "/platform-admin/tenants", { name: "پیش‌فرض", ownerPhone: "09120000044", password: "admin123" }, t)).status).toBe(400);
    const r = await api("POST", "/platform-admin/tenants", { name: "کلینیک رز", ownerPhone: "09120000044", password: "rose-2024" }, t);
    expect(r.status).toBe(201);
    expect(r.body.ownerUsername).toBe("09120000044");
    const login = await api("POST", "/auth/login", { clinicCode: r.body.code, username: "09120000044", password: "rose-2024" });
    expect(login.status).toBe(200);
    expect(login.body.user.role).toBe("admin");
    // the clinic is the customer's: other clinics' codes don't open it
    expect((await api("POST", "/auth/login", { clinicCode: clinicA.clinic.code, username: "09120000044", password: "rose-2024" })).status).toBe(401);

    // forgotten password: the owner of the platform sets a new one; the old one stops working
    expect((await api("POST", `/platform-admin/tenants/${r.body.id}/owner-password`, { password: "new-pass-99" }, clinicA.token)).status).toBe(401);
    const reset = await api("POST", `/platform-admin/tenants/${r.body.id}/owner-password`, { password: "new-pass-99" }, t);
    expect(reset.status).toBe(200);
    expect(reset.body).toEqual({ code: r.body.code, username: "09120000044" });
    expect((await api("POST", "/auth/login", { clinicCode: r.body.code, username: "09120000044", password: "rose-2024" })).status).toBe(401);
    expect((await api("POST", "/auth/login", { clinicCode: r.body.code, username: "09120000044", password: "new-pass-99" })).status).toBe(200);
    // a clinic made without a password (sign-up by SMS) can be given one later
    const a = (await store.q1<{ id: number }>("SELECT id FROM tenants WHERE code = ?", [clinicA.clinic.code]))!;
    const forA = await api("POST", `/platform-admin/tenants/${a.id}/owner-password`, { password: "clinic-a-pass" }, t);
    expect(forA.status).toBe(200);
    expect((await api("POST", "/auth/login", { clinicCode: clinicA.clinic.code, username: forA.body.username, password: "clinic-a-pass" })).status).toBe(200);
  });

  it("adds and removes other admins; a removed admin is locked out at once", async () => {
    const t = await adminLogin();
    expect((await api("POST", "/platform-admin/admins", { username: "support", password: "short" }, t)).status).toBe(400);
    expect((await api("POST", "/platform-admin/admins", { username: "support", password: "support-password-1" }, t)).status).toBe(201);
    const supportToken = await adminLogin("support", "support-password-1");
    expect((await api("GET", "/platform-admin/tenants", undefined, supportToken)).status).toBe(200);

    const list = await api("GET", "/platform-admin/admins", undefined, t);
    const me = list.body.find((a: any) => a.isMe);
    const support = list.body.find((a: any) => a.username === "support");
    expect((await api("DELETE", `/platform-admin/admins/${me.id}`, undefined, t)).status).toBe(400);
    expect((await api("DELETE", `/platform-admin/admins/${support.id}`, undefined, t)).status).toBe(204);
    expect((await api("GET", "/platform-admin/tenants", undefined, supportToken)).status).toBe(401);
  });

  it("changes the admin's own password", async () => {
    const t = await adminLogin();
    expect((await api("PUT", "/platform-admin/password", { currentPassword: "wrong", newPassword: "new-long-password-1" }, t)).status).toBe(400);
    expect((await api("PUT", "/platform-admin/password", { currentPassword: "very-long-password", newPassword: "new-long-password-1" }, t)).status).toBe(200);
    expect((await api("POST", "/platform-admin/login", { username: "owner", password: "very-long-password" })).status).toBe(401);
    expect(await adminLogin("owner", "new-long-password-1")).toBeTruthy();
  });
});

describe("free period for new clinics and SMS packs", () => {
  async function owner() {
    return (await api("POST", "/platform-admin/login", { username: "owner", password: "new-long-password-1" })).body.token as string;
  }
  async function makeClinic(t: string, phone: string, extra: Record<string, unknown> = {}) {
    const r = await api("POST", "/platform-admin/tenants", { name: `مطب ${phone.slice(-3)}`, ownerPhone: phone, password: "clinic-pass-1", ...extra }, t);
    expect(r.status).toBe(201);
    const login = await api("POST", "/auth/login", { clinicCode: r.body.code, username: phone, password: "clinic-pass-1" });
    return { id: r.body.id as number, summary: r.body, token: login.body.token as string };
  }

  it("gives new clinics the owner's free period, hidden from the plans clinics can buy", async () => {
    const t = await owner();
    const plans = (await api("GET", "/platform-admin/plans", undefined, t)).body.plans as any[];
    const trial = plans.find((p) => p.key === "trial");
    expect(trial).toMatchObject({ forSale: false, smsMonthlyQuota: 0, isFree: false });

    expect((await api("PUT", "/platform-admin/welcome-offer", { enabled: true, planKey: "free", days: 30 }, t)).status).toBe(400);
    expect((await api("PUT", "/platform-admin/welcome-offer", { enabled: true, planKey: "trial", days: 0 }, t)).status).toBe(400);
    const saved = await api("PUT", "/platform-admin/welcome-offer", { enabled: true, planKey: "trial", days: 60, text: "۲ ماه اول رایگان" }, t);
    expect(saved.status).toBe(200);
    expect((await api("GET", "/platform/info")).body.welcomeText).toBe("۲ ماه اول رایگان");
    // no text of the owner's: written from the length he chose
    await api("PUT", "/platform-admin/welcome-offer", { text: "", days: 14 }, t);
    expect((await api("GET", "/platform/info")).body.welcomeText).toBe("۱۴ روز اول رایگان");
    await api("PUT", "/platform-admin/welcome-offer", { text: "۲ ماه اول رایگان", days: 60 }, t);

    const c = await makeClinic(t, "09120000071");
    expect(c.summary.planKey).toBe("trial");
    expect(c.summary.trial).toBe(true);
    const days = (c.summary.planExpiresAt - Date.now() / 1000) / 86400;
    expect(days).toBeGreaterThan(59.9);
    expect(days).toBeLessThan(60.1);
    const me = (await api("GET", "/clinic/me", undefined, c.token)).body;
    expect(me.plan).toMatchObject({ key: "trial", paid: true, forSale: false, smsExtra: 0 });
    expect(me.plan.features).toContain("laser");
    expect(me.plans.map((p: any) => p.key)).not.toContain("trial");
    expect((await api("GET", "/laser/sessions", undefined, c.token)).status).not.toBe(402);
    // the free period can't be bought
    expect((await api("POST", "/clinic/purchase-requests", { planKey: "trial" }, c.token)).status).toBe(400);
    // the owner can leave it out for a clinic they make by hand
    const plain = await makeClinic(t, "09120000072", { welcomeOffer: false });
    expect(plain.summary.planKey).toBeNull();
    // sign-up by SMS gets it too
    const signed = await signUp("09120000073", "مطب ثبت‌نامی");
    expect((await api("GET", "/clinic/me", undefined, signed.token)).body.plan.key).toBe("trial");
    // its ready-made SMS texts carry its own name, never the desktop clinic's name or website
    const tpl = (await api("GET", "/sms/templates", undefined, signed.token)).body;
    expect(tpl.appointment).toContain("مطب ثبت‌نامی");
    expect(tpl.defaults.birthday).toContain("مطب ثبت‌نامی");
    expect(JSON.stringify(tpl)).not.toMatch(/drjavadyari|دکتر یاری/);
  });

  it("sells SMS packs apart from the plan: used after the monthly quota, kept across months", async () => {
    const t = await owner();
    const packs = await api("PUT", "/platform-admin/sms-packs", { packs: [{ name: "", count: "۱٬۰۰۰".replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))), priceToman: 250000 }, { key: "small", name: "کوچک", count: 2, priceToman: 1000 }] }, t);
    expect(packs.status).toBe(200);
    expect(packs.body[0]).toMatchObject({ name: "بستهٔ 1000 پیامک", count: 1000 });

    const c = await makeClinic(t, "09120000081");
    const tenants = await import("../src/platform/tenants");
    const { sendSms } = await import("../src/lib/sms");
    const refused = await tenants.withClinic(c.id, () => sendSms({ to: "09121113333", text: "سلام", eventType: "manual" }));
    expect(refused.ok).toBe(false);
    expect(refused.error).toContain("بستهٔ پیامک بخرید");

    const me = (await api("GET", "/clinic/me", undefined, c.token)).body;
    expect(me.smsPacks.map((p: any) => p.key)).toEqual([packs.body[0].key, "small"]);
    // a plan with no price yet is neither listed nor sold
    expect(me.plans.map((p: any) => p.key)).not.toContain("pro_monthly");
    // the public intro page shows the same plans, without logging in
    const pub = await api("GET", "/platform/plans");
    expect(pub.status).toBe(200);
    expect(pub.body.plans.map((p: any) => p.key)).not.toContain("pro_monthly");
    expect(pub.body.plans.map((p: any) => p.key)).not.toContain("trial");
    expect(pub.body.features.length).toBeGreaterThan(10);
    // app downloads: none until the files are on the server, then the newest of each
    delete process.env["DOWNLOADS_DIR"];
    expect((await api("GET", "/platform/downloads")).body).toEqual({ windows: null, android: null });
    const dl = fs.mkdtempSync(path.join(os.tmpdir(), "dl-"));
    fs.writeFileSync(path.join(dl, "CosmeticDoctors-Setup-1.0.0.exe"), Buffer.alloc(2 * 1048576));
    fs.writeFileSync(path.join(dl, "CosmeticDoctors-1.0.0.apk"), "old");
    fs.utimesSync(path.join(dl, "CosmeticDoctors-1.0.0.apk"), new Date(2000, 1, 1), new Date(2000, 1, 1));
    fs.writeFileSync(path.join(dl, "CosmeticDoctors-1.1.0.apk"), "new");
    process.env["DOWNLOADS_DIR"] = dl;
    const apps = (await api("GET", "/platform/downloads")).body;
    delete process.env["DOWNLOADS_DIR"];
    expect(apps.windows).toEqual({ url: "/downloads/CosmeticDoctors-Setup-1.0.0.exe", file: "CosmeticDoctors-Setup-1.0.0.exe", version: "1.0.0", sizeMb: 2 });
    expect(apps.android).toMatchObject({ file: "CosmeticDoctors-1.1.0.apk", version: "1.1.0" });
    expect((await api("POST", "/clinic/purchase-requests", { planKey: "pro_monthly" }, c.token)).status).toBe(400);
    const pro = (await api("GET", "/platform-admin/plans", undefined, t)).body.plans.find((p: any) => p.key === "pro_monthly");
    await api("PUT", "/platform-admin/plans/pro_monthly", { ...pro, priceToman: 350000 }, t);
    const listed = (await api("GET", "/clinic/me", undefined, c.token)).body.plans;
    expect(listed.find((p: any) => p.key === "pro_monthly").priceToman).toBe(350000);
    const pubPro = (await api("GET", "/platform/plans")).body.plans.find((p: any) => p.key === "pro_monthly");
    expect(pubPro.priceToman).toBe(350000);
    expect(pubPro.features[0]).not.toBe("داشبورد"); // distinctive features first
    expect(JSON.stringify(pubPro)).not.toMatch(/bazaar|myket|sortOrder/);
    // a plan request and an SMS request can wait side by side
    expect((await api("POST", "/clinic/purchase-requests", { planKey: "pro_monthly" }, c.token)).status).toBe(201);
    const req = await api("POST", "/clinic/purchase-requests", { smsPackKey: "small", note: "۱۲۳۴" }, c.token);
    expect(req.status).toBe(201);
    const mine = (await api("GET", "/clinic/purchase-requests", undefined, c.token)).body as any[];
    expect(mine.map((r) => r.status)).toEqual(["pending", "pending"]);
    expect(mine.find((r) => r.sms_count === 2).plan_name).toContain("پیامک");

    const approve = await api("POST", `/platform-admin/purchase-requests/${req.body.id}/approve`, {}, t);
    expect(approve.status).toBe(200);
    expect(approve.body.smsExtra).toBe(2);
    expect((await api("GET", "/sms/credit", undefined, c.token)).body).toEqual({ ok: true, credit: 2 });
    // the clinic stays on its free period (no plan change)
    expect((await api("GET", "/clinic/me", undefined, c.token)).body.plan.key).toBe("trial");

    panelCalls.length = 0;
    expect((await tenants.withClinic(c.id, () => sendSms({ to: "09121113333", text: "سلام", eventType: "manual" }))).ok).toBe(true);
    expect((await api("GET", "/clinic/me", undefined, c.token)).body.plan.smsExtra).toBe(1);
    expect((await tenants.withClinic(c.id, () => sendSms({ to: "09121113333", text: "سلام", eventType: "manual" }))).ok).toBe(true);
    expect((await tenants.withClinic(c.id, () => sendSms({ to: "09121113333", text: "سلام", eventType: "manual" }))).ok).toBe(false);
    expect(panelCalls.filter((x) => x.endpoint === "SendSMS")).toHaveLength(2);

    // on a plan with a monthly quota, the quota goes first and bought SMS stay
    await api("PUT", `/platform-admin/tenants/${c.id}`, { addSms: 5 }, t);
    await api("PUT", `/platform-admin/tenants/${c.id}`, { planKey: "pro_monthly", extendDays: 30 }, t);
    await tenants.withClinic(c.id, () => sendSms({ to: "09121113333", text: "سلام", eventType: "manual" }));
    const after = (await api("GET", "/clinic/me", undefined, c.token)).body.plan;
    expect(after.smsExtra).toBe(5);
    expect(after.smsUsedThisMonth).toBe(3);
    // the owner can take some back, never below zero
    await api("PUT", `/platform-admin/tenants/${c.id}`, { addSms: -50 }, t);
    expect((await api("GET", `/platform-admin/tenants/${c.id}`, undefined, t)).body.smsExtra).toBe(0);
  });

  it("gives the free period to clinics already on the free plan", async () => {
    const t = await owner();
    const free = await makeClinic(t, "09120000091", { welcomeOffer: false });
    expect(free.summary.planKey).toBeNull();
    const r = await api("POST", "/platform-admin/welcome-offer/grant-free", {}, t);
    expect(r.status).toBe(200);
    expect(r.body.granted).toBeGreaterThanOrEqual(1);
    expect((await api("GET", "/clinic/me", undefined, free.token)).body.plan.key).toBe("trial");
    const stats = (await api("GET", "/platform-admin/stats", undefined, t)).body;
    expect(stats.trialClinics).toBeGreaterThanOrEqual(2);
    await api("PUT", "/platform-admin/welcome-offer", { enabled: false }, t);
    expect((await api("GET", "/platform/info")).body.welcomeText).toBe("");
    expect((await api("POST", "/platform-admin/welcome-offer/grant-free", {}, t)).status).toBe(400);
  });

  it("draws a locked page from an empty sample clinic: nothing of the clinic's data, nothing written", async () => {
    const t = await owner();
    const c = await makeClinic(t, "09129990097", { welcomeOffer: false });
    const preview = { "x-feature-preview": "1" };
    // while the clinic had the plan it stocked an item
    await api("PUT", `/platform-admin/tenants/${c.id}`, { planKey: "pro_monthly", extendDays: 30 }, t);
    expect((await api("POST", "/inventory", { name: "سرم", unit: "ویال", quantity: 5 }, c.token)).status).toBe(201);
    await api("PUT", `/platform-admin/tenants/${c.id}`, { planKey: null }, t);

    expect((await api("GET", "/inventory", undefined, c.token)).status).toBe(402);
    const seen = await api("GET", "/inventory", undefined, c.token, preview);
    expect(seen.status).toBe(200);
    expect(seen.body).toEqual([]);
    expect((await api("POST", "/inventory", { name: "x", unit: "عدد", quantity: 1 }, c.token, preview)).status).toBe(402);
    // free sections still read the clinic's own data with the header on
    expect((await api("GET", "/patients", undefined, c.token, preview)).status).toBe(200);
    // and once the plan is back, the clinic's item is there
    await api("PUT", `/platform-admin/tenants/${c.id}`, { planKey: "pro_monthly", extendDays: 30 }, t);
    expect((await api("GET", "/inventory", undefined, c.token, preview)).body.map((i: any) => i.name)).toEqual(["سرم"]);
  });

  it("logs in by picking the clinic, then the person; same staff names in two clinics are fine", async () => {
    const t = await owner();
    const a = await makeClinic(t, "09129990111");
    const b = await makeClinic(t, "09129990222");
    // owner: phone + password, no clinic code
    const own = await api("POST", "/auth/login", { username: "۰۹۱۲۹۹۹۰۱۱۱", password: "clinic-pass-1" });
    expect(own.status).toBe(200);
    expect((await api("GET", "/clinic/me", undefined, own.body.token)).body.clinic.id).toBe(a.id);
    expect((await api("POST", "/auth/login", { username: "09129990111", password: "wrong-pass" })).status).toBe(401);

    // both clinics can have a «منشی»: each person picks their clinic first, then their name
    expect((await api("PUT", `/platform-admin/tenants/${a.id}`, { planKey: "pro_monthly", extendDays: 30 }, t)).status).toBe(200);
    expect((await api("PUT", `/platform-admin/tenants/${b.id}`, { planKey: "pro_monthly", extendDays: 30 }, t)).status).toBe(200);
    expect((await api("POST", "/users", { username: "منشی", password: "same-pass-1", role: "staff", permissions: ["patients"] }, a.token)).status).toBe(201);
    expect((await api("POST", "/users", { username: "منشی", password: "same-pass-1", role: "staff", permissions: [] }, b.token)).status).toBe(201);

    const look = await api("POST", "/platform/clinic-lookup", { clinic: "۰۹۱۲ ۹۹۹ ۰۱۱۱" });
    expect(look.status).toBe(200);
    expect(look.body.code).toBe(a.summary.code);
    expect(look.body.users.map((u: any) => [u.username, u.owner])).toEqual([["09129990111", true], ["منشی", false]]);
    expect(JSON.stringify(look.body)).not.toContain("password");
    expect((await api("POST", "/platform/clinic-lookup", { clinic: b.summary.code })).body.name).toBe(b.summary.name);
    expect((await api("POST", "/platform/clinic-lookup", { clinic: "09120000000" })).status).toBe(404);

    const inA = await api("POST", "/auth/login", { clinicCode: look.body.code, username: "منشی", password: "same-pass-1" });
    expect(inA.status).toBe(200);
    expect((await api("GET", "/clinic/me", undefined, inA.body.token)).body.clinic.id).toBe(a.id);
    // without the clinic, the same name and password fit two clinics: the code is asked for
    const twice = await api("POST", "/auth/login", { username: "منشی", password: "same-pass-1" });
    expect(twice.status).toBe(409);
    expect(twice.body.code).toBe("clinic_code_required");

    // guessing passwords stops after 8 wrong tries
    for (let i = 0; i < 8; i++) {
      expect((await api("POST", "/auth/login", { clinicCode: a.summary.code, username: "منشی", password: `guess-${i}` })).status).toBe(401);
    }
    expect((await api("POST", "/auth/login", { clinicCode: a.summary.code, username: "منشی", password: "same-pass-1" })).status).toBe(429);
    (await import("../src/platform/throttle")).resetThrottle();
    expect((await api("POST", "/auth/login", { clinicCode: a.summary.code, username: "منشی", password: "same-pass-1" })).status).toBe(200);
  });
});
