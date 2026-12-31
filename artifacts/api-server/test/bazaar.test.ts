import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { generateKeyPairSync, createSign } from "node:crypto";

// نسخهٔ آنلاین: خرید اشتراک و بستهٔ پیامک از داخل برنامهٔ بازار. خرید با امضای بازار
// (SHA1withRSA، کلید عمومی پیشخان) بررسی می‌شود و هر خرید فقط یک بار به یک مطب داده می‌شود.

vi.mock("../src/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), child: () => ({}) },
}));

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "../../../lib/db/migrations");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bazaar-test-"));
process.env.MULTI_TENANT = "1";
process.env.PLATFORM_DATA_DIR = tmpDir;
process.env.JWT_SECRET = "test-secret-for-bazaar";
process.env.PLATFORM_ADMIN_USERNAME = "owner";
process.env.PLATFORM_ADMIN_PASSWORD = "very-long-password";

// A stand-in for Bazaar: our own key pair; the server gets its public key like the real one
const bazaarKeys = generateKeyPairSync("rsa", { modulusLength: 1024 });
process.env.BAZAAR_RSA_PUBLIC_KEY = bazaarKeys.publicKey.export({ type: "spki", format: "der" }).toString("base64");
function bazaarPurchase(fields: Record<string, unknown>) {
  const purchaseData = JSON.stringify({ orderId: "GPA.1", packageName: "ir.cosmeticdoctors.app", purchaseState: 0, purchaseTime: Date.now(), ...fields });
  const s = createSign("RSA-SHA1");
  s.update(purchaseData);
  return { purchaseData, signature: s.sign(bazaarKeys.privateKey).toString("base64") };
}

let server: http.Server;
let base: string;
let store: typeof import("../src/platform/store");
const realFetch = globalThis.fetch;

beforeAll(async () => {
  vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
    if (String(url).includes("payamak-panel.com")) {
      return new Response(JSON.stringify({ RetStatus: 1, Value: "12345678901234", StrRetStatus: "Ok" }), { status: 200 });
    }
    return realFetch(url, init);
  });

  store = await import("../src/platform/store");
  const plans = await import("../src/platform/plans");
  const tenants = await import("../src/platform/tenants");
  const central = await import("../src/platform/central-sms");
  const admin = await import("../src/platform/admin-routes");
  await store.ensurePlatformSchema();
  await (await import("../src/platform/logins")).ensureLoginsSchema();
  await (await import("../src/platform/sections")).ensureSectionsSchema();
  await (await import("../src/platform/extras")).ensureExtrasSchema();
  await (await import("../src/platform/bazaar")).ensureBazaarSchema();
  await plans.seedDefaultPlans();
  await admin.ensurePlatformAdmin();
  tenants.setMigrationsFolder(MIGRATIONS_DIR);
  central.installCentralSmsHooks();

  const { default: platformRouter, resolveClinic } = await import("../src/platform/routes");
  const { default: router } = await import("../src/routes");
  const app = express();
  app.use(express.json());
  app.use("/api", resolveClinic);
  app.use("/api", platformRouter);
  app.use("/api", (await import("../src/platform/extras-routes")).default);
  app.use("/api", admin.default);
  app.use("/api", router);
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

});

afterAll(async () => {
  vi.unstubAllGlobals();
  await new Promise<void>((r) => server.close(() => r()));
});

