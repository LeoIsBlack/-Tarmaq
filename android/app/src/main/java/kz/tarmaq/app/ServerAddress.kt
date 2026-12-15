package kz.tarmaq.app

import java.net.URI
import java.net.URISyntaxException

/**
 * Адрес программы Tarmaq на компьютере. Чистый Kotlin без Android — проверяется тестами.
 */
object ServerAddress {
    /** Порт, на котором запускается сервер Tarmaq (server/index.js) */
    const val DEFAULT_PORT = 3000

    private val SCHEME = Regex("^[a-zA-Z][a-zA-Z0-9+.-]*://")

    /**
     * Что ввели руками, отсканировали с QR или взяли из ссылки на чек → «http://192.168.1.10:3000».
     * IP без порта получает порт Tarmaq (3000), домен без порта — обычный порт протокола.
     * Возвращает null для всего, что не похоже на адрес: QR накладной «TARMAQ:…», штрихкоды, мусор.
     */
    fun normalize(input: String?): String? {
        var s = input?.trim() ?: return null
        if (s.isEmpty() || s.length > 200) return null
        // На ТСД с цифровой клавиатурой вместо точки часто выходит запятая
        s = s.replace(' ', ' ').replace(" ", "").replace(',', '.')
        if (!SCHEME.containsMatchIn(s)) s = "http://$s"
        val uri = try {
            URI(s)
        } catch (e: URISyntaxException) {
            return null
        }
        val scheme = uri.scheme?.lowercase() ?: return null
        if (scheme != "http" && scheme != "https") return null
        val rawHost = uri.host?.lowercase()?.trimEnd('.') ?: return null
        val host = canonicalIpv4(rawHost) ?: if (isHostname(rawHost)) rawHost else return null
        val explicitPort = uri.port
        val port = when {
            explicitPort in 1..65535 -> explicitPort
            explicitPort != -1 -> return null
            scheme == "https" -> 443
            isLocalHost(host) -> DEFAULT_PORT
            else -> 80
        }
        return build(scheme, host, port)
    }

    /**
     * Источник (origin) любой ссылки: «http://192.168.1.10:3000/pass/x» → «http://192.168.1.10:3000».
     * Порт по умолчанию не пишется, как в браузере. null — не http(s).
     */
    fun originOf(url: String?): String? {
        if (url.isNullOrBlank()) return null
        val uri = try {
            URI(url.trim())
        } catch (e: URISyntaxException) {
            return null
        }
        val scheme = uri.scheme?.lowercase() ?: return null
        if (scheme != "http" && scheme != "https") return null
        val rawHost = uri.host?.lowercase()?.trimEnd('.') ?: return null
        val host = canonicalIpv4(rawHost) ?: rawHost
        val port = when {
            uri.port in 1..65535 -> uri.port
            scheme == "https" -> 443
            else -> 80
        }
        return build(scheme, host, port)
    }

    /** Для подписи: «192.168.1.10:3000» без http:// */
    fun display(url: String?): String = url.orEmpty().removePrefix("http://").removeSuffix("/")

    /** IPv4 без ведущих нулей: «192.168.001.010» → «192.168.1.10» (иначе браузер прочтёт 010 как восьмеричное) */
    fun canonicalIpv4(host: String): String? {
        val parts = host.split('.')
        if (parts.size != 4) return null
        val nums = parts.map { p ->
            if (p.isEmpty() || p.length > 3 || !p.all { it in '0'..'9' }) return null
            p.toInt().takeIf { it <= 255 } ?: return null
        }
        return nums.joinToString(".")
    }

    private fun isHostname(host: String): Boolean {
        if (host.length > 253 || host.all { it.isDigit() || it == '.' }) return false
        return host.split('.').all { label ->
            label.isNotEmpty() && label.length <= 63 &&
                label.all { it.isLetterOrDigit() || it == '-' } &&
                !label.startsWith('-') && !label.endsWith('-')
        }
    }

    /** Компьютер в локальной сети: там Tarmaq слушает свой порт 3000 */
    private fun isLocalHost(host: String): Boolean =
        canonicalIpv4(host) != null || host == "localhost" || host.endsWith(".local") || !host.contains('.')

    private fun build(scheme: String, host: String, port: Int): String {
        val defaultPort = if (scheme == "https") 443 else 80
        return if (port == defaultPort) "$scheme://$host" else "$scheme://$host:$port"
    }
}
