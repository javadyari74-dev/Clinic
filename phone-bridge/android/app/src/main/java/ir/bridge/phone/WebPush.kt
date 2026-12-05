package ir.bridge.phone

import android.util.Log
import org.json.JSONObject
import java.math.BigInteger
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.security.spec.PKCS8EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Standard Web Push (RFC 8030 / 8291 / 8292), sent straight from this phone.
 * It lets the iPhone's home-screen app show an incoming-call / SMS alert even when it is closed.
 * Only an encrypted, unreadable blob passes through Apple's push service.
 */
/** What [WebPush] needs to persist; implemented by [Prefs]. */
interface PushStore {
    var vapidPrivate: String?
    var vapidPublic: String?
    val pushSubscriptions: List<JSONObject>
    fun removePushSubscription(endpoint: String)
}

class WebPush(private val prefs: PushStore, private val enabled: () -> Boolean = { true }) {
    private val rnd = SecureRandom()

    private val vapid: Pair<PrivateKey, ByteArray> by lazy {
        val priv = prefs.vapidPrivate; val pub = prefs.vapidPublic
        if (priv != null && pub != null) {
            KeyFactory.getInstance("EC").generatePrivate(PKCS8EncodedKeySpec(b64d(priv))) to b64d(pub)
        } else {
            val kp = newKeyPair()
            val raw = rawPublic(kp.public as ECPublicKey)
            prefs.vapidPrivate = b64(kp.private.encoded)
            prefs.vapidPublic = b64(raw)
            kp.private to raw
        }
    }

    /** Given to the browser as applicationServerKey. */
    val publicKey: String get() = b64(vapid.second)

    fun sendToAll(payload: JSONObject, urgent: Boolean) {
        if (!enabled()) return
        for (sub in prefs.pushSubscriptions) {
            Thread {
                try {
                    val code = send(sub, payload.toString().toByteArray(), urgent)
                    if (code == 404 || code == 410) prefs.removePushSubscription(sub.optString("endpoint"))
                    if (code !in 200..299) Log.w(TAG, "push -> $code")
                } catch (e: Exception) {
                    Log.w(TAG, "push failed", e)
                }
            }.start()
        }
    }

    private fun send(sub: JSONObject, plaintext: ByteArray, urgent: Boolean): Int {
        val endpoint = sub.getString("endpoint")
        val keys = sub.getJSONObject("keys")
        val uaPublic = b64d(keys.getString("p256dh"))
        val authSecret = b64d(keys.getString("auth"))

        val body = encrypt(plaintext, uaPublic, authSecret)
        val url = URL(endpoint)
        val jwt = vapidJwt("${url.protocol}://${url.host}")

        val c = url.openConnection() as HttpURLConnection
        c.connectTimeout = 10000; c.readTimeout = 10000
        c.requestMethod = "POST"; c.doOutput = true
        c.setRequestProperty("TTL", if (urgent) "45" else "3600")
        c.setRequestProperty("Urgency", if (urgent) "high" else "normal")
        c.setRequestProperty("Content-Type", "application/octet-stream")
        c.setRequestProperty("Content-Encoding", "aes128gcm")
        c.setRequestProperty("Authorization", "vapid t=$jwt, k=$publicKey")
        c.outputStream.use { it.write(body) }
        val code = c.responseCode
        c.disconnect()
        return code
    }

    internal fun encrypt(plaintext: ByteArray, uaPublicRaw: ByteArray, authSecret: ByteArray): ByteArray {
        val asKp = newKeyPair()
        val asPublicRaw = rawPublic(asKp.public as ECPublicKey)
        val uaPublic = publicFromRaw(uaPublicRaw, asKp.public as ECPublicKey)

        val ka = KeyAgreement.getInstance("ECDH")
        ka.init(asKp.private); ka.doPhase(uaPublic, true)
        val ecdhSecret = ka.generateSecret()

        val prkKey = hmac(authSecret, ecdhSecret)
        val keyInfo = "WebPush: info".toByteArray() + byteArrayOf(0) + uaPublicRaw + asPublicRaw
        val ikm = hmac(prkKey, keyInfo + byteArrayOf(1))
        val salt = ByteArray(16).also { rnd.nextBytes(it) }
        val prk = hmac(salt, ikm)
        val cek = hmac(prk, "Content-Encoding: aes128gcm".toByteArray() + byteArrayOf(0, 1)).copyOf(16)
        val nonce = hmac(prk, "Content-Encoding: nonce".toByteArray() + byteArrayOf(0, 1)).copyOf(12)

        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(cek, "AES"), GCMParameterSpec(128, nonce))
        val ct = cipher.doFinal(plaintext + byteArrayOf(2))

        val header = ByteBuffer.allocate(16 + 4 + 1 + asPublicRaw.size)
            .put(salt).putInt(4096).put(asPublicRaw.size.toByte()).put(asPublicRaw).array()
        return header + ct
    }

    internal fun vapidJwt(audience: String): String {
        val header = b64("""{"typ":"JWT","alg":"ES256"}""".toByteArray())
        val exp = System.currentTimeMillis() / 1000 + 12 * 3600
        val claims = b64("""{"aud":"$audience","exp":$exp,"sub":"mailto:phonebridge@example.com"}""".toByteArray())
        val input = "$header.$claims"
        val sig = Signature.getInstance("SHA256withECDSA").run {
            initSign(vapid.first); update(input.toByteArray()); sign()
        }
        return "$input.${b64(derToRaw(sig))}"
    }

    private fun newKeyPair(): KeyPair =
        KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()

    private fun rawPublic(k: ECPublicKey): ByteArray =
        byteArrayOf(4) + fixed32(k.w.affineX) + fixed32(k.w.affineY)

    private fun publicFromRaw(raw: ByteArray, sameCurve: ECPublicKey): ECPublicKey {
        require(raw.size == 65 && raw[0] == 4.toByte()) { "bad p256dh" }
        val point = ECPoint(BigInteger(1, raw.copyOfRange(1, 33)), BigInteger(1, raw.copyOfRange(33, 65)))
        return KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(point, sameCurve.params)) as ECPublicKey
    }

    private fun fixed32(v: BigInteger): ByteArray {
        val b = v.toByteArray()
        return when {
            b.size == 32 -> b
            b.size > 32 -> b.copyOfRange(b.size - 32, b.size)
            else -> ByteArray(32 - b.size) + b
        }
    }

    /** DER-encoded ECDSA signature -> 64-byte R||S as JWT needs. */
    private fun derToRaw(der: ByteArray): ByteArray {
        var i = 2
        if (der[1].toInt() and 0x80 != 0) i += der[1].toInt() and 0x7f
        val rLen = der[i + 1].toInt(); val r = BigInteger(1, der.copyOfRange(i + 2, i + 2 + rLen))
        i += 2 + rLen
        val sLen = der[i + 1].toInt(); val s = BigInteger(1, der.copyOfRange(i + 2, i + 2 + sLen))
        return fixed32(r) + fixed32(s)
    }

    private fun hmac(key: ByteArray, data: ByteArray): ByteArray =
        Mac.getInstance("HmacSHA256").run { init(SecretKeySpec(key, "HmacSHA256")); doFinal(data) }

    companion object {
        private const val TAG = "WebPush"
        fun b64(b: ByteArray): String = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(b)
        fun b64d(s: String): ByteArray = java.util.Base64.getUrlDecoder().decode(s.trim().trimEnd('='))
    }
}
