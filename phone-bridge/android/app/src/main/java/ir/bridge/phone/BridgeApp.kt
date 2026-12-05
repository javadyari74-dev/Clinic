package ir.bridge.phone

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Handler
import android.os.Looper
import org.json.JSONObject

class BridgeApp : Application() {
    lateinit var prefs: Prefs
    lateinit var certs: CertManager
    lateinit var hub: Hub
    lateinit var calls: CallManager
    lateinit var audio: AudioBridge
    lateinit var sms: SmsHelper
    lateinit var push: WebPush
    val status = Status()

    override fun onCreate() {
        super.onCreate()
        prefs = Prefs(this)
        certs = CertManager(this)
        hub = Hub(this)
        calls = CallManager(this)
        audio = AudioBridge(this)
        sms = SmsHelper(this)
        push = WebPush(prefs) { !prefs.localOnly }

        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CH_SERVICE, "سرویس پل", NotificationManager.IMPORTANCE_LOW))
        nm.createNotificationChannel(NotificationChannel(CH_CALL, "تماس در جریان", NotificationManager.IMPORTANCE_DEFAULT).apply { setSound(null, null) })
        nm.createNotificationChannel(NotificationChannel(CH_RINGING, "تماس ورودی", NotificationManager.IMPORTANCE_HIGH).apply { setSound(null, null) })
    }

    fun helloMessage(): JSONObject = JSONObject()
        .put("t", "hello")
        .put("vapid", push.publicKey)
        .put("version", packageManager.getPackageInfo(packageName, 0).versionName)
        .put("phone", android.os.Build.MODEL)
        .put("localOnly", prefs.localOnly)

    fun foregroundForCall(on: Boolean) { BridgeService.instance?.setCallMode(on) }

    /** Observable connection/setup state, shown on the main screen. */
    class Status {
        private val main = Handler(Looper.getMainLooper())
        private val listeners = mutableListOf<() -> Unit>()

        @Volatile var lanIps: List<String> = emptyList()
        @Volatile var routerFound: Boolean? = null
        @Volatile var portMapped = false
        @Volatile var externalIp: String? = null
        @Volatile var ddnsResult: String? = null
        @Volatile var serverError: String? = null
        @Volatile var serverRunning = false

        fun addListener(l: () -> Unit) { main.post { listeners += l } }
        fun removeListener(l: () -> Unit) { main.post { listeners -= l } }
        fun changed() { main.post { listeners.toList().forEach { it() } } }
    }

    companion object {
        const val CH_SERVICE = "service"
        const val CH_CALL = "call"
        const val CH_RINGING = "ringing"
    }
}
