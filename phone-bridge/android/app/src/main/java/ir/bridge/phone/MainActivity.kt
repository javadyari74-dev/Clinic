package ir.bridge.phone

import android.Manifest
import android.app.Activity
import android.app.role.RoleManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.text.InputType
import android.view.View
import android.widget.ArrayAdapter
import android.widget.CheckBox
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter

class MainActivity : Activity() {
    private val app get() = application as BridgeApp
    private lateinit var statusText: TextView
    private lateinit var checklist: TextView
    private lateinit var qr: ImageView
    private lateinit var linkText: TextView
    private lateinit var caText: TextView
    private val listener = { render() }

    private val perms = arrayOf(
        Manifest.permission.READ_PHONE_STATE, Manifest.permission.CALL_PHONE, Manifest.permission.ANSWER_PHONE_CALLS,
        Manifest.permission.READ_CONTACTS, Manifest.permission.RECEIVE_SMS, Manifest.permission.READ_SMS,
        Manifest.permission.SEND_SMS, Manifest.permission.RECORD_AUDIO,
    ) + (if (android.os.Build.VERSION.SDK_INT >= 33) arrayOf(Manifest.permission.POST_NOTIFICATIONS) else emptyArray())

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val col = Ui.column(this)
        col.addView(Ui.text(this, "پل تلفن", 26f, bold = true))
        col.addView(Ui.text(this, "تماس و پیامک سیم‌کارت این گوشی را روی آیفون خودتان می‌آورد. همه‌چیز فقط بین دو گوشی شماست.", 14f, color = Color.DKGRAY))

        col.addView(section("۱. راه‌اندازی"))
        checklist = Ui.text(this, size = 15f)
        col.addView(checklist)
        col.addView(Ui.button(this, "⚡ راه‌اندازی خودکار (همهٔ مراحل پشت سر هم)", Ui.GREEN) { startWizard() })
        col.addView(Ui.text(this, "یا مرحله به مرحله:", 13f, color = Color.GRAY))
        col.addView(Ui.button(this, "دادن دسترسی‌ها") { requestPermissions(perms, 1) })
        col.addView(Ui.button(this, "برنامهٔ تلفن پیش‌فرض شود") {
            val rm = getSystemService(RoleManager::class.java)
            startActivityForResult(rm.createRequestRoleIntent(RoleManager.ROLE_DIALER), 2)
        })
        col.addView(Ui.button(this, "روشن کردن سرویس دسترسی‌پذیری (برای صدای تماس)") {
            openAccessibility()
        })
        col.addView(Ui.button(this, "اگر چیزی خاکستری/رد شد: اطلاعات برنامه (⋮ ← Allow restricted settings)") {
            startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
        })
        col.addView(Ui.button(this, "معاف از بهینه‌سازی باتری") {
            startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
        })
        col.addView(Ui.button(this, "روشن کردن سرویس") { BridgeService.start(this, refresh = true) })

        col.addView(section("۲. وضعیت"))
        statusText = Ui.text(this, size = 14f)
        col.addView(statusText)
        col.addView(Ui.button(this, "بررسی دوبارهٔ شبکه") { BridgeService.start(this, refresh = true) })

