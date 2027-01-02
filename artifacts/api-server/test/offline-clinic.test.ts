import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";

// نسخهٔ تک‌مطبی (ویندوز آفلاین): بخش‌هایی که قبلاً فقط آنلاین بودند (پکیج، مشتریان بالقوه،
// حضور و غیاب، پیامک هدفمند، ساخت بخش ویژه) کار می‌کنند، همه بدون اشتراک باز است و تعریف
// بخش‌های ویژه در فایل پشتیبان می‌آید.

vi.mock("../src/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "../../../lib/db/migrations");

let dbModule: typeof import("@workspace/db");
let server: http.Server;
let base: string;
let admin = "";
let clerk = "";
let tmpDir = "";

beforeAll(async () => {
  delete process.env.MULTI_TENANT;
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "offline-clinic-test-"));
  process.env.SQLITE_DB_PATH = path.join(tmpDir, "clinic.db");
  dbModule = await import("@workspace/db");
  await dbModule.runMigrations(MIGRATIONS_DIR);
  const auth = await import("../src/lib/auth");
  const { default: router } = await import("../src/routes");
  const [a] = await dbModule.db.insert(dbModule.usersTable).values({ username: "boss", password: "x", role: "admin", permissions: "[]", isActive: true }).returning();
  const [c] = await dbModule.db.insert(dbModule.usersTable).values({ username: "clerk", password: "x", role: "staff", permissions: JSON.stringify(["patients"]), isActive: true }).returning();
  admin = auth.signToken({ sub: a.id, username: "boss", role: "admin", permissions: [] });
  clerk = auth.signToken({ sub: c.id, username: "clerk", role: "staff", permissions: ["patients"] });
  const app = express();
  app.use(express.json({ limit: "10mb" }));
  app.use("/api", router);
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

async function api(token: string, method: string, p: string, body?: unknown) {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, body: json };
}

describe("offline single-clinic version", () => {
  it("is not the online server", () => {
    expect(dbModule.isMultiTenant()).toBe(false);
  });

  it("has the sections that used to be online only", async () => {
    expect((await api(admin, "GET", "/packages")).status).toBe(200);
    expect((await api(admin, "GET", "/leads")).status).toBe(200);
    expect((await api(admin, "GET", "/campaigns")).status).toBe(200);
    expect((await api(admin, "GET", "/attendance")).status).toBe(200);
    const lead = await api(admin, "POST", "/leads", { name: "مشتری تازه", phone: "09121234567" });
    expect(lead.status).toBe(201);
  });

  it("lets the clinic build its own section, use it, and keeps it in the backup", async () => {
    const made = await api(admin, "POST", "/clinic-sections", {
      name: "فرم مشاوره",
      patientLink: "none",
      fields: [{ label: "موضوع", type: "text" }, { label: "توضیح", type: "textarea" }],
    });
    expect(made.status).toBe(201);
    const key = made.body.key as string;
    expect(made.body.ownerTenantId).toBe(1);

    // only the admin builds sections
    expect((await api(clerk, "GET", "/clinic-sections")).status).toBe(403);

    const list = await api(admin, "GET", "/custom-sections");
    expect(list.status).toBe(200);
    const mine = list.body.find((s: { key: string }) => s.key === key);
    expect(mine).toBeTruthy();
    expect(mine.locked).toBe(false);

    const field = made.body.fields[0].key as string;
    const rec = await api(admin, "POST", `/custom-sections/${key}/records`, { data: { [field]: "لیزر صورت" } });
    expect(rec.status).toBe(201);
    const recs = await api(admin, "GET", `/custom-sections/${key}/records`);
    expect(recs.status).toBe(200);

    // the section definition is saved inside the clinic's own data file
    const raw = await dbModule.db.$client.execute("SELECT key FROM custom_sections");
    expect(raw.rows.map((r) => r.key)).toContain(key);

    // backup carries the definition; a restore brings back a deleted section
    const { buildBackupData } = await import("../src/lib/backup-service");
    const backup = await buildBackupData();
    const saved = backup.data.customSections as Array<{ key: string; name: string }>;
    expect(saved.map((s) => s.key)).toEqual([key]);
    expect((await api(admin, "DELETE", `/clinic-sections/${key}`)).status).toBe(204);
    expect((await api(admin, "GET", "/custom-sections")).body.some((s: { key: string }) => s.key === key)).toBe(false);
    const { restoreLocalSections } = await import("../src/platform/local-clinic");
    expect(await restoreLocalSections(saved)).toBe(1);
    const back = await api(admin, "GET", "/custom-sections");
    expect(back.body.find((s: { key: string }) => s.key === key)?.name).toBe("فرم مشاوره");
  });

  it("refuses online patient form links, which need the public site", async () => {
    const made = await api(admin, "POST", "/clinic-sections", {
      name: "فرم پذیرش",
      patientLink: "optional",
      fields: [{ label: "سابقهٔ بیماری", type: "text" }],
    });
    expect(made.status).toBe(201);
    const [p] = await dbModule.db.insert(dbModule.patientsTable).values({ fileNumber: "1", name: "مراجع", phone: "09120000000" }).returning();
    const link = await api(admin, "POST", `/custom-sections/${made.body.key}/form-links`, { patientId: p.id });
    expect(link.status).toBe(400);
    expect(link.body.message).toContain("نسخهٔ آنلاین");
  });
});
