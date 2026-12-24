import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";

// امکانات مدیر سامانه: بخش‌های دلخواه (رکورد، عکس، دسترسی، قفل پلن، یادآوری پیامکی)،
// اطلاعیه، چیدمان منو، کد تخفیف و درخواست خرید، پرداخت‌ها و پشتیبان کامل سرور.

vi.mock("../src/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), child: () => ({}) },
}));

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "../../../lib/db/migrations");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "platform-extras-test-"));
process.env.MULTI_TENANT = "1";
process.env.PLATFORM_DATA_DIR = tmpDir;
process.env.JWT_SECRET = "test-secret-for-multi-tenant";
process.env.PLATFORM_ADMIN_USERNAME = "owner";
process.env.PLATFORM_ADMIN_PASSWORD = "very-long-password";

let server: http.Server;
let base: string;
let otp: typeof import("../src/platform/otp");
let store: typeof import("../src/platform/store");
let tenantsMod: typeof import("../src/platform/tenants");

// پنل ملی‌پیامک جعلی: هر ارسال موفق است و ثبت می‌شود
const panelCalls: { endpoint: string; body: Record<string, unknown> }[] = [];
const realFetch = globalThis.fetch;

beforeAll(async () => {
  vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    if (u.includes("payamak-panel.com")) {
      const endpoint = u.split("/").pop()!;
      panelCalls.push({ endpoint, body: JSON.parse(String(init?.body ?? "{}")) });
      return new Response(JSON.stringify({ RetStatus: 1, Value: "12345678901234", StrRetStatus: "Ok" }), { status: 200 });
    }
    return realFetch(url, init);
  });

  store = await import("../src/platform/store");
  const plans = await import("../src/platform/plans");
  const tenants = await import("../src/platform/tenants");
  tenantsMod = tenants;
  const central = await import("../src/platform/central-sms");
  const admin = await import("../src/platform/admin-routes");
  otp = await import("../src/platform/otp");
  await store.ensurePlatformSchema();
  await (await import("../src/platform/sections")).ensureSectionsSchema();
  await (await import("../src/platform/extras")).ensureExtrasSchema();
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


