// Cafe Bazaar's in-app payment, in the Android app from Bazaar (BazaarBilling.java).
// Bazaar's rules allow no other payment inside that app, so there the subscription
// page sells only plans and SMS packs that have a Bazaar product id.
import { customFetch } from "@workspace/api-client-react";

interface NativeBazaar {
  available(): boolean;
  purchase(sku: string, payload: string, callbackId: string): void;
  owned(callbackId: string): void;
  consume(purchaseToken: string, callbackId: string): void;
}

export interface BazaarPurchase {
  purchaseData: string;
  signature: string;
}

type NativeResult =
  | { ok: true; purchaseData?: string; signature?: string; purchases?: BazaarPurchase[] }
  | { ok: false; error: string; message: string };

declare global {
  interface Window {
    ClinicBazaar?: NativeBazaar;
    __clinicBazaar?: (callbackId: string, result: NativeResult) => void;
  }
}

/** The app from Bazaar (not the website, nor the APK from the site). */
export function inBazaarApp(): boolean {
  return typeof window !== "undefined" && typeof window.ClinicBazaar === "object" && window.ClinicBazaar !== null;
}

const waiting = new Map<string, (r: NativeResult) => void>();
let seq = 0;

function call(start: (native: NativeBazaar, id: string) => void): Promise<NativeResult> {
  const native = window.ClinicBazaar;
  if (!native) return Promise.resolve({ ok: false, error: "no_app", message: "فقط در برنامهٔ بازار" });
  window.__clinicBazaar ??= (id, result) => {
    const done = waiting.get(id);
    waiting.delete(id);
    done?.(result);
  };
  const id = `b${Date.now()}_${++seq}`;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    try {
      start(native, id);
    } catch {
      waiting.delete(id);
      resolve({ ok: false, error: "failed", message: "ارتباط با بازار برقرار نشد" });
    }
  });
}

function tokenOf(p: BazaarPurchase): string {
  try {
    return String((JSON.parse(p.purchaseData) as { purchaseToken?: string }).purchaseToken ?? "");
  } catch {
    return "";
  }
}

type RedeemResult = { ok: true } | { ok: false; message: string; keep?: boolean };

/** Sends a Bazaar purchase to the server; once given (or already given), lets it be bought again. */
export async function redeem(p: BazaarPurchase): Promise<RedeemResult> {
  let given = false;
  let result: RedeemResult;
  try {
    await customFetch("/api/clinic/bazaar/purchase", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(p),
    });
    given = true;
    result = { ok: true };
  } catch (err) {
    const e = err as { status?: number; data?: { code?: string; message?: string } | null };
    // Given before (to this or another clinic): nothing left to do with it
    if (e.data?.code === "used") given = true;
    result = { ok: false, message: e.data?.message ?? "خرید ثبت نشد؛ دوباره صفحه را باز کنید", keep: !given };
  }
  if (given) {
    const token = tokenOf(p);
    if (token) await call((n, id) => n.consume(token, id));
  }
  return result;
}

/** Buys one product in Bazaar and gives it to the clinic. */
export async function buyInBazaar(sku: string, payload: string): Promise<RedeemResult & { cancelled?: boolean }> {
  let r = await call((n, id) => n.purchase(sku, payload, id));
  if (!r.ok && r.error === "already_owned") {
    // Paid before but not given (the app closed in between): give that one now
    await redeemOwned();
    r = await call((n, id) => n.purchase(sku, payload, id));
  }
  if (!r.ok) return { ok: false, message: r.message, cancelled: r.error === "cancelled" };
  if (!r.purchaseData || !r.signature) return { ok: false, message: "پاسخ بازار کامل نبود" };
  return redeem({ purchaseData: r.purchaseData, signature: r.signature });
}

/** Purchases paid in Bazaar but not given yet (e.g. the app closed mid-way): give them now. */
export async function redeemOwned(): Promise<number> {
  const r = await call((n, id) => n.owned(id));
  if (!r.ok || !r.purchases?.length) return 0;
  let given = 0;
  for (const p of r.purchases) if ((await redeem(p)).ok) given++;
  return given;
}
