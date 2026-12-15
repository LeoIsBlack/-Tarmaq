package kz.tarmaq.app

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.view.KeyEvent
import android.view.LayoutInflater
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import kotlin.concurrent.thread

/**
 * Подключение к программе на компьютере: найти в Wi‑Fi сети, отсканировать QR
 * с экрана компьютера или ввести адрес.
 */
class ConnectActivity : Activity() {
    companion object {
        /** Первый запуск: «Назад» закрывает приложение */
        const val EXTRA_FIRST_RUN = "first_run"
        private const val REQ_QR = 21
    }

    private lateinit var prefs: Prefs
    private lateinit var discovery: LanDiscovery
    private lateinit var scanner: HardwareScanner

    private lateinit var progress: ProgressBar
    private lateinit var status: TextView
    private lateinit var list: LinearLayout
    private lateinit var input: EditText
    private lateinit var error: TextView
    private lateinit var goButton: Button
    private lateinit var saveAnyway: Button

    private val foundUrls = HashSet<String>()
    private var checking = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_connect)
        SystemBars.setup(this, findViewById(R.id.connect_root), light = true)
        prefs = Prefs(this)
        discovery = LanDiscovery(this)
        scanner = HardwareScanner(this) { code, _ -> onScannedCode(code) }

        progress = findViewById(R.id.connect_progress)
        status = findViewById(R.id.connect_status)
        list = findViewById(R.id.connect_list)
        Motion.smoothList(list)
        input = findViewById(R.id.connect_input)
        error = findViewById(R.id.connect_error)
        goButton = findViewById(R.id.connect_go)
        saveAnyway = findViewById(R.id.connect_save_anyway)

        prefs.serverUrl?.let { input.setText(ServerAddress.display(it)) }

        findViewById<Button>(R.id.connect_rescan).setOnClickListener { startDiscovery() }
        findViewById<Button>(R.id.connect_qr).setOnClickListener {
            @Suppress("DEPRECATION")
            startActivityForResult(
                Intent(this, ScanActivity::class.java)
                    .putExtra(ScanActivity.EXTRA_TITLE, getString(R.string.connect_qr_title))
                    .putExtra(ScanActivity.EXTRA_FEEDBACK, true),
                REQ_QR,
            )
        }
        goButton.setOnClickListener { connectTyped() }
        input.setOnEditorActionListener { _, actionId, event ->
            // Enter от клавиатуры и от сканера в режиме клавиатуры
            val enter = event?.keyCode == KeyEvent.KEYCODE_ENTER && event.action == KeyEvent.ACTION_DOWN
            if (actionId == EditorInfo.IME_ACTION_GO || actionId == EditorInfo.IME_ACTION_DONE || enter) {
                connectTyped()
                true
            } else {
                false
            }
        }

        startDiscovery()
    }

    override fun onResume() {
        super.onResume()
        scanner.start()
    }

    override fun onPause() {
        super.onPause()
        scanner.stop()
    }

    override fun onDestroy() {
        super.onDestroy()
        discovery.stop()
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_QR && resultCode == RESULT_OK) {
            data?.getStringExtra(ScanActivity.EXTRA_CODE)?.let { onScannedCode(it) }
        }
    }

    private fun startDiscovery() {
        foundUrls.clear()
        list.removeAllViews()
        progress.visibility = View.VISIBLE
        progress.progress = 0
        val prefix = discovery.networkPrefix()
        if (prefix == null) {
            progress.visibility = View.GONE
            status.setText(R.string.connect_no_network)
            return
        }
        status.text = getString(R.string.connect_searching, "${prefix}x")
        val first = listOfNotNull(prefs.serverUrl)
        discovery.start(ServerAddress.DEFAULT_PORT, first, object : LanDiscovery.Listener {
            override fun onFound(info: ServerInfo) = addServer(info)

            override fun onProgress(done: Int, total: Int) {
                progress.progress = if (total > 0) done * 100 / total else 100
            }

            override fun onFinished(found: Int, network: String?) {
                progress.visibility = View.GONE
                status.text = if (found > 0) {
                    getString(R.string.connect_found_count)
                } else {
                    getString(R.string.connect_none, network ?: "Wi‑Fi")
                }
            }
        })
    }

    private fun addServer(info: ServerInfo) {
        if (!foundUrls.add(info.url)) return
        val row = LayoutInflater.from(this).inflate(R.layout.item_server, list, false)
        row.findViewById<TextView>(R.id.server_name).text = info.company.ifBlank { getString(R.string.app_name) }
        val current = info.url == prefs.serverUrl
        row.findViewById<TextView>(R.id.server_url).text =
            ServerAddress.display(info.url) + if (current) " · " + getString(R.string.connect_current) else ""
        row.setOnClickListener { save(info.url, info.company) }
        list.addView(row)
        status.setText(R.string.connect_found_count)
    }

    /** Код с камеры или со встроенного сканера: QR адреса программы или ссылка на чек с того же компьютера */
    private fun onScannedCode(code: String) {
        val url = ServerAddress.normalize(code)
        if (url == null || !code.contains('.') && !code.contains("localhost")) {
            showError(getString(R.string.connect_not_server_qr))
            return
        }
        input.setText(ServerAddress.display(url))
        check(url)
    }

    private fun connectTyped() {
        val url = ServerAddress.normalize(input.text.toString())
        if (url == null) {
            showError(getString(R.string.connect_bad_address))
            return
        }
        hideKeyboard()
        check(url)
    }

    private fun check(url: String) {
        if (checking) return
        checking = true
        showError(null)
        saveAnyway.visibility = View.GONE
        goButton.isEnabled = false
        goButton.text = getString(R.string.connect_checking, ServerAddress.display(url))
        thread(name = "connect-check", isDaemon = true) {
            val info = ServerProbe.probe(url)
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                checking = false
                goButton.isEnabled = true
                goButton.setText(R.string.connect_go)
                if (info != null) {
                    save(info.url, info.company)
                } else {
                    showError(getString(R.string.connect_failed, ServerAddress.display(url)))
                    saveAnyway.visibility = View.VISIBLE
                    saveAnyway.setOnClickListener { save(url, "") }
                }
            }
        }
    }

    private fun save(url: String, company: String) {
        discovery.stop()
        val changed = url != prefs.serverUrl
        prefs.serverUrl = url
        if (company.isNotBlank() || changed) prefs.serverName = company
        // Копия программы с другого компьютера не нужна
        if (changed) ShellCache(this).clear()
        startActivity(
            Intent(this, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        )
        finish()
    }

    private fun showError(text: String?) {
        error.text = text.orEmpty()
        error.visibility = if (text.isNullOrEmpty()) View.GONE else View.VISIBLE
    }

    private fun hideKeyboard() {
        val imm = getSystemService(InputMethodManager::class.java) ?: return
        imm.hideSoftInputFromWindow(input.windowToken, 0)
    }
}
