// API «بخش‌های دلخواه» برای کاربران مطب (نسخهٔ آنلاین): فهرست بخش‌ها، رکوردها، عکس‌ها و
// خروجی اکسل. پس از requireAuth سوار می‌شود. دسترسی: مدیر مطب همه را دارد؛ کارمند فقط بخش‌هایی
// که مدیر در «مدیریت کاربران» به او داده (دسترسی cs:<کلید بخش>).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import express, { Router, type IRouter, type Request, type Response } from "express";
import { and, desc, eq, gte, inArray, like, lte, or, sql } from "drizzle-orm";
import { appointmentsTable, currentDbPath, currentTenantId, customRecordsTable, db, patientsTable, servicesTable, staffTable } from "@workspace/db";
import { generateUniqueAppointmentCode } from "../lib/appointment-code";
import { nextSessionNumber } from "../lib/appointment-details";
import { recordPayment, sendPaymentError } from "../routes/payments";
import { userAccess, userHasPermission } from "../lib/auth";
import { logger } from "../lib/logger";
import { LOCKED_MESSAGE } from "./features";
import {
  MAX_PHOTOS_PER_FIELD,
  PHOTO_NAME,
  getSection,
  normalizeValues,
  sectionAccess,
  sectionsForTenant,
  valueText,
  type CustomSection,
} from "./sections";
import { getTenant } from "./tenants";

const router: IRouter = Router();

export const sectionPermission = (key: string) => `cs:${key}`;

function filesDir(): string {
  return path.join(path.dirname(currentDbPath()), "files");
}

type Access = { role: string; permissions: string[] };

async function currentAccess(req: Request): Promise<Access | null> {
  return userAccess(req.jwtUser?.sub);
}

/** Loads the section for this clinic and checks the user may use it; answers the request itself when not. */
async function openSection(req: Request, res: Response): Promise<CustomSection | null> {
  const tenantId = currentTenantId();
  const tenant = tenantId === null ? undefined : await getTenant(tenantId);
  if (!tenant) {
    res.status(404).json({ message: "پیدا نشد" });
    return null;
  }
  const section = await getSection(String(req.params.key));
  const access = await sectionAccess(section, tenant);
  if (access === "missing") {
    res.status(404).json({ message: "این بخش وجود ندارد" });
    return null;
  }
  if (access === "locked") {
    res.status(402).json({ code: "subscription_required", feature: `cs:${section!.key}`, error: LOCKED_MESSAGE, message: LOCKED_MESSAGE });
    return null;
  }
  const user = await currentAccess(req);
  if (!user || !userHasPermission(user, sectionPermission(section!.key))) {
    res.status(403).json({ message: "شما به این بخش دسترسی ندارید" });
    return null;
  }
  return section!;
}

type RecordRow = typeof customRecordsTable.$inferSelect;

function present(r: RecordRow, patient?: { name: string; phone: string; fileNumber: string } | null) {
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(r.data);
  } catch {
    /* خراب = خالی */
  }
  return {
    id: r.id,
    sectionKey: r.sectionKey,
    patientId: r.patientId,
    patient: patient ? { id: r.patientId, name: patient.name, phone: patient.phone, fileNumber: patient.fileNumber } : null,
    data,
    createdBy: r.createdBy,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

async function patientsById(ids: number[]) {
  const map = new Map<number, { name: string; phone: string; fileNumber: string }>();
  const unique = [...new Set(ids.filter((n) => Number.isFinite(n)))];
  for (let i = 0; i < unique.length; i += 500) {
    const rows = await db
      .select({ id: patientsTable.id, name: patientsTable.name, phone: patientsTable.phone, fileNumber: patientsTable.fileNumber })
      .from(patientsTable)
      .where(inArray(patientsTable.id, unique.slice(i, i + 500)))
      .all();
    for (const r of rows) map.set(r.id, r);
  }
  return map;
}

function photosIn(section: CustomSection, data: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const f of section.fields) {
    if (f.type === "photo" && Array.isArray(data[f.key])) out.push(...(data[f.key] as string[]));
  }
  return out;
}

