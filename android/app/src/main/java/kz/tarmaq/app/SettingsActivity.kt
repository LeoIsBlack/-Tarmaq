package kz.tarmaq.app

import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.KeyEvent
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import kotlin.concurrent.thread

/**
 * Настройки приложения на устройстве. Главное для установщика — «Проверка сканера»:
 * видно, доходит ли код и каким путём (клавиатурой или рассылкой).
 */
class SettingsActivity : Activity() {
    private lateinit var prefs: Prefs
    private lateinit var scanner: HardwareScanner
    private lateinit var updater: Updater

    private lateinit var scanCode: TextView
    private lateinit var scanSource: TextView
    private lateinit var scanDouble: TextView
    private lateinit var actionInput: EditText
    private lateinit var extraInput: EditText

    // Код, набираемый сканером в режиме клавиатуры
    private val typed = StringBuilder()
    private var lastKeyAt = 0L
    private var lastWedge: Pair<String, Long>? = null
    private var lastBroadcast: Pair<String, Long>? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_settings)
        SystemBars.setup(this, findViewById(R.id.settings_root), light = true)
        prefs = Prefs(this)
        updater = Updater(this)
        scanner = HardwareScanner(this) { code, source -> onBroadcastScan(code, source) }

        findViewById<View>(R.id.settings_back).setOnClickListener { finish() }
        findViewById<Button>(R.id.settings_change_server).setOnClickListener {
            startActivity(Intent(this, ConnectActivity::class.java))
        }

        findViewById<Switch>(R.id.settings_screen_on).apply {
            isChecked = prefs.keepScreenOn
            setOnCheckedChangeListener { _, checked -> prefs.keepScreenOn = checked }
        }
        findViewById<Switch>(R.id.settings_debug).apply {
            isChecked = prefs.webDebug
            setOnCheckedChangeListener { _, checked -> prefs.webDebug = checked }
        }

        scanCode = findViewById(R.id.settings_scan_code)
        scanSource = findViewById(R.id.settings_scan_source)
        scanDouble = findViewById(R.id.settings_scan_double)
        actionInput = findViewById(R.id.settings_scan_action)
        extraInput = findViewById(R.id.settings_scan_extra)
        actionInput.setText(prefs.customScanAction)
        extraInput.setText(prefs.customScanExtra)
        findViewById<Button>(R.id.settings_scan_save).setOnClickListener {
            prefs.customScanAction = actionInput.text.toString().trim()
            prefs.customScanExtra = extraInput.text.toString().trim()
            // Новый приёмник — с новым действием
            scanner.stop()
            scanner.start()
            actionInput.clearFocus()
            extraInput.clearFocus()
            Toast.makeText(this, R.string.settings_saved, Toast.LENGTH_SHORT).show()
        }

        findViewById<Button>(R.id.settings_check_update).setOnClickListener {
            prefs.serverUrl?.let { updater.checkNow(it) }
        }

        val web = WebViewInfo.read(this)
        findViewById<TextView>(R.id.settings_about_text).text = listOf(
            getString(R.string.settings_version, "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})"),
            getString(R.string.settings_webview, web.version),
            getString(R.string.settings_device, "${Device.name}, Android ${Build.VERSION.RELEASE}"),
        ).joinToString("\n")
    }

    override fun onResume() {
        super.onResume()
        showServer()
        scanner.start()
        updater.onResume()
    }

    override fun onPause() {
        super.onPause()
        scanner.stop()
    }

    private fun showServer() {
        val url = prefs.serverUrl.orEmpty()
        findViewById<TextView>(R.id.settings_server_name).text = prefs.serverName.ifBlank { getString(R.string.app_name) }
        findViewById<TextView>(R.id.settings_server_url).text = ServerAddress.display(url)
        // Название могло смениться на компьютере
        if (url.isNotEmpty()) {
            thread(name = "settings-probe", isDaemon = true) {
                val info = ServerProbe.probe(url) ?: return@thread
                runOnUiThread {
                    if (isFinishing || isDestroyed || info.company.isBlank()) return@runOnUiThread
                    prefs.serverName = info.company
                    findViewById<TextView>(R.id.settings_server_name).text = info.company
                }
            }
        }
    }

    /** Сканер в режиме клавиатуры: символы приходят очень быстро и заканчиваются Enter */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val focus = currentFocus
        if (focus is EditText) return super.dispatchKeyEvent(event)
        if (event.action == KeyEvent.ACTION_DOWN) {
            val now = SystemClock.elapsedRealtime()
            if (now - lastKeyAt > 120) typed.clear()
            lastKeyAt = now
            if (event.keyCode == KeyEvent.KEYCODE_ENTER || event.keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER) {
                val code = typed.toString().trim()
                typed.clear()
                if (code.length >= 3) {
                    onWedgeScan(code)
                    return true
                }
            } else {
                val ch = event.unicodeChar
                if (ch > 0 && !Character.isISOControl(ch)) typed.appendCodePoint(ch)
            }
        }
        return super.dispatchKeyEvent(event)
    }

    private fun onWedgeScan(code: String) {
        lastWedge = code to SystemClock.elapsedRealtime()
        show(code, getString(R.string.settings_scanner_via_keyboard))
    }

    private fun onBroadcastScan(code: String, source: String) {
        lastBroadcast = code to SystemClock.elapsedRealtime()
        show(code, getString(R.string.settings_scanner_via_broadcast, source))
    }

    private fun show(code: String, source: String) {
        scanCode.text = code
        scanSource.text = source
        scanCode.animate().cancel()
        scanCode.alpha = 0.3f
        scanCode.animate().alpha(1f).setDuration(220).start()
        // Один скан пришёл и клавиатурой, и рассылкой — товар добавится дважды
        val w = lastWedge
        val b = lastBroadcast
        val twice = w != null && b != null && w.first == b.first && kotlin.math.abs(w.second - b.second) < 1500
        scanDouble.visibility = if (twice) View.VISIBLE else View.GONE
    }
}
