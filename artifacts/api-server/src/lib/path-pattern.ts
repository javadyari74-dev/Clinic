// آیا الگو با ابتدای مسیر منطبق است؟ بخش «:» با هر مقداری منطبق می‌شود.
export function matchesPattern(pattern: string, path: string): boolean {
  const pp = pattern.split("/").filter(Boolean);
  const ps = path.split("/").filter(Boolean);
  if (ps.length < pp.length) return false;
  return pp.every((seg, i) => seg === ":" || seg === ps[i]);
}
