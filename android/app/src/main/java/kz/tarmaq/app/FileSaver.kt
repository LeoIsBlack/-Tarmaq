package kz.tarmaq.app

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.core.content.FileProvider
import java.io.File
import java.io.IOException

/** Сохранение выгрузок (Excel, CSV) из программы в память телефона */
object FileSaver {
    /** [inDownloads] — файл лежит в общей папке «Загрузки», его видно в файловом менеджере */
    data class Saved(val uri: Uri, val name: String, val mime: String, val inDownloads: Boolean)

    private val FORBIDDEN = Regex("[\\\\/:*?\"<>|\\x00-\\x1F]")

    fun safeName(name: String): String {
        val clean = name.replace(FORBIDDEN, ".").trim().trim('.')
        return clean.ifEmpty { "Tarmaq" }.take(120)
    }

    @Throws(IOException::class)
    fun save(context: Context, fileName: String, bytes: ByteArray, mime: String): Saved {
        val name = safeName(fileName)
        if (Build.VERSION.SDK_INT >= 29) {
            val resolver = context.contentResolver
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, name)
                put(MediaStore.Downloads.MIME_TYPE, mime)
                put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Tarmaq")
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: throw IOException("нет доступа к папке «Загрузки»")
            try {
                resolver.openOutputStream(uri)?.use { it.write(bytes) } ?: throw IOException("файл не открылся")
                values.clear()
                values.put(MediaStore.Downloads.IS_PENDING, 0)
                resolver.update(uri, values, null, null)
            } catch (e: IOException) {
                resolver.delete(uri, null, null)
                throw e
            }
            return Saved(uri, name, mime, inDownloads = true)
        }
        // Android 7–9: в общую папку нужно отдельное разрешение, поэтому файл кладём в папку приложения
        // и сразу предлагаем открыть или отправить
        val dir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
            ?: File(context.filesDir, "Download")
        if (!dir.exists() && !dir.mkdirs()) throw IOException("память недоступна")
        val file = uniqueFile(dir, name)
        file.writeBytes(bytes)
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file)
        return Saved(uri, file.name, mime, inDownloads = false)
    }

    private fun uniqueFile(dir: File, name: String): File {
        var file = File(dir, name)
        if (!file.exists()) return file
        val dot = name.lastIndexOf('.')
        val base = if (dot > 0) name.substring(0, dot) else name
        val ext = if (dot > 0) name.substring(dot) else ""
        var i = 2
        while (file.exists()) file = File(dir, "$base ($i)$ext").also { i++ }
        return file
    }
}
