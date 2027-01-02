// Cafe Bazaar in-app payment (online version, the Android app from Bazaar).
//
// The app buys a product through Bazaar and sends the purchase here as Bazaar
// returned it: the purchase JSON and its signature. Bazaar signs it with the
// app's private key (SHA1withRSA); the public key from the developer panel
// ("RSA key") checks it, so no secret is needed on the server. Each product id
// is a plan's or an SMS pack's "Bazaar product id" in the owner's panel. Every
// purchase token is used once.
import { createPublicKey, createVerify, type KeyObject } from "node:crypto";
import { Router, type IRouter } from "express";
import { currentTenantId } from "@workspace/db";
import { requireAdmin } from "../lib/auth";
import { logger } from "../lib/logger";
import { addSmsExtra, grantPlan, listSmsPacks } from "./extras";
import { listPlans } from "./plans";
import { exec, q1 } from "./store";
import { getTenant } from "./tenants";

/** The app's public key from Bazaar's developer panel (public: it only checks signatures). */
const BAZAAR_RSA_KEY_DEFAULT =
  "MIHNMA0GCSqGSIb3DQEBAQUAA4G7ADCBtwKBrwDXGDONcLYIccFgEJQOWegTK1ZQIz3i3LO+0V6hZ3Vu6yqT6m/5mAE1BeYB2jUz60kNg00JHefkZz58JTqS7Pn/Q0TGaUhHB82l5mvUx+dj+EKyAMtQQ/F8jvFqaAfYxiTDYTHbpSh6YrEEnVZNSWBeBXAg2tVnAdBNFPPjA175crR5VrEfN6LTmxcqlRpBKv9F8WkJKBiBorqlAwQ5Ka5tqHdy6RjpIvW7IamGBBkCAwEAAQ==";

const packageName = () => process.env.BAZAAR_PACKAGE_NAME || "ir.cosmeticdoctors.app";

let cachedKey: { text: string; key: KeyObject } | null = null;
function publicKey(): KeyObject {
  const text = (process.env.BAZAAR_RSA_PUBLIC_KEY || BAZAAR_RSA_KEY_DEFAULT).replace(/\s+/g, "");
  if (cachedKey?.text !== text) cachedKey = { text, key: createPublicKey({ key: Buffer.from(text, "base64"), format: "der", type: "spki" }) };
  return cachedKey.key;
}

export function verifyBazaarSignature(purchaseData: string, signature: string): boolean {
  try {
    const v = createVerify("RSA-SHA1");
    v.update(purchaseData, "utf8");
    return v.verify(publicKey(), Buffer.from(signature, "base64"));
  } catch {
    return false;
  }
}

/** What the app passes to Bazaar as the purchase's payload: ties it to one clinic. */
export const bazaarPayload = (tenantId: number) => `clinic-${tenantId}`;

export async function ensureBazaarSchema(): Promise<void> {
  await exec(`CREATE TABLE IF NOT EXISTS bazaar_purchases (
    purchase_token TEXT PRIMARY KEY,
    tenant_id INTEGER NOT NULL,
    product_id TEXT NOT NULL,
    order_id TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  )`);
}

export const bazaarRouter: IRouter = Router();

bazaarRouter.post("/clinic/bazaar/purchase", requireAdmin, async (req, res) => {
  const tenantId = currentTenantId();
  if (tenantId === null) return void res.status(404).end();
  const tenant = await getTenant(tenantId);
  if (!tenant) return void res.status(404).end();
  const purchaseData = String(req.body?.purchaseData ?? "");
  const signature = String(req.body?.signature ?? "");
  if (!purchaseData || !signature || purchaseData.length > 4000 || !verifyBazaarSignature(purchaseData, signature)) {
    logger.warn({ tenantId }, "Bazaar purchase with a bad signature");
    return void res.status(400).json({ message: "خرید از بازار تأیید نشد" });
  }
  let p: Record<string, unknown>;
  try {
    p = JSON.parse(purchaseData) as Record<string, unknown>;
  } catch {
    return void res.status(400).json({ message: "خرید از بازار تأیید نشد" });
  }
  const token = String(p.purchaseToken ?? "");
  const productId = String(p.productId ?? "");
  const orderId = String(p.orderId ?? "").slice(0, 100) || null;
  if (!token || !productId || String(p.packageName ?? "") !== packageName() || Number(p.purchaseState ?? 0) !== 0) {
    return void res.status(400).json({ message: "خرید از بازار تأیید نشد" });
  }
  if (String(p.developerPayload ?? "") !== bazaarPayload(tenantId)) {
    return void res.status(409).json({ code: "other_clinic", message: "این خرید برای مطب دیگری انجام شده است" });
  }

  const plan = (await listPlans()).find((x) => x.bazaarSku === productId && !x.isFree);
  const pack = plan ? undefined : (await listSmsPacks()).find((x) => x.bazaarSku === productId);
  if (!plan && !pack) {
    logger.error({ tenantId, productId, orderId }, "Bazaar purchase of a product no plan or SMS pack has");
    return void res.status(400).json({ message: "این محصول در پنل مدیریت به هیچ اشتراکی وصل نیست؛ با پشتیبانی تماس بگیرید" });
  }

  // Each token once: the first request gives it; a repeat from the same clinic is fine (the app retries).
  const { changes } = await exec(
    "INSERT OR IGNORE INTO bazaar_purchases (purchase_token, tenant_id, product_id, order_id) VALUES (?, ?, ?, ?)",
    [token, tenantId, productId, orderId],
  );
  if (!changes) {
    const prior = await q1<{ tenant_id: number }>("SELECT tenant_id FROM bazaar_purchases WHERE purchase_token = ?", [token]);
    if (Number(prior?.tenant_id) !== tenantId) return void res.status(409).json({ code: "used", message: "این خرید قبلاً استفاده شده است" });
    return void res.json({ ok: true, already: true });
  }

  const note = `خرید از کافه‌بازار${orderId ? ` — سفارش ${orderId}` : ""}`;
  if (plan) {
    const expiresAt = await grantPlan(tenant, plan.key, plan.durationDays, note, "bazaar");
    await exec(
      "INSERT INTO purchase_requests (tenant_id, plan_key, price, final_price, note, status, decided_by, decided_at) VALUES (?, ?, ?, ?, ?, 'approved', 'bazaar', unixepoch())",
      [tenantId, plan.key, plan.priceToman, plan.priceToman, note],
    );
    logger.info({ tenantId, plan: plan.key, orderId }, "Subscription bought in Bazaar");
    return void res.json({ ok: true, plan: plan.key, expiresAt });
  }
  const balance = await addSmsExtra(tenantId, pack!.count, `${note}: ${pack!.count} پیامک`, "bazaar");
  await exec(
    "INSERT INTO purchase_requests (tenant_id, plan_key, sms_count, price, final_price, note, status, decided_by, decided_at) VALUES (?, ?, ?, ?, ?, ?, 'approved', 'bazaar', unixepoch())",
    [tenantId, `sms:${pack!.key}`, pack!.count, pack!.priceToman, pack!.priceToman, note],
  );
  logger.info({ tenantId, pack: pack!.key, orderId }, "SMS pack bought in Bazaar");
  res.json({ ok: true, smsExtra: balance });
});
