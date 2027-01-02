// شمارندهٔ سادهٔ تلاش‌ها در حافظه (نسخهٔ آنلاین): جلوی حدس زدن رمز و گشتن شماره‌ها را می‌گیرد.
type Entry = { count: number; until: number };
const buckets = new Map<string, Entry>();

function entry(key: string, windowMs: number): Entry {
  const now = Date.now();
  let e = buckets.get(key);
  if (!e || e.until <= now) {
    e = { count: 0, until: now + windowMs };
    buckets.set(key, e);
  }
  if (buckets.size > 50_000) for (const [k, v] of buckets) if (v.until <= now) buckets.delete(k);
  return e;
}

/** Counts one attempt; false once `limit` attempts were made in the window. */
export function allow(key: string, limit: number, windowMs: number): boolean {
  const e = entry(key, windowMs);
  e.count++;
  return e.count <= limit;
}

/** Whether `key` already used up its attempts (without counting one). */
export function blocked(key: string, limit: number): boolean {
  const e = buckets.get(key);
  return Boolean(e && e.until > Date.now() && e.count >= limit);
}

export function record(key: string, windowMs: number): void {
  entry(key, windowMs).count++;
}

export function clear(key: string): void {
  buckets.delete(key);
}

/** For tests. */
export function resetThrottle(): void {
  buckets.clear();
}