async function api(method: string, p: string, body?: unknown, token?: string, ip?: string) {
  const headers: Record<string, string> = {};
  if (ip) headers["x-forwarded-for"] = ip;
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await realFetch(`${base}${p}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, body: json };
}

/** Each test starts with no codes waiting (no resend wait, no hourly cap). */
async function noCodes() {
  await store.exec("DELETE FROM otp_codes");
}

async function verifiedSignupToken(phone: string): Promise<string> {
  await noCodes();
  expect((await api("POST", "/platform/otp/request", { phone })).status).toBe(200);
  const v = await api("POST", "/platform/otp/verify", { phone, code: otp.lastOtpForTests!.code });
  expect(v.body.needsSignup).toBe(true);
  return v.body.signupToken;
}

async function planOf(token: string): Promise<string> {
  return (await api("GET", "/clinic/me", undefined, token)).body.plan.key;
}


async function adminToken() {
  return (await api("POST", "/platform-admin/login", { username: "owner", password: "very-long-password" })).body.token as string;
}
let n = 0;
async function newClinic() {
  n++;
  (await import("../src/platform/throttle")).resetThrottle();
  const r = await api("POST", "/platform/signup-username", { username: `bz_clinic${n}`, password: "clinic-pass-1", clinicName: `مطب بازار ${n}` }, undefined, `10.9.0.${n}`);
  expect(r.status).toBe(201);
  const me = (await api("GET", "/clinic/me", undefined, r.body.token)).body;
  return { token: r.body.token as string, id: me.clinic.id as number, payload: me.bazaarPayload as string };
}

describe("buying in the Bazaar app", () => {
  it("gives the plan whose Bazaar product id was bought, once per purchase", async () => {
    const t = await adminToken();
    expect((await api("PUT", "/platform-admin/plans/pro_monthly", { priceToman: 500000, durationDays: 30, bazaarSku: "pro_monthly" }, t)).status).toBe(200);
    // one Bazaar id per product: another plan cannot take it, and a mixed-case id is kept as typed
    const dup = await api("PUT", "/platform-admin/plans/pro_6m", { name: "۶ ماهه", priceToman: 900000, durationDays: 180, bazaarSku: "pro_monthly" }, t);
    expect(dup.status).toBe(409);
    expect(dup.body.message).toContain("pro_monthly");
    const six = await api("PUT", "/platform-admin/plans/pro_6m", { name: "۶ ماهه", priceToman: 900000, durationDays: 180, bazaarSku: " Pro6 " }, t);
    expect(six.status).toBe(200);
    expect(six.body.bazaarSku).toBe("Pro6");
    const c = await newClinic();
    expect(c.payload).toBe(`clinic-${c.id}`);

    const buy = bazaarPurchase({ productId: "pro_monthly", purchaseToken: "tok-1", developerPayload: c.payload });
    const r = await api("POST", "/clinic/bazaar/purchase", buy, c.token);
    expect(r.status).toBe(200);
    expect(r.body.plan).toBe("pro_monthly");
    const me = (await api("GET", "/clinic/me", undefined, c.token)).body;
    expect(me.plan.key).toBe("pro_monthly");
    expect(me.plan.paid).toBe(true);
    const days = (me.plan.expiresAt - Date.now() / 1000) / 86400;
    expect(days).toBeGreaterThan(29);
    expect(days).toBeLessThan(31);

    // the app retries: same answer, no second month
    const again = await api("POST", "/clinic/bazaar/purchase", buy, c.token);
    expect(again.status).toBe(200);
    expect(again.body.already).toBe(true);
    expect((await api("GET", "/clinic/me", undefined, c.token)).body.plan.expiresAt).toBe(me.plan.expiresAt);

    // a new purchase of the same product adds a month
    const second = await api("POST", "/clinic/bazaar/purchase", bazaarPurchase({ productId: "pro_monthly", purchaseToken: "tok-2", developerPayload: c.payload }), c.token);
    expect(second.status).toBe(200);
    expect(second.body.expiresAt - me.plan.expiresAt).toBe(30 * 86400);

    // shows in the owner's sales
    const sales = await store.q<{ plan_key: string; status: string; decided_by: string }>("SELECT plan_key, status, decided_by FROM purchase_requests WHERE tenant_id = ?", [c.id]);
    expect(sales.filter((x) => x.decided_by === "bazaar" && x.status === "approved")).toHaveLength(2);
  });

  it("refuses a forged, foreign or reused purchase", async () => {
    const a = await newClinic();
    const b = await newClinic();
    const good = bazaarPurchase({ productId: "pro_monthly", purchaseToken: "tok-a", developerPayload: a.payload });

    expect((await api("POST", "/clinic/bazaar/purchase", { ...good, purchaseData: good.purchaseData.replace("tok-a", "tok-x") }, a.token)).status).toBe(400);
    expect((await api("POST", "/clinic/bazaar/purchase", { purchaseData: good.purchaseData, signature: "AAAA" }, a.token)).status).toBe(400);
    // another clinic can't use it
    expect((await api("POST", "/clinic/bazaar/purchase", good, b.token)).status).toBe(409);
    // another app's purchase
    expect((await api("POST", "/clinic/bazaar/purchase", bazaarPurchase({ productId: "pro_monthly", purchaseToken: "tok-o", developerPayload: a.payload, packageName: "com.other" }), a.token)).status).toBe(400);
    // refunded
    expect((await api("POST", "/clinic/bazaar/purchase", bazaarPurchase({ productId: "pro_monthly", purchaseToken: "tok-r", developerPayload: a.payload, purchaseState: 1 }), a.token)).status).toBe(400);
    // a product no plan has
    expect((await api("POST", "/clinic/bazaar/purchase", bazaarPurchase({ productId: "nothing", purchaseToken: "tok-n", developerPayload: a.payload }), a.token)).status).toBe(400);
    // staff can't buy
    expect((await api("POST", "/clinic/bazaar/purchase", good)).status).toBe(401);

    expect((await api("POST", "/clinic/bazaar/purchase", good, a.token)).status).toBe(200);
    // the same token, signed for clinic b's payload, is still used
    const reuse = bazaarPurchase({ productId: "pro_monthly", purchaseToken: "tok-a", developerPayload: b.payload });
    expect((await api("POST", "/clinic/bazaar/purchase", reuse, b.token)).status).toBe(409);
  });

  it("adds an SMS pack with a Bazaar product id, and works while the clinic is closed", async () => {
    const t = await adminToken();
    const saved = await api("PUT", "/platform-admin/sms-packs", { packs: [{ name: "۵۰۰ پیامک", count: 500, priceToman: 150000, bazaarSku: " sms_500 " }] }, t);
    expect(saved.status).toBe(200);
    expect(await api("PUT", "/platform-admin/welcome-offer", { closeWhenUnpaid: true }, t)).toMatchObject({ status: 200 });
    const c = await newClinic();
    const me = (await api("GET", "/clinic/me", undefined, c.token)).body;
    expect(me.accessClosed).toBe(true);
    expect(me.smsPacks[0].bazaarSku).toBe("sms_500");

    const r = await api("POST", "/clinic/bazaar/purchase", bazaarPurchase({ productId: "sms_500", purchaseToken: "tok-sms", developerPayload: c.payload }), c.token);
    expect(r.status).toBe(200);
    expect(r.body.smsExtra).toBe(500);
    // a card-to-card request also stays open while closed
    expect((await api("POST", "/clinic/purchase-requests", { planKey: "pro_monthly" }, c.token)).status).toBe(201);
    // buying a plan in Bazaar opens it
    expect((await api("POST", "/clinic/bazaar/purchase", bazaarPurchase({ productId: "pro_monthly", purchaseToken: "tok-open", developerPayload: c.payload }), c.token)).status).toBe(200);
    expect((await api("GET", "/clinic/me", undefined, c.token)).body.accessClosed).toBe(false);
    await api("PUT", "/platform-admin/welcome-offer", { closeWhenUnpaid: false }, t);
  });
});
