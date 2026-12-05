package ir.bridge.phone

import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack
import android.util.Log
import org.json.JSONObject
import kotlin.math.abs

/**
 * Moves call audio between the cellular call and the iPhone without root:
 * the call runs on loudspeaker, the microphone hears the caller, and the iPhone
 * user's voice is played through the loudspeaker into the call.
 *
 * Wire format: G.711 mu-law, 8 kHz mono, 20 ms (160-byte) frames — the same quality as a phone call.
 */
class AudioBridge(private val app: BridgeApp) {
    @Volatile private var running = false
    private var recordThread: Thread? = null
    private var track: AudioTrack? = null
    private var savedMusicVolume = -1

    /** Time until which the Android mic is ducked because the iPhone user is talking. */
    @Volatile private var duckUntil = 0L

    val isRunning get() = running

    @Synchronized
    fun start() {
        if (running) return
        running = true
        app.foregroundForCall(true)
        val am = app.getSystemService(AudioManager::class.java)
        savedMusicVolume = am.getStreamVolume(AudioManager.STREAM_MUSIC)
        am.setStreamVolume(AudioManager.STREAM_MUSIC, am.getStreamMaxVolume(AudioManager.STREAM_MUSIC), 0)

        track = AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
            )
            .setAudioFormat(
                AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(8000).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build()
            )
            .setBufferSizeInBytes(maxOf(AudioTrack.getMinBufferSize(8000, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT), 3200))
            .setTransferMode(AudioTrack.MODE_STREAM)
            .build().also { it.play() }

        recordThread = Thread({ recordLoop() }, "bridge-record").also { it.start() }
        Log.i(TAG, "audio bridge started")
    }

    @Synchronized
    fun stop() {
        if (!running) return
        running = false
        recordThread?.join(500); recordThread = null
        track?.let { try { it.stop(); it.release() } catch (_: Exception) { } }
        track = null
        if (savedMusicVolume >= 0) {
            app.getSystemService(AudioManager::class.java).setStreamVolume(AudioManager.STREAM_MUSIC, savedMusicVolume, 0)
        }
        app.foregroundForCall(false)
        Log.i(TAG, "audio bridge stopped")
    }

    /** Voice from the iPhone -> loudspeaker -> into the call. */
    fun playFromRemote(ulaw: ByteArray) {
        val t = track ?: return
        val pcm = ShortArray(ulaw.size)
        var energy = 0L
        for (i in ulaw.indices) { val s = ulawDecode(ulaw[i]); pcm[i] = s; energy += abs(s.toInt()) }
        if (ulaw.isNotEmpty() && energy / ulaw.size > 600) duckUntil = System.currentTimeMillis() + 250
        t.write(pcm, 0, pcm.size, AudioTrack.WRITE_NON_BLOCKING)
    }

    @SuppressLint("MissingPermission")
    private fun recordLoop() {
        val rate = 16000
        val min = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val rec = try {
            AudioRecord(app.prefs.audioSource, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min, 6400))
        } catch (e: Exception) { warn("ساخت ضبط‌کننده ناموفق بود: ${e.message}"); return }
        if (rec.state != AudioRecord.STATE_INITIALIZED) { warn("میکروفون در دسترس نیست. سرویس دسترسی‌پذیری روشن است؟"); rec.release(); return }

        val buf = ShortArray(320)           // 20 ms at 16 kHz
        val out = ByteArray(160)            // 20 ms at 8 kHz
        var silentFrames = 0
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
                    val s = ((buf[2 * i] + buf[2 * i + 1]) / 2 * gain).toInt()
                    peak = maxOf(peak, abs(s))
                    out[i] = ulawEncode(s)
                }
                // Tell the iPhone once if the phone is only giving us silence (call audio blocked on this model).
                silentFrames = if (peak < 2) silentFrames + 1 else 0
                if (silentFrames == 150) warn("میکروفون حین تماس فقط سکوت می‌دهد. در تنظیمات برنامه «منبع صدا» را عوض کنید.")
                app.hub.sendAudio(out.copyOf())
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
