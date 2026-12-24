// A drop-in stand-in for `@libsql/client`'s local-file client, built on sql.js
// (SQLite compiled to WebAssembly). The Android build aliases `@libsql/client`
// to this file, because libsql ships no native binary for Android while
// sql.js runs anywhere Node runs. Only the part of the client API that
// drizzle-orm and this project use is implemented: execute, batch,
// transaction, executeMultiple, migrate, close.
//
// How it differs from libsql, and why it is safe here:
// - The whole database lives in memory and is written back to the .db file
//   (atomically: temp file + rename) shortly after every write. A clinic
//   database is a few MB, so this is cheap.
// - There is one SQLite connection. An open transaction holds a lock: other
//   writes wait for it (and fail with "database is locked" after
//   LOCK_TIMEOUT_MS, as libsql does when busy); plain reads do not wait.
// - `VACUUM INTO '<path>'` is handled here by writing the committed database
//   to that path, since sql.js's own file system is in memory.
import fs from "node:fs";
import path from "node:path";
import initSqlJsWasm from "sql.js/dist/sql-wasm.js";
import initSqlJsAsm from "sql.js/dist/sql-asm.js";

const LOCK_TIMEOUT_MS = 15000;
const FLUSH_DELAY_MS = 50;

export class LibsqlError extends Error {
  constructor(message, code, rawCode, cause) {
    super(code ? `${code}: ${message}` : message, { cause });
    this.code = code;
    this.rawCode = rawCode;
    this.name = "LibsqlError";
  }
}

let sqlModulePromise = null;
function loadSqlJs(wasmPath) {
  if (!sqlModulePromise) {
    sqlModulePromise = (async () => {
      if (typeof WebAssembly === "object" && fs.existsSync(wasmPath)) {
        try {
          return await initSqlJsWasm({ wasmBinary: fs.readFileSync(wasmPath) });
        } catch (err) {
          console.warn("[db] sql.js WebAssembly failed, using the asm.js build:", err?.message ?? err);
        }
      }
      return await initSqlJsAsm();
    })();
  }
  return sqlModulePromise;
}

function filePathFromUrl(url) {
  if (url === ":memory:") return null;
  if (!url.startsWith("file:")) throw new LibsqlError(`Only file: URLs are supported, got ${url}`, "URL_INVALID");
  let p = url.slice("file:".length);
  if (p.startsWith("//")) p = p.slice(2);
  return p === ":memory:" ? null : decodeURIComponent(p);
}

function valueToSql(value) {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new RangeError("Only finite numbers (not Infinity or NaN) can be passed as arguments");
    return value;
  }
  if (typeof value === "bigint") {
    if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
      return value.toString();
    }
    return Number(value);
  }
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (value instanceof Date) return value.valueOf();
  if (value === undefined) throw new TypeError("undefined cannot be passed as argument to the database");
  return value;
}

function valueFromSql(value) {
  if (value instanceof Uint8Array) {
    return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
  }
  return value;
}

// Same shape as libsql's rows: enumerable column-name properties, plus
// non-enumerable numeric indexes and length (drizzle reads both).
function rowFromSql(values, columns) {
  const row = {};
  Object.defineProperty(row, "length", { value: values.length });
  for (let i = 0; i < values.length; i++) {
    const value = valueFromSql(values[i]);
    Object.defineProperty(row, i, { value });
    const column = columns[i];
    if (!Object.prototype.hasOwnProperty.call(row, column)) {
      Object.defineProperty(row, column, { value, enumerable: true, configurable: true, writable: true });
    }
  }
  return row;
}

function resultSet(columns, columnTypes, rows, rowsAffected, lastInsertRowid) {
  return {
    columns,
    columnTypes,
    rows,
    rowsAffected,
    lastInsertRowid,
    toJSON() {
      return {
        columns,
        columnTypes,
        rows: rows.map((r) => Array.prototype.slice.call(r)),
        rowsAffected,
        lastInsertRowid: lastInsertRowid !== undefined ? String(lastInsertRowid) : null,
      };
    },
  };
}

function normalizeStmt(stmtOrSql, args) {
  if (typeof stmtOrSql === "string") return { sql: stmtOrSql, args: args ?? [] };
  if (Array.isArray(stmtOrSql)) return { sql: stmtOrSql[0], args: stmtOrSql[1] ?? [] };
  return { sql: stmtOrSql.sql, args: stmtOrSql.args ?? [] };
}

function bindArgs(args) {
  if (Array.isArray(args)) return args.map(valueToSql);
  const out = {};
  for (const name of Object.keys(args)) {
    const key = /^[:@$]/.test(name) ? name : `:${name}`;
    out[key] = valueToSql(args[name]);
  }
  return out;
}

