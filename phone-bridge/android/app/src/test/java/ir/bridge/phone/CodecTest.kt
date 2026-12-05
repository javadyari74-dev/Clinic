package ir.bridge.phone

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.math.abs

class CodecTest {
    @Test
    fun ulawMatchesG711ReferenceValues() {
        // Reference points from ITU-T G.711 mu-law.
        assertEquals(0xFF.toByte(), AudioBridge.ulawEncode(0))
        assertEquals(0x80.toByte(), AudioBridge.ulawEncode(32635))
        assertEquals(0x00.toByte(), AudioBridge.ulawEncode(-32635))
        assertEquals(0.toShort(), AudioBridge.ulawDecode(0xFF.toByte()))
        assertEquals(32124.toShort(), AudioBridge.ulawDecode(0x80.toByte()))
        assertEquals((-32124).toShort(), AudioBridge.ulawDecode(0x00.toByte()))
    }

    @Test
    fun ulawRoundTripErrorIsSmall() {
        for (s in -32000..32000 step 37) {
            val back = AudioBridge.ulawDecode(AudioBridge.ulawEncode(s)).toInt()
            val tol = maxOf(8, abs(s) / 16)
            assertTrue("sample $s -> $back", abs(back - s) <= tol)
        }
    }

    private class MemStore : PushStore {
        override var vapidPrivate: String? = null
        override var vapidPublic: String? = null
        override val pushSubscriptions: List<JSONObject> = emptyList()
        override fun removePushSubscription(endpoint: String) {}
    }

    /**
     * Encrypts a payload for keys produced by an independent implementation (Node's http_ece),
     * which then decrypts it. Runs only when the fixture is present.
     */
    @Test
    fun webPushEncryptsForExternalReceiver() {
        val dir = System.getenv("PUSH_FIXTURE_DIR") ?: return
        val fx = File(dir, "receiver.txt").readLines()
        val wp = WebPush(MemStore())
        val body = wp.encrypt("سلام push".toByteArray(), WebPush.b64d(fx[0]), WebPush.b64d(fx[1]))
        File(dir, "body.bin").writeBytes(body)
        File(dir, "jwt.txt").writeText(wp.vapidJwt("https://web.push.apple.com") + "\n" + wp.publicKey)
    }
}
