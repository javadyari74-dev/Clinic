package ir.bridge.phone

import android.util.Log
import fi.iki.elonen.NanoHTTPD
import fi.iki.elonen.NanoWSD
import fi.iki.elonen.NanoWSD.WebSocket
import fi.iki.elonen.NanoWSD.WebSocketFrame
import org.json.JSONObject
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * Keeps track of connected (paired) iPhone clients and routes messages between them and the phone.
 */
class Hub(private val app: BridgeApp) {
    private val clients = ConcurrentHashMap.newKeySet<Client>()
    private val sendQueue = Executors.newSingleThreadExecutor()
    private val failedAuth = ConcurrentHashMap<String, Pair<Int, Long>>()

    /** The client that answered/placed the current call and therefore gets the call audio. */
    @Volatile var audioClient: Client? = null

    val connectedCount: Int get() = clients.count { it.authed }

    fun broadcast(msg: JSONObject) {
        val text = msg.toString()
        sendQueue.execute { clients.filter { it.authed }.forEach { it.trySend(text) } }
    }

    fun sendAudio(frame: ByteArray) {
        val c = audioClient ?: return
        try { c.send(frame) } catch (_: IOException) { }
    }

    inner class Client(handshake: NanoHTTPD.IHTTPSession) : WebSocket(handshake) {
        @Volatile var authed = false
        @Volatile var lastSeen = System.currentTimeMillis()
        private val ip: String = handshake.headers["remote-addr"] ?: "?"

        override fun onOpen() { clients += this }

        override fun onClose(code: WebSocketFrame.CloseCode?, reason: String?, initiatedByRemote: Boolean) {
            clients -= this
            if (audioClient === this) audioClient = null
            app.status.changed()
        }

        override fun onPong(pong: WebSocketFrame?) { lastSeen = System.currentTimeMillis() }

        override fun onException(e: IOException?) { Log.d(TAG, "ws error", e) }

        override fun onMessage(frame: WebSocketFrame) {
            lastSeen = System.currentTimeMillis()
            if (frame.opCode == WebSocketFrame.OpCode.Binary) {
                if (authed && audioClient === this) app.audio.playFromRemote(frame.binaryPayload)
                return
            }
            val msg = try { JSONObject(frame.textPayload) } catch (e: Exception) { return }
            if (!authed) { handleAuth(msg); return }
            try {
                handle(msg)
            } catch (e: Exception) {
                Log.w(TAG, "message failed", e)
                trySend(JSONObject().put("t", "error").put("message", e.message ?: e.toString()).toString())
            }
        }

        private fun handleAuth(msg: JSONObject) {
            if (app.prefs.localOnly && !Net.isLanClient(ip)) { closeQuietly("local only"); return }
            val (fails, since) = failedAuth[ip] ?: (0 to 0L)
            if (fails >= 10 && System.currentTimeMillis() - since < 15 * 60_000) { closeQuietly("locked"); return }
            val key = msg.optString("k")
            val ok = msg.optString("t") == "auth" &&
                MessageDigest.isEqual(key.toByteArray(), app.prefs.secret.toByteArray())
            if (!ok) {
                failedAuth[ip] = (fails + 1) to System.currentTimeMillis()
                trySend(JSONObject().put("t", "auth_failed").toString())
                closeQuietly("auth")
                return
            }
            failedAuth.remove(ip)
            authed = true
            trySend(app.helloMessage().toString())
            app.calls.currentStateMessage()?.let { trySend(it.toString()) }
            app.status.changed()
        }

        private fun handle(msg: JSONObject) {
            when (msg.optString("t")) {
                "ping" -> trySend("""{"t":"pong"}""")
                "answer" -> { audioClient = this; app.calls.answer(remote = true) }
                "reject" -> app.calls.reject()
                "hangup" -> app.calls.hangup()
                "take" -> { audioClient = this; app.calls.takeOver() }
                "dial" -> { audioClient = this; app.calls.dial(msg.getString("n")) }
                "dtmf" -> app.calls.dtmf(msg.getString("d").first())
                "audio_mode" -> app.audio.setMode(msg.getInt("mode"))
                "sms_send" -> app.sms.send(msg.getString("to"), msg.getString("body"), msg.optString("id"))
                "sms_list" -> trySend(app.sms.recent(msg.optInt("limit", 300)).toString())
                "push_sub" -> {
                    app.prefs.addPushSubscription(msg.getJSONObject("sub"))
                    trySend("""{"t":"push_ok"}""")
                }
                "push_test" -> app.push.sendToAll(JSONObject().put("type", "test").put("title", "پل تلفن").put("body", "اعلان آزمایشی رسید ✅"), false)
            }
        }

        fun trySend(text: String) { try { send(text) } catch (_: IOException) { } }

        private fun closeQuietly(reason: String) {
            try { close(WebSocketFrame.CloseCode.PolicyViolation, reason, false) } catch (_: IOException) { }
        }
    }

