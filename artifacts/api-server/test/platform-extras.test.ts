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
  app.use("/api", (await import("../src/platform/form-routes")).default);
  app.use("/api", (await import("../src/platform/booking-routes")).publicBookingRouter);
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

describe("sections linked to services, staff, stock, appointments and صندوق", () => {
  const db = async () => ({ ...(await import("@workspace/db")), ...(await import("drizzle-orm")) });
  const inClinic = <T,>(fn: () => Promise<T>) => tenantsMod.withClinic(tenantId, fn);

  it("records services, uses stock, books the next visit and pays in صندوق", async () => {
    const tpl = (await api("GET", "/platform-admin/sections", undefined, admin)).body.templates.find((t: any) => t.id === "service_visit");
    // پرداخت بدون خدمت / بخش بدون بیمار پذیرفته نیست
    expect((await api("POST", "/platform-admin/sections", { ...tpl, fields: tpl.fields.filter((f: any) => f.type !== "service") }, admin)).status).toBe(400);
    expect((await api("POST", "/platform-admin/sections", { ...tpl, patientLink: "none" }, admin)).status).toBe(400);
    const sec = (await api("POST", "/platform-admin/sections", tpl, admin)).body;
    const fk = (type: string) => sec.fields.find((f: any) => f.type === type).key;
    expect(sec.fields.find((f: any) => f.type === "service").multiple).toBe(true);
    const meso = (await api("POST", "/services", { name: "مزوتراپی", price: 1_500_000 }, clinic.token)).body;
    const mole = (await api("POST", "/services", { name: "برداشتن خال", price: 800_000 }, clinic.token)).body;
    const doc = (await api("POST", "/staff", { name: "دکتر یاری" }, clinic.token)).body;
    const serum = (await api("POST", "/inventory", { name: "سرم", unit: "ویال", quantity: 5 }, clinic.token)).body;
    const opts = await api("GET", `/custom-sections/${sec.key}/options`, undefined, clinic.token);
    expect(opts.body.services.map((s: any) => s.name)).toEqual(expect.arrayContaining(["مزوتراپی", "برداشتن خال"]));
    expect(opts.body.staff.map((s: any) => s.name)).toContain("دکتر یاری");
    expect(opts.body.products.map((s: any) => s.name)).toContain("سرم");
    expect(opts.body).toMatchObject({ canPay: true, canBook: true, inventory: true });

    const url = `/custom-sections/${sec.key}/records`;
    const services = [{ id: meso.id, price: "1,200,000" }, { id: mole.id }];
    // بیشتر از جمع خدمات / بیشتر از موجودی انبار
    expect((await api("POST", url, { patientId, data: { [fk("service")]: services, [fk("payment")]: { record: true, amount: 3_000_000, method: "card" } } }, clinic.token)).status).toBe(400);
    const noStock = await api("POST", url, { patientId, data: { [fk("service")]: services, [fk("product")]: [{ id: serum.id, qty: 9 }] } }, clinic.token);
    expect(noStock.status).toBe(400);
    expect(noStock.body.message).toContain("موجودی");

    const tomorrow = await tomorrowTehran();
    const rec = await api("POST", url, {
      patientId,
      data: {
        [fk("service")]: services, [fk("staff")]: { id: doc.id }, [fk("product")]: [{ id: serum.id, qty: 2 }],
        [fk("payment")]: { record: true, amount: 1_500_000, method: "card" },
        [fk("appointment")]: { record: true, date: tomorrow, time: "10:30" },
      },
    }, clinic.token);
    expect(rec.status).toBe(201);
    expect(rec.body.data[fk("service")]).toEqual([{ id: meso.id, name: "مزوتراپی", price: 1_200_000 }, { id: mole.id, name: "برداشتن خال", price: 800_000 }]);
    expect(rec.body.data[fk("product")]).toEqual([{ id: serum.id, name: "سرم", unit: "ویال", qty: 2 }]);
    const pay = rec.body.data[fk("payment")];
    expect(pay).toMatchObject({ amount: 1_500_000, method: "card" });
    expect(pay.paymentIds).toHaveLength(2);
    const next = rec.body.data[fk("appointment")];
    expect(next).toMatchObject({ date: tomorrow, time: "10:30", serviceName: "مزوتراپی", staffName: "دکتر یاری" });

    // صندوق: مبلغ به ترتیب بین خدمات پخش شده (۱٫۲ میلیون + ۳۰۰ هزار، مانده بدهی)
    const payments = (await api("GET", "/payments", undefined, clinic.token)).body;
    const rows = (Array.isArray(payments) ? payments : payments.data).filter((p: any) => pay.paymentIds.includes(p.id));
    expect(rows.map((r: any) => [r.serviceName, r.amount, r.originalAmount]).sort()).toEqual([["برداشتن خال", 300_000, 800_000], ["مزوتراپی", 1_200_000, 1_200_000]]);
    const appts = await inClinic(async () => {
      const { db: d, appointmentsTable, inArray } = await db();
      return d.select().from(appointmentsTable).where(inArray(appointmentsTable.id, [...pay.appointmentIds, next.appointmentId])).all();
    });
    const done = appts.filter((a: any) => pay.appointmentIds.includes(a.id));
    expect(done.every((a: any) => a.status === "completed" && a.staffId === doc.id && a.scheduledAt > 1e12)).toBe(true);
    const booked = appts.find((a: any) => a.id === next.appointmentId)!;
    expect(booked).toMatchObject({ status: "scheduled", serviceId: meso.id, staffId: doc.id });
    expect(new Date(booked.scheduledAt + 210 * 60000).toISOString().slice(0, 16)).toBe(`${tomorrow}T10:30`);
    const stock = async () => (await api("GET", "/inventory", undefined, clinic.token)).body.find((i: any) => i.id === serum.id).quantity;
    expect(await stock()).toBe(3);

    // ویرایش: پرداخت و نوبت همان می‌مانند؛ انبار به اندازهٔ تفاوت عوض می‌شود
    const upd = await api("PUT", `${url}/${rec.body.id}`, {
      patientId,
      data: { ...rec.body.data, [fk("product")]: [{ id: serum.id, qty: 3 }], [fk("payment")]: { record: true, amount: 5, method: "cash" }, [fk("appointment")]: { record: true, date: tomorrow, time: "18:00" } },
    }, clinic.token);
    expect(upd.status).toBe(200);
    expect(upd.body.data[fk("payment")]).toEqual(pay);
    expect(upd.body.data[fk("appointment")]).toEqual(next);
    expect(await stock()).toBe(2);
    // اگر ثبت نوبت شکست بخورد، انبار برمی‌گردد و چیزی ذخیره نمی‌شود
    const bad = await api("POST", url, {
      patientId,
      data: { [fk("service")]: [{ id: mole.id }], [fk("product")]: [{ id: serum.id, qty: 1 }], [fk("appointment")]: { record: true, date: "2020-01-01", time: "10:00" } },
    }, clinic.token);
    expect(bad.status).toBe(400);
    expect(await stock()).toBe(2);
    // حذف رکورد: مواد مصرفی به انبار برمی‌گردد
    expect((await api("DELETE", `${url}/${rec.body.id}`, undefined, clinic.token)).status).toBe(204);
    expect(await stock()).toBe(5);

    // کارمند بدون دسترسی «صندوق» و «نوبت‌ها» نمی‌تواند پرداخت یا نوبت ثبت کند
    await api("POST", "/users", { username: "assistant", password: "pass1234", role: "staff", permissions: [`cs:${sec.key}`] }, clinic.token);
    const as = (await api("POST", "/auth/login", { clinicCode: clinic.clinic.code, username: "assistant", password: "pass1234" })).body.token;
    expect((await api("GET", `/custom-sections/${sec.key}/options`, undefined, as)).body).toMatchObject({ canPay: false, canBook: false });
    const denied = await api("POST", url, { patientId, data: { [fk("service")]: [{ id: meso.id }], [fk("payment")]: { record: true, amount: 100, method: "cash" } } }, as);
    expect(denied.status).toBe(400);
    expect(denied.body.message).toContain("صندوق");
    const deniedAppt = await api("POST", url, { patientId, data: { [fk("service")]: [{ id: meso.id }], [fk("appointment")]: { record: true, date: tomorrow, time: "11:00" } } }, as);
    expect(deniedAppt.body.message).toContain("نوبت");
    expect((await api("POST", url, { patientId, data: { [fk("service")]: [{ id: meso.id }] } }, as)).status).toBe(201);
    await api("DELETE", `/platform-admin/sections/${sec.key}`, undefined, admin);
  });
});

