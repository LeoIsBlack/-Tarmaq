package kz.tarmaq.app

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageInfo
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/**
 * Обновление приложения с компьютера Tarmaq: сервер раздаёт /download/tarmaq.apk
 * и /download/version.json. Без Play Маркета — по Wi‑Fi, на любом количестве ТСД.
 */
class Updater(private val activity: Activity) {
    private var pendingInstall: File? = null

    data class Available(val versionCode: Int, val versionName: String, val url: String)

    /** Проверка при запуске: спрашиваем один раз за запуск приложения */
    fun checkQuietly(serverUrl: String) {
        if (checkedThisRun) return
        checkedThisRun = true
        thread(name = "update-check", isDaemon = true) {
            val available = fetchAvailable(serverUrl) ?: return@thread
            if (available.versionCode <= BuildConfig.VERSION_CODE) return@thread
            activity.runOnUiThread { if (alive()) askToUpdate(available) }
        }
    }

    /** Кнопка «Проверить обновление» в настройках */
    fun checkNow(serverUrl: String) {
        Toast.makeText(activity, R.string.update_checking, Toast.LENGTH_SHORT).show()
        thread(name = "update-check", isDaemon = true) {
            val available = fetchAvailable(serverUrl)
            activity.runOnUiThread {
                if (!alive()) return@runOnUiThread
                when {
                    available == null -> Toast.makeText(activity, R.string.update_no_file, Toast.LENGTH_LONG).show()
                    available.versionCode <= BuildConfig.VERSION_CODE ->
                        Toast.makeText(activity, R.string.update_latest, Toast.LENGTH_LONG).show()
                    else -> askToUpdate(available)
                }
            }
        }
    }

    /** Нажали ссылку на APK внутри программы */
    fun downloadAndInstall(url: String) {
        val bar = ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = true
            max = 100
        }
        val label = TextView(activity).apply {
            setText(R.string.update_downloading)
            textSize = 15f
            setTextColor(activity.getColor(R.color.ink))
        }
        val pad = (20 * activity.resources.displayMetrics.density).toInt()
        val box = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad, pad, pad / 2)
            addView(label)
            addView(bar)
        }
        val dialog = AlertDialog.Builder(activity).setView(box).setCancelable(false).show()
        thread(name = "update-download", isDaemon = true) {
            try {
                val file = download(url) { percent ->
                    activity.runOnUiThread {
                        bar.isIndeterminate = false
                        bar.progress = percent
                    }
                }
                activity.runOnUiThread {
                    dialog.dismiss()
                    if (alive()) install(file)
                }
            } catch (e: Exception) {
                activity.runOnUiThread {
                    dialog.dismiss()
                    if (alive()) {
                        val reason = (e as? UpdateException)?.message ?: e.message ?: e.javaClass.simpleName
                        Toast.makeText(activity, activity.getString(R.string.update_failed, reason), Toast.LENGTH_LONG).show()
                    }
                }
            }
        }
    }

    /** После возврата из настроек «Установка неизвестных приложений» */
    fun onResume() {
        val file = pendingInstall ?: return
        if (Build.VERSION.SDK_INT >= 26 && !activity.packageManager.canRequestPackageInstalls()) return
        pendingInstall = null
        install(file)
    }

    private fun askToUpdate(available: Available) {
        AlertDialog.Builder(activity)
            .setTitle(R.string.update_title)
            .setMessage(activity.getString(R.string.update_message, available.versionName, BuildConfig.VERSION_NAME))
            .setPositiveButton(R.string.update_now) { _, _ -> downloadAndInstall(available.url) }
            .setNegativeButton(R.string.update_later, null)
            .show()
    }

    private fun fetchAvailable(serverUrl: String): Available? {
        val body = ServerProbe.get("$serverUrl/download/version.json", 3000, 5000, 16 * 1024) ?: return null
        return try {
            val json = JSONObject(String(body, Charsets.UTF_8))
            val code = json.optInt("versionCode", 0)
            if (code <= 0) null else Available(code, json.optString("versionName"), "$serverUrl/download/tarmaq.apk")
        } catch (e: Exception) {
            null
        }
    }

    private class UpdateException(message: String) : IOException(message)

    private fun download(url: String, onProgress: (Int) -> Unit): File {
        val dir = File(activity.cacheDir, "update").apply { mkdirs() }
        dir.listFiles()?.forEach { it.delete() }
        val file = File(dir, "tarmaq-update.apk")
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 5000
            readTimeout = 20000
            useCaches = false
        }
        try {
            if (conn.responseCode != 200) throw UpdateException("ответ ${conn.responseCode}")
            val total = conn.contentLengthLong
            var done = 0L
            var lastPercent = -1
            conn.inputStream.use { input ->
                file.outputStream().use { out ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        out.write(buf, 0, n)
                        done += n
                        if (total > 0) {
                            val percent = (done * 100 / total).toInt()
                            if (percent != lastPercent) {
                                lastPercent = percent
                                onProgress(percent)
                            }
                        }
                    }
                }
            }
        } finally {
            conn.disconnect()
        }
        // Проверяем, что это наше приложение и оно новее — иначе установщик выдаст непонятную ошибку
        val info: PackageInfo = activity.packageManager.getPackageArchiveInfo(file.path, 0)
            ?: throw UpdateException(activity.getString(R.string.update_bad_file))
        if (info.packageName != activity.packageName) throw UpdateException(activity.getString(R.string.update_bad_file))
        return file
    }

    private fun install(file: File) {
        if (Build.VERSION.SDK_INT >= 26 && !activity.packageManager.canRequestPackageInstalls()) {
            pendingInstall = file
            Toast.makeText(activity, R.string.update_allow, Toast.LENGTH_LONG).show()
            val perApp = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}"))
            // Урезанные прошивки ТСД иногда прячут этот экран — тогда общий раздел безопасности
            if (!start(perApp)) start(Intent(Settings.ACTION_SECURITY_SETTINGS))
            return
        }
        val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.files", file)
        val intent = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        if (!start(intent)) {
            Toast.makeText(activity, activity.getString(R.string.update_failed, "нет установщика"), Toast.LENGTH_LONG).show()
        }
    }

    private fun start(intent: Intent): Boolean = try {
        activity.startActivity(intent)
        true
    } catch (e: RuntimeException) {
        false
    }

    private fun alive() = !activity.isFinishing && !activity.isDestroyed

    companion object {
        @Volatile
        private var checkedThisRun = false
    }
}
