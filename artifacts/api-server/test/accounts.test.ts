import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";

// نسخهٔ آنلاین: روش‌های ثبت‌نام (موبایل + کد، موبایل + رمز، نام کاربری + رمز بدون شماره)،
// صفحهٔ امنیت حساب (افزودن شماره، ورود دو مرحله‌ای با پیامک، تغییر رمز) و دورهٔ رایگان یک‌باره.

vi.mock("../src/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), child: () => ({}) },
}));

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "../../../lib/db/migrations");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "accounts-test-"));
process.env.MULTI_TENANT = "1";
process.env.PLATFORM_DATA_DIR = tmpDir;
process.env.JWT_SECRET = "test-secret-for-accounts";
process.env.PLATFORM_ADMIN_USERNAME = "owner";
process.env.PLATFORM_ADMIN_PASSWORD = "very-long-password";

let server: http.Server;
let base: string;
let otp: typeof import("../src/platform/otp");
let store: typeof import("../src/platform/store");
let throttle: typeof import("../src/platform/throttle");
const realFetch = globalThis.fetch;

beforeAll(async () => {
  vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
    if (String(url).includes("payamak-panel.com")) {
      return new Response(JSON.stringify({ RetStatus: 1, Value: "12345678901234", StrRetStatus: "Ok" }), { status: 200 });
    }
    return realFetch(url, init);
  });

  // A registry made by an older version: owner_phone NOT NULL, one clinic, id sequence past it
  const old = createClient({ url: `file:${path.join(tmpDir, "platform.db")}` });
  await old.execute(`CREATE TABLE tenants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    owner_phone TEXT NOT NULL UNIQUE,
    owner_user_id INTEGER,
    status TEXT NOT NULL DEFAULT 'active',
    plan_key TEXT,
    plan_expires_at INTEGER,
    notes TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    last_seen_at INTEGER
  )`);
  await old.execute("INSERT INTO tenants (id, code, name, owner_phone) VALUES (5, '111111', 'مطب قدیمی', '09129999999')");
  await old.execute("UPDATE sqlite_sequence SET seq = 7 WHERE name = 'tenants'");
  old.close();

  store = await import("../src/platform/store");
  const plans = await import("../src/platform/plans");
  const tenants = await import("../src/platform/tenants");
  const central = await import("../src/platform/central-sms");
  const admin = await import("../src/platform/admin-routes");
  otp = await import("../src/platform/otp");
  throttle = await import("../src/platform/throttle");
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
  app.use(express.json());
  app.use("/api", resolveClinic);
  app.use("/api", platformRouter);
  app.use("/api", (await import("../src/platform/extras-routes")).default);
  app.use("/api", admin.default);
  app.use("/api", router);
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

  // دورهٔ رایگان خوش‌آمد روشن
  const t = (await api("POST", "/platform-admin/login", { username: "owner", password: "very-long-password" })).body.token;
  expect((await api("PUT", "/platform-admin/welcome-offer", { enabled: true, planKey: "trial", days: 30, text: "۱ ماه رایگان" }, t)).status).toBe(200);
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await new Promise<void>((r) => server.close(() => r()));
});

