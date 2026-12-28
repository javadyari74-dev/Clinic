import { Router, type IRouter } from "express";
import { desc, sql, inArray, eq } from "drizzle-orm";
import { db, smsLogTable, patientsTable, smsSavedPatternsTable, loyaltyMembersTable, appSettingsTable } from "@workspace/db";
import { getWalletBalance, isLoyaltyTier, TIER_LABELS } from "../lib/loyalty";
import {
  UpdateSmsSettingsBody,
  UpdateSmsTemplatesBody,
  SendManualSmsBody,
  SendPatternSmsBody,
  CreateSavedSmsPatternBody,
  UpdateSavedSmsPatternBody,
  ListSmsLogsQueryParams,
  UpdateOwnerReportSettingsBody,
} from "@workspace/api-zod";
import { logActivity } from "../lib/activity";
import { logger } from "../lib/logger";
import {
  SMS_SETTING_KEYS,
  SMS_TEMPLATE_KEYS,
  getDefaultTemplates,
  type SmsTemplateName,
  getSmsSettings,
  getSmsTemplates,
  setAppSetting,
  clampSurveyThrottleDays,
  clampHour,
  APPOINTMENT_REMINDER_DEFAULT_HOUR,
  DAILY_AUTO_DEFAULT_HOUR,
  getPanelCredit,
  sendSms,
  renderTemplate,
  normalizePhone,
  toPersianDigits,
  formatToman,
  usesCentralSmsPanel,
  centralQuotaStatus,
} from "../lib/sms";
import { getUpcomingBirthdays } from "../lib/birthdays";
import { birthdaySmsKey, markScheduledSms, upcomingBirthdayShamsiYear } from "../lib/scheduled-sms";
import {
  OWNER_REPORT_KEYS,
  OWNER_REPORT_DEFAULT_HOUR,
  DEFAULT_OWNER_REPORT_TEMPLATE,
  DEFAULT_OWNER_PAYMENT_TEMPLATE,
  ownerPaymentPreview,
  getOwnerReportSettings,
  buildOwnerReportText,
  sendOwnerReportNow,
  lastOwnerReportSentAt,
} from "../lib/owner-report";
import { isAdminUser } from "../lib/auth";

const router: IRouter = Router();

// ── تنظیمات پنل ──────────────────────────────────────────────────────────────

function settingsResponse(s: Awaited<ReturnType<typeof getSmsSettings>>) {
  // نسخهٔ آنلاین: پنل مرکزی سامانه؛ نام کاربری، فرستنده و کدهای پترن آن به مطب‌ها نشان داده نمی‌شود
  if (usesCentralSmsPanel()) {
    const masked = { ...s, username: "", from: "" };
    for (const k of Object.keys(masked) as (keyof typeof masked)[]) {
      if (k.startsWith("bodyId")) (masked[k] as string) = "";
    }
    return { ...plainSettingsResponse(masked), hasPassword: true, centralPanel: true };
  }
  return { ...plainSettingsResponse(s), centralPanel: false };
}

function plainSettingsResponse(s: Awaited<ReturnType<typeof getSmsSettings>>) {
  // رمز عبور هرگز به کلاینت برنمی‌گردد؛ فقط وضعیت «تنظیم شده یا نه»
  return {
    username: s.username,
    from: s.from,
    hasPassword: s.password.length > 0,
    enabledAppointment: s.enabledAppointment,
    enabledPayment: s.enabledPayment,
    enabledCommission: s.enabledCommission,
    enabledRecipientWelcome: s.enabledRecipientWelcome,
    enabledSurvey: s.enabledSurvey,
    surveyThrottleDays: s.surveyThrottleDays,
    sendMode: s.sendMode,
    bodyIdAppointment: s.bodyIdAppointment,
    bodyIdPayment: s.bodyIdPayment,
    bodyIdCommission: s.bodyIdCommission,
    bodyIdBirthday: s.bodyIdBirthday,
    bodyIdSurvey: s.bodyIdSurvey,
    bodyIdRecipientWelcome: s.bodyIdRecipientWelcome,
    enabledAppointmentReminder: s.enabledAppointmentReminder,
    enabledFollowupReminder: s.enabledFollowupReminder,
    enabledBirthdayAuto: s.enabledBirthdayAuto,
    appointmentReminderHour: s.appointmentReminderHour,
    dailyAutoHour: s.dailyAutoHour,
    bodyIdAppointmentReminder: s.bodyIdAppointmentReminder,
    bodyIdFollowupReminder: s.bodyIdFollowupReminder,
    enabledLoyaltyWelcome: s.enabledLoyaltyWelcome,
    enabledLoyaltyTierUp: s.enabledLoyaltyTierUp,
    enabledLoyaltyExpiry: s.enabledLoyaltyExpiry,
    enabledLoyaltyReferral: s.enabledLoyaltyReferral,
    bodyIdLoyaltyWelcome: s.bodyIdLoyaltyWelcome,
    bodyIdLoyaltyTierUp: s.bodyIdLoyaltyTierUp,
    bodyIdLoyaltyExpiry: s.bodyIdLoyaltyExpiry,
    bodyIdLoyaltyReferral: s.bodyIdLoyaltyReferral,
    bodyIdPaymentLoyalty: s.bodyIdPaymentLoyalty,
    bodyIdLoyaltyNotify: s.bodyIdLoyaltyNotify,
    bodyIdLoyaltyBalance: s.bodyIdLoyaltyBalance,
  };
}

