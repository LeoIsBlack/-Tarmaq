package kz.tarmaq.app

import android.content.Context
import android.content.SharedPreferences

/** Настройки приложения на этом устройстве */
class Prefs(context: Context) {
    private val sp: SharedPreferences =
        context.applicationContext.getSharedPreferences("tarmaq", Context.MODE_PRIVATE)

    /** «http://192.168.1.10:3000» — программа на компьютере */
    var serverUrl: String?
        get() = sp.getString("server_url", null)
        set(value) = sp.edit().putString("server_url", value).apply()

    /** Название компании с сервера — для подписи в настройках */
    var serverName: String
        get() = sp.getString("server_name", "").orEmpty()
        set(value) = sp.edit().putString("server_name", value).apply()

    /** На ТСД по умолчанию экран не гаснет: между сканами его не нужно будить */
    var keepScreenOn: Boolean
        get() = sp.getBoolean("keep_screen_on", Device.isTsd)
        set(value) = sp.edit().putBoolean("keep_screen_on", value).apply()

    var customScanAction: String
        get() = sp.getString("scan_action", "").orEmpty()
        set(value) = sp.edit().putString("scan_action", value).apply()

    var customScanExtra: String
        get() = sp.getString("scan_extra", "").orEmpty()
        set(value) = sp.edit().putString("scan_extra", value).apply()

    var webDebug: Boolean
        get() = sp.getBoolean("web_debug", false)
        set(value) = sp.edit().putBoolean("web_debug", value).apply()

    /** Версия встроенного браузера, про которую уже предупредили и попросили открыть всё равно */
    var acceptedOldWebView: String
        get() = sp.getString("accepted_old_webview", "").orEmpty()
        set(value) = sp.edit().putString("accepted_old_webview", value).apply()
}
