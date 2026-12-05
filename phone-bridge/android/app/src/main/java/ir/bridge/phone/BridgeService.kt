package ir.bridge.phone

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.wifi.WifiManager
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

/**
 * Always-on foreground service: runs the HTTPS/WebSocket server, keeps the router
 * port mapping and dynamic-DNS entry fresh, and keeps Wi-Fi awake for incoming connections.
 */
class BridgeService : Service() {
    private val app get() = application as BridgeApp
    private var server: BridgeServer? = null
    private var caServer: CaServer? = null
    private var exec: ScheduledExecutorService? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var multicastLock: WifiManager.MulticastLock? = null
    private var mdns: Mdns? = null
    private var lastUpnp = 0L
    private var gateway: Upnp.Gateway? = null
    private var mappedPort = 0
    private var netCallback: ConnectivityManager.NetworkCallback? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        goForeground(callMode = false)
        if (exec == null) startEverything()
        if (intent?.action == ACTION_REFRESH) exec?.execute { refreshNetwork(forceDiscover = true) }
        return START_STICKY
    }

    private fun startEverything() {
        val pm = getSystemService(PowerManager::class.java)
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "PhoneBridge:server").apply { acquire() }
        val wm = applicationContext.getSystemService(WifiManager::class.java)
        wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_LOW_LATENCY, "PhoneBridge:wifi").apply { acquire() }
        // Held for the whole run: mDNS ("phonebridge.local") and UPnP discovery both need multicast.
        multicastLock = wm.createMulticastLock("PhoneBridge:mdns").apply { setReferenceCounted(false); acquire() }
        mdns = Mdns(app.prefs.httpsPort)

        val ex = Executors.newSingleThreadScheduledExecutor()
        exec = ex
        ex.execute { startServers() }
        ex.scheduleWithFixedDelay({ safe { refreshNetwork(forceDiscover = false) } }, 1, 15, TimeUnit.SECONDS)
        ex.scheduleWithFixedDelay({ safe { app.hub.reap() } }, 20, 20, TimeUnit.SECONDS)

        val cm = getSystemService(ConnectivityManager::class.java)
        netCallback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { ex.schedule({ safe { refreshNetwork(forceDiscover = true) } }, 3, TimeUnit.SECONDS) }
            override fun onLost(network: Network) { ex.execute { safe { refreshNetwork(forceDiscover = true) } } }
        }.also { cm.registerDefaultNetworkCallback(it) }
    }

    private fun startServers() {
        val st = app.status
        try {
            app.certs.ensureNames(currentNames())
            server = BridgeServer(app, app.prefs.httpsPort).apply {
                makeSecure(app.certs.serverSocketFactory(), null)
                start(70_000, false)
            }
            caServer = CaServer(app, app.prefs.caPort).apply { start(15_000, false) }
            st.serverRunning = true; st.serverError = null
        } catch (e: Exception) {
            Log.e(TAG, "server failed", e)
            st.serverRunning = false; st.serverError = e.message ?: e.toString()
        }
        st.changed()
        safe { refreshNetwork(forceDiscover = true) }
    }

    private fun currentNames(): Set<String> {
        val st = app.status
        return buildSet {
            add(Mdns.FQDN)
            addAll(Net.localIpv4())
            st.externalIp?.let { add(it) }
            app.prefs.ddnsHost.takeIf { it.isNotBlank() }?.let { add(it) }
        }
    }

    private fun refreshNetwork(forceDiscover: Boolean) {
        val st = app.status
        val prefs = app.prefs
        val ips = Net.localIpv4()
        val ipsChanged = ips != st.lanIps
        st.lanIps = ips
        // Hotspot on/off does not trigger network callbacks, so this runs every 15 s and reacts to IP changes.
        if (ipsChanged || forceDiscover) mdns?.update(ips)

        if (prefs.localOnly) {
            // Offline mode: never touch the router or the internet.
            st.routerFound = null; st.portMapped = false; st.externalIp = null; st.ddnsResult = null
            if (ipsChanged || forceDiscover) app.certs.ensureNames(currentNames())
            st.changed()
            return
        }
        if (!forceDiscover && !ipsChanged && System.currentTimeMillis() - lastUpnp < 120_000) return
        lastUpnp = System.currentTimeMillis()

        if (prefs.upnpEnabled) {
            if (gateway == null || forceDiscover) gateway = Upnp.discover()
            val gw = gateway
            st.routerFound = gw != null
            if (gw != null) {
                st.portMapped = Upnp.addPortMapping(gw, prefs.externalPort, prefs.httpsPort)
                if (st.portMapped) mappedPort = prefs.externalPort
                st.externalIp = Upnp.externalIp(gw)
            } else {
                st.portMapped = false
            }
        } else {
            st.routerFound = null; st.portMapped = false
        }

        // Dynamic DNS: tell the DNS provider our new home address (only a public one is useful).
        val ext = st.externalIp
        val url = prefs.ddnsUpdateUrl
        if (url.isNotBlank() && ext != null && !Net.isPrivate(ext) && (ext != prefs.lastPublishedIp || forceDiscover)) {
            st.ddnsResult = try {
                val (code, body) = Net.httpGet(url.replace("{ip}", ext))
                if (code in 200..299) { prefs.lastPublishedIp = ext; "OK" } else "HTTP $code ${body.take(60)}"
            } catch (e: Exception) { "خطا: ${e.message}" }
        }

        app.certs.ensureNames(currentNames())
        st.changed()
    }

    /** During a bridged call the service must also hold the microphone / phone-call foreground types. */
    fun setCallMode(on: Boolean) = goForeground(on)

    private fun goForeground(callMode: Boolean) {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val n = Notification.Builder(this, BridgeApp.CH_SERVICE)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle(if (callMode) "پل تلفن — تماس روی آیفون" else "پل تلفن فعال است")
            .setContentText("آیفون‌های متصل: ${app.hub.connectedCount}")
            .setContentIntent(open)
            .setOngoing(true)
            .build()
        if (android.os.Build.VERSION.SDK_INT < 30) { startForeground(NOTIF_ID, n); return }
        val base = if (android.os.Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
        val withCall = base or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL
        try {
            if (callMode) startForeground(NOTIF_ID, n, withCall)
            else if (base != 0) startForeground(NOTIF_ID, n, base)
            else startForeground(NOTIF_ID, n)
        } catch (e: Exception) {
            // Some Android versions refuse the microphone type from the background; recording may still
            // work thanks to the accessibility service, so carry on with the base type.
            Log.w(TAG, "foreground type refused", e)
            if (base != 0) startForeground(NOTIF_ID, n, base) else startForeground(NOTIF_ID, n)
        }
    }

    override fun onDestroy() {
        instance = null
        netCallback?.let { getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(it) }
        val gw = gateway; val port = mappedPort
        exec?.execute { if (gw != null && port != 0) safe { Upnp.deletePortMapping(gw, port) } }
        exec?.shutdown()
        exec = null
        server?.stop(); caServer?.stop()
        mdns?.close()
        multicastLock?.takeIf { it.isHeld }?.release()
        wakeLock?.takeIf { it.isHeld }?.release()
        wifiLock?.takeIf { it.isHeld }?.release()
        app.status.serverRunning = false
        app.status.changed()
        super.onDestroy()
    }

    private inline fun safe(block: () -> Unit) {
        try { block() } catch (e: Exception) { Log.w(TAG, "background task failed", e) }
    }

    companion object {
        private const val TAG = "BridgeService"
        private const val NOTIF_ID = 1
        const val ACTION_REFRESH = "refresh"
        @Volatile var instance: BridgeService? = null

        fun start(ctx: Context, refresh: Boolean = false) {
            val i = Intent(ctx, BridgeService::class.java)
            if (refresh) i.action = ACTION_REFRESH
            ctx.startForegroundService(i)
        }
    }
}