function removeFiles(names: string[]): void {
  for (const n of names) {
    if (!PHOTO_NAME.test(n)) continue;
    fs.promises.unlink(path.join(filesDir(), n)).catch(() => undefined);
  }
}

async function checkPatient(section: CustomSection, raw: unknown): Promise<number | null> {
  if (section.patientLink === "none") return null;
  const id = raw === null || raw === undefined || raw === "" ? null : Math.round(Number(raw));
  if (id === null || !Number.isFinite(id)) {
    if (section.patientLink === "required") throw new Error("بیمار را انتخاب کنید");
    return null;
  }
  const p = await db.select({ id: patientsTable.id }).from(patientsTable).where(eq(patientsTable.id, id)).get();
  if (!p) throw new Error("بیمار پیدا نشد");
  return id;
}

// ── Links to the clinic's own data: services, staff and the cash register ──────────
class SaveError extends Error {}

type LinkedPayment = { amount: number; method: string; paymentId: number; appointmentId: number; paidAt: number };

/**
 * Fills in names for service/staff fields and, for a «payment» field that asks to be recorded,
 * creates a completed appointment and records the payment in صندوق (with all its usual effects:
 * receipt SMS, loyalty, commissions, reports). A payment already recorded for this record is kept
 * as it was: changing it is done in صندوق.
 */
async function resolveLinks(
  section: CustomSection,
  data: Record<string, unknown>,
  oldData: Record<string, unknown>,
  patientId: number | null,
  user: Access | null,
): Promise<{ pay: (() => Promise<void>) | null }> {
  for (const f of section.fields) {
    const v = data[f.key] as Record<string, unknown> | undefined;
    if (f.type === "service" && v) {
      const svc = await db.select({ id: servicesTable.id, name: servicesTable.name, price: servicesTable.price }).from(servicesTable).where(eq(servicesTable.id, Number(v.id))).get();
      if (!svc) throw new SaveError(`«${f.label}»: خدمت پیدا نشد`);
      data[f.key] = { id: svc.id, name: svc.name, price: v.price == null ? svc.price : Number(v.price) };
    }
    if (f.type === "staff" && v) {
      const st = await db.select({ id: staffTable.id, name: staffTable.name }).from(staffTable).where(eq(staffTable.id, Number(v.id))).get();
      if (!st) throw new SaveError(`«${f.label}»: کارمند پیدا نشد`);
      data[f.key] = { id: st.id, name: st.name };
    }
  }
  const payField = section.fields.find((f) => f.type === "payment");
  if (!payField) return { pay: null };
  const old = oldData[payField.key] as LinkedPayment | undefined;
  if (old?.paymentId) {
    data[payField.key] = old; // already in صندوق: kept as it was
    return { pay: null };
  }
  const want = data[payField.key] as { record?: boolean; amount: number; method: string } | undefined;
  if (!want?.record) {
    delete data[payField.key];
    return { pay: null };
  }
  if (!user || !userHasPermission(user, "payments")) throw new SaveError("برای ثبت پرداخت در صندوق، دسترسی «صندوق» لازم است");
  if (!patientId) throw new SaveError("برای ثبت پرداخت، بیمار را انتخاب کنید");
  const svcField = section.fields.find((f) => f.type === "service" && data[f.key]);
  if (!svcField) throw new SaveError("برای ثبت پرداخت، خدمت را انتخاب کنید");
  const svc = data[svcField.key] as { id: number; name: string; price: number };
  if (want.amount > svc.price) throw new SaveError("مبلغ پرداخت از قیمت خدمت بیشتر است");
  const staffField = section.fields.find((f) => f.type === "staff" && data[f.key]);
  const staffId = staffField ? (data[staffField.key] as { id: number }).id : null;
  const patient = await db.select({ name: patientsTable.name }).from(patientsTable).where(eq(patientsTable.id, patientId)).get();

  // پرداخت پس از همهٔ بررسی‌ها، درست پیش از ذخیرهٔ رکورد ثبت می‌شود
  const pay = async () => {
    const now = Math.floor(Date.now() / 1000);
    const appointmentCode = await generateUniqueAppointmentCode();
    const appt = await db.transaction(async (tx) => {
      const sessionNumber = await nextSessionNumber(tx, patientId, svc.id);
      const [created] = await tx
        .insert(appointmentsTable)
        .values({
          patientId, serviceId: svc.id, staffId, scheduledAt: now, status: "scheduled", price: svc.price,
          originalPrice: svc.price, sessionNumber, appointmentCode, notes: `ثبت از بخش «${section.name}»`,
        })
        .returning();
      return created;
    });
    try {
      const payment = await recordPayment(
        {
          appointmentId: appt.id, originalAmount: svc.price, amount: want.amount, method: want.method,
          patientName: patient?.name, serviceName: svc.name, sessionNumber: appt.sessionNumber ?? undefined,
          notes: `بخش «${section.name}»`,
        },
        now,
      );
      data[payField.key] = { amount: payment.amount, method: payment.method, paymentId: payment.id, appointmentId: appt.id, paidAt: payment.paidAt } satisfies LinkedPayment;
    } catch (err) {
      await db.delete(appointmentsTable).where(eq(appointmentsTable.id, appt.id));
      throw err;
    }
  };
  return { pay };
}

