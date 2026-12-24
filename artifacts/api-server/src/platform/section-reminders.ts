// یادآوری پیامکی از فیلدهای تاریخ بخش‌های دلخواه: مثلاً «معاینهٔ بعدی» یک روز پیش از
// تاریخش به بیمار پیامک می‌شود. در دور پیامک‌های زمان‌بندی‌شدهٔ هر مطب اجرا می‌شود، از
// ساعت ارسال خودکار روزانهٔ مطب به بعد؛ هر رکورد/فیلد/تاریخ فقط یک بار (scheduled_sms).
import { and, eq, inArray, sql } from "drizzle-orm";
import { currentTenantId, customRecordsTable, db, patientsTable } from "@workspace/db";
import { getSmsSettings, renderTemplate, sendSms, toPersianDigits } from "../lib/sms";
import { claimScheduledSms, finishScheduledSms, tehranParts } from "../lib/scheduled-sms";
import { gregorianToJalali } from "../lib/shamsi";
import { logger } from "../lib/logger";
import { sectionsForTenant } from "./sections";
import { getTenant } from "./tenants";

const DAY_MS = 86_400_000;

function tehranGregorianDate(ms: number): string {
  const p = tehranParts(ms); // تاریخ میلادی به وقت تهران
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}

export function shamsiText(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const [jy, jm, jd] = gregorianToJalali(y, m, d);
  return `${jy}/${String(jm).padStart(2, "0")}/${String(jd).padStart(2, "0")}`;
}

export async function runSectionReminders(nowMs = Date.now()): Promise<number> {
  const tenantId = currentTenantId();
  const tenant = tenantId === null ? undefined : await getTenant(tenantId);
  if (!tenant) return 0;
  const sections = (await sectionsForTenant(tenant)).filter((s) => !s.locked && s.patientLink !== "none");
  const jobs = sections.flatMap((s) => s.fields.filter((f) => f.type === "date" && f.reminder?.enabled).map((f) => ({ s, f })));
  if (jobs.length === 0) return 0;
  const settings = await getSmsSettings();
  if (tehranParts(nowMs).hour < settings.dailyAutoHour) return 0;

  let sent = 0;
  const nowSec = Math.floor(nowMs / 1000);
  for (const { s, f } of jobs) {
    const r = f.reminder!;
    const target = tehranGregorianDate(nowMs + r.daysBefore * DAY_MS);
    if (!/^f_[0-9a-f]{8}$/.test(f.key)) continue;
    const rows = await db
      .select({ id: customRecordsTable.id, patientId: customRecordsTable.patientId })
      .from(customRecordsTable)
      .where(and(eq(customRecordsTable.sectionKey, s.key), sql`json_extract(${customRecordsTable.data}, ${"$." + f.key}) = ${target}`))
      .all();
    const ids = rows.map((x) => x.patientId).filter((x): x is number => x != null);
    if (ids.length === 0) continue;
    const patients = await db
      .select({ id: patientsTable.id, name: patientsTable.name, phone: patientsTable.phone })
      .from(patientsTable)
      .where(inArray(patientsTable.id, [...new Set(ids)]))
      .all();
    const byId = new Map(patients.map((p) => [p.id, p]));
    for (const row of rows) {
      const p = row.patientId ? byId.get(row.patientId) : undefined;
      if (!p?.phone) continue;
      const key = `cs:${s.key}:${row.id}:${f.key}:${target}`;
      if (!(await claimScheduledSms(key, "followup_reminder", nowSec, { patientId: p.id }))) continue;
      const date = toPersianDigits(shamsiText(target));
      const pattern = settings.sendMode === "pattern" ? { bodyId: r.patternCode, args: [p.name, shamsiText(target)] } : undefined;
      const text = renderTemplate(r.text || "یادآوری {بخش}: {تاریخ}", { نام: p.name, تاریخ: date, مطب: tenant.name, بخش: s.name });
      try {
        const res = await sendSms({ to: p.phone, text, eventType: "followup_reminder", recipientName: p.name, patientId: p.id, pattern });
        await finishScheduledSms(key, res.ok);
        if (res.ok) sent++;
      } catch (err) {
        await finishScheduledSms(key, false);
        logger.warn({ err, section: s.key }, "Section reminder SMS failed");
      }
    }
  }
  return sent;
}
