// Clinics on the online server. Each clinic has its own SQLite database file
// (PLATFORM_DATA_DIR/clinics/<id>/clinic.db) with the same schema the
// desktop app uses, so the whole existing server works on it unchanged.
import crypto from "node:crypto";
import path from "node:path";
import bcrypt from "bcryptjs";
import { openClinicDb, runWithClinicDb, usersTable, type ClinicDb } from "@workspace/db";
import { logger } from "../lib/logger";
import { prepareClinicDb } from "../lib/startup";
import { PLATFORM_DATA_DIR, q, q1, exec } from "./store";

export interface TenantRow {
  id: number;
  code: string;
  name: string;
  /** null: signed up with a username and no mobile number yet */
  owner_phone: string | null;
  owner_name?: string | null;
  welcome_pending?: number | null;
  owner_user_id: number | null;
  /** SMS bought in packs: used after the plan's monthly quota, never expires */
  sms_extra?: number | null;
  status: "active" | "suspended";
  plan_key: string | null;
  plan_expires_at: number | null;
  notes: string | null;
  created_at: number;
  last_seen_at: number | null;
}

let migrationsFolder = process.env.MIGRATIONS_DIR ?? "";
export function setMigrationsFolder(folder: string): void {
  migrationsFolder = folder;
}

export function clinicDbPath(tenantId: number): string {
  return path.join(PLATFORM_DATA_DIR, "clinics", String(tenantId), "clinic.db");
}

const pool = new Map<number, Promise<ClinicDb>>();

/** The clinic's database, migrated and repaired once per server start. */
export function getClinicDb(tenantId: number): Promise<ClinicDb> {
  let entry = pool.get(tenantId);
  if (!entry) {
    entry = (async () => {
      const dbPath = clinicDbPath(tenantId);
      const db = openClinicDb(dbPath);
      if (!migrationsFolder) throw new Error("migrations folder not configured");
      await runWithClinicDb({ db, dbPath, tenantId }, () =>
        prepareClinicDb(migrationsFolder, logger.child({ tenantId })),
      );
      return db;
    })();
    pool.set(tenantId, entry);
    entry.catch(() => pool.delete(tenantId));
  }
  return entry;
}

let previewDb: Promise<ClinicDb> | null = null;
export const previewDbPath = (): string => path.join(PLATFORM_DATA_DIR, "preview", "clinic.db");

/**
 * An empty clinic database shared by every clinic's "locked section" preview:
 * a locked page is drawn with its real layout but reads from here, so it shows
 * nothing of the clinic's own data and gives nothing of the locked feature away.
 */
export function getPreviewDb(): Promise<ClinicDb> {
  if (!previewDb) {
    previewDb = (async () => {
      const dbPath = previewDbPath();
      const db = openClinicDb(dbPath);
      if (!migrationsFolder) throw new Error("migrations folder not configured");
      await runWithClinicDb({ db, dbPath, tenantId: null }, () => prepareClinicDb(migrationsFolder, logger.child({ preview: true })));
      return db;
    })();
    previewDb.catch(() => { previewDb = null; });
  }
  return previewDb;
}

/** Runs fn with `db` pointing at this clinic's database. */
export async function withClinic<T>(tenantId: number, fn: () => Promise<T>): Promise<T> {
  const db = await getClinicDb(tenantId);
  return runWithClinicDb({ db, dbPath: clinicDbPath(tenantId), tenantId }, fn);
}

export async function getTenant(id: number): Promise<TenantRow | undefined> {
  return q1<TenantRow>("SELECT * FROM tenants WHERE id = ?", [id]);
}

export async function getTenantByCode(code: string): Promise<TenantRow | undefined> {
  return q1<TenantRow>("SELECT * FROM tenants WHERE code = ?", [code.trim()]);
}

export async function getTenantByOwnerPhone(phone: string): Promise<TenantRow | undefined> {
  return q1<TenantRow>("SELECT * FROM tenants WHERE owner_phone = ?", [phone]);
}

export async function listActiveTenantIds(): Promise<number[]> {
  return (await q<{ id: number }>("SELECT id FROM tenants WHERE status = 'active' ORDER BY id")).map((r) => Number(r.id));
}

/** Runs fn once per active clinic, inside that clinic's database; one clinic's error doesn't stop the rest. */
export async function forEachActiveClinic(fn: () => Promise<void>): Promise<void> {
  for (const id of await listActiveTenantIds()) {
    try {
      await withClinic(id, fn);
    } catch (err) {
      logger.warn({ err, tenantId: id }, "Clinic job failed");
    }
  }
}

async function uniqueCode(): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const code = String(crypto.randomInt(100000, 1000000));
    if (!(await getTenantByCode(code))) return code;
  }
  throw new Error("could not allocate a clinic code");
}

/**
 * Registers a clinic: a registry row, its own database, and the owner's
 * admin account (username = owner's mobile number, or the username they chose;
 * they log in with an SMS code or a password).
 */
export async function createTenant(args: {
  name: string;
  /** null: signed up with a username, no mobile number yet */
  ownerPhone: string | null;
  /** Default: the mobile number */
  ownerUsername?: string;
  /** Default: a random one (they log in with an SMS code) */
  ownerPassword?: string;
  ownerName?: string | null;
  welcomePending?: boolean;
}): Promise<TenantRow> {
  const username = args.ownerUsername ?? args.ownerPhone;
  if (!username) throw new Error("owner needs a username or a mobile number");
  const code = await uniqueCode();
  const { lastId } = await exec(
    "INSERT INTO tenants (code, name, owner_phone, owner_name, welcome_pending, status) VALUES (?, ?, ?, ?, ?, 'active')",
    [code, args.name.trim(), args.ownerPhone, args.ownerName?.trim() || null, args.welcomePending ? 1 : 0],
  );
  const tenantId = lastId;
  try {
    const ownerUserId = await withClinic(tenantId, async () => {
      const db = await getClinicDb(tenantId);
      const password = args.ownerPassword || crypto.randomBytes(18).toString("base64url");
      const [user] = await db
        .insert(usersTable)
        .values({
          username,
          password: await bcrypt.hash(password, 10),
          role: "admin",
          permissions: "[]",
          isActive: true,
        })
        .returning();
      return user.id;
    });
    await exec("UPDATE tenants SET owner_user_id = ? WHERE id = ?", [ownerUserId, tenantId]);
  } catch (err) {
    await exec("DELETE FROM tenants WHERE id = ?", [tenantId]);
    pool.delete(tenantId);
    throw err;
  }
  logger.info({ tenantId, code }, "Clinic registered");
  return (await getTenant(tenantId))!;
}

export async function touchTenant(id: number): Promise<void> {
  await exec("UPDATE tenants SET last_seen_at = unixepoch() WHERE id = ? AND (last_seen_at IS NULL OR last_seen_at < unixepoch() - 300)", [id]);
}
