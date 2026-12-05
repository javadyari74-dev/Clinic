package ir.bridge.phone

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.telecom.Call
import android.telecom.InCallService

/**
 * Android binds this while there is a call, because the app is the default phone app.
 * It feeds calls into [CallManager] and shows the local in-call screen.
 */
class BridgeInCallService : InCallService() {
    private val app get() = application as BridgeApp

    override fun onCreate() {
        super.onCreate()
        app.calls.service = this
    }

    override fun onDestroy() {
        if (app.calls.service === this) app.calls.service = null
        getSystemService(NotificationManager::class.java).cancel(NOTIF_ID)
        super.onDestroy()
    }

    override fun onCallAdded(call: Call) {
        app.calls.onCallAdded(call)
        showNotification(call)
        call.registerCallback(object : Call.Callback() {
            override fun onStateChanged(c: Call, state: Int) {
                if (state == Call.STATE_DISCONNECTED) getSystemService(NotificationManager::class.java).cancel(NOTIF_ID)
                else showNotification(c)
            }
        })
    }

    override fun onCallRemoved(call: Call) {
        app.calls.onCallRemoved(call)
        if (calls.isEmpty()) getSystemService(NotificationManager::class.java).cancel(NOTIF_ID)
    }

    private fun showNotification(call: Call) {
        val ringing = call.st == Call.STATE_RINGING
        val open = PendingIntent.getActivity(
            this, 1, Intent(this, InCallActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val b = Notification.Builder(this, if (ringing) BridgeApp.CH_RINGING else BridgeApp.CH_CALL)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle(if (ringing) "تماس ورودی" else "تماس در جریان")
            .setContentText(app.calls.displayName(call))
            .setCategory(Notification.CATEGORY_CALL)
            .setOngoing(true)
            .setContentIntent(open)
        if (ringing) b.setFullScreenIntent(open, true)
        getSystemService(NotificationManager::class.java).notify(NOTIF_ID, b.build())
    }

    companion object { const val NOTIF_ID = 42 }
}