function sendSaveError(err: unknown, res: Response): boolean {
  if (err instanceof SaveError) {
    res.status(400).json({ message: err.message });
    return true;
  }
  // خطاهای صندوق ({error}) را به شکل پیام این بخش برمی‌گرداند
  const fake = { status: (c: number) => ({ json: (b: { error?: string }) => void res.status(c).json({ message: b.error }) }) } as unknown as Response;
  return sendPaymentError(err, fake);
}

// خدمات و کارمندان فعال برای فرم‌های این بخش (کارمندی که دسترسی «خدمات» ندارد هم بتواند انتخاب کند)
router.get("/custom-sections/:key/options", async (req, res) => {
  const section = await openSection(req, res);
  if (!section) return;
  const services = section.fields.some((f) => f.type === "service")
    ? await db.select({ id: servicesTable.id, name: servicesTable.name, price: servicesTable.price, category: servicesTable.category })
        .from(servicesTable).where(eq(servicesTable.isActive, true)).orderBy(servicesTable.name).all()
    : [];
  const staff = section.fields.some((f) => f.type === "staff")
    ? await db.select({ id: staffTable.id, name: staffTable.name, role: staffTable.role })
        .from(staffTable).where(eq(staffTable.isActive, true)).orderBy(staffTable.name).all()
    : [];
  const user = await currentAccess(req);
  res.json({ services, staff, canPay: !!user && userHasPermission(user, "payments") });
});

// ── Sections this user can open ─────────────────────────────────────────────────
router.get("/custom-sections", async (req, res) => {
  const tenantId = currentTenantId();
  const tenant = tenantId === null ? undefined : await getTenant(tenantId);
  if (!tenant) return void res.json([]);
  const user = await currentAccess(req);
  const all = await sectionsForTenant(tenant);
  res.json(
    all.map((s) => ({
      key: s.key,
      name: s.name,
      icon: s.icon,
      color: s.color,
      description: s.description,
      fields: s.fields,
      patientLink: s.patientLink,
      locked: s.locked,
      allowed: !!user && userHasPermission(user, sectionPermission(s.key)),
    })),
  );
});

