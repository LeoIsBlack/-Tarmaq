package kz.tarmaq.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintManager
import android.provider.MediaStore
import android.util.Base64
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors
import kotlin.concurrent.thread

/**
 * Главный экран: программа Tarmaq с компьютера во встроенном браузере (WebView)
 * плюс то, чего браузер по http не умеет: камера-сканер, встроенный сканер ТСД,
 * печать, сохранение Excel, фото, кнопка «Назад» и запуск без сети.
 */
class MainActivity : Activity() {
    companion object {
        private const val REQ_SCAN = 1
        private const val REQ_FILE = 2
        private const val REQ_PHOTO = 3
        private const val REQ_CAMERA_FOR_PHOTO = 4
        private const val RETRY_MS = 5000L
        private const val STATE_SCAN_ID = "scan_request_id"
    }

    private lateinit var prefs: Prefs
    private lateinit var webContainer: FrameLayout
    private lateinit var splash: View
    private lateinit var errorView: View
    private lateinit var errorMessage: TextView
    private lateinit var errorDetail: TextView
    private lateinit var webViewOutdatedView: View

    private var webView: WebView? = null
    private var keyboardOverlap = 0
    private var shellCache: ShellCache? = null
    private var scanner: HardwareScanner? = null
    private var updater: Updater? = null

    private var serverUrl = ""
    private var serverOrigin: String? = null
    private var pageReady = false
    private var errorShown = false
    private var resumed = false
    private var lastBackAt = 0L
    private var scanRequestId: String? = null

    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var photoUri: Uri? = null
    private var photoFile: File? = null

    private val handler = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private val retryRunnable = Runnable { retryIfReachable() }
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var backCallback: OnBackInvokedCallback? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        val saved = prefs.serverUrl
        if (saved.isNullOrEmpty()) {
            startActivity(Intent(this, ConnectActivity::class.java).putExtra(ConnectActivity.EXTRA_FIRST_RUN, true))
            finish()
            return
        }
        serverUrl = saved
        serverOrigin = ServerAddress.originOf(saved)
        scanRequestId = savedInstanceState?.getString(STATE_SCAN_ID)

        setContentView(R.layout.activity_main)
        // До Android 11 AndroidX получает IME insets через режим adjustResize.
        if (android.os.Build.VERSION.SDK_INT < 30) {
            window.setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        }
        SystemBars.setup(this, findViewById(R.id.root), light = true) { overlap ->
            if (keyboardOverlap != overlap) {
                keyboardOverlap = overlap
                sendKeyboard()
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val cb = OnBackInvokedCallback { handleSystemBack() }
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, cb)
            backCallback = cb
        }
        webContainer = findViewById(R.id.web_container)
        splash = findViewById(R.id.splash)
        errorView = findViewById(R.id.error_view)
        errorMessage = findViewById(R.id.error_message)
        errorDetail = findViewById(R.id.error_detail)
        webViewOutdatedView = findViewById(R.id.webview_view)

        findViewById<Button>(R.id.error_retry).setOnClickListener { reload() }
        findViewById<Button>(R.id.error_find).setOnClickListener {
            startActivity(Intent(this, ConnectActivity::class.java))
        }
        findViewById<Button>(R.id.error_settings).setOnClickListener { openSettings() }

        shellCache = ShellCache(this).apply {
            origin = serverOrigin
            onPageUnavailable = { _ -> runOnUiThread { showError(getString(R.string.error_offline_detail)) } }
        }
        scanner = HardwareScanner(this) { code, source -> onHardwareScan(code, source) }
        updater = Updater(this)

        if (!createWebView()) return
        val web = WebViewInfo.read(this)
        if (web.major != null && web.major < WebViewInfo.MIN_MAJOR && prefs.acceptedOldWebView != web.version) {
            showWebViewOutdated(web)
        } else {
            loadServer()
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        scanRequestId?.let { outState.putString(STATE_SCAN_ID, it) }
    }

