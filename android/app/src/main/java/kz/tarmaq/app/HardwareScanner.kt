package kz.tarmaq.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.SystemClock
import androidx.core.content.ContextCompat

/**
 * Встроенный сканер ТСД в режиме рассылки (Intent). Работает, пока экран открыт:
 * start() в onResume, stop() в onPause. Режим «эмуляция клавиатуры» сюда не попадает —
 * его нажатия получает страница или поле ввода, как от обычной клавиатуры.
 */
class HardwareScanner(
    context: Context,
    private val onScan: (code: String, source: String) -> Unit,
) {
    private val context = context.applicationContext
    private var receiver: BroadcastReceiver? = null
    private var lastCode = ""
    private var lastAt = 0L

    fun start() {
        if (receiver != null) return
        val prefs = Prefs(context)
        val customAction = prefs.customScanAction.trim()
        val customExtra = prefs.customScanExtra.trim()

        val filter = IntentFilter()
        ScanChannels.KNOWN.forEach { filter.addAction(it.action) }
        if (customAction.isNotEmpty()) filter.addAction(customAction)

        val r = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context, intent: Intent) {
                val action = intent.action ?: return
                val channel = ScanChannels.KNOWN.firstOrNull { it.action == action }
                val keys = buildList {
                    if (action == customAction && customExtra.isNotEmpty()) add(customExtra)
                    channel?.let { addAll(it.keys) }
                }
                val code = ScanChannels.extract(extrasOf(intent), keys) ?: return
                // Некоторые прошивки шлют один скан двумя рассылками подряд
                val now = SystemClock.elapsedRealtime()
                if (code == lastCode && now - lastAt < 300) return
                lastCode = code
                lastAt = now
                onScan(code, channel?.label ?: action)
            }
        }
        // Рассылку шлёт служба сканера — другое приложение, поэтому приёмник открыт для чужих рассылок
        ContextCompat.registerReceiver(context, r, filter, ContextCompat.RECEIVER_EXPORTED)
        receiver = r
    }

    fun stop() {
        val r = receiver ?: return
        receiver = null
        try {
            context.unregisterReceiver(r)
        } catch (e: IllegalArgumentException) {
            // уже снят
        }
    }

    @Suppress("DEPRECATION")
    private fun extrasOf(intent: Intent): Map<String, Any?> {
        val extras = intent.extras ?: return emptyMap()
        return try {
            extras.keySet().associateWith { key -> extras.get(key) }
        } catch (e: RuntimeException) {
            // Чужие классы в рассылке (BadParcelableException) — такой скан не разобрать
            emptyMap()
        }
    }
}