// ── Records ────────────────────────────────────────────────────────────────────
function listFilters(section: CustomSection, req: Request) {
  const conds = [eq(customRecordsTable.sectionKey, section.key)];
  const patientId = Number(req.query.patientId);
  if (Number.isFinite(patientId) && patientId > 0) conds.push(eq(customRecordsTable.patientId, patientId));
  const from = Number(req.query.from);
  const to = Number(req.query.to);
  if (Number.isFinite(from) && from > 0) conds.push(gte(customRecordsTable.createdAt, from));
  if (Number.isFinite(to) && to > 0) conds.push(lte(customRecordsTable.createdAt, to));
  return conds;
}

async function searchConds(qRaw: unknown) {
  const qText = String(qRaw ?? "").trim().slice(0, 60);
  if (!qText) return null;
  const pat = `%${qText.replace(/[%_]/g, "")}%`;
  const matching = await db
    .select({ id: patientsTable.id })
    .from(patientsTable)
    .where(or(like(patientsTable.name, pat), like(patientsTable.phone, pat), like(patientsTable.fileNumber, pat)))
    .limit(500)
    .all();
  const ids = matching.map((m) => m.id);
  // مقدارها در JSON با escape یونیکد ذخیره نمی‌شوند (JSON.stringify متن فارسی را دست نمی‌زند)
  return ids.length > 0 ? or(like(customRecordsTable.data, pat), inArray(customRecordsTable.patientId, ids)) : like(customRecordsTable.data, pat);
}