function transactionModeToBegin(mode) {
  if (mode === "write") return "BEGIN IMMEDIATE";
  if (mode === "read") return "BEGIN DEFERRED";
  if (mode === "deferred") return "BEGIN DEFERRED";
  throw new RangeError('Unknown transaction mode, supported values are "write", "read" and "deferred"');
}

const VACUUM_INTO = /^\s*VACUUM\s+INTO\s+'((?:[^']|'')*)'\s*;?\s*$/i;
const READ_ONLY = /^\s*(SELECT|WITH|PRAGMA\s+\w+\s*;?\s*$|EXPLAIN)/i;

function writeFileAtomic(target, bytes) {
  const dir = path.dirname(target);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${target}.tmp-${process.pid}`;
  const fd = fs.openSync(tmp, "w");
  try {
    fs.writeSync(fd, bytes);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, target);
}

class SqlJsConnection {
  constructor(filePath, wasmPath) {
    this.filePath = filePath;
    this.db = null;
    this.dirty = false;
    this.flushTimer = null;
    this.txOpen = false;
    this.lockQueue = [];
    this.ready = loadSqlJs(wasmPath).then((SQL) => {
      const bytes = filePath && fs.existsSync(filePath) ? fs.readFileSync(filePath) : null;
      this.db = bytes && bytes.length > 0 ? new SQL.Database(bytes) : new SQL.Database();
      this.applyPragmas();
    });
    if (filePath) {
      const flushNow = () => {
        try {
          this.flushSync();
        } catch (err) {
          console.error("[db] final flush failed:", err);
        }
      };
      process.once("exit", flushNow);
      for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) {
        process.once(sig, () => {
          flushNow();
          process.exit(0);
        });
      }
    }
  }

  applyPragmas() {
    // libsql opens connections with foreign keys enforced; keep that.
    this.db.run("PRAGMA foreign_keys = ON");
  }

  // ---- locking: one open transaction at a time --------------------------
  acquire() {
    if (!this.txOpen) {
      this.txOpen = true;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject, timer: null };
      waiter.timer = setTimeout(() => {
        const i = this.lockQueue.indexOf(waiter);
        if (i >= 0) this.lockQueue.splice(i, 1);
        reject(new LibsqlError("database is locked", "SQLITE_BUSY", 5));
      }, LOCK_TIMEOUT_MS);
      this.lockQueue.push(waiter);
    });
  }

  release() {
    const next = this.lockQueue.shift();
    if (next) {
      clearTimeout(next.timer);
      next.resolve();
    } else {
      this.txOpen = false;
      if (this.dirty) this.scheduleFlush();
    }
  }

  // ---- persistence -------------------------------------------------------
  markDirty() {
    this.dirty = true;
    if (!this.txOpen) this.scheduleFlush();
  }

  scheduleFlush() {
    if (!this.filePath || this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      if (this.txOpen) return; // release() reschedules
      try {
        this.flushSync();
      } catch (err) {
        console.error("[db] could not save the database file:", err);
        this.scheduleFlush();
      }
    }, FLUSH_DELAY_MS);
  }

  exportBytes() {
    // export() closes and reopens the sqlite handle, which resets pragmas.
    const bytes = this.db.export();
    this.applyPragmas();
    return bytes;
  }

  flushSync() {
    if (!this.filePath || !this.db || !this.dirty || this.txOpen) return;
    const bytes = this.exportBytes();
    writeFileAtomic(this.filePath, bytes);
    this.dirty = false;
  }

  // ---- statements -----------------------------------------------------------
  run(stmtOrSql, args) {
    const { sql, args: rawArgs } = normalizeStmt(stmtOrSql, args);
    const vacuum = VACUUM_INTO.exec(sql);
    if (vacuum) {
      if (this.inTransaction()) throw new LibsqlError("cannot VACUUM from within a transaction", "SQLITE_ERROR", 1);
      writeFileAtomic(vacuum[1].replace(/''/g, "'"), this.exportBytes());
      return resultSet([], [], [], 0, undefined);
    }
    let stmt;
    try {
      stmt = this.db.prepare(sql);
    } catch (err) {
      throw new LibsqlError(err.message, "SQLITE_ERROR", 1, err);
    }
    try {
      const bound = bindArgs(rawArgs);
      if (Array.isArray(bound) ? bound.length > 0 : Object.keys(bound).length > 0) stmt.bind(bound);
      const columns = stmt.getColumnNames();
      if (columns.length > 0) {
        const rows = [];
        while (stmt.step()) rows.push(rowFromSql(stmt.get(), columns));
        if (!READ_ONLY.test(sql)) this.markDirty();
        return resultSet(columns, columns.map(() => ""), rows, 0, undefined);
      }
      stmt.step();
      const rowsAffected = this.db.getRowsModified();
      const idRes = this.db.exec("SELECT last_insert_rowid()");
      const lastInsertRowid = BigInt(idRes[0]?.values[0]?.[0] ?? 0);
      if (!READ_ONLY.test(sql)) this.markDirty();
      return resultSet([], [], [], rowsAffected, lastInsertRowid);
    } catch (err) {
      if (err instanceof LibsqlError) throw err;
      const code = /constraint/i.test(err.message) ? "SQLITE_CONSTRAINT" : "SQLITE_ERROR";
      throw new LibsqlError(err.message, code, code === "SQLITE_CONSTRAINT" ? 19 : 1, err);
    } finally {
      stmt.free();
    }
  }

  inTransaction() {
    // sqlite3_get_autocommit isn't exposed; probe with a savepoint-free check.
    try {
      this.db.run("BEGIN");
      this.db.run("ROLLBACK");
      return false;
    } catch {
      return true;
    }
  }
}

class Transaction {
  constructor(conn) {
    this.conn = conn;
    this.done = false;
  }
  get closed() {
    return this.done;
  }
  check() {
    if (this.done) throw new LibsqlError("The transaction is closed", "TRANSACTION_CLOSED");
  }
  async execute(stmtOrSql, args) {
    this.check();
    return this.conn.run(stmtOrSql, args);
  }
  async batch(stmts) {
    this.check();
    return stmts.map((s) => this.conn.run(s));
  }
  async executeMultiple(sql) {
    this.check();
    this.conn.db.exec(sql);
    this.conn.markDirty();
  }
  finish(sql) {
    if (this.done) return;
    this.done = true;
    try {
      if (this.conn.inTransaction()) this.conn.db.run(sql);
    } finally {
      this.conn.release();
    }
  }
  async commit() {
    this.check();
    this.finish("COMMIT");
  }
  async rollback() {
    this.finish("ROLLBACK");
  }
  close() {
    this.finish("ROLLBACK");
  }
}

class Client {
  constructor(conn) {
    this.conn = conn;
    this.closed = false;
    this.protocol = "file";
  }

  async execute(stmtOrSql, args) {
    await this.conn.ready;
    const { sql } = normalizeStmt(stmtOrSql, args);
    // Reads don't wait for an open transaction (libsql reads committed data
    // from another connection; here they share the one connection).
    if (READ_ONLY.test(sql) && !VACUUM_INTO.test(sql)) return this.conn.run(stmtOrSql, args);
    await this.conn.acquire();
    try {
      return this.conn.run(stmtOrSql, args);
    } finally {
      this.conn.release();
    }
  }

  async batch(stmts, mode = "deferred") {
    await this.conn.ready;
    await this.conn.acquire();
    try {
      this.conn.db.run(transactionModeToBegin(mode));
      try {
        const results = stmts.map((s) => this.conn.run(s));
        this.conn.db.run("COMMIT");
        return results;
      } catch (err) {
        if (this.conn.inTransaction()) this.conn.db.run("ROLLBACK");
        throw err;
      }
    } finally {
      this.conn.release();
    }
  }

  async migrate(stmts) {
    await this.conn.ready;
    await this.conn.acquire();
    try {
      this.conn.db.run("PRAGMA foreign_keys = OFF");
      this.conn.db.run("BEGIN DEFERRED");
      try {
        const results = stmts.map((s) => this.conn.run(s));
        this.conn.db.run("COMMIT");
        return results;
      } catch (err) {
        if (this.conn.inTransaction()) this.conn.db.run("ROLLBACK");
        throw err;
      }
    } finally {
      this.conn.db.run("PRAGMA foreign_keys = ON");
      this.conn.release();
    }
  }

  async transaction(mode = "write") {
    await this.conn.ready;
    await this.conn.acquire();
    try {
      this.conn.db.run(transactionModeToBegin(mode));
    } catch (err) {
      this.conn.release();
      throw new LibsqlError(err.message, "SQLITE_ERROR", 1, err);
    }
    return new Transaction(this.conn);
  }

  async executeMultiple(sql) {
    await this.conn.ready;
    await this.conn.acquire();
    try {
      this.conn.db.exec(sql);
      this.conn.markDirty();
    } finally {
      this.conn.release();
    }
  }

  async sync() {
    return undefined;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try {
      this.conn.flushSync();
    } catch (err) {
      console.error("[db] flush on close failed:", err);
    }
  }
}

// Where sql-wasm.wasm sits at run time: next to the bundled server file.
function defaultWasmPath() {
  if (process.env.SQLJS_WASM_PATH) return process.env.SQLJS_WASM_PATH;
  try {
    return path.join(path.dirname(new URL(import.meta.url).pathname), "sql-wasm.wasm");
  } catch {
    return "sql-wasm.wasm";
  }
}

export function createClient(config) {
  const filePath = filePathFromUrl(config.url);
  return new Client(new SqlJsConnection(filePath, defaultWasmPath()));
}
