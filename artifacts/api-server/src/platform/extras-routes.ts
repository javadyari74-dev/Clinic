// مسیرهای پنل مدیر سامانه برای بخش‌های دلخواه، چیدمان منو، اطلاعیه، کد تخفیف، درخواست
// خرید، پرداخت‌ها و پشتیبان سرور؛ و مسیرهای سمت مطب برای خرید اشتراک.
// پیش از platformAdminRouter سوار می‌شود (لینک دانلود پشتیبان بدون هدر ورود است)، پس هر
// مسیر مدیر نگهبان requirePlatformAdmin را جداگانه دارد.
import fs from "node:fs";
import path from "node:path";
import jwt from "jsonwebtoken";
import { Router, type IRouter, type Request } from "express";
import { currentTenantId, customRecordsTable, db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { requireAdmin, requireAuth } from "../lib/auth";
import { logger } from "../lib/logger";
import { requirePlatformAdmin } from "./admin-routes";
import { BACKUP_DIR, BACKUP_NAME, diskUsage, listBackups, runServerBackup } from "./backups";
import {
  PAYMENT_METHODS,
  addPayment,
  addSmsExtra,
  applyWelcomeOffer,
  getWelcomeOffer,
  listSmsPacks,
  saveSmsPacks,
  saveWelcomeOffer,
  deleteAnnouncement,
  deleteDiscountCode,
  getMenuLayout,
  grantPlan,
  listAnnouncements,
  listDiscountCodes,
  priceWithCode,
  saveAnnouncement,
  saveDiscountCode,
  setMenuLayout,
} from "./extras";
import { effectivePlan, getPlan, isOnSale, listPlans } from "./plans";
import {
  FIELD_TYPES,
  SECTION_ICONS,
  SECTION_TEMPLATES,
  deleteSection,
  getSection,
  listSections,
  newKey,
  normalizeSection,
  saveSection,
} from "./sections";
import { exec, q, q1 } from "./store";
import { getTenant, listActiveTenantIds, withClinic } from "./tenants";

const SECRET = process.env["JWT_SECRET"] ?? process.env["SESSION_SECRET"] ?? "clinic-default-secret";
const router: IRouter = Router();
const guard = requirePlatformAdmin;
const adminName = (req: Request) => (req as Request & { platformAdmin?: string }).platformAdmin ?? "";
const fail = (err: unknown) => ({ message: err instanceof Error ? err.message : "انجام نشد" });

// ── Custom sections ─────────────────────────────────────────────────────────────
router.get("/platform-admin/sections", guard, async (_req, res) => {
  // بخش‌هایی که خود مطب‌ها ساخته‌اند اینجا نیستند
  res.json({ sections: (await listSections()).filter((s) => s.ownerTenantId === null), templates: SECTION_TEMPLATES, icons: SECTION_ICONS, fieldTypes: FIELD_TYPES });
});

router.post("/platform-admin/sections", guard, async (req, res) => {
  try {
    const body = { ...(req.body ?? {}) };
    if (body.sortOrder === undefined) body.sortOrder = (await listSections()).length;
    const s = normalizeSection(body);
    await saveSection(s);
    res.status(201).json(await getSection(s.key));
  } catch (err) {
    res.status(400).json(fail(err));
  }
});

router.put("/platform-admin/sections/:key", guard, async (req, res) => {
  const existing = await getSection(String(req.params.key));
  if (!existing) return void res.status(404).json({ message: "پیدا نشد" });
  try {
    const s = normalizeSection(req.body ?? {}, existing);
    await saveSection(s);
    res.json(await getSection(s.key));
  } catch (err) {
    res.status(400).json(fail(err));
  }
});

router.post("/platform-admin/sections/:key/duplicate", guard, async (req, res) => {
  const existing = await getSection(String(req.params.key));
  if (!existing) return void res.status(404).json({ message: "پیدا نشد" });
  const copy = normalizeSection({
    ...existing,
    name: `${existing.name} (کپی)`.slice(0, 60),
    fields: existing.fields.map((f) => ({ ...f, key: newKey("f_") })),
    active: false,
    sortOrder: (await listSections()).length,
  });
  await saveSection(copy);
  res.status(201).json(await getSection(copy.key));
});

router.put("/platform-admin/sections-order", guard, async (req, res) => {
  const keys: string[] = Array.isArray(req.body?.keys) ? req.body.keys.map(String) : [];
  for (const [i, key] of keys.entries()) await exec("UPDATE custom_sections SET sort_order = ? WHERE key = ?", [i, key]);
  res.json({ ok: true });
});

// تعداد رکوردهای هر بخش در همهٔ مطب‌ها (پیش از حذف نشان داده می‌شود)
async function recordCounts(): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const id of await listActiveTenantIds()) {
    try {
      const rows = await withClinic(id, () =>
        db.select({ key: customRecordsTable.sectionKey, n: sql<number>`count(*)` }).from(customRecordsTable).groupBy(customRecordsTable.sectionKey).all(),
      );
      for (const r of rows) out[r.key] = (out[r.key] ?? 0) + Number(r.n);
    } catch (err) {
      logger.warn({ err, tenantId: id }, "Counting section records failed");
    }
  }
  return out;
}