    override fun onStart() {
        super.onStart()
        if (webView == null) return
        val cm = getSystemService(ConnectivityManager::class.java) ?: return
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                handler.post { if (errorShown) retryIfReachable() }
            }
        }
        try {
            cm.registerDefaultNetworkCallback(cb)
            networkCallback = cb
        } catch (e: RuntimeException) {
            // слишком много подписок на устройстве — обойдёмся повтором по таймеру
        }
    }

    override fun onStop() {
        super.onStop()
        networkCallback?.let { cb ->
            try {
                getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(cb)
            } catch (e: RuntimeException) {
                // уже снята
            }
        }
        networkCallback = null
    }

    override fun onResume() {
        super.onResume()
        val wv = webView ?: return
        resumed = true
        // Адрес сменили в настройках — открываем программу заново с нового компьютера
        if (prefs.serverUrl != serverUrl) {
            recreate()
            return
        }
        if (prefs.keepScreenOn) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
        wv.onResume()
        scanner?.start()
        updater?.onResume()
        if (errorShown) scheduleRetry()
    }

    override fun onPause() {
        super.onPause()
        resumed = false
        webView?.onPause()
        scanner?.stop()
        handler.removeCallbacks(retryRunnable)
    }

    override fun onDestroy() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            backCallback?.let { onBackInvokedDispatcher.unregisterOnBackInvokedCallback(it) }
            backCallback = null
        }
        handler.removeCallbacksAndMessages(null)
        fileCallback?.onReceiveValue(null)
        fileCallback = null
        webView?.let {
            webContainer.removeView(it)
            it.destroy()
        }
        webView = null
        io.shutdown()
        super.onDestroy()
    }

    // ---------------- Встроенный браузер ----------------

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView(): Boolean {
        val wv = try {
            WebView(this)
        } catch (e: Exception) {
            // WebView нет или он прямо сейчас обновляется
            showWebViewMissing()
            return false
        }
        wv.layoutParams = FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT)
        wv.setBackgroundColor(getColor(R.color.white))
        wv.overScrollMode = View.OVER_SCROLL_NEVER
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG || prefs.webDebug)

        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            @Suppress("DEPRECATION")
            databaseEnabled = true
            // Звук «пик» при скане играет сразу, без касания экрана
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = true
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            textZoom = 100
            cacheMode = WebSettings.LOAD_DEFAULT
            // window.open (WhatsApp и т.п.) ловим в onCreateWindow и открываем снаружи
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = true
            userAgentString = "$userAgentString TarmaqApp/${BuildConfig.VERSION_NAME}"
        }
        wv.addJavascriptInterface(Bridge(), "TarmaqAndroid")
        wv.webViewClient = Client()
        wv.webChromeClient = Chrome()
        wv.setDownloadListener { url, _, _, mimeType, _ -> onDownload(url, mimeType) }

        webContainer.addView(wv)
        webView = wv
        return true
    }

    private fun loadServer() {
        hideError()
        splash.visibility = View.VISIBLE
        pageReady = false
        webView?.loadUrl("$serverUrl/")
    }

    private fun reload() {
        handler.removeCallbacks(retryRunnable)
        loadServer()
    }

    private fun isServerUrl(url: String?): Boolean = serverOrigin != null && ServerAddress.originOf(url) == serverOrigin

    /** Вызовы моста — только от страницы нашей программы */
    private fun sendKeyboard() {
        val view = webView ?: return
        if (!pageReady || !trusted()) return
        val height = keyboardOverlap / view.resources.displayMetrics.density
        view.evaluateJavascript(
            "window.dispatchEvent(new CustomEvent('tarmaq:keyboard',{detail:{height:$height,duration:0}}));void 0;",
            null
        )
    }

    private fun trusted(): Boolean = isServerUrl(webView?.url)

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url
            when (url.scheme?.lowercase()) {
                "about", "blob", "data", "javascript" -> return false
                "http", "https" -> if (isServerUrl(url.toString())) return false
            }
            openExternal(url)
            return true
        }

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
            shellCache?.intercept(request)

        override fun onPageCommitVisible(view: WebView, url: String?) {
            if (!errorShown && isServerUrl(url)) hideSplash()
        }

        override fun onPageFinished(view: WebView, url: String?) {
            if (errorShown || !isServerUrl(url)) return
            hideSplash()
            pageReady = true
            if (BuildConfig.DEBUG) {
                view.evaluateJavascript("document.documentElement.dataset.keyboardDebug='true'", null)
            }
            sendKeyboard()
            updater?.checkQuietly(serverUrl)
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) showError(error.description?.toString().orEmpty())
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            // Android выгрузил страницу из памяти: пересоздаём экран вместо закрытия приложения
            webContainer.removeView(view)
            view.destroy()
            if (webView === view) webView = null
            recreate()
            return true
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onShowFileChooser(
            webView: WebView,
            filePathCallback: ValueCallback<Array<Uri>>,
            fileChooserParams: FileChooserParams,
        ): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = filePathCallback
            openFileChooser(fileChooserParams)
            return true
        }

        override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
            // Новое окно (wa.me и т.п.) не открываем внутри: узнаём адрес и отдаём его системе
            val transport = resultMsg.obj as? WebView.WebViewTransport ?: return false
            val popup = WebView(view.context)
            var handled = false
            popup.webViewClient = object : WebViewClient() {
                private fun take(uri: Uri?) {
                    // Новое окно сначала открывает about:blank — ждём настоящий адрес
                    if (handled || uri == null || uri.scheme.equals("about", ignoreCase = true)) return
                    handled = true
                    handler.post {
                        if (isServerUrl(uri.toString())) webView?.loadUrl(uri.toString()) else openExternal(uri)
                        popup.destroy()
                    }
                }

                override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest): Boolean {
                    take(request.url)
                    return true
                }

                override fun onPageStarted(v: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                    val uri = url?.let { Uri.parse(it) } ?: return
                    if (uri.scheme.equals("about", ignoreCase = true)) return
                    v.stopLoading()
                    take(uri)
                }
            }
            transport.webView = popup
            resultMsg.sendToTarget()
            return true
        }
    }

    // ---------------- Мост для страницы (window.TarmaqAndroid) ----------------

    private inner class Bridge {
        @JavascriptInterface
        fun getInfo(): String = JSONObject()
            .put("versionCode", BuildConfig.VERSION_CODE)
            .put("versionName", BuildConfig.VERSION_NAME)
            .put("webView", WebViewInfo.read(this@MainActivity).version)
            .put("device", Device.name)
            .put("android", android.os.Build.VERSION.RELEASE)
            .put("tsd", Device.isTsd)
            .toString()

        @JavascriptInterface
        fun scanCamera(requestId: String?, title: String?) = runOnUiThread {
            if (!trusted()) return@runOnUiThread
            scanRequestId = requestId
            @Suppress("DEPRECATION")
            startActivityForResult(
                Intent(this@MainActivity, ScanActivity::class.java)
                    .putExtra(ScanActivity.EXTRA_REQUEST_ID, requestId)
                    .putExtra(ScanActivity.EXTRA_TITLE, title)
                    .putExtra(ScanActivity.EXTRA_ALLOW_MANUAL, true),
                REQ_SCAN,
            )
        }

        @JavascriptInterface
        fun print(jobName: String?, page: String?) = runOnUiThread {
            if (trusted()) printPage(jobName.orEmpty(), page.orEmpty())
        }

        @JavascriptInterface
        fun saveFile(fileName: String?, base64: String?, mime: String?) {
            val bytes = try {
                Base64.decode(base64.orEmpty(), Base64.DEFAULT)
            } catch (e: IllegalArgumentException) {
                return
            }
            runOnUiThread {
                if (!trusted()) return@runOnUiThread
                saveFileAsync(fileName.orEmpty(), bytes, mime?.takeIf { it.isNotBlank() } ?: "application/octet-stream")
            }
        }

        @JavascriptInterface
        fun copyText(text: String?) = runOnUiThread {
            if (!trusted()) return@runOnUiThread
            getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("Tarmaq", text.orEmpty()))
        }

        @JavascriptInterface
        fun openSettings() = runOnUiThread {
            if (trusted()) this@MainActivity.openSettings()
        }
    }

    /** Событие для страницы: window.__tarmaqNative.emit(type, payload) из client/src/lib/native.ts */
    private fun emit(type: String, payload: JSONObject) {
        webView?.evaluateJavascript(
            "window.__tarmaqNative&&window.__tarmaqNative.emit(${JSONObject.quote(type)},$payload);",
            null,
        )
    }

    private fun onHardwareScan(code: String, source: String) {
        if (!pageReady || errorShown) return
        emit("scan", JSONObject().put("code", code).put("source", source))
    }

    private fun openSettings() {
        startActivity(Intent(this, SettingsActivity::class.java))
    }

    // ---------------- «Назад» ----------------

    private fun handleSystemBack() {
        val wv = webView
        if (wv == null || errorShown || !pageReady) {
            finish()
            return
        }
        // Единая точка с SPA-роутером: верхняя шторка -> верхний экран стека -> главный экран -> выход
        wv.evaluateJavascript(
            "(function(){try{return !!(window.__tarmaqNative&&window.__tarmaqNative.back());}catch(e){return false;}})()",
        ) { result ->
            if (result == "true") return@evaluateJavascript
            val now = SystemClock.elapsedRealtime()
            if (now - lastBackAt < 2000) {
                finish()
            } else {
                lastBackAt = now
                Toast.makeText(this, R.string.back_again, Toast.LENGTH_SHORT).show()
            }
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        handleSystemBack()
    }

    // ---------------- Заставка ----------------

    private fun hideSplash() {
        splash.visibility = View.GONE
    }

    // ---------------- Нет связи ----------------

    private fun showError(detail: String) {
        if (isFinishing || isDestroyed) return
        errorShown = true
        pageReady = false
        hideSplash()
        errorMessage.text = getString(R.string.error_message, ServerAddress.display(serverUrl))
        errorDetail.text = if (detail.isBlank()) "" else getString(R.string.error_detail, detail)
        errorDetail.visibility = if (detail.isBlank()) View.GONE else View.VISIBLE
        Motion.fadeIn(errorView)
        scheduleRetry()
    }

    private fun hideError() {
        errorShown = false
        errorView.animate().cancel()
        errorView.visibility = View.GONE
        handler.removeCallbacks(retryRunnable)
    }

    private fun scheduleRetry() {
        handler.removeCallbacks(retryRunnable)
        if (resumed && errorShown) handler.postDelayed(retryRunnable, RETRY_MS)
    }

    /** Проверяем сервер в фоне и перезагружаем, только когда он ответил: без мигания экрана */
    private fun retryIfReachable() {
        if (!errorShown) return
        val url = serverUrl
        thread(name = "retry", isDaemon = true) {
            val ok = ServerProbe.get("$url/api/auth/me", 2000, 3000, 64 * 1024) != null
            runOnUiThread {
                if (isFinishing || isDestroyed || !errorShown) return@runOnUiThread
                if (ok) reload() else scheduleRetry()
            }
        }
    }

    // ---------------- Встроенный браузер устарел ----------------

    private fun showWebViewOutdated(web: WebViewInfo.Info) {
        hideSplash()
        Motion.fadeIn(webViewOutdatedView)
        findViewById<TextView>(R.id.webview_message).text = getString(R.string.webview_message, web.version)
        findViewById<Button>(R.id.webview_update).setOnClickListener {
            val pkg = web.packageName ?: "com.google.android.webview"
            try {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$pkg")))
            } catch (e: ActivityNotFoundException) {
                openExternal(Uri.parse("https://play.google.com/store/apps/details?id=$pkg"))
            }
        }
        findViewById<Button>(R.id.webview_anyway).setOnClickListener {
            prefs.acceptedOldWebView = web.version
            webViewOutdatedView.visibility = View.GONE
            loadServer()
        }
    }

    private fun showWebViewMissing() {
        hideSplash()
        Motion.fadeIn(webViewOutdatedView)
        findViewById<TextView>(R.id.webview_message).setText(R.string.webview_missing)
        findViewById<Button>(R.id.webview_update).setOnClickListener {
            try {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.google.android.webview")))
            } catch (e: ActivityNotFoundException) {
                Toast.makeText(this, R.string.no_app_for_link, Toast.LENGTH_LONG).show()
            }
        }
        findViewById<Button>(R.id.webview_anyway).setOnClickListener { recreate() }
    }

    // ---------------- Ссылки наружу ----------------

    private fun openExternal(uri: Uri) {
        try {
            val intent = if (uri.scheme.equals("intent", ignoreCase = true)) {
                Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME).apply {
                    addCategory(Intent.CATEGORY_BROWSABLE)
                    component = null
                    selector = null
                }
            } else {
                Intent(Intent.ACTION_VIEW, uri)
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            startActivity(intent)
        } catch (e: ActivityNotFoundException) {
            val fallback = if (uri.scheme.equals("intent", ignoreCase = true)) {
                runCatching {
                    Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME).getStringExtra("browser_fallback_url")
                }.getOrNull()
            } else {
                null
            }
            if (fallback != null && (fallback.startsWith("http://") || fallback.startsWith("https://"))) {
                openExternal(Uri.parse(fallback))
            } else {
                Toast.makeText(this, R.string.no_app_for_link, Toast.LENGTH_LONG).show()
            }
        } catch (e: Exception) {
            Toast.makeText(this, R.string.no_app_for_link, Toast.LENGTH_LONG).show()
        }
    }

    private fun onDownload(url: String, mimeType: String?) {
        if (url.startsWith("blob:") || url.startsWith("data:")) {
            Toast.makeText(this, R.string.download_not_supported, Toast.LENGTH_LONG).show()
            return
        }
        val isApk = mimeType == "application/vnd.android.package-archive" ||
            url.substringBefore('?').endsWith(".apk", ignoreCase = true)
        if (isApk && isServerUrl(url)) {
            updater?.downloadAndInstall(url)
            return
        }
        openExternal(Uri.parse(url))
    }

    // ---------------- Печать ----------------

    /**
     * window.print() во встроенном браузере ничего не делает — печатаем через систему Android:
     * принтер по Wi‑Fi (Mopria, плагины производителей) или «Сохранить как PDF».
     */
    private fun printPage(jobName: String, page: String) {
        val wv = webView ?: return
        val pm = getSystemService(PrintManager::class.java)
        if (pm == null) {
            emitAfterPrint()
            return
        }
        val name = jobName.ifBlank { getString(R.string.app_name) }.take(80)
        val inner = wv.createPrintDocumentAdapter(name)
        val adapter = object : PrintDocumentAdapter() {
            override fun onStart() = inner.onStart()

            override fun onLayout(
                oldAttributes: PrintAttributes?,
                newAttributes: PrintAttributes?,
                cancellationSignal: CancellationSignal?,
                callback: LayoutResultCallback?,
                extras: Bundle?,
            ) = inner.onLayout(oldAttributes, newAttributes, cancellationSignal, callback, extras)

            override fun onWrite(
                pages: Array<out PageRange>?,
                destination: ParcelFileDescriptor?,
                cancellationSignal: CancellationSignal?,
                callback: WriteResultCallback?,
            ) = inner.onWrite(pages, destination, cancellationSignal, callback)

            override fun onFinish() {
                inner.onFinish()
                // Страница снимает режим печати (классы print-mode-*) по событию afterprint
                emitAfterPrint()
            }
        }
        val attrs = PrintAttributes.Builder().setMediaSize(PrintPage.mediaSize(page)).build()
        try {
            pm.print(name, adapter, attrs)
        } catch (e: RuntimeException) {
            Toast.makeText(this, getString(R.string.print_failed, e.message ?: e.javaClass.simpleName), Toast.LENGTH_LONG).show()
            emitAfterPrint()
        }
    }

    private fun emitAfterPrint() {
        webView?.evaluateJavascript("window.dispatchEvent(new Event('afterprint'));", null)
    }

    // ---------------- Файлы: выгрузки ----------------

    private fun saveFileAsync(fileName: String, bytes: ByteArray, mime: String) {
        io.execute {
            val result = runCatching { FileSaver.save(this, fileName, bytes, mime) }
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                result.onSuccess { showSaved(it) }.onFailure {
                    Toast.makeText(this, getString(R.string.file_failed, it.message ?: it.javaClass.simpleName), Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    private fun showSaved(saved: FileSaver.Saved) {
        val message = if (saved.inDownloads) {
            getString(R.string.file_saved_downloads, saved.name)
        } else {
            getString(R.string.file_saved_private, saved.name)
        }
        AlertDialog.Builder(this)
            .setTitle(R.string.file_saved_title)
            .setMessage(message)
            .setPositiveButton(R.string.file_open) { _, _ ->
                val open = Intent(Intent.ACTION_VIEW)
                    .setDataAndType(saved.uri, saved.mime)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                try {
                    startActivity(open)
                } catch (e: ActivityNotFoundException) {
                    Toast.makeText(this, R.string.file_no_app, Toast.LENGTH_LONG).show()
                }
            }
            .setNeutralButton(R.string.file_share) { _, _ ->
                val send = Intent(Intent.ACTION_SEND)
                    .setType(saved.mime)
                    .putExtra(Intent.EXTRA_STREAM, saved.uri)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                try {
                    startActivity(Intent.createChooser(send, saved.name))
                } catch (e: ActivityNotFoundException) {
                    Toast.makeText(this, R.string.file_no_app, Toast.LENGTH_LONG).show()
                }
            }
            .setNegativeButton(R.string.file_done, null)
            .show()
    }

    // ---------------- Файлы: выбор (Excel для загрузки, фото товара) ----------------

    private fun openFileChooser(params: WebChromeClient.FileChooserParams) {
        photoUri = null
        photoFile = null
        val accept = params.acceptTypes.orEmpty()
            .flatMap { it.split(',') }
            .map { it.trim().lowercase() }
            .filter { it.isNotEmpty() }
        val wantsImage = accept.isNotEmpty() && accept.all { it.startsWith("image/") || it in IMAGE_EXTENSIONS }
        if (wantsImage && params.isCaptureEnabled) {
            takePhoto()
            return
        }
        val mimes = accept.flatMap { mimesFor(it) }.distinct()
        val pick = Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).apply {
            type = mimes.singleOrNull() ?: "*/*"
            if (mimes.size > 1) putExtra(Intent.EXTRA_MIME_TYPES, mimes.toTypedArray())
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE)
        }
        val chooser = Intent.createChooser(pick, getString(if (wantsImage) R.string.photo_chooser_title else R.string.file_chooser_title))
        if (wantsImage && hasCameraPermission()) {
            cameraIntent()?.let { chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(it)) }
        }
        try {
            @Suppress("DEPRECATION")
            startActivityForResult(chooser, REQ_FILE)
        } catch (e: ActivityNotFoundException) {
            deliverFiles(null)
        }
    }

    private fun hasCameraPermission() =
        checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

    private fun takePhoto() {
        if (!hasCameraPermission()) {
            requestPermissions(arrayOf(Manifest.permission.CAMERA), REQ_CAMERA_FOR_PHOTO)
            return
        }
        val intent = cameraIntent()
        if (intent == null) {
            Toast.makeText(this, R.string.no_camera_app, Toast.LENGTH_LONG).show()
            deliverFiles(null)
            return
        }
        try {
            @Suppress("DEPRECATION")
            startActivityForResult(intent, REQ_PHOTO)
        } catch (e: ActivityNotFoundException) {
            Toast.makeText(this, R.string.no_camera_app, Toast.LENGTH_LONG).show()
            deliverFiles(null)
        }
    }

    /** Камера пишет снимок в наш файл: так приходит полное фото, а не миниатюра */
    private fun cameraIntent(): Intent? = try {
        val dir = File(cacheDir, "photos").apply { mkdirs() }
        dir.listFiles()?.filter { System.currentTimeMillis() - it.lastModified() > 24 * 3600 * 1000 }?.forEach { it.delete() }
        val file = File(dir, "photo-${System.currentTimeMillis()}.jpg")
        val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
        photoUri = uri
        photoFile = file
        Intent(MediaStore.ACTION_IMAGE_CAPTURE)
            .putExtra(MediaStore.EXTRA_OUTPUT, uri)
            .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            .also { it.clipData = ClipData.newRawUri("photo", uri) }
    } catch (e: RuntimeException) {
        null
    }

    private fun deliverFiles(uris: Array<Uri>?) {
        val cb = fileCallback ?: return
        fileCallback = null
        cb.onReceiveValue(uris?.takeIf { it.isNotEmpty() })
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != REQ_CAMERA_FOR_PHOTO) return
        if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
            takePhoto()
        } else {
            Toast.makeText(this, R.string.camera_denied, Toast.LENGTH_LONG).show()
            deliverFiles(null)
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        when (requestCode) {
            REQ_SCAN -> {
                val payload = JSONObject().put("id", data?.getStringExtra(ScanActivity.EXTRA_REQUEST_ID) ?: scanRequestId)
                when (resultCode) {
                    RESULT_OK -> payload.put("code", data?.getStringExtra(ScanActivity.EXTRA_CODE).orEmpty())
                    ScanActivity.RESULT_MANUAL -> payload.put("manual", true)
                    else -> {
                        payload.put("cancelled", true)
                        data?.getStringExtra(ScanActivity.EXTRA_ERROR)?.let { payload.put("error", it) }
                    }
                }
                scanRequestId = null
                emit("camera", payload)
            }
            REQ_PHOTO -> {
                val uri = photoUri
                val shot = resultCode == RESULT_OK && uri != null && (photoFile?.length() ?: 0L) > 0L
                deliverFiles(if (shot) arrayOf(uri!!) else null)
            }
            REQ_FILE -> {
                if (resultCode != RESULT_OK) {
                    deliverFiles(null)
                    return
                }
                val picked = mutableListOf<Uri>()
                data?.clipData?.let { clip -> for (i in 0 until clip.itemCount) clip.getItemAt(i).uri?.let(picked::add) }
                if (picked.isEmpty()) data?.data?.let(picked::add)
                // Выбрали «Камера» в списке: снимок лежит в нашем файле, а data пустой
                if (picked.isEmpty() && (photoFile?.length() ?: 0L) > 0L) photoUri?.let(picked::add)
                deliverFiles(picked.toTypedArray())
            }
        }
    }

    private val IMAGE_EXTENSIONS = setOf(".jpg", ".jpeg", ".png", ".webp", ".heic")

    /** accept из поля ввода → типы для выбора файла: «.xlsx» → таблица Excel */
    private fun mimesFor(accept: String): List<String> = when {
        accept.contains('/') -> listOf(accept)
        accept == ".xlsx" -> listOf("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        accept == ".xls" -> listOf("application/vnd.ms-excel")
        accept == ".csv" -> listOf("text/csv", "text/comma-separated-values", "application/csv", "text/plain")
        accept.startsWith('.') ->
            listOfNotNull(MimeTypeMap.getSingleton().getMimeTypeFromExtension(accept.removePrefix(".")))
        else -> emptyList()
    }
}