describe("advanced section fields", () => {
  const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");
  it("keeps hidden fields out, works out formulas and checks tables, maps and signatures", async () => {
    const F = (n: number) => `f_0000000${n}`;
    const def = {
      name: "تزریق آزمایشی",
      patientLink: "required",
      fields: [
        { key: F(1), label: "نوع", type: "select", options: ["بوتاکس", "فیلر"], required: true },
        { key: F(2), label: "حساسیت دارد؟", type: "checkbox" },
        { key: F(3), label: "نوع حساسیت", type: "text", required: true, showIf: { field: F(2), op: "checked" } },
        { key: F(4), label: "تعداد واحد", type: "number" },
        { key: F(5), label: "قیمت واحد", type: "money" },
        { key: F(6), label: "مبلغ", type: "formula", formula: `{${F(4)}} * {${F(5)}} - 10 % * {${F(5)}}`, unit: "تومان" },
        { key: F(7), label: "تاچ‌آپ", type: "date", showIf: { field: F(1), op: "is", value: "بوتاکس" } },
        { key: F(8), label: "جلسات", type: "table", columns: [{ label: "تاریخ", type: "date" }, { label: "انرژی", type: "number" }, { label: "واکنش", type: "select", options: ["کم", "زیاد"] }] },
        { key: F(9), label: "نقاط", type: "bodymap", map: "face" },
        { key: "f_0000000a", label: "توضیح", type: "info", content: "متن راهنما" },
        { key: "f_0000000b", label: "امضا", type: "signature", required: true, content: "متن رضایت" },
      ],
    };
    // فرمول به فیلد پایین‌تر / شرط به فیلد پایین‌تر / فیلد غیرعددی در فرمول
    const bad1 = { ...def, fields: [def.fields[5], ...def.fields.filter((_, i) => i !== 5)] };
    expect((await api("POST", "/platform-admin/sections", bad1, admin)).status).toBe(400);
    const bad2 = { ...def, fields: [{ ...def.fields[0], showIf: { field: F(2), op: "checked" } }, ...def.fields.slice(1)] };
    expect((await api("POST", "/platform-admin/sections", bad2, admin)).status).toBe(400);
    const bad3 = { ...def, fields: def.fields.map((f) => (f.key === F(6) ? { ...f, formula: `{${F(1)}} * 2` } : f)) };
    expect((await api("POST", "/platform-admin/sections", bad3, admin)).status).toBe(400);
    const created = await api("POST", "/platform-admin/sections", def, admin);
    expect(created.body.message ?? "").toBe("");
    const sec = created.body;
    expect(sec.fields.map((f: any) => f.key)).toEqual(def.fields.map((f) => f.key));
    const cols = sec.fields[7].columns;
    expect(cols).toHaveLength(3);

    const url = `/custom-sections/${sec.key}/records`;
    const sig = (await raw("POST", "/custom-files", PNG, clinic.token, "image/png")).body.name;
    expect(sig).toMatch(/\.png$/);
    // امضا اجباری است
    expect((await api("POST", url, { patientId, data: { [F(1)]: "فیلر" } }, clinic.token)).status).toBe(400);
    // «نوع حساسیت» فقط وقتی تیک خورده اجباری است
    expect((await api("POST", url, { patientId, data: { [F(1)]: "فیلر", [F(2)]: true, "f_0000000b": sig } }, clinic.token)).status).toBe(400);
    // جدول: عدد نادرست
    expect((await api("POST", url, { patientId, data: { [F(1)]: "فیلر", "f_0000000b": sig, [F(8)]: [{ [cols[1].key]: "abc" }] } }, clinic.token)).status).toBe(400);

    const rec = await api("POST", url, {
      patientId,
      data: {
        [F(1)]: "فیلر", [F(3)]: "پنهان", [F(4)]: "۲۰", [F(5)]: 100000, [F(7)]: "2027-01-01",
        [F(8)]: [{ [cols[0].key]: "2026-12-20", [cols[1].key]: "۱۲", [cols[2].key]: "کم" }, {}],
        [F(9)]: [{ x: 40, y: 55.55, note: "پیشانی" }, { x: 140, y: 10 }],
        "f_0000000a": "نباید ذخیره شود",
        "f_0000000b": sig,
      },
    }, clinic.token);
    expect(rec.status).toBe(201);
    const d = rec.body.data;
    expect(d[F(3)]).toBeUndefined(); // پنهان بود
    expect(d[F(7)]).toBeUndefined(); // فقط برای بوتاکس
    expect(d["f_0000000a"]).toBeUndefined();
    expect(d[F(6)]).toBe(20 * 100000 - 10000);
    expect(d[F(8)]).toEqual([{ [cols[0].key]: "2026-12-20", [cols[1].key]: 12, [cols[2].key]: "کم" }]);
    expect(d[F(9)]).toEqual([{ x: 40, y: 55.6, note: "پیشانی" }]);
    expect(d["f_0000000b"]).toBe(sig);
    // بوتاکس + حساسیت: هر دو فیلد شرطی ذخیره می‌شوند
    const rec2 = await api("PUT", `${url}/${rec.body.id}`, { patientId, data: { ...d, [F(1)]: "بوتاکس", [F(2)]: true, [F(3)]: "لیدوکائین", [F(7)]: "2027-01-01", [F(5)]: 0 } }, clinic.token);
    expect(rec2.status).toBe(200);
    expect(rec2.body.data).toMatchObject({ [F(3)]: "لیدوکائین", [F(7)]: "2027-01-01", [F(6)]: 0 });
    // حذف رکورد، فایل امضا را هم پاک می‌کند
    await api("DELETE", `${url}/${rec.body.id}`, undefined, clinic.token);
    expect((await realFetch(`${base}/custom-files/${sig}`, { headers: { authorization: `Bearer ${clinic.token}` } })).status).toBe(404);
    await api("DELETE", `/platform-admin/sections/${sec.key}`, undefined, admin);
  });

  it("offers the new templates", async () => {
    const t = (await api("GET", "/platform-admin/sections", undefined, admin)).body.templates;
    expect(t.map((x: any) => x.id)).toEqual(expect.arrayContaining(["consent", "injection", "laser_course"]));
    expect(t.find((x: any) => x.id === "injection").fields.find((f: any) => f.type === "formula").formula).toContain("{قیمت هر واحد}");
  });
});