router.get("/platform-admin/sections-usage", guard, async (_req, res) => {
  res.json(await recordCounts());
});

// حذف بخش: رکوردهای مطب‌ها پاک نمی‌شوند (اگر بخش با همان کلید برگردد داده هم برمی‌گردد)؛
// برای پنهان کردن موقت، بخش را «غیرفعال» کنید.
router.delete("/platform-admin/sections/:key", guard, async (req, res) => {
  await deleteSection(String(req.params.key));
  res.status(204).end();
});

// ── Menu layout ────────────────────────────────────────────────────────────────
router.get("/platform-admin/menu", guard, async (_req, res) => {
  res.json(await getMenuLayout());
});
router.put("/platform-admin/menu", guard, async (req, res) => {
  res.json(await setMenuLayout(req.body ?? {}));
});

// ── Announcements ──────────────────────────────────────────────────────────────
router.get("/platform-admin/announcements", guard, async (_req, res) => {
  res.json(await listAnnouncements());
});
router.post("/platform-admin/announcements", guard, async (req, res) => {
  try {
    res.status(201).json(await saveAnnouncement(req.body ?? {}));
  } catch (err) {
    res.status(400).json(fail(err));
  }
});
router.put("/platform-admin/announcements/:id", guard, async (req, res) => {
  try {
    res.json(await saveAnnouncement(req.body ?? {}, Number(req.params.id)));
  } catch (err) {
    res.status(400).json(fail(err));
  }
});
router.delete("/platform-admin/announcements/:id", guard, async (req, res) => {
  await deleteAnnouncement(Number(req.params.id));
  res.status(204).end();
});

// ── Discount codes ─────────────────────────────────────────────────────────────
router.get("/platform-admin/discount-codes", guard, async (_req, res) => {
  res.json(await listDiscountCodes());
});
router.post("/platform-admin/discount-codes", guard, async (req, res) => {
  try {
    res.status(201).json(await saveDiscountCode(req.body ?? {}));
  } catch (err) {
    res.status(400).json(fail(err));
  }
});
router.put("/platform-admin/discount-codes/:code", guard, async (req, res) => {
  try {
    res.json(await saveDiscountCode(req.body ?? {}, String(req.params.code)));
  } catch (err) {
    res.status(400).json(fail(err));
  }
});
router.delete("/platform-admin/discount-codes/:code", guard, async (req, res) => {
  await deleteDiscountCode(String(req.params.code));
  res.status(204).end();
});

// ── Payments ───────────────────────────────────────────────────────────────────
router.get("/platform-admin/payments", guard, async (req, res) => {
  const tenantId = Number(req.query.tenantId);
  const rows = await q<Record<string, unknown>>(
    `SELECT p.*, t.name AS tenant_name, t.code AS tenant_code FROM payments p LEFT JOIN tenants t ON t.id = p.tenant_id
     ${Number.isFinite(tenantId) && tenantId > 0 ? "WHERE p.tenant_id = ?" : ""} ORDER BY p.paid_at DESC, p.id DESC LIMIT 300`,
    Number.isFinite(tenantId) && tenantId > 0 ? [tenantId] : [],
  );
  res.json({ payments: rows, methods: PAYMENT_METHODS });
});

router.post("/platform-admin/payments", guard, async (req, res) => {
  const b = req.body ?? {};
  const tenant = await getTenant(Number(b.tenantId));
  if (!tenant) return void res.status(400).json({ message: "مطب را انتخاب کنید" });
  const amount = Math.round(Number(String(b.amount ?? "").replace(/[,٬]/g, "")));
  if (!Number.isFinite(amount) || amount < 0) return void res.status(400).json({ message: "مبلغ درست نیست" });
  try {
    const id = await addPayment({
      tenantId: tenant.id, amount, method: String(b.method ?? "card"), planKey: b.planKey ? String(b.planKey) : null,
      reference: b.reference, note: b.note, paidAt: b.paidAt ? Number(b.paidAt) : null, createdBy: adminName(req),
    });
    // اگر پلن هم انتخاب شده بود، همان‌جا اشتراک داده/تمدید می‌شود
    if (b.planKey && b.grant) {
      const plan = await getPlan(String(b.planKey));
      if (plan) await grantPlan(tenant, plan.key, plan.durationDays, `پرداخت ${amount.toLocaleString("en")} تومان توسط ${adminName(req)}`);
    }
    res.status(201).json({ id });
  } catch (err) {
    res.status(400).json(fail(err));
  }
});

