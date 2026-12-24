import { logger } from "./logger";
import { runAutoBackup, runDailyBackupIfDue } from "./backup-service";
import { runScheduledSms } from "./scheduled-sms";
import { runLoyaltyDaily } from "./loyalty-sms";
import { backfillLoyaltyMembers } from "./loyalty";

// کارهای زمان‌بندی‌شدهٔ سرور (تا وقتی برنامه باز است):
// - بکاپ خودکار: هنگام شروع، و هر ساعت بررسی «بکاپ روزانه» (۲۴ ساعت از آخرین بکاپ).
//   بکاپ هنگام بستن را برنامهٔ دسکتاپ با /api/backup/auto (reason=shutdown) می‌گیرد.
// - پیامک‌های زمان‌بندی‌شده: هر ۱۰ دقیقه (اولین بار یک دقیقه پس از شروع).
const HOUR_MS = 60 * 60 * 1000;
const SMS_INTERVAL_MS = 10 * 60 * 1000;
const SMS_FIRST_RUN_MS = 60 * 1000;

// نسخهٔ آنلاین: هر کار زمان‌بندی‌شده برای تک‌تک مطب‌ها (در زمینهٔ پایگاه دادهٔ همان مطب)
// اجرا می‌شود؛ در نسخهٔ تک‌مطبی یک بار.
type ClinicIterator = (fn: () => Promise<void>) => Promise<void>;
let forEachClinic: ClinicIterator = (fn) => fn();
export function setClinicIterator(iterator: ClinicIterator): void {
  forEachClinic = iterator;
}

// کارهای اضافهٔ هر مطب در دور پیامک (نسخهٔ آنلاین: یادآوری بخش‌های دلخواه)
type ClinicJob = { name: string; run: () => Promise<number> };
const extraSmsJobs: ClinicJob[] = [];
export function addClinicSmsJob(job: ClinicJob): void {
  extraSmsJobs.push(job);
}

let smsRunning = false;

async function smsTick(): Promise<void> {
  if (smsRunning) return; // دور قبلی هنوز تمام نشده (مثلاً اینترنت کند)
  smsRunning = true;
  try {
    await forEachClinic(smsTickForClinic);
  } finally {
    smsRunning = false;
  }
}

async function smsTickForClinic(): Promise<void> {
  {
    // اول کارهای روزانهٔ باشگاه (امتیاز هدیهٔ تولد باید پیش از پیامک تبریک داده شود).
    // خطای یک مرحله نباید مرحلهٔ بعد را از کار بیندازد یا به promise رهاشده تبدیل شود.
    try {
      const l = await runLoyaltyDaily();
      if (l.ran || l.warnings) logger.info(l, "Loyalty daily run");
    } catch (err) {
      logger.warn({ err }, "Loyalty daily run failed");
    }
    try {
      const r = await runScheduledSms();
      if (r.appointmentReminders || r.followupReminders || r.birthdays || r.ownerReport) {
        logger.info(r, "Scheduled SMS sent");
      }
    } catch (err) {
      logger.warn({ err }, "Scheduled SMS run failed");
    }
    for (const job of extraSmsJobs) {
      try {
        const n = await job.run();
        if (n > 0) logger.info({ job: job.name, sent: n }, "Scheduled SMS sent");
      } catch (err) {
        logger.warn({ err, job: job.name }, "Scheduled SMS job failed");
      }
    }
  }
}

let backupRunning = false;

async function backupTick(): Promise<void> {
  // نشانگر آخرین بکاپ پس از نوشتن فایل ثبت می‌شود؛ پس بکاپ کندی که هنوز تمام
  // نشده نباید با دور بعدی دوباره شروع شود
  if (backupRunning) return;
  backupRunning = true;
  try {
    await forEachClinic(async () => {
      try {
        const r = await runDailyBackupIfDue();
        if (r && !r.ok) logger.warn({ error: r.error }, "Daily backup failed");
      } catch (err) {
        logger.warn({ err }, "Daily backup failed");
      }
    });
  } finally {
    backupRunning = false;
  }
}

export function startSchedulers(): void {
  // عضویت یک‌جای مراجعینِ دارای پرداخت (اگر باشگاه فعال است) — بدون پیامک
  void forEachClinic(async () => {
    try {
      const n = await backfillLoyaltyMembers(Math.floor(Date.now() / 1000));
      if (n > 0) logger.info({ members: n }, "Loyalty members backfilled");
    } catch (err) {
      logger.warn({ err }, "Loyalty backfill failed");
    }
    try {
      const r = await runAutoBackup({ reason: "startup" });
      if (!r.ok) logger.warn({ error: r.error }, "Startup backup failed");
    } catch (err) {
      logger.warn({ err }, "Startup backup failed");
    }
  }).catch((err) => logger.warn({ err }, "Startup jobs failed"));

  setInterval(() => void backupTick(), HOUR_MS).unref();
  setTimeout(() => void smsTick(), SMS_FIRST_RUN_MS).unref();
  setInterval(() => void smsTick(), SMS_INTERVAL_MS).unref();
}
