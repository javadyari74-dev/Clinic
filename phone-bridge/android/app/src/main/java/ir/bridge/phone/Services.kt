package ir.bridge.phone

import android.accessibilityservice.AccessibilityService
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.view.accessibility.AccessibilityEvent

/**
 * Does nothing with the screen. While it is enabled, Android lets the app keep
 * recording from the microphone during a cellular call (needed to hear the caller).
 */
class AudioAccessService : AccessibilityService() {
    override fun onServiceConnected() { running = true; (application as BridgeApp).status.changed() }
    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}
    override fun onInterrupt() {}
    override fun onDestroy() { running = false; super.onDestroy() }

    companion object { @Volatile var running = false }
}

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        BridgeService.start(context)
    }
}
