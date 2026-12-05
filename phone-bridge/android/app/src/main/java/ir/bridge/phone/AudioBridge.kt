package ir.bridge.phone

import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack
import android.os.Handler
import android.os.Looper
import android.telecom.CallAudioState
import android.util.Log
import org.json.JSONObject
import kotlin.math.abs

/**
 * Moves call audio between the cellular call and the iPhone without root.
 *
 * Android gives normal apps no direct access to call audio, so the bridge works acoustically:
 * the microphone hears the caller, and the iPhone user's voice is played out loud so the
 * call's own microphone picks it up. Phones differ a lot (echo cancellers, routing), so there
 * are several [Mode]s that can be switched live from the iPhone during a call.
 *
 * Wire format: G.711 mu-law, 8 kHz mono, 20 ms (160-byte) frames — the same quality as a phone call.
 */
class AudioBridge(private val app: BridgeApp) {

    /** How the call and the iPhone user's voice are routed on the Android phone. */
    enum class Mode(val id: Int, val label: String, val callOnSpeaker: Boolean, val out: Out, val voiceUsage: Boolean = false) {
        DIRECT(1, "تماس روی گوشی، صدای شما مستقیم به داخل تماس (اگر گوشی پشتیبانی کند)", false, Out.TELEPHONY),
        EAR_SPEAKER(2, "تماس روی گوشی، صدای شما از بلندگو", false, Out.SPEAKER),
        ALL_SPEAKER(3, "همه روی بلندگو", true, Out.SPEAKER),
        ALL_SPEAKER_VOICE(4, "همه روی بلندگو (کانال مکالمه)", true, Out.DEFAULT, voiceUsage = true),
        SPEAKER_EAR(5, "تماس روی بلندگو، صدای شما از گوشی", true, Out.EARPIECE);

        companion object { fun of(id: Int) = entries.firstOrNull { it.id == id } ?: DIRECT }
    }

    enum class Out { TELEPHONY, SPEAKER, EARPIECE, DEFAULT }

    private val main = Handler(Looper.getMainLooper())
    @Volatile private var running = false
    private var recordThread: Thread? = null
    @Volatile private var track: AudioTrack? = null
    private var saved = IntArray(0)
    @Volatile var mode: Mode = Mode.DIRECT
        private set
    @Volatile private var outLabel = ""

    /** Time until which the Android mic is ducked because the iPhone user is talking. */
    @Volatile private var duckUntil = 0L

    // Live statistics sent to the iPhone so the user can see which direction works.
    @Volatile private var rxFrames = 0
    @Volatile private var rxPeak = 0
    @Volatile private var txPeak = 0

    val isRunning get() = running

    @Synchronized
    fun start() {
        if (running) return
        running = true
        app.foregroundForCall(true)
        val am = app.getSystemService(AudioManager::class.java)
        val streams = intArrayOf(AudioManager.STREAM_MUSIC, AudioManager.STREAM_VOICE_CALL, AudioManager.STREAM_ALARM)
        saved = streams.map { am.getStreamVolume(it) }.toIntArray()
        for (s in streams) try { am.setStreamVolume(s, am.getStreamMaxVolume(s), 0) } catch (_: Exception) { }

        mode = Mode.of(app.prefs.audioMode)
        applyMode()
        recordThread = Thread({ recordLoop() }, "bridge-record").also { it.start() }
        Log.i(TAG, "audio bridge started in $mode")
    }

    @Synchronized
    fun stop() {
        if (!running) return
        running = false
        recordThread?.join(500); recordThread = null
        releaseTrack()
        val am = app.getSystemService(AudioManager::class.java)
        val streams = intArrayOf(AudioManager.STREAM_MUSIC, AudioManager.STREAM_VOICE_CALL, AudioManager.STREAM_ALARM)
        streams.forEachIndexed { i, s -> if (i < saved.size) try { am.setStreamVolume(s, saved[i], 0) } catch (_: Exception) { } }
        app.foregroundForCall(false)
        Log.i(TAG, "audio bridge stopped")
    }

    /** Switch routing during a call (sent from the iPhone). Also remembered for the next call. */
    @Synchronized
    fun setMode(id: Int) {
        mode = Mode.of(id)
        app.prefs.audioMode = mode.id
        if (running) applyMode()
        sendStats()
    }

    private fun applyMode() {
        val m = mode
        main.post {
            app.calls.service?.setAudioRoute(if (m.callOnSpeaker) CallAudioState.ROUTE_SPEAKER else CallAudioState.ROUTE_EARPIECE)
        }
        releaseTrack()
        val t = AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(if (m.voiceUsage) AudioAttributes.USAGE_VOICE_COMMUNICATION else AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
            )
            .setAudioFormat(
                AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(8000).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build()
            )
            .setBufferSizeInBytes(maxOf(AudioTrack.getMinBufferSize(8000, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT), 3200))
            .setTransferMode(AudioTrack.MODE_STREAM)
            .build()
        outLabel = routeTrack(t, m.out)
        t.play()
        track = t
    }

