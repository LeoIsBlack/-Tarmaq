package kz.tarmaq.app

import android.content.Context
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * Файлы самой программы (страница, скрипты, шрифты) храним на устройстве.
 *
 * Зачем: в браузере по http офлайн-режим Tarmaq работает, только пока вкладка открыта.
 * Приложение же Android может закрыть в любой момент — и без сети страница бы не открылась.
 * С этим кэшем программа запускается и без связи: каталог берётся из памяти устройства,
 * накладные копятся и уходят на компьютер, когда сеть вернётся.
 *
 * Правила: данные (/api), фото и файлы скачивания не трогаем — только оболочку программы.
 * Страница — сначала сеть, без сети — копия. Файлы /assets/ с хэшем в имени не меняются — сразу копия.
 */
class ShellCache(context: Context) {
    private val dir = File(context.filesDir, "shell")

    /** Источник программы, например «http://192.168.1.10:3000». null — ничего не перехватываем */
    @Volatile
    var origin: String? = null

    /** Страницу не открыть: ни сети, ни сохранённой копии. Вызывается в фоновом потоке */
    @Volatile
    var onPageUnavailable: ((String) -> Unit)? = null

    fun intercept(request: WebResourceRequest): WebResourceResponse? {
        val origin = origin ?: return null
        if (!request.method.equals("GET", ignoreCase = true)) return null
        val url = request.url ?: return null
        val full = url.toString()
        if (ServerAddress.originOf(full) != origin) return null
        val path = url.path.orEmpty().ifEmpty { "/" }
        if (path == "/api" || path.startsWith("/api/") || path.startsWith("/photos/") || path.startsWith("/download/")) return null
        if (request.requestHeaders.keys.any { it.equals("Range", ignoreCase = true) }) return null

        return when {
            // Любой адрес страницы (/, /pass/…) отдаёт сервер одной и той же index.html
            request.isForMainFrame -> networkFirst(full, PAGE_KEY, page = true)
            path.startsWith("/assets/") -> cacheFirst(full, keyFor(path, url.query))
            else -> networkFirst(full, keyFor(path, url.query), page = false)
        }
    }

    /** Сменили компьютер — копия чужой программы не нужна */
    fun clear() {
        dir.listFiles()?.forEach { it.delete() }
    }

    /** Удаляем файлы, которыми не пользовались полтора месяца: после обновлений их имена другие */
    fun prune() {
        val limit = System.currentTimeMillis() - 45L * 24 * 3600 * 1000
        dir.listFiles()?.forEach { f ->
            if (!f.name.startsWith(PAGE_KEY_HASH) && f.lastModified() < limit) f.delete()
        }
    }

    private fun networkFirst(url: String, key: String, page: Boolean): WebResourceResponse? {
        val fetched = fetch(url, if (page) 3000 else 5000, if (page) 8000 else 15000)
        if (fetched != null) {
            if (fetched.status == 200) store(key, fetched)
            return fetched.toResponse(immutable = false)
        }
        load(key)?.let { return it.toResponse(immutable = false) }
        if (page) {
            onPageUnavailable?.invoke(url)
            // Пустая страница цвета фона вместо ошибки браузера: поверх неё приложение покажет свой экран
            return Fetched(503, "Offline", "text/html", "utf-8", OFFLINE_HTML.toByteArray())
                .toResponse(immutable = false)
        }
        return null
    }

    private fun cacheFirst(url: String, key: String): WebResourceResponse? {
        load(key)?.let {
            touch(key)
            return it.toResponse(immutable = true)
        }
        val fetched = fetch(url, 5000, 30000) ?: return null
        if (fetched.status == 200) store(key, fetched)
        return fetched.toResponse(immutable = fetched.status == 200)
    }

    private class Fetched(
        val status: Int,
        val reason: String,
        val mime: String,
        val charset: String?,
        val body: ByteArray,
    ) {
        fun toResponse(immutable: Boolean): WebResourceResponse? {
            // Перенаправления WebResourceResponse не умеет — пусть браузер загрузит сам
            if (status in 300..399 || status !in 100..599) return null
            val headers = mapOf("Cache-Control" to if (immutable) "max-age=31536000, immutable" else "no-cache")
            return WebResourceResponse(mime, charset, status, reason.ifBlank { "OK" }, headers, ByteArrayInputStream(body))
        }
    }

