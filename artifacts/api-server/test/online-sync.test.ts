import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";

// «دریافت از نسخهٔ آنلاین» در نسخهٔ آفلاین: هرچه سایت دارد و این کامپیوتر ندارد اضافه می‌شود؛
// چیزی از این‌جا پاک یا عوض نمی‌شود. «سایت» این‌جا یک سرور آزمایشی است که مثل سایت واقعی
// ورود (با کد پیامکی)، دانلود پشتیبان و عکس‌ها را جواب می‌دهد.

vi.mock("../src/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "../../../lib/db/migrations");
const PHOTO = "0123456789abcdef0123456789abcdef.jpg";

let dbModule: typeof import("@workspace/db");
let offline: http.Server;
let site: http.Server;
let base = "";
let siteUrl = "";
let admin = "";
let onlineBackup: any;
const siteCalls: string[] = [];

async function api(method: string, p: string, body?: unknown) {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: { authorization: `Bearer ${admin}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}
const sql = (q: string, args: unknown[] = []) => dbModule.db.$client.execute({ sql: q, args: args as never });
const one = async (q: string, args: unknown[] = []) => (await sql(q, args)).rows[0] as any;

beforeAll(async () => {
  delete process.env.MULTI_TENANT;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "online-sync-test-"));
  process.env.SQLITE_DB_PATH = path.join(tmp, "clinic.db");
  dbModule = await import("@workspace/db");
  await dbModule.runMigrations(MIGRATIONS_DIR);
  const auth = await import("../src/lib/auth");
  const { default: router } = await import("../src/routes");
  const { db, usersTable, patientsTable, servicesTable, staffTable, appointmentsTable, packagesTable, patientPackagesTable, leadsTable, staffAttendanceTable } = dbModule;
  const [u] = await db.insert(usersTable).values({ username: "boss", password: "x", role: "admin", permissions: "[]", isActive: true }).returning();
  admin = auth.signToken({ sub: u.id, username: "boss", role: "admin", permissions: [] });

  const app = express();
  app.use(express.json({ limit: "20mb" }));
  app.use("/api", router);
  offline = http.createServer(app);
  await new Promise<void>((r) => offline.listen(0, r));
  base = `http://127.0.0.1:${(offline.address() as AddressInfo).port}/api`;

  // ── «اطلاعات سایت»: همه‌چیز را یک بار این‌جا می‌سازیم و پشتیبانش را برمی‌داریم ──
  const [a] = await db.insert(patientsTable).values({ fileNumber: "100", name: "مریم (نام قدیمی)", phone: "09120000001" }).returning();
  const [b] = await db.insert(patientsTable).values({ fileNumber: "101", name: "سارا (فقط در سایت)", phone: "09120000002" }).returning();
  const [svc] = await db.insert(servicesTable).values({ name: "لیزر صورت", price: 1000000 }).returning();
  const [st] = await db.insert(staffTable).values({ name: "خانم دکتر" }).returning();
  const future = Date.now() + 3 * 86400_000;
  await db.insert(appointmentsTable).values({ patientId: b.id, serviceId: svc.id, scheduledAt: future } as never);
  const [pk] = await db.insert(packagesTable).values({ name: "۶ جلسه لیزر", serviceId: svc.id, sessions: 6, price: 5000000 }).returning();
  await db.insert(patientPackagesTable).values({ patientId: b.id, packageId: pk.id, name: pk.name, serviceId: svc.id, sessions: 6, used: 1, price: 5000000 });
  await db.insert(leadsTable).values({ name: "مشتری اینستاگرام", phone: "09120000009" });
  await db.insert(staffAttendanceTable).values({ staffId: st.id, date: "2027-01-01", checkIn: "09:00" });
  const sec = await api("POST", "/clinic-sections", { name: "رضایت‌نامه", patientLink: "none", fields: [{ label: "عکس", type: "photos" }, { label: "توضیح", type: "text" }] });
  expect(sec.status).toBe(201);
  const textKey = sec.body.fields[1].key;
  const rec = await api("POST", `/custom-sections/${sec.body.key}/records`, { data: { [textKey]: "امضا شد" } });
  expect(rec.status).toBe(201);
  const { buildBackupData } = await import("../src/lib/backup-service");
  onlineBackup = JSON.parse(JSON.stringify(await buildBackupData()));
  // رکورد بخش ویژه در سایت یک عکس هم دارد
  onlineBackup.data.customRecords[0].data = JSON.stringify({ ...JSON.parse(onlineBackup.data.customRecords[0].data), photo: [PHOTO] });

  // ── «این کامپیوتر»: فقط مریم را دارد (با نام ویرایش‌شده) + مراجعی که سایت ندارد ──
  for (const t of ["custom_records", "package_uses", "patient_packages", "packages", "leads", "staff_attendance", "appointments"]) await sql(`DELETE FROM ${t}`);
  await sql("DELETE FROM patients WHERE id = ?", [b.id]);
  await sql("DELETE FROM custom_sections");
  await sql("UPDATE patients SET name = ? WHERE id = ?", ["مریم (ویرایش در آفلاین)", a.id]);
  await db.insert(patientsTable).values({ fileNumber: "200", name: "فقط در آفلاین", phone: "09120000003" });

  // ── سایت آزمایشی ──
  const s = express();
  s.use(express.json());
  s.post("/api/auth/login", (req, res) => {
    siteCalls.push("login");
    if (req.body.username !== "owner" || req.body.password !== "site-pass") return void res.status(401).json({ message: "نام کاربری یا رمز عبور اشتباه است" });
    if (!req.body.twoFactorCode) return void res.status(403).json({ code: "two_factor_required", phoneHint: "0912***0001", message: "کد ورود پیامک شد؛ آن را وارد کنید." });
    if (req.body.twoFactorCode !== "12345") return void res.status(401).json({ code: "two_factor_invalid", message: "کد اشتباه است" });
    res.json({ token: "site-token", user: { id: 1, username: "owner", role: "admin" } });
  });
  s.get("/api/backup/download", (req, res) => {
    siteCalls.push("download");
    if (req.headers.authorization !== "Bearer site-token") return void res.status(401).end();
    res.json(onlineBackup);
  });
  s.get("/api/custom-files/:name", (req, res) => {
    siteCalls.push(`file:${req.params.name}`);
    if (req.headers.authorization !== "Bearer site-token") return void res.status(401).end();
    res.type("jpg").send(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
  });
  site = http.createServer(s);
  await new Promise<void>((r) => site.listen(0, r));
  siteUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((r) => offline.close(() => r()));
  await new Promise<void>((r) => site.close(() => r()));
});

const creds = () => ({ serverUrl: siteUrl, username: "owner", password: "site-pass" });

describe("pull from the online version (offline app)", () => {
  it("passes the site's answers on: wrong password, then the SMS code step", async () => {
    const wrong = await api("POST", "/online-sync/pull", { ...creds(), password: "nope" });
    expect(wrong.status).toBe(401);
    expect(wrong.body.message).toContain("اشتباه");
    const step = await api("POST", "/online-sync/pull", creds());
    expect(step.status).toBe(403);
    expect(step.body.code).toBe("two_factor_required");
    expect(step.body.phoneHint).toBe("0912***0001");
    expect(siteCalls).not.toContain("download");
  });

  it("refuses an address that is not https", async () => {
    expect((await api("POST", "/online-sync/pull", { ...creds(), serverUrl: "http://example.com" })).status).toBe(400);
  });

  it("adds what only the site has and leaves everything here untouched", async () => {
    const r = await api("POST", "/online-sync/pull", { ...creds(), twoFactorCode: "12345" });
    expect(r.status).toBe(200);
    expect(r.body.added).toBeGreaterThan(0);
    expect(r.body.safetyBackup).toBeTruthy();

    // ویرایش آفلاین ماند؛ مراجعی که سایت ندارد ماند؛ مراجع سایت اضافه شد
    expect((await one("SELECT name FROM patients WHERE file_number = '100'")).name).toBe("مریم (ویرایش در آفلاین)");
    expect(await one("SELECT id FROM patients WHERE file_number = '200'")).toBeTruthy();
    const sara = await one("SELECT id FROM patients WHERE name = ?", ["سارا (فقط در سایت)"]);
    expect(sara).toBeTruthy();

    // بخش‌های نسخهٔ ۱۰ هم آمدند، با اتصال درست به مراجع
    expect((await one("SELECT patient_id, used FROM patient_packages")).patient_id).toBe(sara.id);
    expect((await one("SELECT count(*) AS n FROM packages")).n).toBe(1);
    expect((await one("SELECT name FROM leads")).name).toBe("مشتری اینستاگرام");
    expect((await one("SELECT check_in FROM staff_attendance")).check_in).toBe("09:00");

    // نوبت آیندهٔ سایت: یادآوری‌اش را خود سایت می‌فرستد، این کامپیوتر دوباره نمی‌فرستد
    const appt = await one("SELECT id, scheduled_at FROM appointments WHERE patient_id = ?", [sara.id]);
    expect((await one("SELECT status FROM scheduled_sms WHERE key = ?", [`appointment:${appt.id}:${appt.scheduled_at}`])).status).toBe("skipped");

    // بخش ویژه، رکوردش و عکسش
    expect(r.body.sectionsAdded).toBe(1);
    const list = await api("GET", "/custom-sections");
    expect(list.body.map((s: { name: string }) => s.name)).toContain("رضایت‌نامه");
    expect((await one("SELECT count(*) AS n FROM custom_records")).n).toBe(1);
    expect(r.body.files.downloaded).toBe(1);
    const { filesDir } = await import("../src/platform/section-routes");
    expect(fs.existsSync(path.join(filesDir(), PHOTO))).toBe(true);

    // نشانی و نام کاربری برای دفعهٔ بعد؛ رمز ذخیره نمی‌شود
    const memo = await api("GET", "/online-sync");
    expect(memo.body).toMatchObject({ serverUrl: siteUrl, username: "owner" });
    expect(JSON.stringify(await one("SELECT value FROM app_settings WHERE key = 'online_sync'"))).not.toContain("site-pass");
  });

  it("a second pull adds nothing and changes nothing", async () => {
    const before = (await sql("SELECT * FROM patients ORDER BY id")).rows;
    const filesBefore = siteCalls.filter((c) => c.startsWith("file:")).length;
    const r = await api("POST", "/online-sync/pull", { ...creds(), twoFactorCode: "12345" });
    expect(r.status).toBe(200);
    expect(r.body.added).toBe(0);
    expect((await sql("SELECT * FROM patients ORDER BY id")).rows).toEqual(before);
    expect(siteCalls.filter((c) => c.startsWith("file:")).length).toBe(filesBefore);
  });

  it("a site with less data removes nothing here", async () => {
    const full = onlineBackup;
    onlineBackup = { ...full, data: { ...full.data, patients: full.data.patients.slice(0, 1), appointments: [], patientPackages: [], leads: [], customRecords: [] } };
    const counts = async () => (await one("SELECT (SELECT count(*) FROM patients) AS p, (SELECT count(*) FROM leads) AS l, (SELECT count(*) FROM custom_records) AS c, (SELECT count(*) FROM patient_packages) AS k")) as Record<string, number>;
    const before = await counts();
    const r = await api("POST", "/online-sync/pull", { ...creds(), twoFactorCode: "12345" });
    expect(r.status).toBe(200);
    expect(await counts()).toEqual(before);
    onlineBackup = full;
  });

  it("only the clinic admin can pull", async () => {
    const auth = await import("../src/lib/auth");
    const [u] = await dbModule.db.insert(dbModule.usersTable).values({ username: "clerk", password: "x", role: "staff", permissions: JSON.stringify(["backup"]), isActive: true }).returning();
    const t = auth.signToken({ sub: u.id, username: "clerk", role: "staff", permissions: ["backup"] });
    const res = await fetch(`${base}/online-sync/pull`, { method: "POST", headers: { authorization: `Bearer ${t}`, "content-type": "application/json" }, body: JSON.stringify(creds()) });
    expect(res.status).toBe(403);
  });
});
