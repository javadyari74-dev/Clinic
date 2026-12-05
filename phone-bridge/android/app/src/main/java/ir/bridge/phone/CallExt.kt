package ir.bridge.phone

import android.os.Build
import android.telecom.Call

/** Call state on every supported Android version (Details.getState exists only from Android 12). */
@Suppress("DEPRECATION")
val Call.st: Int get() = if (Build.VERSION.SDK_INT >= 31) details.state else state