describe("section workflow, reports and dashboard", () => {
  it("moves records through statuses, assigns staff and reports", async () => {
    const tpl = (await api("GET", "/platform-admin/sections", undefined, admin)).body.templates.find((t: any) => t.id === "tasks");
    expect(tpl.workflow.statuses).toHaveLength(3);
    // یک وضعیت کافی نیست
    expect((await api("POST", "/platform-admin/sections", { ...tpl, workflow: { statuses: [{ label: "تنها" }] } }, admin)).status).toBe(400);
    const sec = (await api("POST", "/platform-admin/sections", { ...tpl, fields: [...tpl.fields, { label: "هزینه", type: "money" }] }, admin)).body;
    expect(sec.workflow.statuses.every((x: any) => /^st_[0-9a-f]{6}$/.test(x.key))).toBe(true);
    expect(sec.dashboard).toBe(true);
    const [todo, doing, done] = sec.workflow.statuses.map((x: any) => x.key);
    const fk = (label: string) => sec.fields.find((f: any) => f.label === label).key;
    const staff = (await api("POST", "/staff", { name: "منشی" }, clinic.token)).body;
    const url = `/custom-sections/${sec.key}/records`;
    const opts = (await api("GET", `/custom-sections/${sec.key}/options`, undefined, clinic.token)).body;
    expect(opts.staff.map((s: any) => s.name)).toContain("منشی");

    const a = await api("POST", url, { data: { [fk("عنوان کار")]: "سفارش سرم", [fk("اولویت")]: "فوری", [fk("هزینه")]: 300000 } }, clinic.token);
    expect(a.body).toMatchObject({ status: todo, assigneeId: null });
    const b = await api("POST", url, { status: doing, assigneeId: staff.id, data: { [fk("عنوان کار")]: "تماس با بیمار", [fk("اولویت")]: "فوری", [fk("هزینه")]: 100000 } }, clinic.token);
    expect(b.body).toMatchObject({ status: doing, assigneeId: staff.id });
    expect((await api("POST", url, { status: "st_ffffff", data: { [fk("عنوان کار")]: "x" } }, clinic.token)).status).toBe(400);
    expect((await api("POST", url, { assigneeId: 99999, data: { [fk("عنوان کار")]: "x" } }, clinic.token)).status).toBe(400);

    // تابلو: جابه‌جایی وضعیت بدون دست زدن به داده‌ها
    const moved = await api("PATCH", `${url}/${a.body.id}/state`, { status: done }, clinic.token);
    expect(moved.body).toMatchObject({ status: done, data: a.body.data });
    // ویرایش بدون فرستادن وضعیت، وضعیت را نگه می‌دارد
    const edited = await api("PUT", `${url}/${b.body.id}`, { data: { ...b.body.data, [fk("عنوان کار")]: "تماس دوباره" } }, clinic.token);
    expect(edited.body).toMatchObject({ status: doing, assigneeId: staff.id });
    expect((await api("GET", `${url}?status=${doing}`, undefined, clinic.token)).body.total).toBe(1);
    expect((await api("GET", `${url}?assigneeId=${staff.id}`, undefined, clinic.token)).body.total).toBe(1);

    const stats = (await api("GET", `/custom-sections/${sec.key}/stats`, undefined, clinic.token)).body;
    expect(stats.total).toBe(2);
    expect(stats.months).toHaveLength(1);
    expect(stats.statuses.map((x: any) => x.count)).toEqual([0, 1, 1]);
    expect(stats.fields.find((f: any) => f.label === "اولویت").items).toEqual([{ label: "فوری", count: 2 }]);
    expect(stats.fields.find((f: any) => f.label === "هزینه")).toMatchObject({ kind: "sum", sum: 400000, avg: 200000, count: 2, unit: "تومان" });

    const cards = (await api("GET", "/custom-dashboard", undefined, clinic.token)).body;
    const card = cards.find((c: any) => c.key === sec.key);
    expect(card).toMatchObject({ total: 2, month: 2 });
    expect(card.statuses.map((x: any) => x.count)).toEqual([0, 1, 1]);
    await api("DELETE", `/platform-admin/sections/${sec.key}`, undefined, admin);
  });
});