router.get("/sms/settings", async (_req, res): Promise<void> => {
  const s = await getSmsSettings();
  res.json(settingsResponse(s));
});

router.put("/sms/settings", async (req, res): Promise<void> => {
  const parsed = UpdateSmsSettingsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const b = parsed.data;
  // کد پترن باید فقط رقم باشد (یا خالی برای پاک کردن)
  const bodyIdFields = [
    ["bodyIdAppointment", SMS_SETTING_KEYS.bodyIdAppointment],
    ["bodyIdPayment", SMS_SETTING_KEYS.bodyIdPayment],
    ["bodyIdCommission", SMS_SETTING_KEYS.bodyIdCommission],
    ["bodyIdBirthday", SMS_SETTING_KEYS.bodyIdBirthday],
    ["bodyIdSurvey", SMS_SETTING_KEYS.bodyIdSurvey],
    ["bodyIdRecipientWelcome", SMS_SETTING_KEYS.bodyIdRecipientWelcome],
    ["bodyIdAppointmentReminder", SMS_SETTING_KEYS.bodyIdAppointmentReminder],
    ["bodyIdFollowupReminder", SMS_SETTING_KEYS.bodyIdFollowupReminder],
    ["bodyIdLoyaltyWelcome", SMS_SETTING_KEYS.bodyIdLoyaltyWelcome],
    ["bodyIdLoyaltyTierUp", SMS_SETTING_KEYS.bodyIdLoyaltyTierUp],
    ["bodyIdLoyaltyExpiry", SMS_SETTING_KEYS.bodyIdLoyaltyExpiry],
    ["bodyIdLoyaltyReferral", SMS_SETTING_KEYS.bodyIdLoyaltyReferral],
    ["bodyIdPaymentLoyalty", SMS_SETTING_KEYS.bodyIdPaymentLoyalty],
    ["bodyIdLoyaltyNotify", SMS_SETTING_KEYS.bodyIdLoyaltyNotify],
    ["bodyIdLoyaltyBalance", SMS_SETTING_KEYS.bodyIdLoyaltyBalance],
  ] as const;
  // اول همهٔ ورودی‌ها اعتبارسنجی می‌شود و فقط بعد همه با هم (در یک تراکنش) ذخیره می‌شوند؛
  // ورودی نامعتبر هیچ فیلدی را نیمه‌کاره ذخیره نمی‌کند.
  for (const [field] of bodyIdFields) {
    const value = b[field];
    if (value !== undefined && value.trim() !== "" && !/^\d+$/.test(value.trim())) {
      res.status(400).json({ error: "کد پترن باید فقط شامل رقم باشد" });
      return;
    }
  }

  const writes: Array<[string, string]> = [];
  const central = usesCentralSmsPanel();
  const put = (key: string, value: string) => writes.push([key, value]);
  // پنل مرکزی: مطب فقط روشن/خاموش بودن رویدادها، ساعت‌ها و متن‌ها را تنظیم می‌کند
  if (!central) {
    if (b.username !== undefined) put(SMS_SETTING_KEYS.username, b.username.trim());
    // رمز خالی یعنی «بدون تغییر»
    if (b.password !== undefined && b.password !== "") put(SMS_SETTING_KEYS.password, b.password);
    if (b.from !== undefined) put(SMS_SETTING_KEYS.from, b.from.trim());
  }
  const boolFields = [
    "enabledAppointment", "enabledPayment", "enabledCommission", "enabledRecipientWelcome", "enabledSurvey",
    "enabledAppointmentReminder", "enabledFollowupReminder", "enabledBirthdayAuto",
    "enabledLoyaltyWelcome", "enabledLoyaltyTierUp", "enabledLoyaltyExpiry", "enabledLoyaltyReferral",
  ] as const;
  for (const field of boolFields) {
    if (b[field] !== undefined) put(SMS_SETTING_KEYS[field], String(b[field]));
  }
  // ساعت ارسال: عدد صحیح ۰ تا ۲۳
  if (b.appointmentReminderHour !== undefined) {
    put(SMS_SETTING_KEYS.appointmentReminderHour, String(clampHour(b.appointmentReminderHour, APPOINTMENT_REMINDER_DEFAULT_HOUR)));
  }
  if (b.dailyAutoHour !== undefined) {
    put(SMS_SETTING_KEYS.dailyAutoHour, String(clampHour(b.dailyAutoHour, DAILY_AUTO_DEFAULT_HOUR)));
  }
  // حداقل فاصله نظرسنجی: عدد صحیح ۰ تا ۳۶۵ روز
  if (b.surveyThrottleDays !== undefined) {
    put(SMS_SETTING_KEYS.surveyThrottleDays, String(clampSurveyThrottleDays(b.surveyThrottleDays)));
  }
  if (!central) {
    if (b.sendMode !== undefined) put(SMS_SETTING_KEYS.sendMode, b.sendMode);
    for (const [field, key] of bodyIdFields) {
      const value = b[field];
      if (value !== undefined) put(key, value.trim());
    }
  }

  if (writes.length > 0) {
    const now = Math.floor(Date.now() / 1000);
    await db.transaction(async (tx) => {
      for (const [key, value] of writes) {
        await tx.insert(appSettingsTable)
          .values({ key, value, updatedAt: now })
          .onConflictDoUpdate({ target: appSettingsTable.key, set: { value, updatedAt: now } });
      }
    });
  }

  await logActivity("update", "settings", 0, "تنظیمات پنل پیامکی به‌روزرسانی شد");

  const s = await getSmsSettings();
  res.json(settingsResponse(s));
});

