package ir.bridge.phone

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.provider.Telephony
import android.telephony.SmsManager
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject

class SmsHelper(private val app: BridgeApp) {

    fun send(to: String, body: String, clientId: String) {
        val sms = app.getSystemService(SmsManager::class.java)
        val parts = sms.divideMessage(body)
        val action = "ir.bridge.phone.SMS_SENT.${System.nanoTime()}"
        var remaining = parts.size
        var failed = false
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) {
                if (resultCode != android.app.Activity.RESULT_OK) failed = true
                if (--remaining == 0) {
                    app.unregisterReceiver(this)
                    app.hub.broadcast(JSONObject().put("t", "sms_status").put("id", clientId).put("ok", !failed))
                }
            }
        }
        app.registerReceiver(receiver, IntentFilter(action), Context.RECEIVER_NOT_EXPORTED)
        val sent = ArrayList(parts.indices.map {
            PendingIntent.getBroadcast(app, it, Intent(action).setPackage(app.packageName), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_ONE_SHOT)
        })
        sms.sendMultipartTextMessage(to, null, parts, sent, null)
        app.hub.broadcast(
            JSONObject().put("t", "sms").put("msg", JSONObject()
                .put("addr", to).put("body", body).put("date", System.currentTimeMillis()).put("out", true)
                .put("name", app.calls.lookupName(to) ?: ""))
        )
    }

    /** Recent inbox + sent messages, newest first. */
    fun recent(limit: Int): JSONObject {
        val arr = JSONArray()
        try {
            app.contentResolver.query(
                Telephony.Sms.CONTENT_URI,
                arrayOf(Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE, Telephony.Sms.TYPE),
                "${Telephony.Sms.TYPE} IN (1,2)", null, "${Telephony.Sms.DATE} DESC"
            )?.use { c ->
                val max = limit.coerceIn(1, 1000)
                while (arr.length() < max && c.moveToNext()) {
                    val addr = c.getString(0) ?: ""
                    arr.put(JSONObject().put("addr", addr).put("body", c.getString(1) ?: "")
                        .put("date", c.getLong(2)).put("out", c.getInt(3) == 2)
                        .put("name", app.calls.lookupName(addr) ?: ""))
                }
            }
        } catch (e: Exception) { Log.w("Sms", "read failed", e) }
        return JSONObject().put("t", "sms_list").put("items", arr)
    }
}

class SmsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as BridgeApp
        val msgs = Telephony.Sms.Intents.getMessagesFromIntent(intent) ?: return
        // Multipart messages arrive as several PDUs from the same sender.
        msgs.groupBy { it.displayOriginatingAddress ?: "" }.forEach { (addr, parts) ->
            val body = parts.joinToString("") { it.displayMessageBody ?: "" }
            val name = app.calls.lookupName(addr) ?: ""
            app.hub.broadcast(JSONObject().put("t", "sms").put("msg", JSONObject()
                .put("addr", addr).put("body", body).put("date", System.currentTimeMillis()).put("out", false).put("name", name)))
            app.push.sendToAll(JSONObject().put("type", "sms")
                .put("title", "پیامک از ${name.ifEmpty { addr }}").put("body", body).put("tag", "sms-$addr"), true)
        }
    }
}