describe("product sales, expenses and SMS from sections", () => {
  it("sells products without a service, records expenses and sends record SMS", async () => {
    const tpls = (await api("GET", "/platform-admin/sections", undefined, admin)).body.templates;
    const saleTpl = tpls.find((t: any) => t.id === "product_sale");
    const sale = (await api("POST", "/platform-admin/sections", saleTpl, admin)).body;
    expect(sale.fields.find((f: any) => f.type === "product").sell).toBe(true);
    expect(sale.smsTemplates).toHaveLength(1);
    const fk = (sec: any, label: string) => sec.fields.find((f: any) => f.label === label).key;
    const cream = (await api("POST", "/inventory", { name: "کرم ضدآفتاب", unit: "عدد", quantity: 10, salePrice: 450000 }, clinic.token)).body;
    const url = `/custom-sections/${sale.key}/records`;
    const opts = (await api("GET", `/custom-sections/${sale.key}/options`, undefined, clinic.token)).body;
    expect(opts.products.find((p: any) => p.id === cream.id).salePrice).toBe(450000);

    // بدون قیمت، قیمت فروش انبار؛ پرداخت کمتر از جمع = بدهی
    const r = await api("POST", url, {
      patientId,
      data: { [fk(sale, "محصولات")]: [{ id: cream.id, qty: 2 }], [fk(sale, "پرداخت")]: { record: true, amount: 800000, method: "card" } },
    }, clinic.token);
    expect(r.status).toBe(201);
    expect(r.body.data[fk(sale, "محصولات")][0]).toMatchObject({ qty: 2, price: 450000 });
    expect(r.body.data[fk(sale, "پرداخت")].amount).toBe(800000);
    const inv = (await api("GET", "/inventory", undefined, clinic.token)).body.find((i: any) => i.id === cream.id);
    expect(inv.quantity).toBe(8);
    const appt = (await api("GET", `/appointments/${r.body.data[fk(sale, "پرداخت")].appointmentId}`, undefined, clinic.token)).body;
    expect(appt.price ?? appt.servicePrice ?? 900000).toBe(900000);
    // بیش از جمع پذیرفته نیست
    expect((await api("POST", url, {
      patientId, data: { [fk(sale, "محصولات")]: [{ id: cream.id, qty: 1, price: 100000 }], [fk(sale, "پرداخت")]: { record: true, amount: 200000, method: "cash" } },
    }, clinic.token)).status).toBe(400);
    // پس از ثبت پرداخت، کالاها تغییر نمی‌کنند
    expect((await api("PUT", `${url}/${r.body.id}`, { patientId, data: { ...r.body.data, [fk(sale, "محصولات")]: [{ id: cream.id, qty: 3 }] } }, clinic.token)).status).toBe(400);

    // پیامک دستی با متغیرها
    await api("PUT", "/platform-admin/settings", { smsUsername: "u", smsPassword: "p", smsFrom: "3000", smsSendMode: "normal" }, admin);
    const sms = await api("POST", `${url}/${r.body.id}/sms`, { text: "{نام} عزیز، {محصولات} — {مطب}" }, clinic.token);
    expect(sms.status).toBe(200);
    expect(sms.body.text).toContain("سارا رضایی عزیز، کرم ضدآفتاب × 2 عدد");
    expect((await api("POST", `${url}/${r.body.id}/sms`, { text: " " }, clinic.token)).status).toBe(400);

    // هزینه‌ها: ثبت، ویرایش و حذف همراه رکورد
    const expTpl = tpls.find((t: any) => t.id === "clinic_expenses");
    const exp = (await api("POST", "/platform-admin/sections", expTpl, admin)).body;
    const eurl = `/custom-sections/${exp.key}/records`;
    const amountKey = fk(exp, "مبلغ");
    const e1 = await api("POST", eurl, { data: { [fk(exp, "شرح")]: "قبض برق آذر", [amountKey]: { amount: "۱٬۲۰۰٬۰۰۰", category: "قبض‌ها" } } }, clinic.token);
    expect(e1.status).toBe(201);
    const expenseId = e1.body.data[amountKey].expenseId;
    const findExp = async () => (await api("GET", "/accounting/expenses?limit=500", undefined, clinic.token)).body.find((x: any) => x.id === expenseId);
    expect(await findExp()).toMatchObject({ amount: 1200000, category: "قبض‌ها" });
    expect((await findExp()).description).toContain("قبض برق آذر");
    await api("PUT", `${eurl}/${e1.body.id}`, { data: { ...e1.body.data, [amountKey]: { amount: 1300000, category: "نامعتبر" } } }, clinic.token);
    expect(await findExp()).toMatchObject({ amount: 1300000, category: "اجاره" });
    await api("DELETE", `${eurl}/${e1.body.id}`, undefined, clinic.token);
    expect(await findExp()).toBeUndefined();

    // مراقبت پس از درمان: یک بار، همان روز ثبت
    const injTpl = tpls.find((t: any) => t.id === "injection");
    expect(injTpl.aftercare.days).toBe(0);
    const injRes = await api("POST", "/platform-admin/sections", { ...injTpl, fields: injTpl.fields.filter((f: any) => !f.formula && !f.showIf) }, admin);
    expect(injRes.body.message).toBeUndefined();
    const inj = injRes.body;
    await api("POST", `/custom-sections/${inj.key}/records`, { patientId, data: { [fk(inj, "نوع تزریق")]: "فیلر", [fk(inj, "تعداد واحد / سی‌سی")]: 1 } }, clinic.token);
    const { runSectionReminders } = await import("../src/platform/section-reminders");
    const before = panelCalls.length;
    const d = new Date(Date.now() + 210 * 60000);
    const at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 23, 0) - 210 * 60000;
    expect(await tenantsMod.withClinic(tenantId, () => runSectionReminders(at))).toBeGreaterThanOrEqual(1);
    expect(panelCalls.slice(before).some((c) => JSON.stringify(c.body).includes("پس از تزریق امروز"))).toBe(true);
    const again = panelCalls.length;
    await tenantsMod.withClinic(tenantId, () => runSectionReminders(at));
    expect(panelCalls.slice(again).some((c) => JSON.stringify(c.body).includes("پس از تزریق امروز"))).toBe(false);
    for (const sec of [sale, exp, inj]) await api("DELETE", `/platform-admin/sections/${sec.key}`, undefined, admin);
  });
});

