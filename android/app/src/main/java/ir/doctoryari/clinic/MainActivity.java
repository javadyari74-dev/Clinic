package ir.doctoryari.clinic;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

public class MainActivity extends Activity {
    private static final int REQUEST_FILE = 41;
    private static final int BRAND = 0xFFBE185D;
    private static final int SPLASH_BG = 0xFFFDF2F8;

    private final Handler main = new Handler(Looper.getMainLooper());
    private FrameLayout root;
    private WebView webView;
    private LinearLayout splash;
    private TextView status;
    private ValueCallback<Uri[]> fileCallback;
    /** Cafe Bazaar's in-app payment, in the Bazaar build only. */
    private BazaarBilling bazaar;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        root = new FrameLayout(this);
        root.setBackgroundColor(SPLASH_BG);
        handleInsets();

        webView = new WebView(this);
        webView.setVisibility(View.INVISIBLE);
        configureWebView();
        root.addView(webView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        splash = buildSplash();
        root.addView(splash, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        if (BuildConfig.ONLINE) webView.loadUrl(BuildConfig.SERVER_URL + "/");
        else bootServer();
    }

    // Android 15 draws apps edge to edge; keep the page clear of the status
    // bar, navigation bar and keyboard.
    private void handleInsets() {
        if (Build.VERSION.SDK_INT < 35) return;
        // The bars are transparent here: the padding behind them shows this colour.
        root.setBackgroundColor(0xFF9D174D);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            Insets bars = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsets.CONSUMED;
        });
    }

    private LinearLayout buildSplash() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(SPLASH_BG);
        int pad = dp(28);
        box.setPadding(pad, pad, pad, pad);

        ImageView icon = new ImageView(this);
        icon.setImageResource(R.mipmap.ic_launcher);
        box.addView(icon, new LinearLayout.LayoutParams(dp(96), dp(96)));

        TextView title = new TextView(this);
        title.setText(R.string.app_name);
        title.setTextSize(22);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setTextColor(BRAND);
        title.setGravity(Gravity.CENTER);
        title.setPadding(0, dp(16), 0, dp(20));
        box.addView(title);

        ProgressBar progress = new ProgressBar(this);
        progress.setIndeterminate(true);
        box.addView(progress, new LinearLayout.LayoutParams(dp(40), dp(40)));

        status = new TextView(this);
        status.setText(R.string.starting);
        status.setTextColor(0xFF6B7280);
        status.setGravity(Gravity.CENTER);
        status.setPadding(0, dp(14), 0, 0);
        box.addView(status);
        return box;
    }

    private void bootServer() {
        new Thread(() -> {
            try {
                NodeRunner.start(this, () -> main.post(() -> status.setText(R.string.first_start)));
            } catch (Throwable e) {
                main.post(() -> showFailure(String.valueOf(e)));
                return;
            }
            boolean ok = NodeRunner.state() == NodeRunner.State.RUNNING || NodeRunner.waitUntilReady(120_000);
            main.post(() -> {
                if (ok) {
                    if (webView.getUrl() == null) webView.loadUrl(NodeRunner.baseUrl() + "/");
                } else {
                    showFailure(NodeRunner.failure());
                }
            });
        }, "boot").start();
    }

    private void showFailure(String reason) {
        splash.removeAllViews();
        splash.setGravity(Gravity.CENTER_HORIZONTAL);

        TextView title = new TextView(this);
        title.setText(R.string.start_failed);
        title.setTextSize(20);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setTextColor(BRAND);
        title.setPadding(0, dp(24), 0, dp(12));
        splash.addView(title);

        TextView details = new TextView(this);
        details.setText(reason + "\n\n" + NodeRunner.logTail(4000));
        details.setTextSize(11);
        details.setTypeface(Typeface.MONOSPACE);
        details.setTextColor(0xFF374151);
        details.setTextDirection(View.TEXT_DIRECTION_LTR);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(details);
        splash.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        Button retry = new Button(this);
        retry.setText(R.string.retry);
        retry.setOnClickListener(v -> restartApp());
        splash.addView(retry);
        splash.setVisibility(View.VISIBLE);
    }

    // ── Online app ────────────────────────────────────────────────────────────
    private boolean offline;
    private String bridgeJs;

    private String bridgeScript() {
        if (bridgeJs == null) {
            try (java.io.InputStream in = getAssets().open("android-bridge.js")) {
                java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
                bridgeJs = out.toString("UTF-8");
            } catch (IOException e) {
                bridgeJs = "";
            }
        }
        return bridgeJs;
    }

    /** No connection to the server: a clear message and a retry button instead of the WebView error page. */
    private void showOffline() {
        offline = true;
        webView.setVisibility(View.INVISIBLE);
        splash.removeAllViews();
        splash.setGravity(Gravity.CENTER);

        ImageView icon = new ImageView(this);
        icon.setImageResource(R.mipmap.ic_launcher);
        splash.addView(icon, new LinearLayout.LayoutParams(dp(80), dp(80)));

        TextView title = new TextView(this);
        title.setText(R.string.offline_title);
        title.setTextSize(19);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setTextColor(BRAND);
        title.setGravity(Gravity.CENTER);
        title.setPadding(0, dp(18), 0, dp(8));
        splash.addView(title);

        TextView text = new TextView(this);
        text.setText(R.string.offline_text);
        text.setTextColor(0xFF6B7280);
        text.setGravity(Gravity.CENTER);
        text.setPadding(0, 0, 0, dp(18));
        splash.addView(text);

        Button retry = new Button(this);
        retry.setText(R.string.retry);
        retry.setOnClickListener(v -> {
            offline = false;
            splash.removeAllViews();
            splash.addView(buildSplashContent());
            String url = webView.getUrl();
            if (url == null || url.startsWith("data:") || url.startsWith("about:")) webView.loadUrl(BuildConfig.SERVER_URL + "/");
            else webView.reload();
        });
        splash.addView(retry);
        splash.setVisibility(View.VISIBLE);
    }

    private View buildSplashContent() {
        ProgressBar progress = new ProgressBar(this);
        progress.setIndeterminate(true);
        return progress;
    }

    // Node can only start once per process, so "retry" restarts the process.
    private void restartApp() {
        Intent intent = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (intent != null) {
            PendingIntent pi = PendingIntent.getActivity(this, 1, intent,
                    PendingIntent.FLAG_CANCEL_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            AlarmManager am = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
            am.set(AlarmManager.RTC, System.currentTimeMillis() + 400, pi);
        }
        finishAffinity();
        Runtime.getRuntime().exit(0);
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebView() {
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setTextZoom(100); // the layout is designed for a fixed text size
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setUserAgentString(s.getUserAgentString() + " DoctorYariClinicAndroid/1");
        webView.setBackgroundColor(SPLASH_BG);
        webView.addJavascriptInterface(new Bridge(), "AndroidBridge");
        if (BuildConfig.ONLINE && BuildConfig.BAZAAR) {
            bazaar = new BazaarBilling(this, (id, result) -> main.post(() -> webView.evaluateJavascript(
                    "window.__clinicBazaar&&window.__clinicBazaar(" + org.json.JSONObject.quote(id) + "," + result + ")", null)));
            webView.addJavascriptInterface(new BazaarBridge(), "ClinicBazaar");
        }

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return openOutside(request.getUrl());
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (BuildConfig.ONLINE) {
                    if (offline) return;
                    // The page comes from the server, so the file/print bridge is added here.
                    view.evaluateJavascript(bridgeScript(), null);
                }
                if (splash.getVisibility() == View.VISIBLE
                        && (BuildConfig.ONLINE || NodeRunner.state() == NodeRunner.State.RUNNING)) {
                    webView.setVisibility(View.VISIBLE);
                    splash.setVisibility(View.GONE);
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (BuildConfig.ONLINE && request.isForMainFrame()) showOffline();
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                String[] accept = params.getAcceptTypes();
                if (accept != null && accept.length > 0 && accept[0] != null && !accept[0].isEmpty()) {
                    // Accept lists like ".json,application/json": let the picker show
                    // everything and keep only real MIME types as hints.
                    java.util.List<String> mimes = new java.util.ArrayList<>();
                    for (String a : accept) for (String part : a.split(",")) {
                        part = part.trim();
                        if (part.contains("/")) mimes.add(part);
                    }
                    if (!mimes.isEmpty()) {
                        mimes.add("application/octet-stream");
                        mimes.add("text/plain");
                        intent.putExtra(Intent.EXTRA_MIME_TYPES, mimes.toArray(new String[0]));
                    }
                }
                try {
                    startActivityForResult(Intent.createChooser(intent, null), REQUEST_FILE);
                    return true;
                } catch (ActivityNotFoundException e) {
                    fileCallback = null;
                    toast(getString(R.string.no_app));
                    return false;
                }
            }
        });
    }

    /** Pages of the clinic stay in the app; phone numbers, SMS and web links open outside. */
    private boolean openOutside(Uri uri) {
        String scheme = uri.getScheme() == null ? "" : uri.getScheme();
        if (BuildConfig.ONLINE) {
            Uri server = Uri.parse(BuildConfig.SERVER_URL);
            if (scheme.equals(server.getScheme()) && server.getHost() != null && server.getHost().equals(uri.getHost())
                    && uri.getPort() == server.getPort()) {
                return false;
            }
        } else if (("http".equals(scheme)) && "127.0.0.1".equals(uri.getHost()) && uri.getPort() == NodeRunner.port()) {
            return false;
        }
        Intent intent;
        switch (scheme) {
            case "tel":
                intent = new Intent(Intent.ACTION_DIAL, uri);
                break;
            case "sms":
            case "smsto":
            case "mailto":
                intent = new Intent(Intent.ACTION_SENDTO, uri);
                break;
            default:
                intent = new Intent(Intent.ACTION_VIEW, uri);
        }
        try {
            startActivity(intent);
        } catch (ActivityNotFoundException e) {
            toast(getString(R.string.no_app));
        }
        return true;
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == BazaarBilling.REQUEST_PURCHASE && bazaar != null) {
            bazaar.onPurchaseResult(resultCode, data);
            return;
        }
        if (requestCode == REQUEST_FILE) {
            if (fileCallback != null) {
                fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
                fileCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (webView != null && webView.getVisibility() == View.VISIBLE && webView.canGoBack()) {
            webView.goBack();
        } else {
            // Standalone: keep the server running in the background instead of closing.
            moveTaskToBack(true);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (bazaar != null) bazaar.release();
        if (webView != null) {
            webView.removeJavascriptInterface("AndroidBridge");
            webView.destroy();
        }
        super.onDestroy();
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private void toast(String msg) {
        main.post(() -> Toast.makeText(this, msg, Toast.LENGTH_LONG).show());
    }

    /**
     * The subscription page in the Bazaar build: buy with Bazaar's in-app payment.
     * Results come back through window.__clinicBazaar(callbackId, result).
     */
    private final class BazaarBridge {
        @JavascriptInterface
        public boolean available() {
            return bazaar != null && bazaar.available();
        }

        @JavascriptInterface
        public void purchase(String sku, String payload, String callbackId) {
            bazaar.purchase(sku, payload, callbackId);
        }

        @JavascriptInterface
        public void owned(String callbackId) {
            bazaar.owned(callbackId);
        }

        @JavascriptInterface
        public void consume(String purchaseToken, String callbackId) {
            bazaar.consume(purchaseToken, callbackId);
        }
    }

    /** Called from the page (android-bridge.js). */
    private final class Bridge {
        @JavascriptInterface
        public void saveFile(String name, String mime, String base64) {
            try {
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                String safe = name.replaceAll("[\\\\/:*?\"<>|]", "_");
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safe);
                    values.put(MediaStore.Downloads.MIME_TYPE, mime);
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + getString(R.string.download_folder));
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) throw new IOException("MediaStore insert failed");
                    try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                        if (out == null) throw new IOException("no output stream");
                        out.write(bytes);
                    }
                    toast(getString(R.string.saved_to_downloads, getString(R.string.download_folder) + "/" + safe));
                } else {
                    File dir = new File(getCacheDir(), "shared");
                    if (!dir.isDirectory()) dir.mkdirs();
                    File f = new File(dir, safe);
                    try (OutputStream out = new FileOutputStream(f)) {
                        out.write(bytes);
                    }
                    Uri uri = SharedFileProvider.uriFor(safe);
                    Intent send = new Intent(Intent.ACTION_SEND);
                    send.setType(mime);
                    send.putExtra(Intent.EXTRA_STREAM, uri);
                    send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    main.post(() -> startActivity(Intent.createChooser(send, getString(R.string.share_file))));
                }
            } catch (Exception e) {
                toast(getString(R.string.save_failed) + ": " + e.getMessage());
            }
        }

        @JavascriptInterface
        public void print(String title) {
            main.post(() -> {
                PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                String job = (title == null || title.isEmpty()) ? getString(R.string.print_job) : title;
                pm.print(job, webView.createPrintDocumentAdapter(job), new PrintAttributes.Builder().build());
            });
        }

        @JavascriptInterface
        public String platform() {
            return "android";
        }
    }
}
