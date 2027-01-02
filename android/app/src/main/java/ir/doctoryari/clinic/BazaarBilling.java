package ir.doctoryari.clinic;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentSender;
import android.content.ServiceConnection;
import android.os.Bundle;
import android.os.IBinder;

import com.android.vending.billing.IInAppBillingService;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Cafe Bazaar's in-app payment, the way Bazaar's own library (Poolakey) talks to the
 * Bazaar app: bind its billing service, ask it for a buy intent, start it, and read
 * the purchase (JSON + signature) from the result. The page sends that to the server,
 * which checks the signature and gives the plan; then the page asks to consume it so
 * the same product can be bought again later.
 *
 * Every result goes back to the page as a JSON object through {@link Reply}.
 */
final class BazaarBilling implements ServiceConnection {
    static final int REQUEST_PURCHASE = 52;

    private static final String BAZAAR = "com.farsitel.bazaar";
    private static final String SERVICE_CLASS = "com.farsitel.bazaar.inappbilling.service.InAppBillingService";
    private static final String ACTION = "ir.cafebazaar.pardakht.InAppBillingService.BIND";
    private static final int API = 3;
    private static final String INAPP = "inapp";
    private static final int RESULT_OK = 0;

    interface Reply {
        void send(String callbackId, JSONObject result);
    }

    private final Activity activity;
    private final Reply reply;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final List<Runnable> waiting = new ArrayList<>();
    private IInAppBillingService service;
    private boolean binding;
    private String purchaseCallback;

    BazaarBilling(Activity activity, Reply reply) {
        this.activity = activity;
        this.reply = reply;
    }

    private static Intent serviceIntent() {
        Intent i = new Intent(ACTION);
        i.setPackage(BAZAAR);
        i.setClassName(BAZAAR, SERVICE_CLASS);
        return i;
    }

    /** Bazaar is installed and its payment service can be reached. */
    boolean available() {
        try {
            return !activity.getPackageManager().queryIntentServices(serviceIntent(), 0).isEmpty();
        } catch (Exception e) {
            return false;
        }
    }

    private void withService(String callbackId, Runnable task) {
        synchronized (this) {
            if (service != null) {
                worker.execute(task);
                return;
            }
            waiting.add(task);
            if (binding) return;
            binding = true;
        }
        boolean ok;
        try {
            ok = activity.getApplicationContext().bindService(serviceIntent(), this, Context.BIND_AUTO_CREATE);
        } catch (SecurityException e) {
            ok = false;
        }
        if (!ok) {
            synchronized (this) {
                binding = false;
                waiting.clear();
            }
            reply.send(callbackId, error("bazaar_missing", "برنامهٔ بازار نصب نیست یا به‌روز نیست"));
        }
    }

    @Override
    public void onServiceConnected(ComponentName name, IBinder binder) {
        List<Runnable> run;
        synchronized (this) {
            service = IInAppBillingService.Stub.asInterface(binder);
            binding = false;
            run = new ArrayList<>(waiting);
            waiting.clear();
        }
        for (Runnable r : run) worker.execute(r);
    }

    @Override
    public void onServiceDisconnected(ComponentName name) {
        synchronized (this) {
            service = null;
            binding = false;
        }
    }

    void release() {
        try {
            if (service != null) activity.getApplicationContext().unbindService(this);
        } catch (Exception ignored) {
            // not bound
        }
        service = null;
        worker.shutdown();
    }

    private static int code(Bundle b) {
        if (b == null) return -1;
        Object c = b.get("RESPONSE_CODE");
        return c instanceof Number ? ((Number) c).intValue() : -1;
    }

    private static JSONObject error(String code, String message) {
        JSONObject o = new JSONObject();
        try {
            o.put("ok", false);
            o.put("error", code);
            o.put("message", message);
        } catch (Exception ignored) {
            // JSONObject.put with a string key does not throw
        }
        return o;
    }