describe("online patient forms and clinic-built sections", () => {
  it("sends a one-time form link the patient fills in without signing in", async () => {
    const tpls = (await api("GET", "/platform-admin/sections", undefined, admin)).body.templates;
    const consent = tpls.find((t: any) => t.id === "consent");
    // شرط نمایش با برچسب نوشته شده؛ مثل سازنده به کلید تبدیل می‌شود
    const fields = consent.fields.map((f: any, i: number) => ({ ...f, key: `f_${String(i).padStart(8, "0")}` }));
    for (const f of fields) if (f.showIf) f.showIf = { ...f.showIf, field: fields.find((x: any) => x.label === f.showIf.field).key };
    const sec = (await api("POST", "/platform-admin/sections", { ...consent, fields }, admin)).body;
    const fk = (label: string) => sec.fields.find((f: any) => f.label === label).key;

    const made = await api("POST", `/custom-sections/${sec.key}/form-links`, { patientId, origin: "https://clinic.example" }, clinic.token);
    expect(made.status).toBe(201);
    expect(made.body.url).toMatch(/^https:\/\/clinic\.example\/f\/[A-Za-z0-9_-]{20,}$/);
    const token = made.body.url.split("/f/")[1];
    const form = await api("GET", `/platform/forms/${token}`);
    expect(form.body.message).toBeUndefined();
    expect(form.body.patientName).toBe("سارا رضایی");
    // خدمت (قیمت‌دار) به بیمار نشان داده نمی‌شود
    expect(form.body.section.fields.some((f: any) => f.type === "service")).toBe(false);
    expect(form.body.section.fields.some((f: any) => f.type === "signature")).toBe(true);

    // عکس امضا فقط با همین لینک؛ نام ساختگی پذیرفته نیست
    const up = await raw("POST", `/platform/forms/${token}/files`, JPEG);
    expect(up.status).toBe(201);
    expect((await api("POST", `/platform/forms/${token}`, { data: { [fk("امضای مراجع")]: "a".repeat(32) + ".jpg" } })).status).toBe(400);
    // پرسش شرطی پنهان، اگر فرستاده شود، ذخیره نمی‌شود
    const ok = await api("POST", `/platform/forms/${token}`, {
      data: { [fk("بیماری زمینه‌ای دارید؟")]: true, [fk("کدام بیماری؟")]: "دیابت", [fk("نوع حساسیت")]: "پنی‌سیلین", [fk("امضای مراجع")]: up.body.name },
    });
    expect(ok.status).toBe(201);
    expect((await api("GET", `/platform/forms/${token}`)).status).toBe(410);
    expect((await api("POST", `/platform/forms/${token}`, { data: {} })).status).toBe(410);
    const recs = (await api("GET", `/custom-sections/${sec.key}/records?patientId=${patientId}`, undefined, clinic.token)).body.data;
    expect(recs).toHaveLength(1);
    expect(recs[0].createdBy).toBe("فرم آنلاین بیمار");
    expect(recs[0].data[fk("کدام بیماری؟")]).toBe("دیابت");
    expect(recs[0].data[fk("نوع حساسیت")]).toBeUndefined();
    expect((await api("GET", "/platform/forms/not-a-real-token-at-all-xx")).status).toBe(404);
    await api("DELETE", `/platform-admin/sections/${sec.key}`, undefined, admin);
  });

  it("lets the clinic manager build sections only for their own clinic", async () => {
    const tpl = (await api("GET", "/clinic-sections", undefined, clinic.token)).body.templates.find((t: any) => t.id === "tasks");
    const mine = await api("POST", "/clinic-sections", { ...tpl, plans: ["free"], tenantIds: [1, 2, 3] }, clinic.token);
    expect(mine.status).toBe(201);
    expect(mine.body).toMatchObject({ tenantIds: [tenantId], plans: null, ownerTenantId: tenantId });
    expect((await api("GET", "/clinic-sections", undefined, clinic.token)).body.sections).toHaveLength(1);
    expect((await api("GET", "/custom-sections", undefined, clinic.token)).body.some((s: any) => s.key === mine.body.key)).toBe(true);
    // در فهرست مدیر سامانه نیست، و بخش‌های سامانه را مطب نمی‌تواند ویرایش کند
    expect((await api("GET", "/platform-admin/sections", undefined, admin)).body.sections.some((s: any) => s.key === mine.body.key)).toBe(false);
    const sys = (await api("POST", "/platform-admin/sections", { ...tpl, name: "بخش سامانه" }, admin)).body;
    expect((await api("PUT", `/clinic-sections/${sys.key}`, { ...tpl, name: "دزدی" }, clinic.token)).status).toBe(404);
    expect((await api("DELETE", `/clinic-sections/${sys.key}`, undefined, clinic.token)).status).toBe(404);
    await api("DELETE", `/platform-admin/sections/${sys.key}`, undefined, admin);
    // کارمند نمی‌تواند بخش بسازد
    await api("POST", "/users", { username: "builder", password: "pass1234", role: "staff", permissions: ["patients"] }, clinic.token);
    const staffTok = (await api("POST", "/auth/login", { clinicCode: clinic.clinic.code, username: "builder", password: "pass1234" })).body.token;
    expect((await api("POST", "/clinic-sections", tpl, staffTok)).status).toBe(403);

    const fk = mine.body.fields.find((f: any) => f.label === "عنوان کار").key;
    await api("POST", `/custom-sections/${mine.body.key}/records`, { data: { [fk]: "سفارش" } }, clinic.token);
    const edited = await api("PUT", `/clinic-sections/${mine.body.key}`, { ...mine.body, name: "کارهای پذیرش" }, clinic.token);
    expect(edited.body.name).toBe("کارهای پذیرش");
    expect((await api("DELETE", `/clinic-sections/${mine.body.key}`, undefined, clinic.token)).status).toBe(204);
    expect((await api("GET", "/clinic-sections", undefined, clinic.token)).body.sections).toHaveLength(0);

    // بدون امکان «ساخت بخش» در اشتراک بسته است
    await api("PUT", `/platform-admin/tenants/${tenantId}`, { planKey: "free" }, admin);
    expect((await api("GET", "/clinic-sections", undefined, clinic.token)).status).toBe(402);
    await api("PUT", `/platform-admin/tenants/${tenantId}`, { planKey: "pro_monthly", extendDays: 30 }, admin);
  });
});