router.delete("/platform-admin/payments/:id", guard, async (req, res) => {
  await exec("DELETE FROM payments WHERE id = ?", [Number(req.params.id)]);
  res.status(204).end();
});

router.get("/platform-admin/revenue", guard, async (_req, res) => {
  // ماه‌ها بر اساس تقویم میلادی سرور گروه می‌شوند؛ فرانت‌اند به شمسی نشان می‌دهد
  const nowSec = Math.floor(Date.now() / 1000);
  const total = await q1<{ s: number; n: number }>("SELECT COALESCE(SUM(amount),0) AS s, COUNT(*) AS n FROM payments");
  const last30 = await q1<{ s: number }>("SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE paid_at > ?", [nowSec - 30 * 86400]);
  const pending = await q1<{ n: number }>("SELECT COUNT(*) AS n FROM purchase_requests WHERE status = 'pending'");
  const byMonth = await q<{ m: string; s: number }>(
    "SELECT strftime('%Y-%m', paid_at + 12600, 'unixepoch') AS m, SUM(amount) AS s FROM payments WHERE paid_at > ? GROUP BY m ORDER BY m",
    [nowSec - 365 * 86400],
  );
  res.json({ total: Number(total?.s ?? 0), count: Number(total?.n ?? 0), last30: Number(last30?.s ?? 0), pendingRequests: Number(pending?.n ?? 0), byMonth });
});

// ── Welcome free period & SMS packs ─────────────────────────────────────────────
router.get("/platform-admin/welcome-offer", guard, async (_req, res) => {
  res.json(await getWelcomeOffer());
});

router.put("/platform-admin/welcome-offer", guard, async (req, res) => {
  const r = await saveWelcomeOffer(req.body ?? {});
  if (typeof r === "string") return void res.status(400).json({ message: r });
  res.json(r);
});

// دادن همین دورهٔ رایگان به مطب‌هایی که الان روی پلن رایگان‌اند (مثلاً وقتی طرح را تازه راه انداخته‌اید)
router.post("/platform-admin/welcome-offer/grant-free", guard, async (req, res) => {
  const offer = await getWelcomeOffer();
  if (!offer.enabled) return void res.status(400).json({ message: "اول طرح دورهٔ رایگان را روشن و ذخیره کنید" });
  let granted = 0;
  for (const id of await listActiveTenantIds()) {
    const t = await getTenant(id);
    if (!t || (await effectivePlan(t)).paid) continue;
    if (await applyWelcomeOffer(t)) granted++;
  }
  logger.info({ granted, by: adminName(req) }, "Welcome free period given to free clinics");
  res.json({ granted });
});

router.get("/platform-admin/sms-packs", guard, async (_req, res) => {
  res.json(await listSmsPacks());
});

router.put("/platform-admin/sms-packs", guard, async (req, res) => {
  const r = await saveSmsPacks(req.body?.packs);
  if (typeof r === "string") return void res.status(400).json({ message: r });
  res.json(r);
});

/** A request row's name for lists: the plan's name, or «بستهٔ N پیامک». */
function withPackName<T extends Record<string, unknown>>(rows: T[]): T[] {
  return rows.map((r) => (Number(r.sms_count) > 0 ? { ...r, plan_name: `بستهٔ ${Number(r.sms_count).toLocaleString("fa-IR")} پیامک` } : r));
}

// ── Purchase requests (clinic asks, admin approves after card-to-card) ─────────────
router.get("/platform-admin/purchase-requests", guard, async (req, res) => {
  const status = ["pending", "approved", "rejected"].includes(String(req.query.status)) ? String(req.query.status) : null;
  const rows = await q<Record<string, unknown>>(
    `SELECT r.*, t.name AS tenant_name, t.code AS tenant_code, t.owner_phone AS tenant_phone, p.name AS plan_name
     FROM purchase_requests r LEFT JOIN tenants t ON t.id = r.tenant_id LEFT JOIN plans p ON p.key = r.plan_key
     ${status ? "WHERE r.status = ?" : ""} ORDER BY r.created_at DESC LIMIT 200`,
    status ? [status] : [],
  );
  res.json(withPackName(rows));
});