// ── گزارش مالی روزانهٔ مدیر (فقط مدیر؛ قاعدهٔ دسترسی در routes/index.ts) ──────────

async function ownerReportResponse() {
  const s = await getOwnerReportSettings();
  const now = Date.now();
  const { text } = await buildOwnerReportText(s, now);
  return {
    enabled: s.enabled,
    phone: s.phone,
    hour: s.hour,
    template: s.template,
    defaultTemplate: DEFAULT_OWNER_REPORT_TEMPLATE,
    bodyId: s.bodyId,
    preview: text,
    lastSentAt: await lastOwnerReportSentAt(),
    perPaymentEnabled: s.perPaymentEnabled,
    perPaymentTemplate: s.perPaymentTemplate,
    defaultPerPaymentTemplate: DEFAULT_OWNER_PAYMENT_TEMPLATE,
    perPaymentBodyId: s.perPaymentBodyId,
    perPaymentPreview: await ownerPaymentPreview(s, now),
  };
}

router.get("/sms/owner-report", async (_req, res): Promise<void> => {
  res.json(await ownerReportResponse());
});

router.put("/sms/owner-report", async (req, res): Promise<void> => {
  const parsed = UpdateOwnerReportSettingsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const b = parsed.data;
  const writes: Array<[string, string]> = [];
  if (b.phone !== undefined) {
    const raw = b.phone.trim();
    const phone = raw === "" ? "" : normalizePhone(raw);
    if (phone === null) {
      res.status(400).json({ error: "شمارهٔ موبایل معتبر نیست (مثلاً ۰۹۱۲۱۲۳۴۵۶۷)" });
      return;
    }
    writes.push([OWNER_REPORT_KEYS.phone, phone]);
  }
  for (const [field, key] of [["bodyId", OWNER_REPORT_KEYS.bodyId], ["perPaymentBodyId", OWNER_REPORT_KEYS.perPaymentBodyId]] as const) {
    const raw = b[field];
    if (raw === undefined) continue;
    const v = raw.trim();
    if (v !== "" && !/^\d+$/.test(v)) {
      res.status(400).json({ error: "کد پترن باید فقط شامل رقم باشد" });
      return;
    }
    writes.push([key, v]);
  }
  // روشن کردن هر کدام از دو گزارش بدون شمارهٔ موبایل معنی ندارد
  if (b.enabled === true || b.perPaymentEnabled === true) {
    const current = await getOwnerReportSettings();
    const phone = b.phone !== undefined ? writes.find(([k]) => k === OWNER_REPORT_KEYS.phone)?.[1] : current.phone;
    if (!phone) {
      res.status(400).json({ error: "برای روشن کردن گزارش، ابتدا شمارهٔ موبایل خود را وارد کنید" });
      return;
    }
  }
  if (b.enabled !== undefined) writes.push([OWNER_REPORT_KEYS.enabled, String(b.enabled)]);
  if (b.perPaymentEnabled !== undefined) writes.push([OWNER_REPORT_KEYS.perPaymentEnabled, String(b.perPaymentEnabled)]);
  if (b.perPaymentTemplate !== undefined) {
    writes.push([OWNER_REPORT_KEYS.perPaymentTemplate, b.perPaymentTemplate.trim() === "" ? "" : b.perPaymentTemplate]);
  }
  if (b.hour !== undefined) writes.push([OWNER_REPORT_KEYS.hour, String(clampHour(b.hour, OWNER_REPORT_DEFAULT_HOUR))]);
  // قالب خالی یعنی «برگشت به متن پیش‌فرض»
  if (b.template !== undefined) writes.push([OWNER_REPORT_KEYS.template, b.template.trim() === "" ? "" : b.template]);

  if (writes.length > 0) {
    const now = Math.floor(Date.now() / 1000);
    await db.transaction(async (tx) => {
      for (const [key, value] of writes) {
        await tx.insert(appSettingsTable)
          .values({ key, value, updatedAt: now })
          .onConflictDoUpdate({ target: appSettingsTable.key, set: { value, updatedAt: now } });
      }
    });
    await logActivity("update", "settings", 0, "تنظیمات گزارش پیامکی روزانهٔ مدیر به‌روزرسانی شد");
  }
  res.json(await ownerReportResponse());
});