    private fun fetch(url: String, connectTimeout: Int, readTimeout: Int): Fetched? {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(url).openConnection() as HttpURLConnection).apply {
                this.connectTimeout = connectTimeout
                this.readTimeout = readTimeout
                instanceFollowRedirects = true
                useCaches = false
            }
            val status = conn.responseCode
            val stream = if (status >= 400) conn.errorStream else conn.inputStream
            val body = stream?.use { it.readBytes() } ?: ByteArray(0)
            val (mime, charset) = splitContentType(conn.contentType, url)
            Fetched(status, conn.responseMessage.orEmpty(), mime, charset, body)
        } catch (e: IOException) {
            null
        } catch (e: RuntimeException) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    private fun store(key: String, f: Fetched) {
        try {
            dir.mkdirs()
            val hash = hash(key)
            val tmp = File(dir, "$hash.${System.nanoTime()}.tmp")
            tmp.writeBytes(f.body)
            if (!tmp.renameTo(File(dir, "$hash.bin"))) {
                File(dir, "$hash.bin").delete()
                tmp.renameTo(File(dir, "$hash.bin"))
            }
            File(dir, "$hash.meta").writeText("${f.mime}\n${f.charset.orEmpty()}")
        } catch (e: IOException) {
            // Нет места — работаем без копии
        }
    }

    private fun load(key: String): Fetched? {
        val hash = hash(key)
        val body = File(dir, "$hash.bin")
        val meta = File(dir, "$hash.meta")
        if (!body.isFile || !meta.isFile) return null
        return try {
            val lines = meta.readText().split('\n')
            Fetched(200, "OK", lines.getOrNull(0).orEmpty().ifEmpty { "application/octet-stream" }, lines.getOrNull(1)?.ifEmpty { null }, body.readBytes())
        } catch (e: IOException) {
            null
        }
    }

    private fun touch(key: String) {
        val hash = hash(key)
        val now = System.currentTimeMillis()
        File(dir, "$hash.bin").setLastModified(now)
        File(dir, "$hash.meta").setLastModified(now)
    }

    private fun keyFor(path: String, query: String?) = if (query.isNullOrEmpty()) path else "$path?$query"

    companion object {
        private const val PAGE_KEY = "__page__"
        private val PAGE_KEY_HASH = hash(PAGE_KEY)

        private const val OFFLINE_HTML =
            "<!doctype html><html><head><meta name=\"viewport\" content=\"width=device-width\"></head>" +
                "<body style=\"background:#EEF0F3\"></body></html>"

        private fun hash(key: String): String =
            MessageDigest.getInstance("SHA-1").digest(key.toByteArray()).joinToString("") { "%02x".format(it) }

        private val TEXT_TYPES = listOf("text/", "application/javascript", "application/json", "image/svg+xml", "application/manifest+json")

        private fun splitContentType(contentType: String?, url: String): Pair<String, String?> {
            if (contentType.isNullOrBlank()) return guessMime(url) to null
            val parts = contentType.split(';').map { it.trim() }
            val mime = parts.first().lowercase().ifEmpty { guessMime(url) }
            val charset = parts.drop(1).firstOrNull { it.startsWith("charset=", ignoreCase = true) }
                ?.substringAfter('=')?.trim('"', ' ')
                ?: if (TEXT_TYPES.any { mime.startsWith(it) }) "utf-8" else null
            return mime to charset
        }

        private fun guessMime(url: String): String {
            val path = url.substringBefore('?').lowercase()
            return when {
                path.endsWith(".js") || path.endsWith(".mjs") -> "application/javascript"
                path.endsWith(".css") -> "text/css"
                path.endsWith(".svg") -> "image/svg+xml"
                path.endsWith(".png") -> "image/png"
                path.endsWith(".jpg") || path.endsWith(".jpeg") -> "image/jpeg"
                path.endsWith(".woff2") -> "font/woff2"
                path.endsWith(".json") || path.endsWith(".webmanifest") -> "application/json"
                else -> "text/html"
            }
        }
    }
}