async function api(method: string, p: string, body?: unknown, token?: string) {
  const headers: Record<string, string> = {};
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

/** Each test starts with no codes waiting (no resend wait, no hourly cap). */
async function noCodes() {
  await store.exec("DELETE FROM otp_codes");
}

async function verifiedSignupToken(phone: string): Promise<string> {
  await noCodes();
  expect((await api("POST", "/platform/otp/request", { phone })).status).toBe(200);
  const v = await api("POST", "/platform/otp/verify", { phone, code: otp.lastOtpForTests!.code });
  expect(v.body.needsSignup).toBe(true);
  return v.body.signupToken;
}

async function planOf(token: string): Promise<string> {
  return (await api("GET", "/clinic/me", undefined, token)).body.plan.key;
}

describe("older registry", () => {
  it("lets owner_phone be empty, keeping clinics, ids and the id sequence", async () => {
    const cols = await store.q<{ name: string; notnull: number }>("PRAGMA table_info(tenants)");
    expect(cols.find((c) => c.name === "owner_phone")?.notnull).toBe(0);
    expect(cols.map((c) => c.name)).toEqual(expect.arrayContaining(["sms_extra", "owner_name", "welcome_pending"]));
    expect(await store.q1("SELECT id, name, owner_phone FROM tenants WHERE id = 5")).toMatchObject({ name: "مطب قدیمی", owner_phone: "09129999999" });
    const { lastId } = await store.exec("INSERT INTO tenants (code, name, owner_phone) VALUES ('222222', 'آزمایشی', NULL)");
    expect(lastId).toBe(8);
    await store.exec("DELETE FROM tenants WHERE id = 8");
    // its number already had its chance at the free period
    expect(await store.q1("SELECT 1 AS x FROM welcome_phones WHERE phone = '09129999999'")).toBeTruthy();
  });
});

describe("sign-up with mobile + password", () => {
  it("logs in afterwards with the number and password, no SMS and no clinic code", async () => {
    const signupToken = await verifiedSignupToken("09121110001");
    const short = await api("POST", "/platform/signup", { signupToken, clinicName: "مطب رمزدار", password: "short" });
    expect(short.status).toBe(400);
    const s = await api("POST", "/platform/signup", { signupToken, clinicName: "مطب رمزدار", password: "phone-pass-1", ownerName: "سارا احمدی" });
    expect(s.status).toBe(201);
    expect(await planOf(s.body.token)).toBe("trial");

    await noCodes();
    const login = await api("POST", "/auth/login", { username: "۰۹۱۲۱۱۱۰۰۰۱", password: "phone-pass-1" });
    expect(login.status).toBe(200);
    expect(await store.q("SELECT * FROM otp_codes")).toHaveLength(0);
    expect((await api("POST", "/auth/login", { username: "09121110001", password: "wrong-pass-1" })).status).toBe(401);
    expect((await store.q1<{ owner_name: string }>("SELECT owner_name FROM tenants WHERE owner_phone = '09121110001'"))?.owner_name).toBe("سارا احمدی");
  });
});

describe("sign-up with a username, without a mobile number", () => {
  let token = "";

  it("checks the username and password", async () => {
    throttle.resetThrottle();
    const bad = async (username: string, password = "user-pass-1") =>
      (await api("POST", "/platform/signup-username", { username, password, clinicName: "مطب" })).status;
    expect(await bad("ab")).toBe(400);
    expect(await bad("09121234567")).toBe(400);
    expect(await bad("1abc")).toBe(400);
    expect(await bad("نام")).toBe(400);
    expect(await bad("goodname", "admin123")).toBe(400);
  });

  it("makes the clinic; the free period waits for a confirmed number", async () => {
    const s = await api("POST", "/platform/signup-username", { username: "Rose.Clinic", password: "user-pass-1", clinicName: "مطب رز", ownerName: "مریم" });
    expect(s.status).toBe(201);
    token = s.body.token;
    expect(s.body.user.username).toBe("rose.clinic");
    expect(await planOf(token)).toBe("free");
    const sec = await api("GET", "/clinic/security", undefined, token);
    expect(sec.body).toMatchObject({ username: "rose.clinic", isOwner: true, phone: null, twoFactor: false, welcomePending: true });
    // its username is taken from now on, in any letter case
    expect((await api("POST", "/platform/signup-username", { username: "ROSE.CLINIC", password: "user-pass-1", clinicName: "مطب دیگر" })).status).toBe(409);
  });

  it("logs in with the username and password", async () => {
    const login = await api("POST", "/auth/login", { username: "Rose.Clinic", password: "user-pass-1" });
    expect(login.status).toBe(200);
    expect(login.body.user.username).toBe("rose.clinic");
  });

  it("gets the free period once a number is added and confirmed", async () => {
    await noCodes();
    expect((await api("POST", "/clinic/security/phone/request", { phone: "09121110001" }, token)).status).toBe(409); // another clinic's owner
    expect((await api("POST", "/clinic/security/phone/request", { phone: "09122220002" }, token)).status).toBe(200);
    expect((await api("POST", "/clinic/security/phone/verify", { phone: "09122220002", code: "00000" }, token)).status).toBe(401);
    const v = await api("POST", "/clinic/security/phone/verify", { phone: "09122220002", code: otp.lastOtpForTests!.code }, token);
    expect(v.status).toBe(200);
    expect(v.body.welcomeDays).toBe(30);
    expect(await planOf(token)).toBe("trial");
    expect((await api("GET", "/clinic/security", undefined, token)).body).toMatchObject({ phone: "09122220002", welcomePending: false });

    // now also: number + password, and number + SMS code
    expect((await api("POST", "/auth/login", { username: "09122220002", password: "user-pass-1" })).status).toBe(200);
    await noCodes();
    await api("POST", "/platform/otp/request", { phone: "09122220002" });
    const byCode = await api("POST", "/platform/otp/verify", { phone: "09122220002", code: otp.lastOtpForTests!.code });
    expect(byCode.body.needsSignup).toBe(false);
    expect(byCode.body.token).toBeTruthy();
  });

  it("gives the free period only once per number, even through another clinic", async () => {
    // the first clinic moves to a new number…
    await noCodes();
    await api("POST", "/clinic/security/phone/request", { phone: "09122220003" }, token);
    await api("POST", "/clinic/security/phone/verify", { phone: "09122220003", code: otp.lastOtpForTests!.code }, token);
    // …and a second username clinic confirms the old one: no second free period
    const s = await api("POST", "/platform/signup-username", { username: "second_clinic", password: "user-pass-2", clinicName: "مطب دوم" });
    expect(s.status).toBe(201);
    await noCodes();
    await api("POST", "/clinic/security/phone/request", { phone: "09122220002" }, s.body.token);
    const v = await api("POST", "/clinic/security/phone/verify", { phone: "09122220002", code: otp.lastOtpForTests!.code }, s.body.token);
    expect(v.status).toBe(200);
    expect(v.body.welcomeDays).toBeNull();
    expect(await planOf(s.body.token)).toBe("free");
  });

  it("limits sign-ups without a number from one internet connection", async () => {
    // two were made since the reset; the third is allowed, the fourth not
    expect((await api("POST", "/platform/signup-username", { username: "third_clinic", password: "user-pass-3", clinicName: "مطب سوم" })).status).toBe(201);
    expect((await api("POST", "/platform/signup-username", { username: "fourth_clinic", password: "user-pass-4", clinicName: "مطب چهارم" })).status).toBe(429);
    throttle.resetThrottle();
  });
});

describe("two-step login by SMS code", () => {
  let owner = "";
  let code = "";

  it("can't be turned on without a number or the right password", async () => {
    const s = await api("POST", "/platform/signup-username", { username: "safe_clinic", password: "safe-pass-1", clinicName: "مطب امن" });
    owner = s.body.token;
    code = s.body.clinic.code;
    expect((await api("PUT", "/clinic/security/two-factor", { enabled: true, password: "safe-pass-1" }, owner)).status).toBe(400);
    await noCodes();
    await api("POST", "/clinic/security/phone/request", { phone: "09123330001" }, owner);
    await api("POST", "/clinic/security/phone/verify", { phone: "09123330001", code: otp.lastOtpForTests!.code }, owner);
    expect((await api("PUT", "/clinic/security/two-factor", { enabled: true, password: "wrong" }, owner)).status).toBe(400);
    const on = await api("PUT", "/clinic/security/two-factor", { enabled: true, password: "safe-pass-1" }, owner);
    expect(on.status).toBe(200);
    expect((await api("GET", "/clinic/security", undefined, owner)).body.twoFactor).toBe(true);
  });

  it("asks for the texted code after the password", async () => {
    await noCodes();
    const first = await api("POST", "/auth/login", { username: "safe_clinic", password: "safe-pass-1" });
    expect(first.status).toBe(403);
    expect(first.body).toMatchObject({ code: "two_factor_required", phoneHint: "0912***0001" });
    expect(first.body.token).toBeUndefined();
    const sent = otp.lastOtpForTests!;
    expect(sent.phone).toBe("09123330001");
    // a wrong password never texts a code
    expect((await api("POST", "/auth/login", { username: "safe_clinic", password: "nope-nope-1" })).status).toBe(401);
    const wrong = await api("POST", "/auth/login", { username: "safe_clinic", password: "safe-pass-1", twoFactorCode: "00000" });
    expect(wrong.status).toBe(401);
    expect(wrong.body.code).toBe("two_factor_invalid");
    const ok = await api("POST", "/auth/login", { username: "safe_clinic", password: "safe-pass-1", twoFactorCode: sent.code });
    expect(ok.status).toBe(200);
    expect(ok.body.token).toBeTruthy();
    // a code works once
    expect((await api("POST", "/auth/login", { username: "safe_clinic", password: "safe-pass-1", twoFactorCode: sent.code })).status).toBe(401);
  });

  it("works for staff with their own number; the manager's new password for them turns it off", async () => {
    const created = await api("POST", "/users", { username: "monshi", password: "staff-pass-1", role: "staff", permissions: ["patients"] }, owner);
    expect(created.status).toBe(201);
    await noCodes();
    const staff = (await api("POST", "/auth/login", { clinicCode: code, username: "monshi", password: "staff-pass-1" })).body.token;
    const sec = await api("GET", "/clinic/security", undefined, staff);
    expect(sec.body).toMatchObject({ isOwner: false, phone: null });
    // a staff member's number is only theirs: it doesn't become the clinic's owner number
    await api("POST", "/clinic/security/phone/request", { phone: "09123330002" }, staff);
    await api("POST", "/clinic/security/phone/verify", { phone: "09123330002", code: otp.lastOtpForTests!.code }, staff);
    expect((await api("PUT", "/clinic/security/two-factor", { enabled: true, password: "staff-pass-1" }, staff)).status).toBe(200);
    expect((await store.q1<{ owner_phone: string }>("SELECT owner_phone FROM tenants WHERE code = ?", [code]))?.owner_phone).toBe("09123330001");

    await noCodes();
    const ask = await api("POST", "/auth/login", { clinicCode: code, username: "monshi", password: "staff-pass-1" });
    expect(ask.status).toBe(403);
    expect(otp.lastOtpForTests!.phone).toBe("09123330002");

    // lost phone: the manager sets a new password, and the next login needs no code
    const u = (await api("GET", "/users", undefined, owner)).body.find((x: any) => x.username === "monshi");
    expect((await api("PUT", `/users/${u.id}`, { password: "staff-pass-2" }, owner)).status).toBe(200);
    expect((await api("POST", "/auth/login", { clinicCode: code, username: "monshi", password: "staff-pass-2" })).status).toBe(200);
  });

  it("turns off with the password", async () => {
    await noCodes();
    const login = await api("POST", "/auth/login", { username: "safe_clinic", password: "safe-pass-1" });
    const full = await api("POST", "/auth/login", { username: "safe_clinic", password: "safe-pass-1", twoFactorCode: otp.lastOtpForTests!.code });
    expect(login.status).toBe(403);
    expect((await api("PUT", "/clinic/security/two-factor", { enabled: false, password: "safe-pass-1" }, full.body.token)).status).toBe(200);
    expect((await api("POST", "/auth/login", { username: "safe_clinic", password: "safe-pass-1" })).status).toBe(200);
  });
});

describe("changing one's own password", () => {
  it("needs the current password", async () => {
    const s = await api("POST", "/platform/signup-username", { username: "pass_clinic", password: "old-pass-11", clinicName: "مطب رمز" });
    const token = s.body.token;
    expect((await api("PUT", "/clinic/security/password", { current: "wrong", next: "new-pass-11" }, token)).status).toBe(400);
    expect((await api("PUT", "/clinic/security/password", { current: "old-pass-11", next: "short" }, token)).status).toBe(400);
    expect((await api("PUT", "/clinic/security/password", { current: "old-pass-11", next: "new-pass-11" }, token)).status).toBe(200);
    expect((await api("POST", "/auth/login", { username: "pass_clinic", password: "old-pass-11" })).status).toBe(401);
    expect((await api("POST", "/auth/login", { username: "pass_clinic", password: "new-pass-11" })).status).toBe(200);
  });
});

describe("closing a clinic without a paid plan", () => {
  it("closes everything but logging in and buying, until a paid plan; off by default", async () => {
    const t = (await api("POST", "/platform-admin/login", { username: "owner", password: "very-long-password" })).body.token;
    const s = await api("POST", "/platform/signup-username", { username: "closed_clinic", password: "closed-pass-1", clinicName: "مطب بسته" });
    const token = s.body.token;
    // default: the free plan's basic sections stay open
    expect((await api("GET", "/patients", undefined, token)).status).toBe(200);
    expect((await api("GET", "/clinic/me", undefined, token)).body.accessClosed).toBe(false);

    expect((await api("PUT", "/platform-admin/welcome-offer", { closeWhenUnpaid: true }, t)).body.closeWhenUnpaid).toBe(true);
    const blocked = await api("GET", "/patients", undefined, token);
    expect(blocked.status).toBe(402);
    expect(blocked.body.code).toBe("subscription_expired");
    expect((await api("GET", "/clinic/me", undefined, token)).body.accessClosed).toBe(true);
    expect((await api("GET", "/auth/me", undefined, token)).status).toBe(200);
    expect((await api("GET", "/clinic/security", undefined, token)).status).toBe(200);
    expect((await api("POST", "/auth/login", { username: "closed_clinic", password: "closed-pass-1" })).status).toBe(200);

    // a paid plan opens it again
    const id = (await store.q1<{ id: number }>("SELECT id FROM tenants WHERE name = 'مطب بسته'"))!.id;
    const plans = (await api("GET", "/platform-admin/plans", undefined, t)).body.plans as any[];
    const paid = plans.find((p) => !p.isFree && p.key !== "trial")!;
    expect((await api("PUT", `/platform-admin/tenants/${id}`, { planKey: paid.key, extendDays: 30 }, t)).status).toBe(200);
    expect((await api("GET", "/patients", undefined, token)).status).toBe(200);
    expect((await api("GET", "/clinic/me", undefined, token)).body.accessClosed).toBe(false);
    await api("PUT", "/platform-admin/welcome-offer", { closeWhenUnpaid: false }, t);
  });
});