router.post("/platform-admin/purchase-requests/:id/approve", guard, async (req, res) => {
  const r = await q1<Record<string, unknown>>("SELECT * FROM purchase_requests WHERE id = ?", [Number(req.params.id)]);
  if (!r) return void res.status(404).json({ message: "پیدا نشد" });
  if (r.status !== "pending") return void res.status(409).json({ message: "این درخواست قبلاً بررسی شده است" });
  const tenant = await getTenant(Number(r.tenant_id));
  const b = req.body ?? {};
  const amount = b.amount === undefined || b.amount === "" ? Number(r.final_price) : Math.round(Number(String(b.amount).replace(/[,٬]/g, "")));
  const smsCount = Number(r.sms_count ?? 0);
  if (smsCount > 0) {
    if (!tenant) return void res.status(400).json({ message: "مطب پیدا نشد" });
    const { changes } = await exec(
      "UPDATE purchase_requests SET status = 'approved', admin_note = ?, decided_by = ?, decided_at = unixepoch() WHERE id = ? AND status = 'pending'",
      [b.note ? String(b.note).slice(0, 300) : null, adminName(req), r.id as number],
    );
    if (!changes) return void res.status(409).json({ message: "این درخواست قبلاً بررسی شده است" });
    await addPayment({
      tenantId: tenant.id, amount, method: String(b.method ?? "card"), planKey: String(r.plan_key),
      reference: b.reference ?? null, note: (r.note as string) ?? null, createdBy: adminName(req),
    });
    const balance = await addSmsExtra(tenant.id, smsCount, `خرید ${smsCount} پیامک (درخواست #${r.id}) تأیید شد توسط ${adminName(req)}`, "sms_pack");
    return void res.json({ ok: true, smsExtra: balance });
  }
  const plan = await getPlan(String(r.plan_key));
  if (!tenant || !plan) return void res.status(400).json({ message: "مطب یا پلن پیدا نشد" });
  const { changes } = await exec(
    "UPDATE purchase_requests SET status = 'approved', admin_note = ?, decided_by = ?, decided_at = unixepoch() WHERE id = ? AND status = 'pending'",
    [b.note ? String(b.note).slice(0, 300) : null, adminName(req), r.id as number],
  );
  if (!changes) return void res.status(409).json({ message: "این درخواست قبلاً بررسی شده است" });
  await addPayment({
    tenantId: tenant.id, amount, method: String(b.method ?? "card"), planKey: plan.key, discountCode: (r.discount_code as string) ?? null,
    reference: b.reference ?? null, note: (r.note as string) ?? null, createdBy: adminName(req),
  });
  if (r.discount_code) await exec("UPDATE discount_codes SET used = used + 1 WHERE code = ?", [String(r.discount_code)]);
  const expiresAt = await grantPlan(tenant, plan.key, plan.durationDays, `درخواست خرید #${r.id} تأیید شد توسط ${adminName(req)}`);
  res.json({ ok: true, expiresAt });
});

router.post("/platform-admin/purchase-requests/:id/reject", guard, async (req, res) => {
  const { changes } = await exec(
    "UPDATE purchase_requests SET status = 'rejected', admin_note = ?, decided_by = ?, decided_at = unixepoch() WHERE id = ? AND status = 'pending'",
    [String(req.body?.note ?? "").slice(0, 300) || null, adminName(req), Number(req.params.id)],
  );
  if (!changes) return void res.status(409).json({ message: "این درخواست قبلاً بررسی شده است" });
  res.json({ ok: true });
});

// ── Server backups ─────────────────────────────────────────────────────────────
router.get("/platform-admin/backups", guard, (_req, res) => {
  res.json({ backups: listBackups(), disk: diskUsage() });
});

router.post("/platform-admin/backups/run", guard, async (_req, res) => {
  try {
    res.status(201).json(await runServerBackup());
  } catch (err) {
    logger.error({ err }, "Server backup failed");
    res.status(500).json({ message: `پشتیبان ساخته نشد: ${err instanceof Error ? err.message : ""}` });
  }
});

// لینک کوتاه‌مدت دانلود (۱۰ دقیقه) تا مرورگر/گوشی بتواند مستقیم فایل بزرگ را بگیرد
router.post("/platform-admin/backups/:name/link", guard, (req, res) => {
  const name = String(req.params.name);
  if (!BACKUP_NAME.test(name) || !fs.existsSync(path.join(BACKUP_DIR, name))) return void res.status(404).json({ message: "پیدا نشد" });
  const token = jwt.sign({ dl: name }, SECRET, { expiresIn: "10m" });
  res.json({ url: `/api/platform-admin/backup-download?token=${encodeURIComponent(token)}` });
});