router.post("/sms/owner-report/send-now", async (_req, res): Promise<void> => {
  const result = await sendOwnerReportNow(await getSmsSettings());
  res.json({ ok: result.ok, ...(result.error ? { error: result.error } : {}), message: result.text });
});

// ── قالب‌های پیامک ────────────────────────────────────────────────────────────

router.get("/sms/templates", async (_req, res): Promise<void> => {
  const templates = await getSmsTemplates();
  res.json({ ...templates, defaults: await getDefaultTemplates() });
});

router.put("/sms/templates", async (req, res): Promise<void> => {
  const parsed = UpdateSmsTemplatesBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  for (const name of Object.keys(SMS_TEMPLATE_KEYS) as SmsTemplateName[]) {
    const value = parsed.data[name];
    if (value !== undefined) {
      await setAppSetting(SMS_TEMPLATE_KEYS[name], value);
    }
  }
  await logActivity("update", "settings", 0, "قالب‌های پیامک به‌روزرسانی شد");
  const templates = await getSmsTemplates();
  res.json({ ...templates, defaults: await getDefaultTemplates() });
});

// ── اعتبار پنل (تست اتصال) ────────────────────────────────────────────────────

router.get("/sms/credit", async (_req, res): Promise<void> => {
  // پنل مرکزی: به‌جای اعتبار پنل سامانه، باقی‌ماندهٔ سهمیهٔ این ماهِ مطب
  if (usesCentralSmsPanel()) {
    const status = await centralQuotaStatus();
    if (!status) {
      res.json({ ok: false, error: "مطب مشخص نیست" });
      return;
    }
    const credit = Math.max(0, status.quota - status.used) + (status.extra ?? 0);
    res.json(status.reason && credit === 0
      ? { ok: false, error: status.reason }
      : { ok: true, credit });
    return;
  }
  const result = await getPanelCredit();
  res.json(result);
});

