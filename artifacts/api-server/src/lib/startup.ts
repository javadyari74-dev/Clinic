import { runMigrations, snapshotBeforeMigrations } from "@workspace/db";
import { logger } from "./logger";
import {
  backfillAppointmentCodes,
  backfillPaymentSnapshots,
  repairShamsiReminderDates,
  fixOverstatedCashbackOnce,
  movePaymentsToServiceMonthOnce,
} from "./backfill";

/**
 * Brings the current clinic database up to date: a safety copy when an
 * upgrade is pending, migrations, then the one-time data repairs. Runs for
 * the single database on desktop/phone, and for each clinic (inside its
 * runWithClinicDb context) on the online server.
 */
export async function prepareClinicDb(migrationsFolder: string, log = logger): Promise<void> {
  // پیش از مایگریشن/اصلاح‌های یک‌بارهٔ نسخهٔ تازه، یک نسخهٔ کامل از clinic.db کنار خودش
  // (clinic.pre-upgrade-<زمان>.db، سه نسخهٔ آخر) نگه داشته می‌شود؛ خطا در آن مانع شروع نمی‌شود.
  const snap = await snapshotBeforeMigrations(migrationsFolder, 3);
  if (snap.path) log.info({ path: snap.path }, "Saved a copy of the database before upgrading");
  if (snap.error) log.warn({ error: snap.error }, "Could not save a pre-upgrade copy of the database");

  await runMigrations(migrationsFolder);
  await backfillAppointmentCodes();
  await backfillPaymentSnapshots();
  const movedPayments = await movePaymentsToServiceMonthOnce();
  if (movedPayments > 0) log.info({ movedPayments }, "Moved payments recorded after the service month to the service date");
  const fixedCashback = await fixOverstatedCashbackOnce();
  if (fixedCashback > 0) log.info({ fixedCashback }, "Corrected profit credits given before billed-quantity costs");
  const repairedReminders = await repairShamsiReminderDates();
  if (repairedReminders > 0) {
    log.info({ repairedReminders }, "Repaired reminder due dates saved with the Shamsi/Gregorian mix-up");
  }
}
