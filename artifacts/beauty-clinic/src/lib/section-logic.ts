// شرط نمایش و فرمول فیلدهای «بخش‌های دلخواه» — همان قواعد سرور (platform/sections.ts)،
// تا فرم همان چیزی را نشان دهد که ذخیره می‌شود.
import type { SectionField } from "./custom-sections";

const toLatinDigits = (s: string) =>
  s.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));

const isEmpty = (v: unknown) => v === undefined || v === null || v === "" || v === false || (Array.isArray(v) && v.length === 0);

export function isVisible(f: SectionField, values: Record<string, unknown>): boolean {
  const c = f.showIf;
  if (!c) return true;
  const v = values[c.field];
  switch (c.op) {
    case "is":
      return Array.isArray(v) ? v.includes(c.value) : v === c.value;
    case "not":
      return Array.isArray(v) ? !v.includes(c.value) : v !== c.value;
    case "checked":
      return v === true;
    case "unchecked":
      return v !== true;
    case "filled":
      return !isEmpty(v);
    case "empty":
      return isEmpty(v);
  }
  return true;
}

/** Fields shown for these values, in order (a hidden field also hides what depends on it). */
export function visibleFields(fields: SectionField[], data: Record<string, unknown>): SectionField[] {
  const shown: SectionField[] = [];
  const seen: Record<string, unknown> = {};
  for (const f of fields) {
    if (!isVisible(f, seen)) continue;
    shown.push(f);
    seen[f.key] = data[f.key];
  }
  return shown;
}

export function evalFormula(formula: string, value: (key: string) => number): number | null {
  const src = toLatinDigits(formula).replace(/×/g, "*").replace(/÷/g, "/").replace(/[٫]/g, ".").replace(/٪/g, "%");
  const tokens = src.match(/\{f_[0-9a-f]{8}\}|\d+(?:\.\d+)?|[-+*/%()]|\S/g) ?? [];
  let i = 0;
  let divZero = false;
  const peek = () => tokens[i];
  const expr = (): number => {
    let a = term();
    while (peek() === "+" || peek() === "-") a = tokens[i++] === "+" ? a + term() : a - term();
    return a;
  };
  const term = (): number => {
    let a = factor();
    while (peek() === "*" || peek() === "/") {
      const op = tokens[i++];
      const b = factor();
      if (op === "*") a *= b;
      else if (b === 0) { divZero = true; a = 0; } else a /= b;
    }
    return a;
  };
  // «۱۰ ٪» یعنی ۰٫۱
  const factor = (): number => {
    let a = atom();
    while (peek() === "%") {
      i++;
      a /= 100;
    }
    return a;
  };
  const atom = (): number => {
    const t = tokens[i++];
    if (t === undefined) throw new Error("ناتمام");
    if (t === "-") return -atom();
    if (t === "+") return atom();
    if (t === "(") {
      const a = expr();
      if (tokens[i++] !== ")") throw new Error("پرانتز");
      return a;
    }
    if (/^\d/.test(t)) return Number(t);
    const m = /^\{(f_[0-9a-f]{8})\}$/.exec(t);
    if (m) return value(m[1]);
    throw new Error(`نماد نامعتبر ${t}`);
  };
  if (tokens.length === 0) throw new Error("خالی");
  const result = expr();
  if (i !== tokens.length) throw new Error("اضافه");
  if (divZero || !Number.isFinite(result)) return null;
  return Math.round(result * 100) / 100;
}

export const NUMERIC_TYPES = new Set(["number", "money", "checkbox", "formula", "service", "payment", "product", "expense"]);

function numericValue(f: SectionField | undefined, v: unknown): number {
  if (!f || v === undefined || v === null || v === "") return 0;
  switch (f.type) {
    case "checkbox":
      return v === true ? 1 : 0;
    case "service":
      return (Array.isArray(v) ? v : [v]).reduce((a: number, o) => a + (Number((o as { price?: number }).price) || 0), 0);
    case "payment":
      return Number((v as { amount?: number }).amount) || 0;
    case "product":
      return (Array.isArray(v) ? v : []).reduce(
        (a: number, o) => a + (f.sell ? (Number((o as { qty?: number }).qty) || 0) * (Number((o as { price?: number }).price) || 0) : Number((o as { qty?: number }).qty) || 0),
        0,
      );
    case "expense":
      return Number((v as { amount?: number }).amount) || 0;
    default:
      return Number(toLatinDigits(String(v)).replace(/[,٬\s]/g, "")) || 0;
  }
}

/** Value of a formula field for the current form values (null when it can't be worked out). */
export function formulaValue(fields: SectionField[], f: SectionField, data: Record<string, unknown>): number | null {
  if (!f.formula) return null;
  const values = { ...data };
  // فرمول‌های بالاتر اول حساب می‌شوند
  for (const x of fields) {
    if (x.key === f.key) break;
    if (x.type === "formula") values[x.key] = formulaValue(fields, x, data);
  }
  try {
    return evalFormula(f.formula, (k) => numericValue(fields.find((x) => x.key === k), values[k]));
  } catch {
    return null;
  }
}

/** Formula as the admin types it: {field label} instead of {key}. */
export function formulaToLabels(formula: string, fields: SectionField[]): string {
  return formula.replace(/\{(f_[0-9a-f]{8})\}/g, (m, k: string) => {
    const f = fields.find((x) => x.key === k);
    return f ? `{${f.label}}` : m;
  });
}

export function formulaFromLabels(text: string, fields: SectionField[]): string {
  return text.replace(/\{([^{}]+)\}/g, (m, label: string) => {
    const f = fields.find((x) => x.label.trim() === label.trim());
    return f ? `{${f.key}}` : m;
  });
}

export function randomFieldKey(): string {
  const b = new Uint8Array(4);
  crypto.getRandomValues(b);
  return `f_${[...b].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}

export function randomColumnKey(): string {
  const b = new Uint8Array(3);
  crypto.getRandomValues(b);
  return `c_${[...b].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}
