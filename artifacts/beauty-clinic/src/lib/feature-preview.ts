// پیش‌نمایش بخش قفل: وقتی صفحهٔ واقعیِ یک بخش قفل زیر قفل کشیده می‌شود، درخواست‌های
// خواندنِ آن با این سرآیند می‌روند و سرور به‌جای «۴۰۲» از یک مطب نمونهٔ خالی جواب می‌دهد
// (هیچ دادهٔ مطب و هیچ امکانی از بخش قفل باز نمی‌شود؛ نوشتن همچنان بسته است).
export const PREVIEW_HEADER = "x-feature-preview";

let active = false;

export function setFeaturePreview(on: boolean): void {
  active = on;
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

let installed = false;
export function installFeaturePreviewFetch(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const original = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (!active) return original(input, init);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if ((method !== "GET" && method !== "HEAD") || !requestUrl(input).includes("/api/")) return original(input, init);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set(PREVIEW_HEADER, "1");
    return original(input, { ...init, headers });
  };
}
