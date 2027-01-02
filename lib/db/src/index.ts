import { drizzle } from "drizzle-orm/libsql";
import { sql } from "drizzle-orm";
import { createClient } from "@libsql/client";
import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import * as schema from "./schema";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DB_PATH = process.env.SQLITE_DB_PATH ?? path.join(__dirname, "../../../clinic.db");

export type ClinicDb = ReturnType<typeof drizzle<typeof schema>>;

/** Opens a clinic database file (one clinic = one SQLite file). */
export function openClinicDb(filePath: string): ClinicDb {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  return drizzle(createClient({ url: `file:${filePath}` }), { schema });
}

// ── Which clinic's database does `db` mean right now? ──────────────────────
// Desktop, the standalone phone app and the tests have exactly one clinic:
// DB_PATH. The online (multi-clinic) server runs each request and each
// scheduled job inside runWithClinicDb(), so the same `db` used everywhere
// in the server reaches that clinic's own file. With MULTI_TENANT=1, using
// `db` outside such a context is a bug and throws, so data can never land in
// the wrong clinic.
type ClinicContext = { db: ClinicDb; dbPath: string; tenantId: number | null };
const clinicStorage = new AsyncLocalStorage<ClinicContext>();
const MULTI_TENANT = process.env.MULTI_TENANT === "1";

let defaultDb: ClinicDb | null = null;
function getDefaultDb(): ClinicDb {
  if (MULTI_TENANT) {
    throw new Error("No clinic selected for this database access (MULTI_TENANT=1)");
  }
  if (!defaultDb) defaultDb = openClinicDb(DB_PATH);
  return defaultDb;
}

function currentDb(): ClinicDb {
  return clinicStorage.getStore()?.db ?? getDefaultDb();
}

/** Runs fn (and everything it awaits) against the given clinic's database. */
export function runWithClinicDb<T>(ctx: ClinicContext, fn: () => T): T {
  return clinicStorage.run(ctx, fn);
}

/** The clinic of the current request/job, or null in single-clinic mode. */
export function currentTenantId(): number | null {
  return clinicStorage.getStore()?.tenantId ?? null;
}

/** Path of the current clinic's database file. */
export function currentDbPath(): string {
  return clinicStorage.getStore()?.dbPath ?? DB_PATH;
}

export const isMultiTenant = (): boolean => MULTI_TENANT;

export const db: ClinicDb = new Proxy({} as ClinicDb, {
  get(_target, prop) {
    const target = currentDb();
    const value = Reflect.get(target, prop, target);
    return typeof value === "function" ? value.bind(target) : value;
  },
});

// drizzle's libsql migrator decides whether to run a migration purely by
// comparing each migration's `when` timestamp against the single newest
// `created_at` recorded in `__drizzle_migrations` — it never checks per-file
// hashes, and it replays the *entire* migration file from the top. The
// journaled migrations are not idempotent: a bare `CREATE TABLE x` /
// `ALTER TABLE y ADD COLUMN z` crashes if the object already exists. This
// happens whenever the database drifted from the journal, e.g.:
//   - `drizzle-kit push` (our post-merge step) builds the schema directly but
//     does NOT populate `__drizzle_migrations`;
//   - a previous startup applied a migration only partially (added one column
//     of a multi-statement file) without recording it.
// On the next startup drizzle's migrate() then tries to replay objects that
// already exist and crashes ("table already exists" / "duplicate column name").
//
// To make startup robust we run migrations ourselves, statement by statement,
// skipping the benign "already exists" / "duplicate column" errors. Every
// migration's DML in this project must be naturally idempotent (`INSERT OR
// IGNORE`, `UPDATE ... WHERE col IS NULL`), so replaying is safe. Data fixes
// that are NOT idempotent go in ONE_TIME_DATA_FIXES below, never in a .sql file. A fresh database runs
// everything in order; a drifted database self-heals instead of crashing.

// Only the specific SQLite "object already present" errors are treated as
// benign during replay — narrow enough that a genuinely different error (bad
// SQL, constraint violation, missing table) still fails startup loudly.
const BENIGN_MIGRATION_ERRORS = [
  /duplicate column name/i,
  /table .+ already exists/i,
  /index .+ already exists/i,
  /trigger .+ already exists/i,
  /view .+ already exists/i,
];