// ── ارسال دستی / تولد ─────────────────────────────────────────────────────────

router.post("/sms/send", async (req, res): Promise<void> => {
  const parsed = SendManualSmsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { message, patientIds, birthdayDays, loyaltyTiers } = parsed.data;
  if (!message.trim()) {
    res.status(400).json({ error: "متن پیام خالی است" });
    return;
  }

  const eventType =
    parsed.data.eventType === "birthday" ? "birthday" as const
    : loyaltyTiers !== undefined ? "loyalty_bulk" as const
    : "manual" as const;

  // گیرندگان: بیماران انتخابی، بیماران دارای تولد در N روز آینده، یا اعضای باشگاه
  // (loyaltyTiers: فهرست سطح‌ها؛ آرایهٔ خالی = همهٔ اعضا)
  let recipients: { id: number; name: string; phone: string }[] = [];
  if (loyaltyTiers !== undefined) {
    const tiers = loyaltyTiers.filter(isLoyaltyTier);
    const rows = await db
      .select({ id: patientsTable.id, name: patientsTable.name, phone: patientsTable.phone })
      .from(loyaltyMembersTable)
      .innerJoin(patientsTable, eq(patientsTable.id, loyaltyMembersTable.patientId))
      .where(tiers.length > 0 ? inArray(loyaltyMembersTable.tier, tiers) : undefined);
    recipients = rows;
  } else if (birthdayDays !== undefined) {
    const upcoming = await getUpcomingBirthdays(Math.min(Math.max(birthdayDays, 0), 90));
    recipients = upcoming.map((b) => ({ id: b.patientId, name: b.name, phone: b.phone }));
  } else if (patientIds && patientIds.length > 0) {
    const rows = await db
      .select({ id: patientsTable.id, name: patientsTable.name, phone: patientsTable.phone })
      .from(patientsTable)
      .where(inArray(patientsTable.id, patientIds));
    recipients = rows;
  }

  if (recipients.length === 0) {
    res.status(400).json({ error: "هیچ گیرنده‌ای انتخاب نشده است" });
    return;
  }

  // در حالت خدماتی (پترن)، پیامک تولد با پترن تولد ارسال می‌شود ({0}=نام).
  // ارسال دستی متن آزاد همیشه با متد عادی می‌رود (پترن از متن آزاد پشتیبانی نمی‌کند).
  const settings = await getSmsSettings();
  const usePattern = settings.sendMode === "pattern" && eventType === "birthday";

  let sent = 0;
  let failed = 0;
  const errors: string[] = [];
  const birthdaySent: number[] = [];
  // متغیرهای باشگاه برای هر گیرنده: {اعتبار} (یا {امتیاز}) = موجودی کیف پول به تومان، {سطح}
  const usesLoyaltyVars = /\{\s*(امتیاز|اعتبار|سطح)\s*\}/.test(message);
  const memberTiers = new Map<number, string>();
  if (usesLoyaltyVars) {
    const rows = await db.select().from(loyaltyMembersTable)
      .where(inArray(loyaltyMembersTable.patientId, recipients.map((r) => r.id)));
    for (const m of rows) memberTiers.set(m.patientId, m.tier);
  }
  for (const r of recipients) {
    const tier = memberTiers.get(r.id);
    const text = renderTemplate(message, {
      "نام": r.name,
      ...(usesLoyaltyVars ? await (async () => {
        const wallet = formatToman(await getWalletBalance(db, r.id));
        return { "اعتبار": wallet, "امتیاز": wallet };
      })() : { "اعتبار": "", "امتیاز": "" }),
      "سطح": tier && isLoyaltyTier(tier) ? TIER_LABELS[tier] : "",
      // جای‌نگهدارهای پیامک‌های خودکار، در ارسال دستی خالی می‌شوند
      "هدیه_باشگاه": "",
      "باشگاه": "",
    });
    const result = await sendSms({
      to: r.phone,
      text,
      eventType,
      recipientName: r.name,
      patientId: r.id,
      pattern: usePattern ? { bodyId: settings.bodyIdBirthday, args: [r.name] } : undefined,
    });
    if (result.ok) {
      sent++;
      if (eventType === "birthday") birthdaySent.push(r.id);
    } else {
      failed++;
      if (result.error && errors.length < 5 && !errors.includes(result.error)) errors.push(result.error);
    }
  }

  // تبریک تولد دستی همان پیامک خودکار روز تولد است؛ کلید scheduled_sms همان تولد
  // (birthday:{شناسه}:{سال شمسی تولد پیش رو}) «ارسال‌شده» ثبت می‌شود تا خودکار دوباره نفرستد.
  if (birthdaySent.length > 0) {
    try {
      const nowMs = Date.now();
      const nowSec = Math.floor(nowMs / 1000);
      const rows = await db
        .select({ id: patientsTable.id, birthdate: patientsTable.birthdate })
        .from(patientsTable)
        .where(inArray(patientsTable.id, birthdaySent));
      for (const p of rows) {
        const year = upcomingBirthdayShamsiYear(p.birthdate, nowMs);
        if (year != null) await markScheduledSms(birthdaySmsKey(p.id, year), "birthday", "sent", nowSec);
      }
    } catch (err) {
      logger.warn({ err }, "marking manual birthday SMS failed");
    }
  }

  const label = eventType === "birthday" ? "تبریک تولد" : eventType === "loyalty_bulk" ? "گروهی به اعضای باشگاه" : "دستی";
  await logActivity("create", "sms", 0, `ارسال پیامک ${label}: ${sent} موفق، ${failed} ناموفق`);
  res.json({ total: recipients.length, sent, failed, errors });
});

