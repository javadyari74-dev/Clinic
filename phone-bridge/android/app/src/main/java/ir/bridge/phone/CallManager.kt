package ir.bridge.phone

import android.annotation.SuppressLint
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.ContactsContract
import android.telecom.Call
import android.telecom.CallAudioState
import android.telecom.TelecomManager
import android.telecom.VideoProfile
import android.util.Log
import org.json.JSONObject

/** Single source of truth for the cellular call and who (Android or iPhone) is handling it. */
class CallManager(private val app: BridgeApp) {
    private val main = Handler(Looper.getMainLooper())

    @Volatile var call: Call? = null
        private set

    var service: BridgeInCallService? = null

    /** True while the call is being handled from the iPhone. */
    @Volatile var remote = false
        private set

    /** Set when the iPhone asked to dial, so the next outgoing call is bridged. */
    @Volatile private var pendingRemoteDial = 0L
    private var wasAnswered = false
    private var endHandled = false
    private var lastPushedRinging: Call? = null

    private val listeners = mutableListOf<() -> Unit>()
    fun addListener(l: () -> Unit) { main.post { listeners += l } }
    fun removeListener(l: () -> Unit) { main.post { listeners -= l } }

    private val callback = object : Call.Callback() {
        override fun onStateChanged(c: Call, state: Int) { if (c === call) onState() }
        override fun onDetailsChanged(c: Call, details: Call.Details) { if (c === call) publish() }
    }

    fun onCallAdded(c: Call) {
        val existing = call
        if (existing != null && existing.st != Call.STATE_DISCONNECTED) {
            // A second call while one is in progress: keep it simple and let it ring as call-waiting on Android only.
            return
        }
        call = c
        wasAnswered = false
        endHandled = false
        remote = c.details.callDirection == Call.Details.DIRECTION_OUTGOING &&
            System.currentTimeMillis() - pendingRemoteDial < 15_000
        pendingRemoteDial = 0
        c.registerCallback(callback)
        onState()
    }

    fun onCallRemoved(c: Call) {
        c.unregisterCallback(callback)
        if (c === call) {
            onState(ended = true)
            call = null
        }
    }

    private fun onState(ended: Boolean = false) {
        val c = call ?: return
        val state = if (ended) Call.STATE_DISCONNECTED else c.st
        if (state == Call.STATE_DISCONNECTED) {
            if (endHandled) return
            endHandled = true
        }
        when (state) {
            Call.STATE_SELECT_PHONE_ACCOUNT -> selectSim(c)
            // Bridge already while dialing so the iPhone hears the ringback tone.
            Call.STATE_DIALING -> if (remote) startBridge()
            Call.STATE_ACTIVE -> {
                wasAnswered = true
                if (remote) startBridge()
            }
            Call.STATE_DISCONNECTED -> {
                app.audio.stop()
                if (remote) service?.setAudioRoute(CallAudioState.ROUTE_EARPIECE)
                if (!wasAnswered && c.details.callDirection == Call.Details.DIRECTION_INCOMING) {
                    app.hub.broadcast(JSONObject().put("t", "missed").put("number", number(c)).put("name", contactName(c) ?: "").put("date", System.currentTimeMillis()))
                    app.push.sendToAll(
                        JSONObject().put("type", "missed").put("title", "تماس از دست رفته")
                            .put("body", displayName(c)).put("tag", "call"), false
                    )
                }
                remote = false
            }
            Call.STATE_RINGING -> if (lastPushedRinging !== c) {
                lastPushedRinging = c
                app.push.sendToAll(
                    JSONObject().put("type", "call").put("title", "📞 تماس ورودی")
                        .put("body", displayName(c)).put("tag", "call"), true
                )
            }
        }
        publish(state)
    }

    fun answer(remote: Boolean) = main.post {
        val c = call ?: return@post
        this.remote = remote
        if (c.st == Call.STATE_RINGING) c.answer(VideoProfile.STATE_AUDIO_ONLY)
        else if (remote && c.st == Call.STATE_ACTIVE) startBridge()
        publish()
    }

    /** Move a call that is already in progress on Android over to the iPhone. */
    fun takeOver() = main.post {
        val c = call ?: return@post
        remote = true
        if (c.st == Call.STATE_ACTIVE) startBridge() else if (c.st == Call.STATE_RINGING) c.answer(VideoProfile.STATE_AUDIO_ONLY)
        publish()
    }