        col.addView(section("۳. وصل کردن آیفون"))
        caText = Ui.text(this, size = 14f)
        col.addView(caText)
        qr = ImageView(this).apply { adjustViewBounds = true }
        col.addView(qr, LinearLayout.LayoutParams(Ui.dp(this, 260), Ui.dp(this, 260)))
        linkText = Ui.text(this, size = 12f, color = Color.DKGRAY)
        col.addView(linkText)
        col.addView(Ui.button(this, "کپی لینک اتصال") {
            getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("link", pairingLink()))
            Toast.makeText(this, "کپی شد", Toast.LENGTH_SHORT).show()
        })
        col.addView(Ui.button(this, "ساخت کلید جدید (آیفون‌های قبلی قطع می‌شوند)") {
            app.prefs.rotateSecret(); restartService(); render()
        })

        col.addView(section("۴. تنظیمات"))
        addSettings(col)

        setContentView(ScrollView(this).apply { addView(col) })

        // Nothing to press once set up: the service starts by itself.
        if (perms.all { checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }) BridgeService.start(this)
    }

    // ---------- one-tap setup: opens each system screen in turn ----------
    private var wizard = false
    private var awaiting = false
    private val tried = mutableSetOf<String>()

    private fun startWizard() {
        wizard = true; tried.clear()
        nextStep()
    }

    private fun nextStep() {
        if (!wizard) return
        val granted = perms.all { checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }
        val dialer = getSystemService(RoleManager::class.java).isRoleHeld(RoleManager.ROLE_DIALER)
        val battery = getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)
        fun step(name: String, done: Boolean, action: () -> Unit): Boolean {
            if (done || name in tried) return false
            tried += name; awaiting = true
            try { action() } catch (e: Exception) { awaiting = false; return false }
            return true
        }
        if (step("perms", granted) { requestPermissions(perms, 1) }) return
        if (step("dialer", dialer) {
                startActivityForResult(getSystemService(RoleManager::class.java).createRequestRoleIntent(RoleManager.ROLE_DIALER), 2)
            }) return
        if (step("battery", battery) {
                startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
            }) return
        if (step("a11y", AudioAccessService.running) { openAccessibility() }) return

        wizard = false
        BridgeService.start(this, refresh = true)
        val missing = buildList {
            if (!perms.all { checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }) add("دسترسی‌ها")
            if (!getSystemService(RoleManager::class.java).isRoleHeld(RoleManager.ROLE_DIALER)) add("برنامهٔ تلفن پیش‌فرض")
            if (!AudioAccessService.running) add("سرویس دسترسی‌پذیری")
        }
        if (missing.isEmpty()) {
            Toast.makeText(this, "✅ همه‌چیز آماده است", Toast.LENGTH_LONG).show()
        } else {
            android.app.AlertDialog.Builder(this)
                .setTitle("چند مرحله انجام نشد")
                .setMessage(
                    "انجام نشد: ${missing.joinToString("، ")}\n\n" +
                    "اگر گوشی سامسونگ است: تنظیمات ← امنیت و حریم خصوصی ← «مسدودکنندهٔ خودکار» را خاموش کنید.\n" +
                    "سپس در اطلاعات برنامه، منوی ⋮ ← «اجازه دادن به تنظیمات محدودشده» را بزنید و دوباره «راه‌اندازی خودکار» را بزنید."
                )
                .setPositiveButton("اطلاعات برنامه") { _, _ ->
                    startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
                }
                .setNegativeButton("بستن", null)
                .show()
        }
    }

    /** Opens our own switch in Accessibility settings directly where the phone supports it. */
    private fun openAccessibility() {
        Toast.makeText(this, "«پل تلفن — میکروفون حین تماس» را روشن کنید و تأیید را بزنید، سپس برگردید.", Toast.LENGTH_LONG).show()
        val component = android.content.ComponentName(this, AudioAccessService::class.java).flattenToString()
        try {
            startActivity(Intent("android.settings.ACCESSIBILITY_DETAILS_SETTINGS").putExtra(Intent.EXTRA_COMPONENT_NAME, component))
        } catch (e: Exception) {
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        }
    }

    private fun section(t: String) = Ui.text(this, t, 19f, bold = true, color = Ui.BLUE).apply { setPadding(0, Ui.dp(context, 22), 0, Ui.dp(context, 4)) }

    private fun addSettings(col: LinearLayout) {
        val p = app.prefs
        val local = CheckBox(this).apply {
            text = "فقط ارتباط مستقیم دو گوشی (هات‌اسپات، بدون اینترنت) — پیشنهادی"
            isChecked = p.localOnly
        }
        col.addView(local)
        col.addView(Ui.text(this, "تنظیمات زیر فقط وقتی تیک بالا برداشته شود (اتصال از راه دور از طریق اینترنت) استفاده می‌شوند:", 13f, color = Color.GRAY))
        col.addView(Ui.text(this, "آدرس ثابت (DDNS)، مثلاً myhome.duckdns.org — برای اتصال از بیرون خانه توصیه می‌شود:", 14f))
        val host = EditText(this).apply { setText(p.ddnsHost); inputType = InputType.TYPE_TEXT_VARIATION_URI; hint = "myhome.duckdns.org" }
        col.addView(host)
        col.addView(Ui.text(this, "لینک به‌روزرسانی DDNS ({ip} با آی‌پی جدید جایگزین می‌شود):", 14f))
        val url = EditText(this).apply { setText(p.ddnsUpdateUrl); inputType = InputType.TYPE_TEXT_VARIATION_URI; textSize = 12f; hint = "https://www.duckdns.org/update?domains=myhome&token=…&ip={ip}" }
        col.addView(url)
        col.addView(Ui.text(this, "پورت بیرونی روی مودم:", 14f))
        val port = EditText(this).apply { setText(p.externalPort.toString()); inputType = InputType.TYPE_CLASS_NUMBER }
        col.addView(port)
        val upnp = CheckBox(this).apply { text = "باز کردن خودکار پورت روی مودم (UPnP)"; isChecked = p.upnpEnabled }
        col.addView(upnp)

        col.addView(Ui.text(this, "منبع صدای میکروفون حین تماس (اگر طرف مقابل شنیده نشد عوض کنید):", 14f))
        val sources = listOf(
            6 to "VOICE_RECOGNITION (پیش‌فرض)", 1 to "MIC", 7 to "VOICE_COMMUNICATION", 5 to "CAMCORDER", 9 to "UNPROCESSED",
            4 to "VOICE_CALL (صدای مستقیم تماس، روی برخی گوشی‌ها)", 3 to "VOICE_DOWNLINK (فقط صدای مخاطب، روی برخی گوشی‌ها)",
        )
        val spinner = Spinner(this).apply {
            adapter = ArrayAdapter(context, android.R.layout.simple_spinner_dropdown_item, sources.map { it.second })
            setSelection(sources.indexOfFirst { it.first == p.audioSource }.coerceAtLeast(0))
        }
        col.addView(spinner)
        val duckLabel = Ui.text(this, "", 14f)
        col.addView(duckLabel)
        val duck = SeekBar(this).apply {
            max = 100; progress = p.duckPercent
            duckLabel.text = "کم کردن میکروفون اندروید وقتی شما صحبت می‌کنید (ضد اکو): $progress٪"
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(s: SeekBar, v: Int, f: Boolean) { duckLabel.text = "کم کردن میکروفون اندروید وقتی شما صحبت می‌کنید (ضد اکو): $v٪" }
                override fun onStartTrackingTouch(s: SeekBar) {}
                override fun onStopTrackingTouch(s: SeekBar) {}
            })
        }
        col.addView(duck)

        col.addView(Ui.button(this, "ذخیره و راه‌اندازی دوباره", Ui.BLUE) {
            p.ddnsHost = host.text.toString()
            p.ddnsUpdateUrl = url.text.toString()
            p.externalPort = port.text.toString().toIntOrNull()?.coerceIn(1024, 65535) ?: 8443
            p.upnpEnabled = upnp.isChecked
            p.localOnly = local.isChecked
            p.audioSource = sources[spinner.selectedItemPosition].first
            p.duckPercent = duck.progress
            restartService()
            Toast.makeText(this, "ذخیره شد", Toast.LENGTH_SHORT).show()
        })
    }

    private fun restartService() {
        stopService(Intent(this, BridgeService::class.java))
        window.decorView.postDelayed({ BridgeService.start(this, refresh = true) }, 800)
    }

    override fun onResume() {
        super.onResume()
        app.status.addListener(listener)
        render()
        // Returning from a system screen opened by the setup wizard: continue with the next step.
        if (wizard && awaiting) { awaiting = false; window.decorView.postDelayed({ nextStep() }, 500) }
    }

    override fun onPause() { app.status.removeListener(listener); super.onPause() }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) = render()

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) = render()

    /** The address the iPhone should use. Offline: the fixed mDNS name. Online: DDNS name > public IP > LAN IP. */
    private fun baseUrl(): String {
        val st = app.status; val p = app.prefs
        return when {
            p.localOnly -> "https://${Mdns.FQDN}:${p.httpsPort}/"
            p.ddnsHost.isNotBlank() -> "https://${p.ddnsHost}:${p.externalPort}/"
            st.portMapped && st.externalIp != null && !Net.isPrivate(st.externalIp!!) -> "https://${st.externalIp}:${p.externalPort}/"
            else -> "https://${st.lanIps.firstOrNull() ?: Net.localIpv4().firstOrNull() ?: "?"}:${p.httpsPort}/"
        }
    }

    // A query parameter (not #fragment) so iOS keeps it when the page is added to the home screen.
    private fun pairingLink() = baseUrl() + "?k=" + app.prefs.secret

    private fun render() {
        val st = app.status; val p = app.prefs
        val granted = perms.all { checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }
        val dialer = getSystemService(RoleManager::class.java).isRoleHeld(RoleManager.ROLE_DIALER)
        val battery = getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)
        fun mark(b: Boolean) = if (b) "✅" else "⬜"
        checklist.text = """
            ${mark(granted)} دسترسی‌ها
            ${mark(dialer)} برنامهٔ تلفن پیش‌فرض
            ${mark(AudioAccessService.running)} سرویس دسترسی‌پذیری (صدای تماس)
            ${mark(battery)} معافیت باتری
            ${mark(st.serverRunning)} سرویس روشن
        """.trimIndent()

        val ext = st.externalIp
        val lines = mutableListOf<String>()
        lines += "آی‌پی داخلی: ${st.lanIps.joinToString("، ").ifEmpty { "—" }}"
        st.serverError?.let { lines += "⚠️ خطای سرور: $it" }
        if (p.localOnly) {
            lines += "حالت بدون اینترنت: آیفون باید به هات‌اسپات همین گوشی (یا همان وای‌فای) وصل باشد."
            lines += "نشانی ثابت: ${Mdns.FQDN}"
        } else lines += when (st.routerFound) {
            null -> if (p.upnpEnabled) "مودم: در حال جست‌وجو…" else "UPnP خاموش است (پورت را دستی روی مودم باز کنید)"
            false -> "⚠️ مودم پیدا نشد یا UPnP آن خاموش است. UPnP را در تنظیمات مودم روشن کنید یا پورت ${p.externalPort} را دستی به ${st.lanIps.firstOrNull() ?: "این گوشی"}:${p.httpsPort} فوروارد کنید."
            true -> if (st.portMapped) "✅ پورت ${p.externalPort} روی مودم باز شد" else "⚠️ مودم پیدا شد ولی اجازهٔ باز کردن پورت نداد"
        }
        if (ext != null) {
            lines += if (Net.isPrivate(ext)) "⛔ آی‌پی مودم ($ext) عمومی نیست (CGNAT). اتصال از بیرون خانه ممکن نیست مگر از سرویس‌دهنده «آی‌پی عمومی/استاتیک» بگیرید."
            else "آی‌پی عمومی خانه: $ext"
        }
        st.ddnsResult?.let { lines += "DDNS: $it" }
        lines += "آیفون‌های متصل: ${app.hub.connectedCount}"
        statusText.text = lines.joinToString("\n")

        val lan = st.lanIps.firstOrNull { Net.isPrivate(it) }
        caText.text = if (lan != null)
            "۰) هات‌اسپات این گوشی را روشن کنید و آیفون را به آن وصل کنید.\n" +
            "الف) در Safari آیفون باز کنید:\nhttp://$lan:${p.caPort}/\nو گواهی را طبق توضیح نصب و Trust کنید.\nاثر انگشت: ${app.certs.caFingerprint}\n\n" +
            "ب) سپس این QR را با دوربین آیفون اسکن کنید، در Safari باز کنید و Share ← Add to Home Screen را بزنید:"
        else "هات‌اسپات خاموش است و گوشی به وای‌فای هم وصل نیست. هات‌اسپات را روشن کنید."
        val link = pairingLink()
        linkText.text = if (p.localOnly && lan != null)
            "$link\n\nاگر ${Mdns.FQDN} روی آیفون باز نشد، این لینک جایگزین را بزنید (با عوض شدن آی‌پی هات‌اسپات باید دوباره اسکن شود):\nhttps://$lan:${p.httpsPort}/?k=${p.secret}"
        else link
        qr.setImageBitmap(qrBitmap(link))
        qr.visibility = if (st.serverRunning) View.VISIBLE else View.GONE
    }

    private fun qrBitmap(text: String): Bitmap {
        val m = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 512, 512)
        val bmp = Bitmap.createBitmap(m.width, m.height, Bitmap.Config.RGB_565)
        for (x in 0 until m.width) for (y in 0 until m.height) bmp.setPixel(x, y, if (m[x, y]) Color.BLACK else Color.WHITE)
        return bmp
    }
}