// ── ارسال خدماتی (پترن) با کد دلخواه ──────────────────────────────────────────
// کاربر کد پترن (bodyId) آماده در پنل ملی‌پیامک را وارد می‌کند و پیامک برای
// یک مراجع انتخابی یا یک شماره دلخواه با متد پترن ارسال می‌شود.

router.post("/sms/send-pattern", async (req, res): Promise<void> => {
  const parsed = SendPatternSmsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { bodyId, args, patientId, phone } = parsed.data;

  // با پنل مرکزی، کد پترن دلخواه می‌تواند پترن‌های خود سامانه (مثل کد ورود) باشد
  if (usesCentralSmsPanel()) {
    res.status(403).json({ error: "در نسخهٔ آنلاین ارسال با کد پترن دلخواه در دسترس نیست؛ از ارسال متنی استفاده کنید" });
    return;
  }

  if (!/^\d+$/.test(bodyId.trim())) {
    res.status(400).json({ error: "کد پترن باید فقط عدد باشد (مثلاً 465123)" });
    return;
  }

  // گیرنده: یا مراجع انتخابی، یا شماره موبایل دلخواه
  let to: string | null = null;
  let recipientName: string | null = null;
  let resolvedPatientId: number | null = null;

  if (patientId !== undefined) {
    const rows = await db
      .select({ id: patientsTable.id, name: patientsTable.name, phone: patientsTable.phone })
      .from(patientsTable)
      .where(inArray(patientsTable.id, [patientId]));
    if (rows.length === 0) {
      res.status(400).json({ error: "مراجع یافت نشد" });
      return;
    }
    to = rows[0].phone;
    recipientName = rows[0].name;
    resolvedPatientId = rows[0].id;
  } else if (phone && phone.trim()) {
    to = phone.trim();
  } else {
    res.status(400).json({ error: "گیرنده مشخص نشده است — مراجع یا شماره موبایل را وارد کنید" });
    return;
  }

  if (!normalizePhone(to)) {
    res.status(400).json({ error: "شماره موبایل معتبر نیست" });
    return;
  }

  const patternArgs = (args ?? []).map((a) => a.trim()).filter((a) => a.length > 0);

  const result = await sendSms({
    to,
    text: `پترن ${bodyId.trim()}${patternArgs.length > 0 ? ` — متغیرها: ${patternArgs.join("، ")}` : ""}`,
    eventType: "manual",
    recipientName,
    patientId: resolvedPatientId,
    pattern: { bodyId: bodyId.trim(), args: patternArgs },
  });

  await logActivity(
    "create",
    "sms",
    resolvedPatientId ?? 0,
    `ارسال پیامک خدماتی (پترن ${bodyId.trim()}) به ${recipientName ?? to}: ${result.ok ? "موفق" : "ناموفق"}`,
  );

  res.json({ ok: result.ok, error: result.error ?? null });
});

