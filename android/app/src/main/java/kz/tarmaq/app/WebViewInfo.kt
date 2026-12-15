package kz.tarmaq.app

import android.content.Context
import android.webkit.WebSettings
import androidx.webkit.WebViewCompat

/** Версия встроенного браузера (Android System WebView или Chrome на Android 7–9) */
object WebViewInfo {
    /** С этой версии работают стили Tarmaq (color-mix) — то же условие, что в client/index.html */
    const val MIN_MAJOR = 111

    data class Info(val major: Int?, val version: String, val packageName: String?)

    fun read(context: Context): Info {
        val pkg = try {
            WebViewCompat.getCurrentWebViewPackage(context)
        } catch (e: Throwable) {
            null
        }
        val version = pkg?.versionName
            ?: try {
                Regex("Chrome/([\\d.]+)").find(WebSettings.getDefaultUserAgent(context))?.groupValues?.get(1)
            } catch (e: Throwable) {
                null
            }
            ?: ""
        return Info(version.substringBefore('.').toIntOrNull(), version.ifEmpty { "?" }, pkg?.packageName)
    }
}