function isBenignMigrationError(err: unknown): boolean {
  // drizzle wraps the driver error in a DrizzleQueryError whose own `message` is
  // only "Failed query: <sql>" — the real "duplicate column name" / "already
  // exists" text lives further down the `cause` chain (LibsqlError → SqliteError).
  // Collect every message in the chain before matching.
  const messages: string[] = [];
  let current: unknown = err;
  for (let depth = 0; current != null && depth < 10; depth++) {
    if (current instanceof Error) {
      messages.push(current.message);
      current = (current as { cause?: unknown }).cause;
    } else {
      messages.push(String(current));
      break;
    }
  }
  const combined = messages.join(" | ");
  return BENIGN_MIGRATION_ERRORS.some((re) => re.test(combined));
}

async function recordMigration(when: number, hash: string): Promise<void> {
  // Only record once per migration `when`, so replaying on every startup does
  // not pile up duplicate rows in __drizzle_migrations.
  await db.run(
    sql`INSERT INTO __drizzle_migrations ("hash", "created_at")
        SELECT ${hash}, ${when}
        WHERE NOT EXISTS (SELECT 1 FROM __drizzle_migrations WHERE "created_at" = ${when})`,
  );
}

// Every migration in this project is idempotent in intent: the DDL is replayed
// through `isBenignMigrationError` (so "already exists"/"duplicate column" are
// skipped) and the only DML is `INSERT OR IGNORE` / `UPDATE ... WHERE col IS
// NULL`. That means it is always safe to replay *every* migration on startup.
//
// We deliberately do NOT gate on the newest recorded `created_at` (drizzle's
// strategy). Gating that way is what lets a drifted database start "successfully"
// while silently missing columns: if __drizzle_migrations claims a migration is
// applied but its `ALTER TABLE ... ADD COLUMN` never actually ran (partial
// apply, `drizzle-kit push`, a column manually/accidentally dropped), the column
// stays missing forever and every query that selects it fails with a 500 — which
// the UI surfaces as a generic "cannot reach server" error. Replaying all
// migrations every startup makes the schema self-heal to the journal regardless
// of how __drizzle_migrations drifted.
export async function runMigrations(migrationsFolder: string) {
  const journalPath = path.join(migrationsFolder, "meta", "_journal.json");
  if (!fs.existsSync(journalPath)) return;

  const journal = JSON.parse(fs.readFileSync(journalPath, "utf-8")) as {
    entries: { tag: string; when: number }[];
  };
  const entries = [...journal.entries].sort((a, b) => a.when - b.when);

  await db.run(
    sql`CREATE TABLE IF NOT EXISTS __drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)`,
  );

  // Which migrations had already been recorded *before* this startup — used to
  // tell whether a one-time data fix already ran as part of an older migration.
  const recordedBefore = new Set(
    (await db.all<{ created_at: number }>(sql`SELECT "created_at" FROM __drizzle_migrations`)).map((r) =>
      Number(r.created_at),
    ),
  );

  for (const entry of entries) {
    const sqlPath = path.join(migrationsFolder, `${entry.tag}.sql`);
    if (!fs.existsSync(sqlPath)) {
      // A journaled migration with no SQL file means an incomplete/corrupted
      // bundle — fail loudly rather than starting with a partial schema.
      throw new Error(`Missing migration file for journal entry: ${entry.tag}`);
    }
    const migrationSql = fs.readFileSync(sqlPath, "utf-8");

    const statements = migrationSql
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .filter(Boolean);

    for (const statement of statements) {
      try {
        await db.run(sql.raw(statement));
      } catch (err) {
        // The object already exists (push-synced or partially-applied DB) —
        // safe to skip since every statement here is idempotent in intent.
        if (!isBenignMigrationError(err)) throw err;
      }
    }

    const hash = crypto.createHash("sha256").update(migrationSql).digest("hex");
    await recordMigration(entry.when, hash);
  }

  await runOneTimeDataFixes(recordedBefore);
}

// app_settings keys used as "already applied" markers for one-time data fixes.
// They are device-local bookkeeping and are excluded from backups.
export const DATA_FIX_KEY_PREFIX = "data_fix_";