// ── کدهای پترن ذخیره‌شده (پرکاربرد) ──────────────────────────────────────────
// کاربر کدهای پترن پرکاربرد را با یک نام دلخواه ذخیره می‌کند تا هنگام ارسال
// خدماتی از فهرست انتخاب کند و مجبور به تایپ دستی کد نباشد.

function validateSavedPatternInput(name: string, bodyId: string): string | null {
  if (!name.trim()) return "نام کد پترن را وارد کنید";
  if (!/^\d+$/.test(bodyId.trim())) return "کد پترن باید فقط عدد باشد (مثلاً 465123)";
  return null;
}

router.get("/sms/patterns", async (_req, res): Promise<void> => {
  const rows = await db
    .select()
    .from(smsSavedPatternsTable)
    .orderBy(desc(smsSavedPatternsTable.id));
  res.json({ data: rows });
});

router.post("/sms/patterns", async (req, res): Promise<void> => {
  const parsed = CreateSavedSmsPatternBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const name = parsed.data.name.trim();
  const bodyId = parsed.data.bodyId.trim();
  const invalid = validateSavedPatternInput(name, bodyId);
  if (invalid) {
    res.status(400).json({ error: invalid });
    return;
  }
  const [row] = await db
    .insert(smsSavedPatternsTable)
    .values({ name, bodyId })
    .returning();
  await logActivity("create", "settings", row.id, `کد پترن پیامکی «${name}» (${bodyId}) ذخیره شد`);
  res.status(201).json(row);
});

router.put("/sms/patterns/:id", async (req, res): Promise<void> => {
  const id = parseInt(String(req.params.id), 10);
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: "شناسه نامعتبر است" });
    return;
  }
  const parsed = UpdateSavedSmsPatternBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const name = parsed.data.name.trim();
  const bodyId = parsed.data.bodyId.trim();
  const invalid = validateSavedPatternInput(name, bodyId);
  if (invalid) {
    res.status(400).json({ error: invalid });
    return;
  }
  const [row] = await db
    .update(smsSavedPatternsTable)
    .set({ name, bodyId })
    .where(eq(smsSavedPatternsTable.id, id))
    .returning();
  if (!row) {
    res.status(404).json({ error: "کد پترن ذخیره‌شده یافت نشد" });
    return;
  }
  await logActivity("update", "settings", id, `کد پترن پیامکی «${name}» (${bodyId}) ویرایش شد`);
  res.json(row);
});

router.delete("/sms/patterns/:id", async (req, res): Promise<void> => {
  const id = parseInt(String(req.params.id), 10);
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: "شناسه نامعتبر است" });
    return;
  }
  const [row] = await db
    .delete(smsSavedPatternsTable)
    .where(eq(smsSavedPatternsTable.id, id))
    .returning();
  if (!row) {
    res.status(404).json({ error: "کد پترن ذخیره‌شده یافت نشد" });
    return;
  }
  await logActivity("delete", "settings", id, `کد پترن پیامکی «${row.name}» حذف شد`);
  res.status(204).end();
});

// ── تاریخچه ارسال ─────────────────────────────────────────────────────────────

router.get("/sms/logs", async (req, res): Promise<void> => {
  const query = ListSmsLogsQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }
  const page = Math.max(query.data.page ?? 1, 1);
  const limit = Math.min(Math.max(query.data.limit ?? 50, 1), 200);

  const [rows, [{ total }]] = await Promise.all([
    db
      .select()
      .from(smsLogTable)
      .orderBy(desc(smsLogTable.id))
      .limit(limit)
      .offset((page - 1) * limit),
    db.select({ total: sql<number>`count(*)` }).from(smsLogTable),
  ]);

  // متن گزارش مالی مدیر (درآمد و سود) فقط برای مدیر نمایش داده می‌شود
  const admin = await isAdminUser(req.jwtUser?.sub);
  const data = admin
    ? rows
    : rows.map((r) => (r.eventType === "owner_report" ? { ...r, message: "گزارش مالی روزانهٔ مدیر (متن فقط برای مدیر قابل مشاهده است)" } : r));

  res.json({ data, total });
});

export default router;
