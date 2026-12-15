package kz.tarmaq.app

import android.content.Context
import android.net.ConnectivityManager
import android.os.Handler
import android.os.Looper
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.URL
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

/** Программа Tarmaq, найденная по адресу */
data class ServerInfo(
    val url: String,
    val company: String,
    val apkVersionCode: Int?,
    val apkVersionName: String?,
)

object ServerProbe {
    /** Отвечает ли по адресу программа Tarmaq. Вызывать не в главном потоке */
    fun probe(baseUrl: String, connectTimeout: Int = 2500, readTimeout: Int = 4000): ServerInfo? {
        val hello = getJson("$baseUrl/api/public/hello", connectTimeout, readTimeout)
        if (hello != null) {
            if (hello.optString("app") != "tarmaq") return null
            val apk = hello.optJSONObject("apk")
            return ServerInfo(
                baseUrl,
                hello.optString("company"),
                apk?.optInt("versionCode", 0)?.takeIf { it > 0 },
                apk?.optString("versionName")?.takeIf { it.isNotBlank() },
            )
        }
        // Компьютер со старой версией программы: узнаём её по ответу входа сотрудников
        val me = getJson("$baseUrl/api/auth/me", connectTimeout, readTimeout) ?: return null
        if (!me.has("enabled")) return null
        val staff = getJson("$baseUrl/api/auth/staff", connectTimeout, readTimeout)
        return ServerInfo(baseUrl, staff?.optString("company_name").orEmpty(), null, null)
    }

    fun getJson(url: String, connectTimeout: Int, readTimeout: Int): JSONObject? {
        val body = get(url, connectTimeout, readTimeout, 64 * 1024) ?: return null
        return try {
            JSONObject(String(body, Charsets.UTF_8))
        } catch (e: Exception) {
            null
        }
    }

    /** GET с ответом 200 или null. [limit] — сколько байт читать максимум */
    fun get(url: String, connectTimeout: Int, readTimeout: Int, limit: Int): ByteArray? {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(url).openConnection() as HttpURLConnection).apply {
                this.connectTimeout = connectTimeout
                this.readTimeout = readTimeout
                instanceFollowRedirects = false
                useCaches = false
                setRequestProperty("Accept", "application/json")
            }
            if (conn.responseCode != 200) return null
            conn.inputStream.use { readLimited(it, limit) }
        } catch (e: Exception) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    private fun readLimited(input: InputStream, limit: Int): ByteArray? {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(8192)
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            out.write(buf, 0, n)
            if (out.size() > limit) return null
        }
        return out.toByteArray()
    }
}

/**
 * Поиск программы Tarmaq в Wi‑Fi сети: опрашиваем соседние адреса на порту 3000.
 * Сеть /24 (254 адреса) обходится за 3–5 секунд.
 */
class LanDiscovery(context: Context) {
    interface Listener {
        fun onFound(info: ServerInfo)
        fun onProgress(done: Int, total: Int)
        fun onFinished(found: Int, network: String?)
    }

    private val context = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private var pool: ExecutorService? = null

    @Volatile
    private var generation = 0

    /** «192.168.1.» — начало адресов этой сети, или null без сети */
    fun networkPrefix(): String? {
        val cm = context.getSystemService(ConnectivityManager::class.java) ?: return null
        val network = cm.activeNetwork ?: return null
        val props = cm.getLinkProperties(network) ?: return null
        val ip = props.linkAddresses
            .map { it.address }
            .firstOrNull { it is Inet4Address && !it.isLoopbackAddress && !it.isLinkLocalAddress }
            ?.hostAddress ?: return null
        return ip.substringBeforeLast('.') + "."
    }

    private fun ownIpLast(prefix: String): Int? {
        val cm = context.getSystemService(ConnectivityManager::class.java) ?: return null
        val props = cm.activeNetwork?.let { cm.getLinkProperties(it) } ?: return null
        return props.linkAddresses.map { it.address }
            .firstOrNull { it is Inet4Address && it.hostAddress?.startsWith(prefix) == true }
            ?.hostAddress?.substringAfterLast('.')?.toIntOrNull()
    }

    fun start(port: Int, firstCandidates: List<String>, listener: Listener) {
        stop()
        val gen = ++generation
        val prefix = networkPrefix()
        val urls = LinkedHashSet<String>()
        firstCandidates.forEach { urls += it }
        if (prefix != null) {
            val own = ownIpLast(prefix)
            for (i in 1..254) if (i != own) urls += "http://$prefix$i:$port"
        }
        val total = urls.size
        val network = prefix?.let { "${it}x" }
        if (total == 0) {
            main.post { if (gen == generation) listener.onFinished(0, network) }
            return
        }
        val executor = Executors.newFixedThreadPool(48)
        pool = executor
        val done = AtomicInteger()
        val found = AtomicInteger()
        val seen = HashSet<String>()
        for (url in urls) {
            executor.execute {
                if (gen != generation) return@execute
                val info = ServerProbe.probe(url, connectTimeout = 700, readTimeout = 1500)
                if (info != null) {
                    val isNew = synchronized(seen) { seen.add(info.url) }
                    if (isNew) {
                        found.incrementAndGet()
                        main.post { if (gen == generation) listener.onFound(info) }
                    }
                }
                val n = done.incrementAndGet()
                main.post {
                    if (gen != generation) return@post
                    listener.onProgress(n, total)
                    if (n == total) listener.onFinished(found.get(), network)
                }
            }
        }
        executor.shutdown()
    }

    fun stop() {
        generation++
        pool?.shutdownNow()
        pool = null
    }
}
