package ir.bridge.phone

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.telecom.Call
import android.telecom.TelecomManager
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView

/** Tiny view helpers so the screens need no XML layouts. */
object Ui {
    fun column(ctx: Context) = LinearLayout(ctx).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(ctx, 20), dp(ctx, 28), dp(ctx, 20), dp(ctx, 20))
        layoutDirection = View.LAYOUT_DIRECTION_RTL
    }

    fun text(ctx: Context, s: String = "", size: Float = 16f, bold: Boolean = false, color: Int = Color.BLACK) = TextView(ctx).apply {
        text = s; textSize = size; setTextColor(color); setTextIsSelectable(true)
        if (bold) typeface = Typeface.DEFAULT_BOLD
        setPadding(0, dp(ctx, 4), 0, dp(ctx, 4))
    }

    fun button(ctx: Context, s: String, color: Int? = null, onClick: () -> Unit) = Button(ctx).apply {
        text = s; isAllCaps = false; textSize = 16f
        color?.let { setBackgroundColor(it); setTextColor(Color.WHITE) }
        setOnClickListener { onClick() }
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            .apply { topMargin = dp(ctx, 8) }
    }

    fun dp(ctx: Context, v: Int) = (v * ctx.resources.displayMetrics.density).toInt()

    const val GREEN = 0xFF2E7D32.toInt()
    const val RED = 0xFFC62828.toInt()
    const val BLUE = 0xFF1565C0.toInt()
}

/** Local in-call screen on the Android phone. */
class InCallActivity : Activity() {
    private val app get() = application as BridgeApp
    private lateinit var who: TextView
    private lateinit var state: TextView
    private lateinit var answer: Button
    private lateinit var toIphone: Button
    private lateinit var takeBack: Button
    private lateinit var speaker: Button
    private var speakerOn = false
    private val listener = { render() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val col = Ui.column(this).apply { gravity = Gravity.CENTER_HORIZONTAL }
        who = Ui.text(this, size = 28f, bold = true).apply { gravity = Gravity.CENTER }
        state = Ui.text(this, size = 18f, color = Color.DKGRAY).apply { gravity = Gravity.CENTER }
        col.addView(who); col.addView(state)
        answer = Ui.button(this, "پاسخ", Ui.GREEN) { app.calls.answer(remote = false) }
        toIphone = Ui.button(this, "انتقال تماس به آیفون", Ui.BLUE) { app.calls.takeOver() }
        takeBack = Ui.button(this, "برگرداندن تماس به همین گوشی") { app.calls.takeBackLocally() }
        speaker = Ui.button(this, "بلندگو") { speakerOn = !speakerOn; app.calls.toggleSpeaker(speakerOn); render() }
        col.addView(answer); col.addView(toIphone); col.addView(takeBack); col.addView(speaker)
        col.addView(Ui.button(this, "قطع / رد", Ui.RED) { app.calls.reject() })
        setContentView(col)
    }

    override fun onResume() { super.onResume(); app.calls.addListener(listener); render() }
    override fun onPause() { app.calls.removeListener(listener); super.onPause() }

    private fun render() {
        val c = app.calls.call
        if (c == null || c.st == Call.STATE_DISCONNECTED) { finish(); return }
        who.text = app.calls.displayName(c)
        val st = c.st
        state.text = when (st) {
            Call.STATE_RINGING -> "در حال زنگ خوردن…"
            Call.STATE_DIALING, Call.STATE_CONNECTING -> "در حال شماره‌گیری…"
            Call.STATE_ACTIVE -> if (app.calls.remote) "در حال مکالمه روی آیفون" else "در حال مکالمه"
            Call.STATE_HOLDING -> "در انتظار"
            else -> ""
        }
        answer.visibility = if (st == Call.STATE_RINGING) View.VISIBLE else View.GONE
        toIphone.visibility = if (!app.calls.remote && app.hub.connectedCount > 0) View.VISIBLE else View.GONE
        takeBack.visibility = if (app.calls.remote && st == Call.STATE_ACTIVE) View.VISIBLE else View.GONE
        speaker.text = if (speakerOn) "بلندگو: روشن" else "بلندگو: خاموش"
    }
}

/** Minimal dial pad; Android requires one from any default phone app. */
class DialerActivity : Activity() {
    @SuppressLint("MissingPermission")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val col = Ui.column(this)
        val input = EditText(this).apply {
            inputType = InputType.TYPE_CLASS_PHONE; textSize = 26f; hint = "شماره"
            setText(intent?.data?.schemeSpecificPart ?: "")
        }
        col.addView(Ui.text(this, "شماره‌گیر", 22f, bold = true))
        col.addView(input)
        col.addView(Ui.button(this, "تماس", Ui.GREEN) {
            val n = input.text.toString().trim()
            if (n.isNotEmpty()) {
                getSystemService(TelecomManager::class.java).placeCall(Uri.fromParts("tel", n, null), Bundle())
                finish()
            }
        })
        setContentView(col)
    }
}