    /** Point the player at the wanted output; returns a short label of what was actually used. */
    private fun routeTrack(t: AudioTrack, out: Out): String {
        if (out == Out.DEFAULT) return "پیش‌فرض"
        val am = app.getSystemService(AudioManager::class.java)
        val outputs = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
        fun find(type: Int) = outputs.firstOrNull { it.type == type }
        if (out == Out.TELEPHONY) {
            val tel = find(AudioDeviceInfo.TYPE_TELEPHONY)
            if (tel != null && t.setPreferredDevice(tel)) return "مستقیم به تماس"
            // Not offered on this phone: fall back to the loudspeaker.
            find(AudioDeviceInfo.TYPE_BUILTIN_SPEAKER)?.let { t.setPreferredDevice(it) }
            return "بلندگو (مسیر مستقیم روی این گوشی نیست)"
        }
        val dev = find(if (out == Out.SPEAKER) AudioDeviceInfo.TYPE_BUILTIN_SPEAKER else AudioDeviceInfo.TYPE_BUILTIN_EARPIECE)
        return if (dev != null && t.setPreferredDevice(dev)) (if (out == Out.SPEAKER) "بلندگو" else "گوشی") else "پیش‌فرض"
    }

    private fun releaseTrack() {
        track?.let { try { it.stop(); it.release() } catch (_: Exception) { } }
        track = null
    }

    /** Voice from the iPhone -> into the call. */
    fun playFromRemote(ulaw: ByteArray) {
        val t = track ?: return
        val pcm = ShortArray(ulaw.size)
        var energy = 0L
        var peak = 0
        for (i in ulaw.indices) {
            val s = ulawDecode(ulaw[i]); pcm[i] = s
            val a = abs(s.toInt()); energy += a; if (a > peak) peak = a
        }
        rxFrames++
        if (peak > rxPeak) rxPeak = peak
        if (ulaw.isNotEmpty() && energy / ulaw.size > 600) duckUntil = System.currentTimeMillis() + 250
        try { t.write(pcm, 0, pcm.size, AudioTrack.WRITE_NON_BLOCKING) } catch (_: Exception) { }
    }

    private fun sendStats() {
        app.hub.broadcast(
            JSONObject().put("t", "audio_stats")
                .put("mode", mode.id).put("modeLabel", mode.label).put("out", outLabel)
                .put("modes", org.json.JSONArray(Mode.entries.map { JSONObject().put("id", it.id).put("label", it.label) }))
                .put("rxFrames", rxFrames).put("rxPeak", rxPeak).put("txPeak", txPeak)
        )
        rxFrames = 0; rxPeak = 0; txPeak = 0
    }

    @SuppressLint("MissingPermission")
    private fun recordLoop() {
        val rate = 16000
        val min = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val rec = try {
            AudioRecord(app.prefs.audioSource, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min, 6400))
        } catch (e: Exception) { warn("ساخت ضبط‌کننده ناموفق بود: ${e.message}"); return }
        if (rec.state != AudioRecord.STATE_INITIALIZED) { warn("میکروفون در دسترس نیست. سرویس دسترسی‌پذیری روشن است؟ یا «منبع صدا» را در برنامهٔ اندروید عوض کنید."); rec.release(); return }

        val buf = ShortArray(320)           // 20 ms at 16 kHz
        val out = ByteArray(160)            // 20 ms at 8 kHz
        var silentFrames = 0
        var lastStats = System.currentTimeMillis()
        try {
            rec.startRecording()
            while (running) {
                var got = 0
                while (got < buf.size && running) {
                    val n = rec.read(buf, got, buf.size - got)
                    if (n <= 0) break
                    got += n
                }
                if (got < buf.size) continue
                val duck = System.currentTimeMillis() < duckUntil
                val gain = if (duck) (100 - app.prefs.duckPercent) / 100f else 1f
                var peak = 0
                for (i in 0 until 160) {
                    // Average pairs: cheap low-pass + 2:1 decimation.
                    val raw = (buf[2 * i] + buf[2 * i + 1]) / 2
                    peak = maxOf(peak, abs(raw))
                    out[i] = ulawEncode((raw * gain).toInt())
                }
                if (peak > txPeak) txPeak = peak
                // Tell the iPhone once if the phone is only giving us silence (call audio blocked on this model).
                silentFrames = if (peak < 2) silentFrames + 1 else 0
                if (silentFrames == 150) warn("میکروفون اندروید حین تماس فقط سکوت می‌دهد. در برنامهٔ اندروید «منبع صدا» را عوض کنید.")
                app.hub.sendAudio(out.copyOf())
                val now = System.currentTimeMillis()
                if (now - lastStats >= 1000) { lastStats = now; sendStats() }
            }
        } catch (e: Exception) {
            warn("خطای ضبط: ${e.message}")
        } finally {
            try { rec.stop() } catch (_: Exception) { }
            rec.release()
        }
    }

    private fun warn(text: String) {
        Log.w(TAG, text)
        app.hub.broadcast(JSONObject().put("t", "audio_warning").put("message", text))
    }

    companion object {
        private const val TAG = "AudioBridge"

        fun ulawEncode(sample: Int): Byte {
            var s = sample.coerceIn(-32635, 32635)
            val sign = if (s < 0) { s = -s; 0x80 } else 0
            s += 0x84
            var exp = 7
            var mask = 0x4000
            while (exp > 0 && (s and mask) == 0) { exp--; mask = mask shr 1 }
            val mant = (s shr (exp + 3)) and 0x0F
            return (sign or (exp shl 4) or mant).inv().toByte()
        }

        fun ulawDecode(b: Byte): Short {
            val u = b.toInt().inv() and 0xFF
            val sign = u and 0x80
            val exp = (u shr 4) and 0x07
            val mant = u and 0x0F
            var s = ((mant shl 3) + 0x84) shl exp
            s -= 0x84
            return (if (sign != 0) -s else s).toShort()
        }
    }
}
