// صفحهٔ عمومی فرم آنلاین بیمار (بدون ورود): /api/platform/forms/:token
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import express, { Router, type IRouter, type Response } from "express";
import { eq } from "drizzle-orm";
import { customRecordsTable, db, patientsTable } from "@workspace/db";
import { logActivity } from "../lib/activity";
import { logger } from "../lib/logger";
import { applyFormulas, normalizeValues, sectionsForTenant, type CustomSection } from "./sections";
import { getTenant, withClinic, type TenantRow } from "./tenants";
import { addLinkFile, claimFormLink, finishFormLink, getFormLink, linkFiles, publicFields, type FormLink } from "./forms";
import { filesDir, sniffImage } from "./section-routes";

const router: IRouter = Router();

/** Finds the link, its clinic and section; answers the request itself when the link can't be used. */
async function open(token: string, res: Response): Promise<{ link: FormLink; tenant: TenantRow; section: CustomSection } | null> {
  const link = await getFormLink(token);
  const now = Math.floor(Date.now() / 1000);
  if (!link) return void res.status(404).json({ message: "این لینک معتبر نیست" }), null;
  if (link.used_at) return void res.status(410).json({ code: "used", message: "این فرم قبلاً پر و ارسال شده است؛ سپاس از شما" }), null;
  if (link.expires_at < now) return void res.status(410).json({ code: "expired", message: "مهلت این لینک تمام شده؛ از مطب لینک تازه بخواهید" }), null;
  const tenant = await getTenant(link.tenant_id);
  if (!tenant || tenant.status !== "active") return void res.status(404).json({ message: "این لینک معتبر نیست" }), null;
  const section = (await sectionsForTenant(tenant)).find((s) => s.key === link.section_key && !s.locked);
  if (!section) return void res.status(404).json({ message: "این فرم دیگر در دسترس نیست" }), null;
  return { link, tenant, section: { ...section, fields: publicFields(section.fields) } };
}

router.get("/platform/forms/:token", async (req, res) => {
  const o = await open(String(req.params.token), res);
  if (!o) return;
  const patient = await withClinic(o.tenant.id, () =>
    db.select({ name: patientsTable.name }).from(patientsTable).where(eq(patientsTable.id, o.link.patient_id)).get(),
  );
  res.json({
    clinicName: o.tenant.name,
    patientName: patient?.name ?? "",
    expiresAt: o.link.expires_at,
    section: { key: o.section.key, name: o.section.name, description: o.section.description, icon: o.section.icon, color: o.section.color, fields: o.section.fields },
  });
});

router.post("/platform/forms/:token/files", express.raw({ type: () => true, limit: "4mb" }), async (req, res) => {
  const o = await open(String(req.params.token), res);
  if (!o) return;
  const buf = req.body as Buffer;
  if (!Buffer.isBuffer(buf) || buf.length === 0) return void res.status(400).json({ message: "فایلی فرستاده نشد" });
  const ext = sniffImage(buf);
  if (!ext) return void res.status(400).json({ message: "فقط عکس (JPG، PNG یا WEBP) پذیرفته می‌شود" });
  const name = `${crypto.randomBytes(16).toString("hex")}.${ext}`;
  if (!(await addLinkFile(o.link, name))) return void res.status(400).json({ message: "تعداد عکس‌ها بیش از حد مجاز است" });
  try {
    await withClinic(o.tenant.id, async () => {
      await fs.promises.mkdir(filesDir(), { recursive: true });
      await fs.promises.writeFile(path.join(filesDir(), name), buf);
    });
  } catch (err) {
    logger.error({ err }, "Saving a patient form photo failed");
    return void res.status(500).json({ message: "ذخیرهٔ عکس انجام نشد" });
  }
  res.status(201).json({ name });
});

router.post("/platform/forms/:token", async (req, res) => {
  const o = await open(String(req.params.token), res);
  if (!o) return;
  const { link, tenant, section } = o;
  let data: Record<string, unknown>;
  try {
    data = normalizeValues(section, req.body?.data);
  } catch (err) {
    return void res.status(400).json({ message: (err as Error).message });
  }
  // فقط عکس‌ها و امضایی که با همین لینک آپلود شده‌اند
  const allowed = new Set(linkFiles(link));
  for (const f of section.fields) {
    const v = data[f.key];
    const names = f.type === "photo" && Array.isArray(v) ? (v as string[]) : f.type === "signature" && typeof v === "string" ? [v] : [];
    if (names.some((n) => !allowed.has(n))) return void res.status(400).json({ message: "عکس فرستاده‌شده معتبر نیست؛ دوباره انتخاب کنید" });
  }
  applyFormulas(section, data);
  if (!(await claimFormLink(link.token))) return void res.status(410).json({ code: "used", message: "این فرم قبلاً پر و ارسال شده است" });
  try {
    const id = await withClinic(tenant.id, async () => {
      const now = Math.floor(Date.now() / 1000);
      const [row] = await db
        .insert(customRecordsTable)
        .values({
          sectionKey: section.key, patientId: link.patient_id, data: JSON.stringify(data),
          status: section.workflow?.statuses[0]?.key ?? null, assigneeId: null,
          createdBy: "فرم آنلاین بیمار", createdAt: now, updatedAt: now,
        })
        .returning({ id: customRecordsTable.id });
      const p = await db.select({ name: patientsTable.name }).from(patientsTable).where(eq(patientsTable.id, link.patient_id)).get();
      await logActivity("create", "custom_record", row.id, `"${p?.name ?? ""}" فرم «${section.name}» را آنلاین پر کرد`);
      return row.id;
    });
    await finishFormLink(link.token, id);
    res.status(201).json({ ok: true });
  } catch (err) {
    await finishFormLink(link.token, null);
    throw err;
  }
});

export default router;