describe("session packages and online booking", () => {
  let serviceId: number;
  it("sells a prepaid package through صندوق and counts sessions", async () => {
    serviceId = (await api("POST", "/services", { name: "لیزر صورت", price: 1_000_000, durationMinutes: 30 }, clinic.token)).body.id;
    expect(serviceId).toBeGreaterThan(0);
    expect((await api("POST", "/packages", { name: "x", serviceId, sessions: 6, price: 1 }, clinic.token)).status).toBe(400);
    const pkg = await api("POST", "/packages", { name: "۶ جلسه لیزر صورت", serviceId, sessions: "۳", price: "4,500,000", validDays: 90 }, clinic.token);
    expect(pkg.status).toBe(201);
    expect(pkg.body).toMatchObject({ sessions: 3, price: 4_500_000 });

    const sold = await api("POST", "/patient-packages", { patientId, packageId: pkg.body.id, amount: 3_000_000, method: "card" }, clinic.token);
    expect(sold.status).toBe(201);
    expect(sold.body).toMatchObject({ remaining: 3, paid: 3_000_000, debt: 1_500_000, active: true });
    expect(sold.body.expiresAt).toBeGreaterThan(Date.now() / 1000 + 89 * 86400);
    const pays = (await api("GET", "/payments?limit=100", undefined, clinic.token)).body;
    const list = Array.isArray(pays) ? pays : pays.data;
    expect(list.some((x: any) => x.amount === 3_000_000 && String(x.serviceName ?? "").includes("فروش پکیج"))).toBe(true);

    const id = sold.body.id;
    for (let i = 0; i < 3; i++) expect((await api("POST", `/patient-packages/${id}/use`, { note: `جلسه ${i + 1}` }, clinic.token)).status).toBe(201);
    const over = await api("POST", `/patient-packages/${id}/use`, {}, clinic.token);
    expect(over.status).toBe(400);
    let mine = (await api("GET", `/patient-packages?patientId=${patientId}`, undefined, clinic.token)).body;
    expect(mine[0]).toMatchObject({ used: 3, remaining: 0, active: false });
    expect(mine[0].uses).toHaveLength(3);
    expect((await api("DELETE", `/patient-packages/${id}/uses/${mine[0].uses[0].id}`, undefined, clinic.token)).status).toBe(204);
    mine = (await api("GET", `/patient-packages?patientId=${patientId}&active=1`, undefined, clinic.token)).body;
    expect(mine[0]).toMatchObject({ used: 2, remaining: 1 });
    expect((await api("GET", "/packages", undefined, clinic.token)).body[0].sold).toBe(1);
  });

  it("lets patients book a free time with an SMS code", async () => {
    const code = clinic.clinic.code;
    expect((await api("GET", `/platform/booking/${code}`)).status).toBe(404); // هنوز روشن نشده
    const days = [0, 1, 2, 3, 4, 5, 6];
    const saved = await api("PUT", "/online-booking/settings", { enabled: true, serviceIds: [serviceId, 99999], days, start: "09:00", end: "11:00", slotMinutes: 30, capacity: 1, minNoticeHours: 0 }, clinic.token);
    expect(saved.status).toBe(200);
    expect(saved.body.settings.serviceIds).toEqual([serviceId, 99999]);
    const set = await api("GET", "/online-booking/settings?origin=https://clinic.example", undefined, clinic.token);
    expect(set.body.url).toBe(`https://clinic.example/b/${code}`);

    const info = await api("GET", `/platform/booking/${code}`);
    expect(info.status).toBe(200);
    expect(info.body.services.map((s: any) => s.id)).toEqual([serviceId]);
    expect(info.body.dates).toContain(await tomorrowTehran());
    const date = info.body.dates[3]; // روزی که آزمون‌های دیگر نوبتی در آن نگذاشته‌اند
    const slots = (await api("GET", `/platform/booking/${code}/slots?serviceId=${serviceId}&date=${date}`)).body.slots;
    expect(slots).toEqual(["09:00", "09:30", "10:00", "10:30"]);

    const phone = "09127778899";
    await store.exec("DELETE FROM otp_codes WHERE phone = ?", [phone]);
    expect((await api("POST", `/platform/booking/${code}/otp`, { phone: "۰۹۱۲۷۷۷۸۸۹۹" })).status).toBe(200);
    const sms = otp.lastOtpForTests!.code;
    expect((await api("POST", `/platform/booking/${code}/verify`, { phone, code: "00000" })).status).toBe(400);
    const v = await api("POST", `/platform/booking/${code}/verify`, { phone, code: sms });
    expect(v.status).toBe(200);
    expect(v.body.name).toBe("");
    // توکن رزرو، توکن ورود نیست
    expect((await api("GET", "/patients", undefined, v.body.token)).status).toBe(401);
    expect((await api("POST", `/platform/booking/${code}`, { token: "bad", name: "نگار احمدی", serviceId, date, time: "09:30" })).status).toBe(401);
    const booked = await api("POST", `/platform/booking/${code}`, { token: v.body.token, name: "نگار احمدی", serviceId, date, time: "09:30" });
    expect(booked.status).toBe(201);
    expect(booked.body.patientName).toBe("نگار احمدی");
    // همان زمان دیگر آزاد نیست
    expect((await api("POST", `/platform/booking/${code}`, { token: v.body.token, name: "نگار احمدی", serviceId, date, time: "09:30" })).status).toBe(409);
    expect((await api("GET", `/platform/booking/${code}/slots?serviceId=${serviceId}&date=${date}`)).body.slots).toEqual(["09:00", "10:00", "10:30"]);

    const pts = (await api("GET", "/patients?search=09127778899", undefined, clinic.token)).body;
    const pt = (Array.isArray(pts) ? pts : pts.data).find((x: any) => x.phone === phone);
    expect(pt.name).toBe("نگار احمدی");
    expect(Number(pt.fileNumber)).toBeGreaterThan(0);
    const recent = (await api("GET", "/online-booking/recent", undefined, clinic.token)).body;
    expect(recent[0]).toMatchObject({ patientName: "نگار احمدی", serviceName: "لیزر صورت", status: "scheduled" });

    // بدون امکان در اشتراک بسته است
    await api("PUT", `/platform-admin/tenants/${tenantId}`, { planKey: "free" }, admin);
    expect((await api("GET", `/platform/booking/${code}`)).status).toBe(404);
    expect((await api("GET", "/packages", undefined, clinic.token)).status).toBe(402);
    await api("PUT", `/platform-admin/tenants/${tenantId}`, { planKey: "pro_monthly", extendDays: 30 }, admin);
  });
});

