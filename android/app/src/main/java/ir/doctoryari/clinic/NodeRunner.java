package ir.doctoryari.clinic;

import android.content.Context;
import android.content.res.AssetManager;
import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Runs the clinic server (Node.js, via nodejs-mobile) inside the app process.
 * Node can only be started once per process, so this is a process-wide
 * singleton; the activity may come and go while the server keeps running.
 */
final class NodeRunner {
    private static final String TAG = "ClinicNode";
    private static final String ASSET_DIR = "nodejs-project";
    private static final int PREFERRED_PORT = 47615;

    static {
        System.loadLibrary("node");
        System.loadLibrary("native-lib");
    }

    private static native int startNodeWithArguments(String[] arguments);

    enum State { IDLE, STARTING, RUNNING, FAILED }

    private static volatile State state = State.IDLE;
    private static volatile int port = -1;
    private static volatile String failure = null;
    private static File dataDir;

    private NodeRunner() {}

    static State state() { return state; }
    static int port() { return port; }
    static String failure() { return failure; }
    static String baseUrl() { return "http://127.0.0.1:" + port; }

    /** Extracts the bundled server if needed and starts Node on its own thread. */
    static synchronized void start(Context ctx, Runnable onFirstExtract) throws IOException {
        if (state != State.IDLE) return;
        state = State.STARTING;
        try {
            prepareAndLaunch(ctx, onFirstExtract);
        } catch (IOException | RuntimeException e) {
            failure = String.valueOf(e);
            state = State.FAILED;
            throw e;
        }
    }

    private static void prepareAndLaunch(Context ctx, Runnable onFirstExtract) throws IOException {
        Context app = ctx.getApplicationContext();
        File projectDir = new File(app.getFilesDir(), ASSET_DIR);
        dataDir = new File(app.getFilesDir(), "clinic-data");
        if (!dataDir.isDirectory() && !dataDir.mkdirs()) throw new IOException("cannot create " + dataDir);

        String bundled = readAsset(app.getAssets(), ASSET_DIR + "/build-id.txt");
        File idFile = new File(projectDir, "build-id.txt");
        String extracted = idFile.isFile() ? readFile(idFile) : "";
        if (!bundled.equals(extracted)) {
            if (onFirstExtract != null) onFirstExtract.run();
            deleteRecursive(projectDir);
            copyAssetDir(app.getAssets(), ASSET_DIR, projectDir);
        }

        port = choosePort(app);
        final String[] args = {
            "node",
            new File(projectDir, "main.mjs").getAbsolutePath(),
            dataDir.getAbsolutePath(),
            String.valueOf(port),
        };
        // V8 needs a bigger stack than a default Java thread has.
        Thread t = new Thread(null, () -> {
            int code;
            try {
                code = startNodeWithArguments(args);
            } catch (Throwable e) {
                Log.e(TAG, "node crashed", e);
                code = -1;
            }
            failure = "Node exited with code " + code;
            state = State.FAILED;
        }, "node", 16L * 1024 * 1024);
        t.setDaemon(true);
        t.start();
    }

    /** Blocks until the server answers /api/healthz, Node fails, or the timeout passes. */
    static boolean waitUntilReady(long timeoutMs) {
        long deadline = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < deadline) {
            if (state == State.FAILED) return false;
            if (healthy()) {
                state = State.RUNNING;
                return true;
            }
            try {
                Thread.sleep(250);
            } catch (InterruptedException e) {
                return false;
            }
        }
        if (state != State.RUNNING) {
            failure = "The clinic server did not start in time";
            state = State.FAILED;
        }
        return false;
    }

    static boolean healthy() {
        if (port <= 0) return false;
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(baseUrl() + "/api/healthz").openConnection();
            c.setConnectTimeout(1000);
            c.setReadTimeout(2000);
            return c.getResponseCode() == 200;
        } catch (IOException e) {
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /** The last lines of the server log, for the error screen. */
    static String logTail(int maxChars) {
        if (dataDir == null) return "";
        File log = new File(dataDir, "server.log");
        if (!log.isFile()) return "";
        try {
            String s = readFile(log);
            return s.length() > maxChars ? s.substring(s.length() - maxChars) : s;
        } catch (IOException e) {
            return "";
        }
    }

    // The page origin (and so the saved login) depends on the port: keep the
    // same one between launches unless it's taken.
    private static int choosePort(Context app) {
        android.content.SharedPreferences prefs = app.getSharedPreferences("clinic", Context.MODE_PRIVATE);
        int last = prefs.getInt("port", PREFERRED_PORT);
        int[] candidates = {last, PREFERRED_PORT, PREFERRED_PORT + 1, PREFERRED_PORT + 2, PREFERRED_PORT + 3};
        for (int p : candidates) {
            if (portFree(p)) {
                prefs.edit().putInt("port", p).apply();
                return p;
            }
        }
        return last;
    }

    private static boolean portFree(int p) {
        try (ServerSocket s = new ServerSocket(p, 1, InetAddress.getByName("127.0.0.1"))) {
            s.setReuseAddress(true);
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    private static void copyAssetDir(AssetManager assets, String from, File to) throws IOException {
        String[] children = assets.list(from);
        if (children == null || children.length == 0) {
            copyAssetFile(assets, from, to);
            return;
        }
        if (!to.isDirectory() && !to.mkdirs()) throw new IOException("cannot create " + to);
        for (String child : children) {
            copyAssetDir(assets, from + "/" + child, new File(to, child));
        }
    }

    private static void copyAssetFile(AssetManager assets, String from, File to) throws IOException {
        File parent = to.getParentFile();
        if (parent != null && !parent.isDirectory()) parent.mkdirs();
        try (InputStream in = assets.open(from); OutputStream out = new FileOutputStream(to)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        }
    }

    private static void deleteRecursive(File f) {
        if (!f.exists()) return;
        File[] children = f.listFiles();
        if (children != null) for (File c : children) deleteRecursive(c);
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    private static String readAsset(AssetManager assets, String name) throws IOException {
        try (InputStream in = assets.open(name)) {
            return new String(readAll(in), StandardCharsets.UTF_8).trim();
        }
    }

    private static String readFile(File f) throws IOException {
        try (InputStream in = new java.io.FileInputStream(f)) {
            return new String(readAll(in), StandardCharsets.UTF_8).trim();
        }
    }

    private static byte[] readAll(InputStream in) throws IOException {
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        byte[] buf = new byte[16 * 1024];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        return out.toByteArray();
    }
}
