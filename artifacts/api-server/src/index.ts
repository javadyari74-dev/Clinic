import path from "path";
import { fileURLToPath } from "url";
import app from "./app";
import { logger } from "./lib/logger";
import { runMigrations, snapshotBeforeMigrations } from "@workspace/db";
import { seedAdminUser } from "./lib/seed";
import { startSchedulers } from "./lib/scheduler";
import { backfillAppointmentCodes, backfillPaymentSnapshots, repairShamsiReminderDates, fixOverstatedCashbackOnce, movePaymentsToServiceMonthOnce } from "./lib/backfill";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);
const host = process.env["HOST"] || undefined;

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const migrationsFolder = path.resolve(__dirname, "migrations");

// پیش از مایگریشن/اصلاح‌های یک‌بارهٔ نسخهٔ تازه، یک نسخهٔ کامل از clinic.db کنار خودش
// (clinic.pre-upgrade-<زمان>.db، سه نسخهٔ آخر) نگه داشته می‌شود؛ خطا در آن مانع شروع نمی‌شود.
snapshotBeforeMigrations(migrationsFolder, 3)
  .then((snap) => {
    if (snap.path) logger.info({ path: snap.path }, "Saved a copy of the database before upgrading");
    if (snap.error) logger.warn({ error: snap.error }, "Could not save a pre-upgrade copy of the database");
  })
  .then(() => runMigrations(migrationsFolder))
  .then(async () => {
    logger.info("Database migrations applied successfully");
    await seedAdminUser();
    await backfillAppointmentCodes();
    await backfillPaymentSnapshots();
    const movedPayments = await movePaymentsToServiceMonthOnce();
    if (movedPayments > 0) logger.info({ movedPayments }, "Moved payments recorded after the service month to the service date");
    const fixedCashback = await fixOverstatedCashbackOnce();
    if (fixedCashback > 0) logger.info({ fixedCashback }, "Corrected profit credits given before billed-quantity costs");
    const repairedReminders = await repairShamsiReminderDates();
    if (repairedReminders > 0) {
      logger.info({ repairedReminders }, "Repaired reminder due dates saved with the Shamsi/Gregorian mix-up");
    }
    const onListening = (err?: Error) => {
      if (err) {
        logger.error({ err }, "Error listening on port");
        process.exit(1);
      }
      logger.info({ port, host: host ?? "*" }, "Server listening");
      startSchedulers();
    };
    // HOST (optional) limits which interface the server binds to; the Android
    // app sets 127.0.0.1 so the clinic data is reachable only from the phone.
    if (host) app.listen(port, host, onListening);
    else app.listen(port, onListening);
  })
  .catch((err) => {
    logger.error({ err }, "Failed to apply database migrations");
    process.exit(1);
  });