async function raw(method: string, p: string, data: Buffer, token: string, type = "image/jpeg") {
  const res = await realFetch(`${base}${p}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": type }, body: data });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]);

let admin: string;
let clinic: { token: string; clinic: { code: string; name: string } };
let tenantId: number;
let sectionKey: string;
let patientId: number;

async function tomorrowTehran(): Promise<string> {
  const t = new Date(Date.now() + 210 * 60000 + 86400000);
  return t.toISOString().slice(0, 10);
}

describe("custom sections", () => {
  it("admin builds a section from a template", async () => {
    admin = (await api("POST", "/platform-admin/login", { username: "owner", password: "very-long-password" })).body.token;
    clinic = await signUp("09120000011", "مطب آزمون");
    tenantId = (await api("GET", "/platform-admin/tenants", undefined, admin)).body.data?.[0]?.id ??
      (await api("GET", "/platform-admin/tenants", undefined, admin)).body[0]?.id;
    expect(tenantId).toBeGreaterThan(0);

    const meta = await api("GET", "/platform-admin/sections", undefined, admin);
    expect(meta.status).toBe(200);
    const tpl = meta.body.templates.find((t: any) => t.id === "moles");
    expect((await api("POST", "/platform-admin/sections", { name: "x", fields: [] }, admin)).status).toBe(400);
    const created = await api("POST", "/platform-admin/sections", { ...tpl, name: "خال‌های پوستی" }, admin);
    expect(created.status).toBe(201);
    sectionKey = created.body.key;
    expect(sectionKey).toMatch(/^s_[0-9a-f]{8}$/);
    expect(created.body.fields.every((f: any) => /^f_[0-9a-f]{8}$/.test(f.key))).toBe(true);
    // ویرایش: کلید فیلدها حفظ می‌شود
    const renamed = await api("PUT", `/platform-admin/sections/${sectionKey}`, { ...created.body, name: "خال‌ها" }, admin);
    expect(renamed.body.fields.map((f: any) => f.key)).toEqual(created.body.fields.map((f: any) => f.key));
  });

  it("clinic adds, searches, edits, exports and deletes records", async () => {
    const list = await api("GET", "/custom-sections", undefined, clinic.token);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ key: sectionKey, locked: false, allowed: true });
    const fields = list.body[0].fields;
    const fk = (label: string) => fields.find((f: any) => f.label === label).key;

    const p = await api("POST", "/patients", { fileNumber: "7", name: "سارا رضایی", phone: "09123334444" }, clinic.token);
    patientId = p.body.id;
    const url = `/custom-sections/${sectionKey}/records`;
    expect((await api("POST", url, { data: { [fk("محل روی بدن")]: "صورت", [fk("تاریخ معاینه")]: "2026-01-01" } }, clinic.token)).body.message).toContain("بیمار");
    expect((await api("POST", url, { patientId, data: { [fk("محل روی بدن")]: "ماه" } }, clinic.token)).status).toBe(400);
    const ok = await api("POST", url, {
      patientId,
      data: { [fk("محل روی بدن")]: "صورت", [fk("اندازه")]: "۴", [fk("تاریخ معاینه")]: "2026-01-01", [fk("ویژگی‌ها")]: ["خارش", "نامعتبر"] },
    }, clinic.token);
    expect(ok.status).toBe(201);
    expect(ok.body.data[fk("اندازه")]).toBe(4);
    expect(ok.body.data[fk("ویژگی‌ها")]).toEqual(["خارش"]);
    expect(ok.body.patient.name).toBe("سارا رضایی");

    expect((await api("GET", `${url}?q=سارا`, undefined, clinic.token)).body.total).toBe(1);
    expect((await api("GET", `${url}?q=صورت`, undefined, clinic.token)).body.total).toBe(1);
    expect((await api("GET", `${url}?q=پشت`, undefined, clinic.token)).body.total).toBe(0);
    expect((await api("GET", `/custom-records/by-patient/${patientId}`, undefined, clinic.token)).body).toHaveLength(1);

    const upd = await api("PUT", `${url}/${ok.body.id}`, { patientId, data: { ...ok.body.data, [fk("اندازه")]: 6 } }, clinic.token);
    expect(upd.body.data[fk("اندازه")]).toBe(6);

    const csv = await api("GET", `/custom-sections/${sectionKey}/export`, undefined, clinic.token);
    expect(csv.status).toBe(200);
    expect(String(csv.body)).toContain("محل روی بدن");
    expect(String(csv.body)).toContain("سارا رضایی");

    expect((await api("DELETE", `${url}/${ok.body.id}`, undefined, clinic.token)).status).toBe(204);
    expect((await api("GET", url, undefined, clinic.token)).body.total).toBe(0);
  });

  it("stores photos, refuses other files and removes photos with the record", async () => {
    const up = await raw("POST", "/custom-files", JPEG, clinic.token);
    expect(up.status).toBe(201);
    expect((await raw("POST", "/custom-files", Buffer.from("<html>"), clinic.token, "text/html")).status).toBe(400);
    const got = await realFetch(`${base}/custom-files/${up.body.name}`, { headers: { authorization: `Bearer ${clinic.token}` } });
    expect(got.status).toBe(200);
    expect(Buffer.from(await got.arrayBuffer()).equals(JPEG)).toBe(true);

    const fields = (await api("GET", "/custom-sections", undefined, clinic.token)).body[0].fields;
    const fk = (label: string) => fields.find((f: any) => f.label === label).key;
    const rec = await api("POST", `/custom-sections/${sectionKey}/records`, {
      patientId, data: { [fk("محل روی بدن")]: "پشت", [fk("تاریخ معاینه")]: "2026-01-02", [fk("عکس")]: [up.body.name, "../../etc/passwd"] },
    }, clinic.token);
    expect(rec.body.data[fk("عکس")]).toEqual([up.body.name]);
    const file = path.join(tmpDir, "clinics", String(tenantId), "files", up.body.name);
    expect(fs.existsSync(file)).toBe(true);
    await api("DELETE", `/custom-sections/${sectionKey}/records/${rec.body.id}`, undefined, clinic.token);
    await new Promise((r) => setTimeout(r, 50));
    expect(fs.existsSync(file)).toBe(false);
  });

  it("locks a section to paid plans and lets staff in only with permission", async () => {
    const sec = (await api("GET", "/platform-admin/sections", undefined, admin)).body.sections[0];
    await api("PUT", `/platform-admin/sections/${sectionKey}`, { ...sec, plans: ["pro_monthly"] }, admin);
    const list = await api("GET", "/custom-sections", undefined, clinic.token);
    expect(list.body[0].locked).toBe(true);
    const locked = await api("GET", `/custom-sections/${sectionKey}/records`, undefined, clinic.token);
    expect(locked.status).toBe(402);
    expect(locked.body.code).toBe("subscription_required");

    await api("PUT", `/platform-admin/tenants/${tenantId}`, { planKey: "pro_monthly", extendDays: 30 }, admin);
    expect((await api("GET", `/custom-sections/${sectionKey}/records`, undefined, clinic.token)).status).toBe(200);

    await api("POST", "/users", { username: "nurse", password: "pass1234", role: "staff", permissions: ["patients"] }, clinic.token);
    const nurse = (await api("POST", "/auth/login", { clinicCode: clinic.clinic.code, username: "nurse", password: "pass1234" })).body.token;
    expect((await api("GET", `/custom-sections/${sectionKey}/records`, undefined, nurse)).status).toBe(403);
    expect((await api("GET", "/custom-sections", undefined, nurse)).body[0].allowed).toBe(false);
    const users = (await api("GET", "/users", undefined, clinic.token)).body;
    const n = users.find((u: any) => u.username === "nurse");
    await api("PUT", `/users/${n.id}`, { permissions: ["patients", `cs:${sectionKey}`] }, clinic.token);
    expect((await api("GET", `/custom-sections/${sectionKey}/records`, undefined, nurse)).status).toBe(200);

    // بخش مخصوص مطب دیگر دیده نمی‌شود
    await api("PUT", `/platform-admin/sections/${sectionKey}`, { ...sec, plans: null, tenantIds: [999999] }, admin);
    expect((await api("GET", "/custom-sections", undefined, clinic.token)).body).toHaveLength(0);
    expect((await api("GET", `/custom-sections/${sectionKey}/records`, undefined, clinic.token)).status).toBe(404);
    await api("PUT", `/platform-admin/sections/${sectionKey}`, { ...sec, plans: null, tenantIds: null }, admin);
  });

  it("sends the date reminder SMS once", async () => {
    await api("PUT", "/platform-admin/settings", { smsUsername: "u", smsPassword: "p", smsFrom: "3000", smsSendMode: "normal" }, admin);
    const fields = (await api("GET", "/custom-sections", undefined, clinic.token)).body[0].fields;
    const fk = (label: string) => fields.find((f: any) => f.label === label).key;
    await api("POST", `/custom-sections/${sectionKey}/records`, {
      patientId, data: { [fk("محل روی بدن")]: "سر", [fk("تاریخ معاینه")]: "2026-01-03", [fk("معاینهٔ بعدی")]: await tomorrowTehran() },
    }, clinic.token);
    const { runSectionReminders } = await import("../src/platform/section-reminders");
    const before = panelCalls.length;
    // ساعت ۲۳ تهران امروز (بعد از ساعت ارسال روزانه)
    const d = new Date(Date.now() + 210 * 60000);
    const at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 23, 0) - 210 * 60000;
    const sent = await tenantsMod.withClinic(tenantId, () => runSectionReminders(at));
    expect(sent).toBe(1);
    expect(panelCalls.length).toBe(before + 1);
    expect(JSON.stringify(panelCalls.at(-1)!.body)).toContain("سارا رضایی");
    expect(await tenantsMod.withClinic(tenantId, () => runSectionReminders(at))).toBe(0);
  });
});

describe("sections linked to services, staff and صندوق", () => {
  it("records a service payment in صندوق from a section and keeps it on edit", async () => {
    const tpl = (await api("GET", "/platform-admin/sections", undefined, admin)).body.templates.find((t: any) => t.id === "service_visit");
    // پرداخت بدون خدمت / بخش بدون بیمار پذیرفته نیست
    expect((await api("POST", "/platform-admin/sections", { ...tpl, fields: tpl.fields.filter((f: any) => f.type !== "service") }, admin)).status).toBe(400);
    expect((await api("POST", "/platform-admin/sections", { ...tpl, patientLink: "none" }, admin)).status).toBe(400);
    const sec = (await api("POST", "/platform-admin/sections", tpl, admin)).body;
    const fk = (type: string) => sec.fields.find((f: any) => f.type === type).key;
    const svc = (await api("POST", "/services", { name: "مزوتراپی", price: 1_500_000 }, clinic.token)).body;
    const doc = (await api("POST", "/staff", { name: "دکتر یاری" }, clinic.token)).body;
    const opts = await api("GET", `/custom-sections/${sec.key}/options`, undefined, clinic.token);
    expect(opts.body.services.map((s: any) => s.name)).toContain("مزوتراپی");
    expect(opts.body.staff.map((s: any) => s.name)).toContain("دکتر یاری");
    expect(opts.body.canPay).toBe(true);

    const url = `/custom-sections/${sec.key}/records`;
    const too = await api("POST", url, { patientId, data: { [fk("service")]: { id: svc.id }, [fk("payment")]: { record: true, amount: 2_000_000, method: "card" } } }, clinic.token);
    expect(too.status).toBe(400);
    const rec = await api("POST", url, {
      patientId,
      data: { [fk("service")]: { id: svc.id, price: "1,200,000" }, [fk("staff")]: { id: doc.id }, [fk("payment")]: { record: true, amount: 1_000_000, method: "card" } },
    }, clinic.token);
    expect(rec.status).toBe(201);
    expect(rec.body.data[fk("service")]).toEqual({ id: svc.id, name: "مزوتراپی", price: 1_200_000 });
    expect(rec.body.data[fk("staff")]).toEqual({ id: doc.id, name: "دکتر یاری" });
    const pay = rec.body.data[fk("payment")];
    expect(pay).toMatchObject({ amount: 1_000_000, method: "card" });
    expect(pay.paymentId).toBeGreaterThan(0);

    // در صندوق: پرداخت با نام بیمار و خدمت؛ نوبت تکمیل‌شده با همان پزشک و قیمت
    const payments = (await api("GET", "/payments", undefined, clinic.token)).body;
    const row = (Array.isArray(payments) ? payments : payments.data).find((p: any) => p.id === pay.paymentId);
    expect(row).toMatchObject({ amount: 1_000_000, originalAmount: 1_200_000, serviceName: "مزوتراپی", patientName: "سارا رضایی" });
    const appt = await tenantsMod.withClinic(tenantId, async () => {
      const { db, appointmentsTable } = await import("@workspace/db");
      const { eq } = await import("drizzle-orm");
      return db.select().from(appointmentsTable).where(eq(appointmentsTable.id, pay.appointmentId)).get();
    });
    expect(appt).toMatchObject({ status: "completed", staffId: doc.id, serviceId: svc.id, patientId });

    // ویرایش رکورد پرداخت را دوباره ثبت یا عوض نمی‌کند
    const upd = await api("PUT", `${url}/${rec.body.id}`, { patientId, data: { ...rec.body.data, [fk("payment")]: { record: true, amount: 5, method: "cash" } } }, clinic.token);
    expect(upd.status).toBe(200);
    expect(upd.body.data[fk("payment")]).toEqual(pay);
    const after = (await api("GET", "/payments", undefined, clinic.token)).body;
    expect((Array.isArray(after) ? after : after.data).filter((p: any) => p.notes?.includes(sec.name))).toHaveLength(1);

    // کارمند بدون دسترسی «صندوق» نمی‌تواند از بخش پرداخت ثبت کند
    await api("POST", "/users", { username: "assistant", password: "pass1234", role: "staff", permissions: [`cs:${sec.key}`] }, clinic.token);
    const as = (await api("POST", "/auth/login", { clinicCode: clinic.clinic.code, username: "assistant", password: "pass1234" })).body.token;
    expect((await api("GET", `/custom-sections/${sec.key}/options`, undefined, as)).body.canPay).toBe(false);
    const denied = await api("POST", url, { patientId, data: { [fk("service")]: { id: svc.id }, [fk("payment")]: { record: true, amount: 100, method: "cash" } } }, as);
    expect(denied.status).toBe(400);
    expect(denied.body.message).toContain("صندوق");
    expect((await api("POST", url, { patientId, data: { [fk("service")]: { id: svc.id } } }, as)).status).toBe(201);
    await api("DELETE", `/platform-admin/sections/${sec.key}`, undefined, admin);
  });
});

describe("announcements, menu, discounts and purchases", () => {
  it("shows announcements to the right clinics", async () => {
    await api("POST", "/platform-admin/announcements", { title: "به‌روزرسانی جدید", body: "امکانات تازه", target: "all" }, admin);
    await api("POST", "/platform-admin/announcements", { title: "فقط رایگان", target: "free" }, admin);
    const me = (await api("GET", "/clinic/me", undefined, clinic.token)).body;
    expect(me.announcements.map((a: any) => a.title)).toEqual(["به‌روزرسانی جدید"]);
    expect((await api("POST", "/platform-admin/announcements", { title: "", target: "all" }, admin)).status).toBe(400);
  });

  it("saves the menu layout for clinics", async () => {
    const m = await api("PUT", "/platform-admin/menu", { order: ["/patients", `cs:${sectionKey}`, "/"], hidden: ["/laser", "/", "bad"], labels: { "/laser": "لیزر موهای زائد" } }, admin);
    expect(m.body.hidden).toEqual(["/laser"]);
    const me = (await api("GET", "/clinic/me", undefined, clinic.token)).body;
    expect(me.menu.order[1]).toBe(`cs:${sectionKey}`);
    expect(me.menu.labels["/laser"]).toBe("لیزر موهای زائد");
  });

  it("buys a plan with a discount code and the admin approves it", async () => {
    await api("PUT", `/platform-admin/tenants/${tenantId}`, { planKey: null }, admin);
    expect((await api("POST", "/platform-admin/discount-codes", { code: "yalda", percent: 20, maxUses: 1 }, admin)).status).toBe(201);
    expect((await api("POST", "/platform-admin/discount-codes", { code: "both", percent: 10, amount: 5 }, admin)).status).toBe(400);
    const check = await api("POST", "/clinic/discount-check", { planKey: "pro_monthly", code: "Yalda" }, clinic.token);
    expect(check.body).toMatchObject({ price: 490000, finalPrice: 392000, code: "YALDA" });
    expect((await api("POST", "/clinic/discount-check", { planKey: "pro_monthly", code: "nope" }, clinic.token)).status).toBe(400);

    const reqd = await api("POST", "/clinic/purchase-requests", { planKey: "pro_monthly", discountCode: "YALDA", note: "۴ رقم آخر کارت ۱۲۳۴" }, clinic.token);
    expect(reqd.status).toBe(201);
    const pending = await api("GET", "/platform-admin/purchase-requests?status=pending", undefined, admin);
    expect(pending.body).toHaveLength(1);
    const ap = await api("POST", `/platform-admin/purchase-requests/${pending.body[0].id}/approve`, { method: "card" }, admin);
    expect(ap.status).toBe(200);
    expect((await api("POST", `/platform-admin/purchase-requests/${pending.body[0].id}/approve`, {}, admin)).status).toBe(409);

    const me = (await api("GET", "/clinic/me", undefined, clinic.token)).body;
    expect(me.plan.key).toBe("pro_monthly");
    const codes = (await api("GET", "/platform-admin/discount-codes", undefined, admin)).body;
    expect(codes.find((c: any) => c.code === "YALDA").used).toBe(1);
    // ظرفیت کد تمام شد
    expect((await api("POST", "/clinic/discount-check", { planKey: "pro_monthly", code: "YALDA" }, clinic.token)).status).toBe(400);
    const rev = (await api("GET", "/platform-admin/revenue", undefined, admin)).body;
    expect(rev.total).toBe(392000);
    expect((await api("GET", "/clinic/purchase-requests", undefined, clinic.token)).body[0].status).toBe("approved");
  });

  it("records a manual payment and grants the plan", async () => {
    const r = await api("POST", "/platform-admin/payments", { tenantId, amount: "4,900,000", method: "pos", planKey: "pro_yearly", grant: true }, admin);
    expect(r.status).toBe(201);
    const me = (await api("GET", "/clinic/me", undefined, clinic.token)).body;
    expect(me.plan.key).toBe("pro_yearly");
    expect((await api("GET", `/platform-admin/payments?tenantId=${tenantId}`, undefined, admin)).body.payments).toHaveLength(2);
  });
});

describe("server backups", () => {
  it("writes a full backup and serves it through a short-lived link", async () => {
    const run = await api("POST", "/platform-admin/backups/run", {}, admin);
    expect(run.status).toBe(201);
    const list = (await api("GET", "/platform-admin/backups", undefined, admin)).body;
    expect(list.backups[0].name).toBe(run.body.name);
    expect(list.disk.total).toBeGreaterThan(0);
    const link = (await api("POST", `/platform-admin/backups/${run.body.name}/link`, {}, admin)).body.url as string;
    const dl = await realFetch(base.replace(/\/api$/, "") + link);
    expect(dl.status).toBe(200);
    const bytes = Buffer.from(await dl.arrayBuffer());
    expect(bytes[0]).toBe(0x1f);
    expect(bytes[1]).toBe(0x8b);
    expect((await realFetch(`${base}/platform-admin/backup-download?token=bad`)).status).toBe(401);
    // محتوای فایل: رجیستری و پایگاه دادهٔ مطب
    const { execSync } = await import("node:child_process");
    const out = execSync(`tar -tzf ${path.join(tmpDir, "server-backups", run.body.name)}`).toString();
    expect(out).toContain("platform.db");
    expect(out).toContain(`clinics/${tenantId}/clinic.db`);
  });
});