router.get("/platform-admin/backup-download", (req, res) => {
  try {
    const payload = jwt.verify(String(req.query.token ?? ""), SECRET) as { dl?: string };
    const name = String(payload.dl ?? "");
    if (!BACKUP_NAME.test(name)) throw new Error("bad name");
    const file = path.join(BACKUP_DIR, name);
    if (!fs.existsSync(file)) return void res.status(404).send("not found");
    res.download(file, name);
  } catch {
    res.status(401).send("لینک دانلود منقضی شده است؛ دوباره از پنل دانلود کنید");
  }
});

// ── Clinic side: buy a subscription ──────────────────────────────────────────────
router.post("/clinic/discount-check", requireAuth, async (req, res) => {
  const plan = await getPlan(String(req.body?.planKey ?? ""));
  if (!plan || plan.isFree || !isOnSale(plan)) return void res.status(400).json({ message: "اشتراک را انتخاب کنید" });
  const r = await priceWithCode(plan.key, req.body?.code);
  if (r.error) return void res.status(400).json({ message: r.error });
  res.json(r);
});

router.get("/clinic/purchase-requests", requireAuth, async (_req, res) => {
  const tenantId = currentTenantId();
  if (tenantId === null) return void res.json([]);
  res.json(
    withPackName(await q<Record<string, unknown>>(
      `SELECT r.id, r.plan_key, p.name AS plan_name, r.sms_count, r.discount_code, r.price, r.final_price, r.note, r.status, r.admin_note, r.created_at, r.decided_at
       FROM purchase_requests r LEFT JOIN plans p ON p.key = r.plan_key WHERE r.tenant_id = ? ORDER BY r.created_at DESC LIMIT 20`,
      [tenantId],
    )),
  );
});

router.post("/clinic/purchase-requests", requireAdmin, async (req, res) => {
  const tenantId = currentTenantId();
  if (tenantId === null) return void res.status(404).end();
  const note = String(req.body?.note ?? "").trim().slice(0, 300) || null;
  if (req.body?.smsPackKey) {
    const pack = (await listSmsPacks()).find((p) => p.active && p.priceToman > 0 && p.key === String(req.body.smsPackKey));
    if (!pack) return void res.status(400).json({ message: "بستهٔ پیامک را انتخاب کنید" });
    // یک درخواست بستهٔ پیامک در انتظار برای هر مطب (درخواست اشتراک جداست)
    await exec("DELETE FROM purchase_requests WHERE tenant_id = ? AND status = 'pending' AND sms_count > 0", [tenantId]);
    const { lastId } = await exec(
      "INSERT INTO purchase_requests (tenant_id, plan_key, sms_count, price, final_price, note) VALUES (?, ?, ?, ?, ?, ?)",
      [tenantId, `sms:${pack.key}`, pack.count, pack.priceToman, pack.priceToman, note],
    );
    return void res.status(201).json({ id: lastId, price: pack.priceToman, finalPrice: pack.priceToman });
  }
  const plan = await getPlan(String(req.body?.planKey ?? ""));
  if (!plan || plan.isFree || !isOnSale(plan)) return void res.status(400).json({ message: "اشتراک را انتخاب کنید" });
  const price = await priceWithCode(plan.key, req.body?.discountCode);
  if (price.error) return void res.status(400).json({ message: price.error });
  // فقط یک درخواست اشتراک در انتظار برای هر مطب: درخواست قبلی جایگزین می‌شود
  await exec("DELETE FROM purchase_requests WHERE tenant_id = ? AND status = 'pending' AND COALESCE(sms_count, 0) = 0", [tenantId]);
  const { lastId } = await exec(
    "INSERT INTO purchase_requests (tenant_id, plan_key, discount_code, price, final_price, note) VALUES (?, ?, ?, ?, ?, ?)",
    [tenantId, plan.key, price.code, price.price, price.finalPrice, note],
  );
  res.status(201).json({ id: lastId, price: price.price, finalPrice: price.finalPrice });
});

// پلن‌ها برای انتخاب در فرم‌های پنل (بدون وابستگی به مسیرهای دیگر)
router.get("/platform-admin/plan-options", guard, async (_req, res) => {
  res.json((await listPlans()).map((p) => ({ key: p.key, name: p.name, isFree: p.isFree, priceToman: p.priceToman, durationDays: p.durationDays })));
});

router.get("/platform-admin/tenant-options", guard, async (_req, res) => {
  res.json(await q("SELECT id, code, name FROM tenants ORDER BY name LIMIT 2000"));
});

export default router;