    /** Drop connections that stopped answering (e.g. iPhone went out of coverage). */
    fun reap() {
        val now = System.currentTimeMillis()
        for (c in clients) {
            if (now - c.lastSeen > 60_000) try { c.close(WebSocketFrame.CloseCode.GoingAway, "timeout", false) } catch (_: IOException) { }
            else try { c.ping(ByteArray(1)) } catch (_: IOException) { }
        }
    }

    companion object { private const val TAG = "Hub" }
}

/** HTTPS + WebSocket server running on the phone itself. */
class BridgeServer(private val app: BridgeApp, port: Int) : NanoWSD(port) {
    override fun openWebSocket(handshake: IHTTPSession): WebSocket = app.hub.Client(handshake)

    override fun serveHttp(session: IHTTPSession): Response {
        if (app.prefs.localOnly && !Net.isLanClient(session.headers["remote-addr"])) {
            return newFixedLengthResponse(Response.Status.FORBIDDEN, MIME_PLAINTEXT, "local network only")
        }
        var path = session.uri.substringBefore('?')
        if (path == "/") path = "/index.html"
        if (path == "/ca.crt") return caResponse(app)
        if (path.contains("..")) return notFound()
        return try {
            val bytes = app.assets.open("web$path").use { it.readBytes() }
            newFixedLengthResponse(Response.Status.OK, mime(path), bytes.inputStream(), bytes.size.toLong()).apply {
                addHeader("Cache-Control", "no-cache")
                addHeader("X-Content-Type-Options", "nosniff")
            }
        } catch (e: IOException) { notFound() }
    }

    private fun notFound() = newFixedLengthResponse(Response.Status.NOT_FOUND, MIME_PLAINTEXT, "not found")

    private fun mime(p: String) = when (p.substringAfterLast('.')) {
        "html" -> "text/html; charset=utf-8"
        "js" -> "text/javascript; charset=utf-8"
        "css" -> "text/css; charset=utf-8"
        "json", "webmanifest" -> "application/manifest+json"
        "png" -> "image/png"
        "svg" -> "image/svg+xml"
        else -> "application/octet-stream"
    }

    companion object {
        fun caResponse(app: BridgeApp): NanoHTTPD.Response {
            val der = app.certs.caDer
            return newFixedLengthResponse(NanoHTTPD.Response.Status.OK, "application/x-x509-ca-cert", der.inputStream(), der.size.toLong()).apply {
                addHeader("Content-Disposition", "attachment; filename=\"PhoneBridge-CA.crt\"")
            }
        }
    }
}

/**
 * Plain HTTP, reachable only from the home network: lets the iPhone download the
 * private CA certificate (and redirects everything else to HTTPS).
 */
class CaServer(private val app: BridgeApp, port: Int) : NanoHTTPD(port) {
    override fun serve(session: IHTTPSession): Response {
        val remote = session.headers["remote-addr"]
        if (!Net.isLanClient(remote)) return newFixedLengthResponse(Response.Status.FORBIDDEN, MIME_PLAINTEXT, "forbidden")
        if (session.uri == "/ca.crt") return BridgeServer.caResponse(app)
        val host = (session.headers["host"] ?: "").substringBefore(':')
        val html = """<!doctype html><html dir="rtl" lang="fa"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<body style="font-family:system-ui;padding:20px;line-height:1.9">
<h2>پل تلفن — نصب گواهی</h2>
<p>۱. <a href="/ca.crt">این گواهی را دانلود کنید</a> و «Allow» را بزنید.</p>
<p>۲. Settings ← General ← VPN &amp; Device Management ← PhoneBridge ← Install</p>
<p>۳. Settings ← General ← About ← Certificate Trust Settings ← روشن کردن PhoneBridge</p>
<p>۴. حالا QR داخل برنامهٔ اندروید را اسکن کنید (نشانی: https://${Mdns.FQDN}:${app.prefs.httpsPort}/).</p>
<p style="color:#666">اثر انگشت گواهی: ${app.certs.caFingerprint}<br>آدرس امن: https://$host:${app.prefs.httpsPort}/</p>
</body></html>"""
        return newFixedLengthResponse(Response.Status.OK, "text/html; charset=utf-8", html)
    }
}