    /** Hand the call back to the Android phone itself. */
    fun takeBackLocally() = main.post {
        if (!remote) return@post
        remote = false
        app.audio.stop()
        service?.setAudioRoute(CallAudioState.ROUTE_EARPIECE)
        publish()
    }

    fun reject() = main.post {
        val c = call ?: return@post
        if (c.st == Call.STATE_RINGING) c.reject(false, null) else c.disconnect()
    }

    fun hangup() = main.post { call?.disconnect() }

    fun toggleSpeaker(on: Boolean) = main.post {
        service?.setAudioRoute(if (on) CallAudioState.ROUTE_SPEAKER else CallAudioState.ROUTE_EARPIECE)
    }

    @SuppressLint("MissingPermission")
    fun dial(number: String) = main.post {
        val clean = number.filter { it.isDigit() || it == '+' || it == '*' || it == '#' }
        if (clean.isEmpty()) return@post
        pendingRemoteDial = System.currentTimeMillis()
        val tm = app.getSystemService(TelecomManager::class.java)
        tm.placeCall(Uri.fromParts("tel", clean, null), Bundle())
    }

    @SuppressLint("MissingPermission")
    private fun selectSim(c: Call) {
        val tm = app.getSystemService(TelecomManager::class.java)
        val acct = c.details.intentExtras?.getParcelableArrayList<android.telecom.PhoneAccountHandle>(Call.AVAILABLE_PHONE_ACCOUNTS)?.firstOrNull()
            ?: tm.callCapablePhoneAccounts.firstOrNull()
        if (acct != null) c.phoneAccountSelected(acct, false)
    }

    fun dtmf(ch: Char) = main.post {
        val c = call ?: return@post
        c.playDtmfTone(ch)
        main.postDelayed({ c.stopDtmfTone() }, 180)
    }

    private fun startBridge() {
        app.audio.start() // also routes the call (speaker or earpiece) for the chosen audio mode
    }

    fun currentStateMessage(): JSONObject? {
        val c = call ?: return null
        return stateMessage(c, c.st)
    }

    private fun stateMessage(c: Call, state: Int) = JSONObject()
        .put("t", "call")
        .put("state", when (state) {
            Call.STATE_RINGING, Call.STATE_SIMULATED_RINGING -> "ringing"
            Call.STATE_DIALING, Call.STATE_CONNECTING, Call.STATE_NEW, Call.STATE_SELECT_PHONE_ACCOUNT, Call.STATE_PULLING_CALL -> "dialing"
            Call.STATE_ACTIVE -> "active"
            Call.STATE_HOLDING -> "holding"
            else -> "ended"
        })
        .put("number", number(c))
        .put("name", contactName(c) ?: "")
        .put("dir", if (c.details.callDirection == Call.Details.DIRECTION_OUTGOING) "out" else "in")
        .put("remote", remote)
        .put("since", c.details.connectTimeMillis)

    private fun publish(state: Int? = null) {
        val c = call ?: return
        app.hub.broadcast(stateMessage(c, state ?: c.st))
        main.post { listeners.toList().forEach { it() } }
        app.status.changed()
    }

    fun number(c: Call): String = c.details.handle?.schemeSpecificPart ?: "ناشناس"

    fun displayName(c: Call): String = contactName(c)?.let { "$it (${number(c)})" } ?: number(c)

    private val nameCache = HashMap<String, String?>()

    fun contactName(c: Call): String? {
        if (android.os.Build.VERSION.SDK_INT >= 30) c.details.contactDisplayName?.takeIf { it.isNotBlank() }?.let { return it }
        val n = c.details.handle?.schemeSpecificPart ?: return null
        return lookupName(n)
    }

    fun lookupName(number: String): String? = synchronized(nameCache) {
        nameCache.getOrPut(number) {
            try {
                val uri = Uri.withAppendedPath(ContactsContract.PhoneLookup.CONTENT_FILTER_URI, Uri.encode(number))
                app.contentResolver.query(uri, arrayOf(ContactsContract.PhoneLookup.DISPLAY_NAME), null, null, null)
                    ?.use { if (it.moveToFirst()) it.getString(0) else null }
            } catch (e: Exception) { Log.d("CallManager", "no contacts", e); null }
        }
    }
}