// Data fixes that must run exactly ONCE per database. Because every migration
// file is replayed on every startup (see runMigrations), a non-idempotent data
// UPDATE must not live in a migration file — e.g. the loyalty "adjust" sign fix
// that used to be in 0023 was re-applied on every start and flipped legitimate
// new +X adjustments to −X. Each fix is guarded by an app_settings flag.
//
// `alreadyAppliedBy`: the journal `when` of the migration that used to contain
// this fix. If that migration was recorded before this startup, the fix has
// already run on this database, so we only set the flag (running it again
// would harm rows created since).
const ONE_TIME_DATA_FIXES: Array<{ key: string; alreadyAppliedBy?: number; statement: string }> = [
  {
    key: `${DATA_FIX_KEY_PREFIX}historic_shortfall_settled`,
    // Before the debt feature (released 2026-10-09 15:00 UTC = 1791558000) a checkout
    // amount below the list price was simply the agreed price. Migration 0025 filled
    // appointments.price from those payments, which made old visits look like debts.
    // For visits whose payments are all older than the release, the agreed price is
    // what was actually paid. Newer shortfalls stay real debts.
    statement: `UPDATE \`appointments\` SET \`price\` = (
  SELECT SUM(p.\`amount\` + COALESCE(p.\`wallet_amount\`, 0) + COALESCE(p.\`points_amount\`, 0))
  FROM \`payments\` p WHERE p.\`appointment_id\` = \`appointments\`.\`id\`
)
WHERE \`price\` IS NOT NULL
  AND \`price\` > (
    SELECT COALESCE(SUM(p.\`amount\` + COALESCE(p.\`wallet_amount\`, 0) + COALESCE(p.\`points_amount\`, 0)), 0)
    FROM \`payments\` p WHERE p.\`appointment_id\` = \`appointments\`.\`id\`
  )
  AND EXISTS (SELECT 1 FROM \`payments\` p WHERE p.\`appointment_id\` = \`appointments\`.\`id\` AND COALESCE(p.\`notes\`, '') <> 'بیعانه')
  AND NOT EXISTS (SELECT 1 FROM \`payments\` p WHERE p.\`appointment_id\` = \`appointments\`.\`id\` AND p.\`paid_at\` >= 1791558000)`,
  },
  {
    key: `${DATA_FIX_KEY_PREFIX}paid_appointments_completed`,
    // Earlier versions kept a visit whose checkout payment was less than its price
    // "scheduled/confirmed", so it stayed in the active appointments list. A visit
    // with a checkout (non-deposit) payment is done; any unpaid rest is a debt.
    statement: `UPDATE \`appointments\` SET \`status\` = 'completed'
WHERE \`status\` IN ('scheduled', 'confirmed', 'arrived', 'in_progress') AND EXISTS (
  SELECT 1 FROM \`payments\` p
  WHERE p.\`appointment_id\` = \`appointments\`.\`id\` AND COALESCE(p.\`notes\`, '') <> 'بیعانه'
)`,
  },
  {
    key: `${DATA_FIX_KEY_PREFIX}adjust_sign_done`,
    alreadyAppliedBy: 1791500000000, // 0023_add_payment_credit_amounts
    // Old code stored the loyalty side of a manual wallet/points adjustment with
    // the wrong sign: flip +X loyalty 'adjust' rows that were written together
    // (within 5s) with a −X 'loyalty_adjust' wallet row for the same patient.
    statement: `UPDATE \`loyalty_transactions\` SET \`amount\` = -\`amount\`
WHERE \`type\` = 'adjust' AND \`amount\` > 0 AND EXISTS (
  SELECT 1 FROM \`patient_account_transactions\` w
  WHERE w.\`patient_id\` = \`loyalty_transactions\`.\`patient_id\` AND w.\`type\` = 'loyalty_adjust'
    AND w.\`amount\` = -\`loyalty_transactions\`.\`amount\`
    AND ABS(w.\`created_at\` - \`loyalty_transactions\`.\`created_at\`) <= 5
)`,
  },
];

// Keys of the one-time fixes above, so backup restore can tell which of them the
// restored data has already had (see artifacts/api-server backup-service).
export const ONE_TIME_DATA_FIX_KEYS: readonly string[] = ONE_TIME_DATA_FIXES.map((f) => f.key);