/** Размер бумаги для печати из подсказки страницы: «A4», «A5», «58x40» (мм), «80x0» (лента) */
object PrintPage {
    fun mediaSize(spec: String): PrintAttributes.MediaSize {
        val s = spec.trim().uppercase()
        if (s == "A5") return PrintAttributes.MediaSize.ISO_A5
        if (s.isEmpty() || s == "A4") return PrintAttributes.MediaSize.ISO_A4
        val m = Regex("^(\\d{1,3}(?:\\.\\d+)?)X(\\d{1,4}(?:\\.\\d+)?)$").find(s) ?: return PrintAttributes.MediaSize.ISO_A4
        val w = m.groupValues[1].toDouble()
        var h = m.groupValues[2].toDouble()
        if (w < 15 || w > 300) return PrintAttributes.MediaSize.ISO_A4
        // Лента чека без длины — страница длиной с A4, лишнее принтер не печатает
        if (h < 10) h = 297.0
        val label = "${fmt(w)}×${fmt(h)} мм"
        return PrintAttributes.MediaSize("tarmaq_${fmt(w)}x${fmt(h)}", label, mils(w), mils(h))
    }

    private fun mils(mm: Double) = Math.round(mm * 1000 / 25.4).toInt()

    private fun fmt(v: Double) = if (v % 1.0 == 0.0) v.toInt().toString() else String.format(java.util.Locale.US, "%.1f", v)
}