    /** Opens Bazaar's payment page for one product (a consumable "inapp" product). */
    void purchase(String sku, String payload, String callbackId) {
        withService(callbackId, () -> {
            try {
                String pkg = activity.getPackageName();
                Bundle config = service.getPurchaseConfig(API);
                Bundle b;
                boolean pending = false;
                if (config != null && config.getBoolean("INTENT_V3_SUPPORT")) {
                    Bundle extra = new Bundle();
                    extra.putString("DYNAMIC_PRICE_TOKEN", null);
                    extra.putBoolean("CUTOUT_MODE_IS_SHORT_EDGES", false);
                    b = service.getBuyIntentV3(API, pkg, sku, payload, extra);
                } else if (config != null && config.getBoolean("INTENT_V2_SUPPORT")) {
                    b = service.getBuyIntentV2(API, pkg, sku, INAPP, payload);
                } else {
                    b = service.getBuyIntent(API, pkg, sku, INAPP, payload);
                    pending = true;
                }
                int c = code(b);
                if (c == 7) {
                    reply.send(callbackId, error("already_owned", "این خرید قبلاً انجام شده و هنوز ثبت نشده است"));
                    return;
                }
                if (c != RESULT_OK || b.getParcelable("BUY_INTENT") == null) {
                    reply.send(callbackId, error("not_started", "بازار پرداخت را شروع نکرد (کد " + c + ")"));
                    return;
                }
                synchronized (this) {
                    purchaseCallback = callbackId;
                }
                final Bundle bundle = b;
                final boolean usePending = pending;
                activity.runOnUiThread(() -> {
                    try {
                        if (usePending) {
                            PendingIntent pi = bundle.getParcelable("BUY_INTENT");
                            activity.startIntentSenderForResult(pi.getIntentSender(), REQUEST_PURCHASE, new Intent(), 0, 0, 0);
                        } else {
                            Intent intent = bundle.getParcelable("BUY_INTENT");
                            activity.startActivityForResult(intent, REQUEST_PURCHASE);
                        }
                    } catch (IntentSender.SendIntentException | RuntimeException e) {
                        finishPurchase(error("not_started", "صفحهٔ پرداخت بازار باز نشد"));
                    }
                });
            } catch (Exception e) {
                reply.send(callbackId, error("failed", "ارتباط با بازار برقرار نشد"));
            }
        });
    }

    private void finishPurchase(JSONObject result) {
        String id;
        synchronized (this) {
            id = purchaseCallback;
            purchaseCallback = null;
        }
        if (id != null) reply.send(id, result);
    }

    /** From the activity: Bazaar's payment page closed. */
    void onPurchaseResult(int resultCode, Intent data) {
        Bundle extras = data == null ? null : data.getExtras();
        String purchaseData = data == null ? null : data.getStringExtra("INAPP_PURCHASE_DATA");
        String signature = data == null ? null : data.getStringExtra("INAPP_DATA_SIGNATURE");
        if (code(extras) == RESULT_OK && purchaseData != null && signature != null) {
            JSONObject o = new JSONObject();
            try {
                o.put("ok", true);
                o.put("purchaseData", purchaseData);
                o.put("signature", signature);
            } catch (Exception ignored) {
                // see error()
            }
            finishPurchase(o);
        } else if (resultCode == Activity.RESULT_CANCELED) {
            finishPurchase(error("cancelled", "پرداخت انجام نشد"));
        } else {
            finishPurchase(error("failed", "پرداخت در بازار انجام نشد (کد " + code(extras) + ")"));
        }
    }

    /** Purchases Bazaar holds that were not consumed yet (paid, but not given to the clinic). */
    void owned(String callbackId) {
        withService(callbackId, () -> {
            try {
                JSONArray list = new JSONArray();
                String token = null;
                do {
                    Bundle b = service.getPurchases(API, activity.getPackageName(), INAPP, token);
                    if (code(b) != RESULT_OK) break;
                    ArrayList<String> data = b.getStringArrayList("INAPP_PURCHASE_DATA_LIST");
                    ArrayList<String> sigs = b.getStringArrayList("INAPP_DATA_SIGNATURE_LIST");
                    if (data != null && sigs != null) {
                        for (int i = 0; i < data.size() && i < sigs.size(); i++) {
                            JSONObject p = new JSONObject();
                            p.put("purchaseData", data.get(i));
                            p.put("signature", sigs.get(i));
                            list.put(p);
                        }
                    }
                    token = b.getString("INAPP_CONTINUATION_TOKEN");
                } while (token != null && !token.isEmpty());
                JSONObject o = new JSONObject();
                o.put("ok", true);
                o.put("purchases", list);
                reply.send(callbackId, o);
            } catch (Exception e) {
                reply.send(callbackId, error("failed", "فهرست خریدها از بازار گرفته نشد"));
            }
        });
    }

    /** After the server gave the purchase: lets the product be bought again. */
    void consume(String purchaseToken, String callbackId) {
        withService(callbackId, () -> {
            try {
                int c = service.consumePurchase(API, activity.getPackageName(), purchaseToken);
                JSONObject o = c == RESULT_OK ? new JSONObject().put("ok", true) : error("failed", "کد " + c);
                reply.send(callbackId, o);
            } catch (Exception e) {
                reply.send(callbackId, error("failed", "ارتباط با بازار برقرار نشد"));
            }
        });
    }
}