/**
 * Runs every one-time data fix whose "already applied" flag is missing. Used after
 * a full backup restore: the restore resets the flags to what the restored data
 * had, so only fixes that data never got run (each still exactly once).
 */
export async function runPendingDataFixes(): Promise<void> {
  await runOneTimeDataFixes(new Set());
}

/**
 * Before migrations / one-time data fixes touch an existing database, keep a
 * consistent copy of it next to the database file (`<name>.pre-upgrade-<time>.db`,
 * newest `keep` copies kept). Only when something is pending — a journal entry
 * not yet recorded or a one-time fix not yet applied — so ordinary restarts do
 * not rotate out the copy taken before the last real upgrade. Never throws:
 * a failed copy is reported to the caller but must not block startup.
 */
export async function snapshotBeforeMigrations(
  migrationsFolder: string,
  keep = 3,
): Promise<{ path: string | null; error?: string }> {
  try {
    const dbPath = currentDbPath();
    if (!fs.existsSync(dbPath) || fs.statSync(dbPath).size === 0) return { path: null };
    const journalPath = path.join(migrationsFolder, "meta", "_journal.json");
    if (!fs.existsSync(journalPath)) return { path: null };
    const journal = JSON.parse(fs.readFileSync(journalPath, "utf-8")) as { entries: { when: number }[] };
    const tables = new Set(
      (await db.all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'table'`)).map((r) => r.name),
    );
    if (!tables.has("__drizzle_migrations")) {
      // No journal table: a brand-new (empty) database has nothing worth copying.
      if (![...tables].some((t) => !t.startsWith("sqlite_"))) return { path: null };
    } else {
      const recorded = new Set(
        (await db.all<{ created_at: number }>(sql`SELECT "created_at" FROM __drizzle_migrations`)).map((r) =>
          Number(r.created_at),
        ),
      );
      const migrationsPending = journal.entries.some((e) => !recorded.has(Number(e.when)));
      let fixesPending = false;
      if (tables.has("app_settings")) {
        const flags = new Set(
          (await db.all<{ key: string }>(sql`SELECT "key" FROM app_settings WHERE "key" LIKE 'data_fix_%'`)).map(
            (r) => r.key,
          ),
        );
        fixesPending = ONE_TIME_DATA_FIX_KEYS.some((k) => !flags.has(k));
      }
      if (!migrationsPending && !fixesPending) return { path: null };
    }

    const dir = path.dirname(dbPath);
    const base = path.basename(dbPath).replace(/\.db$/i, "");
    const p = (n: number) => String(n).padStart(2, "0");
    const d = new Date();
    const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
    const target = path.join(dir, `${base}.pre-upgrade-${stamp}.db`);
    if (fs.existsSync(target)) fs.unlinkSync(target);
    // VACUUM INTO writes a consistent copy (including anything still in the WAL)
    await db.run(sql.raw(`VACUUM INTO '${target.replace(/'/g, "''")}'`));

    const prefix = `${base}.pre-upgrade-`;
    const copies = fs
      .readdirSync(dir)
      .filter((f) => f.startsWith(prefix) && f.endsWith(".db"))
      .sort()
      .reverse();
    for (const f of copies.slice(keep)) {
      try {
        fs.unlinkSync(path.join(dir, f));
      } catch {
        /* ignore */
      }
    }
    return { path: target };
  } catch (err) {
    return { path: null, error: String(err) };
  }
}

async function runOneTimeDataFixes(recordedBefore: Set<number>): Promise<void> {
  for (const fix of ONE_TIME_DATA_FIXES) {
    const done = await db.all<{ key: string }>(sql`SELECT "key" FROM app_settings WHERE "key" = ${fix.key}`);
    if (done.length > 0) continue;
    const ranViaOldMigration = fix.alreadyAppliedBy != null && recordedBefore.has(fix.alreadyAppliedBy);
    await db.transaction(async (tx) => {
      if (!ranViaOldMigration) await tx.run(sql.raw(fix.statement));
      await tx.run(
        sql`INSERT OR IGNORE INTO app_settings ("key", "value", "updated_at")
            VALUES (${fix.key}, ${new Date().toISOString()}, ${Math.floor(Date.now() / 1000)})`,
      );
    });
  }
}

export * from "./schema";
