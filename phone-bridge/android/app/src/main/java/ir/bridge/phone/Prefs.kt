package ir.bridge.phone

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject
import java.security.SecureRandom

/** All persistent settings. Nothing here ever leaves the phone except over the paired, encrypted link. */
class Prefs(ctx: Context) : PushStore {
    private val sp: SharedPreferences = ctx.getSharedPreferences("bridge", Context.MODE_PRIVATE)

    /** Pairing secret: the iPhone must present it before it can do anything. */
    val secret: String
        get() = sp.getString("secret", null) ?: newSecret().also { sp.edit().putString("secret", it).apply() }

    fun rotateSecret(): String = newSecret().also { sp.edit().putString("secret", it).apply() }

    var httpsPort: Int
        get() = sp.getInt("https_port", 8443)
        set(v) = sp.edit().putInt("https_port", v).apply()

    var externalPort: Int
        get() = sp.getInt("ext_port", 8443)
        set(v) = sp.edit().putInt("ext_port", v).apply()

    /** Plain-HTTP port that only serves the certificate to install on the iPhone (home network only). */
    val caPort: Int get() = 8080

    /**
     * Offline mode (default): the iPhone connects over the Android hotspot / same Wi-Fi only.
     * No router changes, no DNS updates, no push via the internet; non-local clients are refused.
     */
    var localOnly: Boolean
        get() = sp.getBoolean("local_only", true)
        set(v) = sp.edit().putBoolean("local_only", v).apply()

    var upnpEnabled: Boolean
        get() = sp.getBoolean("upnp", true)
        set(v) = sp.edit().putBoolean("upnp", v).apply()

    /** Optional hostname that always points at home (dynamic DNS). Strongly recommended for use outside home. */
    var ddnsHost: String
        get() = sp.getString("ddns_host", "")!!
        set(v) = sp.edit().putString("ddns_host", v.trim()).apply()

    /** Optional URL called when the home IP changes; "{ip}" is replaced with the new address. */
    var ddnsUpdateUrl: String
        get() = sp.getString("ddns_url", "")!!
        set(v) = sp.edit().putString("ddns_url", v.trim()).apply()

    var lastPublishedIp: String
        get() = sp.getString("ddns_last_ip", "")!!
        set(v) = sp.edit().putString("ddns_last_ip", v).apply()

    /** MediaRecorder.AudioSource used during calls; differs per phone model, so it is selectable. */
    var audioSource: Int
        get() = sp.getInt("audio_source", 6) // VOICE_RECOGNITION
        set(v) = sp.edit().putInt("audio_source", v).apply()

    /** Routing mode of the call audio bridge, see [AudioBridge.Mode]. */
    var audioMode: Int
        get() = sp.getInt("audio_mode", 1)
        set(v) = sp.edit().putInt("audio_mode", v).apply()

    /** 0..100: how much the Android microphone is turned down while the iPhone user is talking. */
    var duckPercent: Int
        get() = sp.getInt("duck", 80)
        set(v) = sp.edit().putInt("duck", v).apply()

    override var vapidPrivate: String?
        get() = sp.getString("vapid_priv", null)
        set(v) = sp.edit().putString("vapid_priv", v).apply()

    override var vapidPublic: String?
        get() = sp.getString("vapid_pub", null)
        set(v) = sp.edit().putString("vapid_pub", v).apply()

    override var pushSubscriptions: List<JSONObject>
        get() {
            val arr = JSONArray(sp.getString("push_subs", "[]"))
            return (0 until arr.length()).map { arr.getJSONObject(it) }
        }
        set(v) = sp.edit().putString("push_subs", JSONArray(v).toString()).apply()

    fun addPushSubscription(sub: JSONObject) {
        val ep = sub.optString("endpoint")
        if (ep.isEmpty()) return
        pushSubscriptions = pushSubscriptions.filter { it.optString("endpoint") != ep } + sub
    }

    override fun removePushSubscription(endpoint: String) {
        pushSubscriptions = pushSubscriptions.filter { it.optString("endpoint") != endpoint }
    }

    private fun newSecret(): String {
        val b = ByteArray(18)
        SecureRandom().nextBytes(b)
        return android.util.Base64.encodeToString(b, android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP or android.util.Base64.NO_PADDING)
    }
}
