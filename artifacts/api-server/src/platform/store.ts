// The platform registry (online, multi-clinic mode only): which clinics
// exist, their plan and subscription, sign-up codes, the platform's own
// settings (central SMS panel) and SMS usage. Lives in its own SQLite file,
// separate from every clinic's data.
import fs from "node:fs";
import path from "node:path";
import { createClient, type Client, type InValue } from "@libsql/client";

export const PLATFORM_DATA_DIR = path.resolve(process.env.PLATFORM_DATA_DIR ?? path.join(process.cwd(), "platform-data"));

let client: Client | null = null;

export function platformClient(): Client {
  if (!client) {
    fs.mkdirSync(PLATFORM_DATA_DIR, { recursive: true });
    client = createClient({ url: `file:${path.join(PLATFORM_DATA_DIR, "platform.db")}` });
  }
  return client;
}

/** For tests: forget the open registry so the next call opens PLATFORM_DATA_DIR again. */
export function resetPlatformClientForTests(): void {
  client?.close();
  client = null;
}

type Row = Record<string, unknown>;

export async function q<T = Row>(sql: string, args: InValue[] = []): Promise<T[]> {
  const rs = await platformClient().execute({ sql, args });
  return rs.rows.map((r) => ({ ...r }) as T);
}

export async function q1<T = Row>(sql: string, args: InValue[] = []): Promise<T | undefined> {
  return (await q<T>(sql, args))[0];
}

export async function exec(sql: string, args: InValue[] = []): Promise<{ changes: number; lastId: number }> {
  const rs = await platformClient().execute({ sql, args });
  return { changes: rs.rowsAffected, lastId: Number(rs.lastInsertRowid ?? 0) };
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS tenants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    owner_phone TEXT NOT NULL UNIQUE,
    owner_user_id INTEGER,
    status TEXT NOT NULL DEFAULT 'active',
    plan_key TEXT,
    plan_expires_at INTEGER,
    notes TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    last_seen_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS plans (
    key TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    features TEXT NOT NULL DEFAULT '[]',
    sms_monthly_quota INTEGER NOT NULL DEFAULT 0,
    max_users INTEGER NOT NULL DEFAULT 1,
    price_toman INTEGER NOT NULL DEFAULT 0,
    duration_days INTEGER NOT NULL DEFAULT 0,
    is_free INTEGER NOT NULL DEFAULT 0,
    bazaar_sku TEXT,
    myket_sku TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1
  )`,
  `CREATE TABLE IF NOT EXISTS subscription_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL,
    plan_key TEXT,
    expires_at INTEGER,
    source TEXT NOT NULL,
    reference TEXT,
    note TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS subscription_events_reference ON subscription_events(source, reference) WHERE reference IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS otp_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    phone TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    used INTEGER NOT NULL DEFAULT 0,
    ip TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  )`,
  `CREATE INDEX IF NOT EXISTS otp_codes_phone ON otp_codes(phone, created_at)`,
  `CREATE TABLE IF NOT EXISTS platform_settings (
    key TEXT PRIMARY KEY,
    value TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS platform_admins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  )`,
  `CREATE TABLE IF NOT EXISTS sms_usage (
    tenant_id INTEGER NOT NULL,
    month TEXT NOT NULL,
    sent INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (tenant_id, month)
  )`,
];

/** Adds a column to a table created by an older version (CREATE TABLE IF NOT EXISTS leaves it out). */
export async function addColumn(table: string, column: string, definition: string): Promise<void> {
  const cols = await q<{ name: string }>(`PRAGMA table_info(${table})`);
  if (!cols.some((c) => c.name === column)) await exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

export async function ensurePlatformSchema(): Promise<void> {
  for (const stmt of SCHEMA) await exec(stmt);
  // پلن‌هایی که مشتری نمی‌تواند بخرد (مثل دورهٔ رایگان) و پیامک‌های خریداری‌شده جدا از سهمیهٔ ماهانه
  await addColumn("plans", "for_sale", "INTEGER NOT NULL DEFAULT 1");
  await addColumn("tenants", "sms_extra", "INTEGER NOT NULL DEFAULT 0");
}

export async function getPlatformSetting(key: string): Promise<string | null> {
  const row = await q1<{ value: string | null }>("SELECT value FROM platform_settings WHERE key = ?", [key]);
  return row?.value ?? null;
}

export async function setPlatformSetting(key: string, value: string | null): Promise<void> {
  if (value === null) await exec("DELETE FROM platform_settings WHERE key = ?", [key]);
  else {
    await exec(
      "INSERT INTO platform_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      [key, value],
    );
  }
}