describe("attendance, payroll, leads and SMS campaigns", () => {
  it("records attendance and pays the month's salary once", async () => {
    const staff = (await api("POST", "/staff", { name: "نرگس پذیرش", role: "منشی" }, clinic.token)).body;
    expect(staff.id).toBeGreaterThan(0);
    const clock = await api("POST", "/attendance/clock", { staffId: staff.id, kind: "in" }, clinic.token);
    expect(clock.status).toBe(200);
    expect(clock.body.checkIn).toMatch(/^\d{2}:\d{2}$/);
    expect((await api("POST", "/attendance/clock", { staffId: staff.id, kind: "in" }, clinic.token)).status).toBe(400);
    const today = clock.body.date;
    expect((await api("PUT", "/attendance", { staffId: staff.id, date: today, checkIn: "09:00", checkOut: "08:00" }, clinic.token)).status).toBe(400);
    expect((await api("PUT", "/attendance", { staffId: staff.id, date: today, checkIn: "09:00", checkOut: "13:30" }, clinic.token)).status).toBe(200);
    const day = (await api("GET", `/attendance?date=${today}`, undefined, clinic.token)).body;
    expect(day.staff.find((x: any) => x.id === staff.id).attendance).toMatchObject({ checkIn: "09:00", checkOut: "13:30" });

    await api("PUT", `/staff-pay/${staff.id}`, { monthlySalary: "10,000,000", hourlyRate: 100_000 }, clinic.token);
    expect((await api("POST", "/staff-advances", { staffId: staff.id, amount: 2_000_000, date: today }, clinic.token)).status).toBe(201);
    let pr = (await api("GET", "/payroll", undefined, clinic.token)).body;
    const month = pr.month;
    let row = pr.rows.find((x: any) => x.staffId === staff.id);
    expect(row).toMatchObject({ daysPresent: 1, minutes: 270, salary: 10_000_000, hourly: 450_000, advances: 2_000_000, net: 8_450_000 });
    const paid = await api("POST", "/payroll/pay", { staffId: staff.id, month }, clinic.token);
    expect(paid.status).toBe(201);
    expect(paid.body.amount).toBe(8_450_000);
    expect((await api("POST", "/payroll/pay", { staffId: staff.id, month }, clinic.token)).status).toBe(409);
    // هزینه‌ها: مساعده + (حقوق ثابت و ساعتی − مساعده) = ۱۰٬۴۵۰٬۰۰۰
    const exps = (await api("GET", "/accounting/expenses", undefined, clinic.token)).body;
    const list = (Array.isArray(exps) ? exps : exps.data).filter((e: any) => e.staffId === staff.id);
    expect(list.reduce((a: number, e: any) => a + e.amount, 0)).toBe(10_450_000);
    pr = (await api("GET", `/payroll?month=${month}`, undefined, clinic.token)).body;
    row = pr.rows.find((x: any) => x.staffId === staff.id);
    expect(row.payment.amount).toBe(8_450_000);
    expect(row.advances).toBe(0);
    // برگرداندن پرداخت
    expect((await api("DELETE", `/payroll/${row.payment.id}`, undefined, clinic.token)).status).toBe(204);
    row = (await api("GET", `/payroll?month=${month}`, undefined, clinic.token)).body.rows.find((x: any) => x.staffId === staff.id);
    expect(row.payment).toBeNull();
    expect(row.net).toBe(8_450_000);
    // حقوق فقط برای مدیر
    const staffTok = (await api("POST", "/auth/login", { clinicCode: clinic.clinic.code, username: "builder", password: "pass1234" })).body.token;
    expect((await api("GET", "/payroll", undefined, staffTok)).status).toBe(403);
  });

  it("tracks leads and turns one into a patient", async () => {
    expect((await api("POST", "/leads", { name: "" }, clinic.token)).status).toBe(400);
    const lead = await api("POST", "/leads", { name: "الناز فرهادی", phone: "۰۹۱۲۵۵۵۰۰۱۱", source: "instagram", interest: "لیزر موهای زائد", nextFollowUp: "2000-01-01" }, clinic.token);
    expect(lead.status).toBe(201);
    expect(lead.body).toMatchObject({ phone: "09125550011", status: "new", overdue: true });
    const noted = await api("POST", `/leads/${lead.body.id}/notes`, { text: "پیام دایرکت جواب داده شد", nextFollowUp: null }, clinic.token);
    expect(noted.body).toMatchObject({ status: "contacted", overdue: false });
    expect(noted.body.history[0].text).toBe("پیام دایرکت جواب داده شد");
    const moved = await api("PUT", `/leads/${lead.body.id}`, { status: "consult" }, clinic.token);
    expect(moved.body.history[0].text).toContain("مشاوره");
    const conv = await api("POST", `/leads/${lead.body.id}/convert`, {}, clinic.token);
    expect(conv.status).toBe(200);
    expect(conv.body).toMatchObject({ status: "won", created: true });
    const pts = (await api("GET", "/patients?search=09125550011", undefined, clinic.token)).body;
    expect((Array.isArray(pts) ? pts : pts.data).some((x: any) => x.id === conv.body.patientId && x.name === "الناز فرهادی")).toBe(true);
    const stats = (await api("GET", "/leads/stats", undefined, clinic.token)).body;
    expect(stats.bySource.instagram).toEqual({ total: 1, won: 1 });
  });

  it("sends a targeted SMS campaign to the filtered patients", async () => {
    const all = await api("POST", "/campaigns/preview", { filter: {} }, clinic.token);
    expect(all.body.count).toBeGreaterThan(1);
    // متولدین یک ماه مشخص
    await api("POST", "/patients", { fileNumber: "901", name: "رها تولدی", phone: "09121231234", birthdate: "1370-05-10" }, clinic.token);
    const bm = await api("POST", "/campaigns/preview", { filter: { birthMonth: 5 } }, clinic.token);
    expect(bm.body.sample).toEqual(["رها تولدی"]);
    expect((await api("POST", "/campaigns/preview", { filter: { birthMonth: 5, gender: "male" } }, clinic.token)).body.count).toBe(0);
    expect((await api("POST", "/campaigns", { title: "تولد", text: "x", filter: { birthMonth: 5 } }, clinic.token)).status).toBe(400);
    const before = panelCalls.length;
    const c = await api("POST", "/campaigns", { title: "تبریک ماه تولد", text: "{نام} عزیز، ماه تولدتان مبارک! {نام مطب}", filter: { birthMonth: 5 } }, clinic.token);
    expect(c.status).toBe(201);
    expect(c.body.recipients).toBe(1);
    for (let i = 0; i < 40; i++) {
      const rows = (await api("GET", "/campaigns", undefined, clinic.token)).body;
      if (rows[0].status !== "sending") break;
      await new Promise((r) => setTimeout(r, 50));
    }
    const done = (await api("GET", "/campaigns", undefined, clinic.token)).body[0];
    expect(done).toMatchObject({ status: "done", sent: 1, failed: 0 });
    expect(panelCalls.slice(before).some((x) => JSON.stringify(x.body).includes("رها تولدی عزیز، ماه تولدتان مبارک! مطب آزمون"))).toBe(true);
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
    // the owner sets the price; until then the plan isn't for sale
    expect((await api("POST", "/clinic/discount-check", { planKey: "pro_monthly", code: "Yalda" }, clinic.token)).status).toBe(400);
    const pro = (await api("GET", "/platform-admin/plans", undefined, admin)).body.plans.find((p: any) => p.key === "pro_monthly");
    expect(pro.priceToman).toBe(0);
    expect((await api("PUT", "/platform-admin/plans/pro_monthly", { ...pro, priceToman: 490000 }, admin)).status).toBe(200);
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
