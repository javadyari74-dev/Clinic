// پیامک هدفمند: گروهی از بیماران با فیلتر (مثلاً «۳ ماه است نیامده‌اند» یا «متولد این ماه»)،
// پیش‌نمایش تعداد و ارسال از سهمیهٔ پیامک مطب. ارسال در پس‌زمینه انجام می‌شود.
import { Router, type IRouter } from "express";
import { and, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { appointmentsTable, currentTenantId, db, patientsTable, smsCampaignsTable } from "@workspace/db";
import { logActivity } from "../lib/activity";
import { logger } from "../lib/logger";
import { birthShamsiMonthDay } from "../lib/scheduled-sms";
import { normalizePhone, renderTemplate, sendSms } from "../lib/sms";
import { getTenant } from "./tenants";

const router: IRouter = Router();
const MAX_RECIPIENTS = 3000;

export interface CampaignFilter {
  /** بیمارانی که دست‌کم یک بار آمده‌اند ولی N روز است نیامده‌اند */
  inactiveDays?: number | null;
  /** هرگز مراجعهٔ انجام‌شده نداشته‌اند (پرونده دارند ولی نیامده‌اند) */
  neverVisited?: boolean;
  /** ماه تولد شمسی ۱ تا ۱۲ */
  birthMonth?: number | null;
  /** دست‌کم یک بار این خدمت را گرفته‌اند */
  serviceId?: number | null;
  gender?: "female" | "male" | null;
  /** دست‌کم این تعداد مراجعهٔ انجام‌شده */
  minVisits?: number | null;
}

export function normalizeFilter(raw: unknown): CampaignFilter {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const int = (v: unknown, lo: number, hi: number) => {
    const n = Math.round(Number(v));
    return v === null || v === undefined || v === "" || !Number.isFinite(n) ? null : Math.min(hi, Math.max(lo, n));
  };
  return {
    inactiveDays: int(r.inactiveDays, 7, 3650),
    neverVisited: r.neverVisited === true,
    birthMonth: int(r.birthMonth, 1, 12),
    serviceId: int(r.serviceId, 1, Number.MAX_SAFE_INTEGER),
    gender: r.gender === "female" || r.gender === "male" ? r.gender : null,
    minVisits: int(r.minVisits, 1, 1000),
  };
}

const NOT_VISITS = ["cancelled", "no_show"];

export async function findRecipients(f: CampaignFilter, nowMs = Date.now()) {
  const patients = await db.select({ id: patientsTable.id, name: patientsTable.name, phone: patientsTable.phone, birthdate: patientsTable.birthdate, gender: patientsTable.gender }).from(patientsTable).all();
  const visits = await db
    .select({ patientId: appointmentsTable.patientId, last: sql<number>`max(${appointmentsTable.scheduledAt})`, done: sql<number>`sum(case when ${appointmentsTable.status} = 'completed' then 1 else 0 end)` })
    .from(appointmentsTable)
    .where(and(notInArray(appointmentsTable.status, NOT_VISITS), sql`${appointmentsTable.scheduledAt} <= ${nowMs}`))
    .groupBy(appointmentsTable.patientId)
    .all();
  const byPatient = new Map(visits.map((v) => [v.patientId, { last: Number(v.last), done: Number(v.done) }]));
  // نوبت آینده دارند؟ برای «نیامده‌اند» حساب نمی‌شوند
  const upcoming = new Set((await db.select({ id: appointmentsTable.patientId }).from(appointmentsTable)
    .where(and(eq(appointmentsTable.status, "scheduled"), sql`${appointmentsTable.scheduledAt} > ${nowMs}`)).all()).map((r) => r.id));
  let withService: Set<number> | null = null;
  if (f.serviceId) {
    withService = new Set((await db.select({ id: appointmentsTable.patientId }).from(appointmentsTable)
      .where(and(eq(appointmentsTable.serviceId, f.serviceId), inArray(appointmentsTable.status, ["completed", "arrived", "in_progress"]))).all()).map((r) => r.id));
  }
  const seen = new Set<string>();
  const out: { id: number; name: string; phone: string }[] = [];
  for (const p of patients) {
    const phone = normalizePhone(p.phone);
    if (!phone || seen.has(phone)) continue;
    const v = byPatient.get(p.id);
    if (f.inactiveDays && (!v || v.last > nowMs - f.inactiveDays * 86400_000 || upcoming.has(p.id))) continue;
    if (f.neverVisited && ((v?.done ?? 0) > 0 || upcoming.has(p.id))) continue;
    if (f.minVisits && (v?.done ?? 0) < f.minVisits) continue;
    if (f.gender && p.gender !== f.gender) continue;
    if (f.birthMonth && birthShamsiMonthDay(p.birthdate)?.m !== f.birthMonth) continue;
    if (withService && !withService.has(p.id)) continue;
    seen.add(phone);
    out.push({ id: p.id, name: p.name, phone });
  }
  return out;
}

router.post("/campaigns/preview", async (req, res) => {
  const list = await findRecipients(normalizeFilter(req.body?.filter));
  res.json({ count: list.length, sample: list.slice(0, 8).map((r) => r.name), max: MAX_RECIPIENTS });
});

router.get("/campaigns", async (_req, res) => {
  res.json(await db.select().from(smsCampaignsTable).orderBy(desc(smsCampaignsTable.createdAt)).limit(100).all());
});

router.post("/campaigns", async (req, res) => {
  const title = String(req.body?.title ?? "").trim().slice(0, 80);
  const text = String(req.body?.text ?? "").trim().slice(0, 600);
  if (title.length < 2) return void res.status(400).json({ message: "عنوان کمپین را بنویسید" });
  if (text.length < 5) return void res.status(400).json({ message: "متن پیامک را بنویسید" });
  const running = await db.select({ id: smsCampaignsTable.id }).from(smsCampaignsTable).where(eq(smsCampaignsTable.status, "sending")).get();
  if (running) return void res.status(409).json({ message: "یک کمپین در حال ارسال است؛ کمی بعد دوباره تلاش کنید" });
  const filter = normalizeFilter(req.body?.filter);
  const list = await findRecipients(filter);
  if (list.length === 0) return void res.status(400).json({ message: "با این فیلتر گیرنده‌ای پیدا نشد" });
  if (list.length > MAX_RECIPIENTS) return void res.status(400).json({ message: `گیرنده‌ها بیش از ${MAX_RECIPIENTS} نفرند؛ فیلتر را محدودتر کنید` });
  const tid = currentTenantId();
  const clinicName = tid === null ? "" : (await getTenant(tid))?.name ?? "";
  const [row] = await db.insert(smsCampaignsTable).values({ title, filter: JSON.stringify(filter), text, recipients: list.length, createdBy: req.jwtUser?.username ?? null }).returning();
  await logActivity("create", "sms_campaign", row.id, `کمپین پیامکی «${title}» برای ${list.length} نفر`);
  res.status(201).json(row);

  // ارسال در پس‌زمینه (همچنان در پایگاه دادهٔ همین مطب)
  void (async () => {
    let sent = 0;
    let failed = 0;
    let stopped: string | null = null;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      const out = await sendSms({ to: r.phone, text: renderTemplate(text, { "نام": r.name, "نام مطب": clinicName }), eventType: "campaign", recipientName: r.name, patientId: r.id });
      if (out.ok) sent++;
      else {
        failed++;
        // سهمیه تمام شد یا پنل تنظیم نیست: بقیه را نمی‌فرستیم
        if (failed >= 5 && sent === 0) { stopped = out.error ?? "ارسال ناموفق"; failed += list.length - i - 1; break; }
      }
      if (i % 20 === 19) await db.update(smsCampaignsTable).set({ sent, failed }).where(eq(smsCampaignsTable.id, row.id));
    }
    await db.update(smsCampaignsTable).set({ sent, failed, status: stopped ? "stopped" : "done" }).where(eq(smsCampaignsTable.id, row.id));
  })().catch(async (err) => {
    logger.error({ err }, "SMS campaign failed");
    await db.update(smsCampaignsTable).set({ status: "stopped" }).where(eq(smsCampaignsTable.id, row.id)).catch(() => {});
  });
});

export default router;