router.get("/custom-sections/:key/records", async (req, res) => {
  const section = await openSection(req, res);
  if (!section) return;
  const conds = listFilters(section, req);
  const sc = await searchConds(req.query.q);
  if (sc) conds.push(sc);
  const pageSize = Math.min(100, Math.max(1, Math.round(Number(req.query.pageSize) || 20)));
  const page = Math.max(1, Math.round(Number(req.query.page) || 1));
  const where = and(...conds);
  const [{ n }] = await db.select({ n: sql<number>`count(*)` }).from(customRecordsTable).where(where).all();
  const rows = await db
    .select()
    .from(customRecordsTable)
    .where(where)
    .orderBy(desc(customRecordsTable.createdAt), desc(customRecordsTable.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize)
    .all();
  const pats = await patientsById(rows.map((r) => r.patientId ?? NaN));
  res.json({ data: rows.map((r) => present(r, r.patientId ? pats.get(r.patientId) : null)), total: Number(n), page, pageSize });
});

router.get("/custom-sections/:key/records/:id", async (req, res) => {
  const section = await openSection(req, res);
  if (!section) return;
  const r = await db
    .select()
    .from(customRecordsTable)
    .where(and(eq(customRecordsTable.id, Number(req.params.id)), eq(customRecordsTable.sectionKey, section.key)))
    .get();
  if (!r) return void res.status(404).json({ message: "پیدا نشد" });
  const pats = await patientsById(r.patientId ? [r.patientId] : []);
  res.json(present(r, r.patientId ? pats.get(r.patientId) : null));
});

router.post("/custom-sections/:key/records", async (req, res) => {
  const section = await openSection(req, res);
  if (!section) return;
  let data: Record<string, unknown>;
  let patientId: number | null;
  try {
    data = normalizeValues(section, req.body?.data);
    patientId = await checkPatient(section, req.body?.patientId);
  } catch (err) {
    return void res.status(400).json({ message: (err as Error).message });
  }
  try {
    const { pay } = await resolveLinks(section, data, {}, patientId, await currentAccess(req));
    if (pay) await pay();
  } catch (err) {
    if (sendSaveError(err, res)) return;
    throw err;
  }
  const now = Math.floor(Date.now() / 1000);
  const [row] = await db
    .insert(customRecordsTable)
    .values({ sectionKey: section.key, patientId, data: JSON.stringify(data), createdBy: req.jwtUser?.username ?? null, createdAt: now, updatedAt: now })
    .returning();
  const pats = await patientsById(patientId ? [patientId] : []);
  res.status(201).json(present(row, patientId ? pats.get(patientId) : null));
});

router.put("/custom-sections/:key/records/:id", async (req, res) => {
  const section = await openSection(req, res);
  if (!section) return;
  const id = Number(req.params.id);
  const old = await db
    .select()
    .from(customRecordsTable)
    .where(and(eq(customRecordsTable.id, id), eq(customRecordsTable.sectionKey, section.key)))
    .get();
  if (!old) return void res.status(404).json({ message: "پیدا نشد" });
  let data: Record<string, unknown>;
  let patientId: number | null;
  try {
    data = normalizeValues(section, req.body?.data);
    patientId = await checkPatient(section, req.body?.patientId);
  } catch (err) {
    return void res.status(400).json({ message: (err as Error).message });
  }
  // مقدار فیلدهایی که دیگر در تعریف بخش نیستند حفظ می‌شود (اگر فیلد برگردد، داده هم برمی‌گردد)
  let oldData: Record<string, unknown> = {};
  try {
    oldData = JSON.parse(old.data);
  } catch {
    /* empty */
  }
  try {
    const { pay } = await resolveLinks(section, data, oldData, patientId, await currentAccess(req));
    if (pay) await pay();
  } catch (err) {
    if (sendSaveError(err, res)) return;
    throw err;
  }
  const active = new Set(section.fields.map((f) => f.key));
  const kept = Object.fromEntries(Object.entries(oldData).filter(([k]) => !active.has(k)));
  const merged = { ...kept, ...data };
  const [row] = await db
    .update(customRecordsTable)
    .set({ data: JSON.stringify(merged), patientId, updatedAt: Math.floor(Date.now() / 1000) })
    .where(eq(customRecordsTable.id, id))
    .returning();
  const stillUsed = new Set(photosIn(section, merged));
  removeFiles(photosIn(section, oldData).filter((n) => !stillUsed.has(n)));
  const pats = await patientsById(patientId ? [patientId] : []);
  res.json(present(row, patientId ? pats.get(patientId) : null));
});

router.delete("/custom-sections/:key/records/:id", async (req, res) => {
  const section = await openSection(req, res);
  if (!section) return;
  const old = await db
    .select()
    .from(customRecordsTable)
    .where(and(eq(customRecordsTable.id, Number(req.params.id)), eq(customRecordsTable.sectionKey, section.key)))
    .get();
  if (!old) return void res.status(404).json({ message: "پیدا نشد" });
  await db.delete(customRecordsTable).where(eq(customRecordsTable.id, old.id));
  try {
    removeFiles(photosIn(section, JSON.parse(old.data)));
  } catch {
    /* empty */
  }
  res.status(204).end();
});

// خروجی اکسل (CSV با BOM تا اکسل فارسی را درست نشان دهد)
router.get("/custom-sections/:key/export", async (req, res) => {
  const section = await openSection(req, res);
  if (!section) return;
  const conds = listFilters(section, req);
  const sc = await searchConds(req.query.q);
  if (sc) conds.push(sc);
  const rows = await db.select().from(customRecordsTable).where(and(...conds)).orderBy(desc(customRecordsTable.createdAt)).limit(20000).all();
  const pats = await patientsById(rows.map((r) => r.patientId ?? NaN));
  const cell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const head = [
    ...(section.patientLink !== "none" ? ["بیمار", "شماره پرونده", "موبایل"] : []),
    ...section.fields.map((f) => f.label),
    "ثبت‌کننده",
    "زمان ثبت",
  ];
  const lines = [head.map(cell).join(",")];
  for (const r of rows) {
    let data: Record<string, unknown> = {};
    try {
      data = JSON.parse(r.data);
    } catch {
      /* empty */
    }
    const p = r.patientId ? pats.get(r.patientId) : undefined;
    lines.push(
      [
        ...(section.patientLink !== "none" ? [p?.name ?? "", p?.fileNumber ?? "", p?.phone ?? ""] : []),
        ...section.fields.map((f) => valueText(f, data[f.key])),
        r.createdBy ?? "",
        new Date(r.createdAt * 1000).toISOString().slice(0, 16).replace("T", " "),
      ]
        .map((v) => cell(String(v)))
        .join(","),
    );
  }
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="section-${section.key}.csv"`);
  res.send("\uFEFF" + lines.join("\r\n"));
});

// همهٔ رکوردهای بخش‌های دلخواهِ یک بیمار (برای پروندهٔ بیمار)؛ فقط بخش‌هایی که کاربر به آن دسترسی دارد
router.get("/custom-records/by-patient/:patientId", async (req, res) => {
  const tenantId = currentTenantId();
  const tenant = tenantId === null ? undefined : await getTenant(tenantId);
  if (!tenant) return void res.json([]);
  const user = await currentAccess(req);
  if (!user) return void res.status(401).end();
  const sections = (await sectionsForTenant(tenant)).filter(
    (s) => !s.locked && s.patientLink !== "none" && userHasPermission(user, sectionPermission(s.key)),
  );
  if (sections.length === 0) return void res.json([]);
  const rows = await db
    .select()
    .from(customRecordsTable)
    .where(and(eq(customRecordsTable.patientId, Number(req.params.patientId)), inArray(customRecordsTable.sectionKey, sections.map((s) => s.key))))
    .orderBy(desc(customRecordsTable.createdAt))
    .limit(500)
    .all();
  res.json(rows.map((r) => present(r, null)));
});

// ── Photos ─────────────────────────────────────────────────────────────────────
// عکس‌ها در مرورگر کوچک و فشرده می‌شوند (حدود ۲۰۰ کیلوبایت) و اینجا فقط نوع فایل بررسی می‌شود.
function sniffImage(buf: Buffer): "jpg" | "png" | "webp" | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buf.length > 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return "webp";
  return null;
}

async function mayUploadPhotos(req: Request): Promise<boolean> {
  const tenantId = currentTenantId();
  const tenant = tenantId === null ? undefined : await getTenant(tenantId);
  const user = await currentAccess(req);
  if (!tenant || !user) return false;
  const sections = await sectionsForTenant(tenant);
  return sections.some(
    (s) => !s.locked && s.fields.some((f) => f.type === "photo") && userHasPermission(user, sectionPermission(s.key)),
  );
}

router.post("/custom-files", express.raw({ type: () => true, limit: "4mb" }), async (req, res) => {
  if (!(await mayUploadPhotos(req))) return void res.status(403).json({ message: "شما به این بخش دسترسی ندارید" });
  const buf = req.body as Buffer;
  if (!Buffer.isBuffer(buf) || buf.length === 0) return void res.status(400).json({ message: "فایلی فرستاده نشد" });
  const ext = sniffImage(buf);
  if (!ext) return void res.status(400).json({ message: "فقط عکس (JPG، PNG یا WEBP) پذیرفته می‌شود" });
  const name = `${crypto.randomBytes(16).toString("hex")}.${ext}`;
  try {
    await fs.promises.mkdir(filesDir(), { recursive: true });
    await fs.promises.writeFile(path.join(filesDir(), name), buf);
  } catch (err) {
    logger.error({ err }, "Saving an uploaded photo failed");
    return void res.status(500).json({ message: "ذخیرهٔ عکس انجام نشد" });
  }
  res.status(201).json({ name, maxPerField: MAX_PHOTOS_PER_FIELD });
});

router.get("/custom-files/:name", async (req, res) => {
  const name = String(req.params.name);
  if (!PHOTO_NAME.test(name)) return void res.status(404).end();
  const file = path.join(filesDir(), name);
  try {
    await fs.promises.access(file);
  } catch {
    return void res.status(404).end();
  }
  res.setHeader("Cache-Control", "private, max-age=86400, immutable");
  res.sendFile(file);
});

export default router;
