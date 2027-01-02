import path from "path";
import { fileURLToPath } from "url";
import app from "./app";
import { logger } from "./lib/logger";
import { isMultiTenant } from "@workspace/db";
import { seedAdminUser } from "./lib/seed";
import { addClinicSmsJob, setClinicIterator, startSchedulers } from "./lib/scheduler";
import { prepareClinicDb } from "./lib/startup";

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

/** Desktop / phone: one clinic, one database file. */
async function prepareSingleClinic(): Promise<void> {
  await prepareClinicDb(migrationsFolder);
  logger.info("Database migrations applied successfully");
  await seedAdminUser();
  // بخش‌های ویژهٔ خود مطب (تعریفشان داخل همان فایل دادهٔ مطب) و یادآوری/پیامک بعد از خدمتشان
  const { ensureSectionsSchema } = await import("./platform/sections");
  const { runSectionReminders } = await import("./platform/section-reminders");
  await ensureSectionsSchema();
  addClinicSmsJob({ name: "section-reminders", run: () => runSectionReminders() });
}

/** Online server (MULTI_TENANT=1): the clinic registry, plans, central SMS. */
async function preparePlatform(): Promise<void> {
  if (!process.env["JWT_SECRET"] && !process.env["SESSION_SECRET"]) {
    throw new Error("JWT_SECRET is required on the online server");
  }
  const { ensurePlatformSchema, PLATFORM_DATA_DIR } = await import("./platform/store");
  const { seedDefaultPlans } = await import("./platform/plans");
  const { setMigrationsFolder, forEachActiveClinic } = await import("./platform/tenants");
  const { installCentralSmsHooks, startCreditWatch } = await import("./platform/central-sms");
  const { ensurePlatformAdmin } = await import("./platform/admin-routes");
  const { ensureSectionsSchema } = await import("./platform/sections");
  const { ensureExtrasSchema } = await import("./platform/extras");
  const { ensureBazaarSchema } = await import("./platform/bazaar");
  const { runSectionReminders } = await import("./platform/section-reminders");
  const { startNightlyBackups } = await import("./platform/backups");
  await ensurePlatformSchema();
  const { ensureLoginsSchema, backfillLogins } = await import("./platform/logins");
  await ensureLoginsSchema();
  await ensureSectionsSchema();
  await ensureExtrasSchema();
  await ensureBazaarSchema();
  await seedDefaultPlans();
  await ensurePlatformAdmin();
  setMigrationsFolder(migrationsFolder);
  void backfillLogins().catch((err) => logger.warn({ err }, "Could not index clinic users"));
  installCentralSmsHooks();
  setClinicIterator(forEachActiveClinic);
  addClinicSmsJob({ name: "section-reminders", run: () => runSectionReminders() });
  startNightlyBackups();
  startCreditWatch();
  logger.info({ dataDir: PLATFORM_DATA_DIR }, "Online multi-clinic mode");
}

(isMultiTenant() ? preparePlatform() : prepareSingleClinic())
  .then(() => {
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
    logger.error({ err }, "Failed to start");
    process.exit(1);
  });
