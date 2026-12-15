package kz.tarmaq.app

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.view.View
import android.widget.Button
import android.widget.TextView
import com.google.zxing.BarcodeFormat
import com.google.zxing.ResultPoint
import com.journeyapps.barcodescanner.BarcodeCallback
import com.journeyapps.barcodescanner.BarcodeResult
import com.journeyapps.barcodescanner.DecoratedBarcodeView
import com.journeyapps.barcodescanner.DefaultDecoderFactory

/**
 * Сканер камерой (ZXing): работает без сервисов Google, поэтому и на ТСД без Play Маркета.
 * В браузере по http живая камера недоступна вовсе — в приложении она своя.
 * Пока экран открыт, код принимается и с кнопки встроенного сканера.
 */
class ScanActivity : Activity() {
    companion object {
        const val EXTRA_TITLE = "title"
        const val EXTRA_REQUEST_ID = "request_id"
        const val EXTRA_ALLOW_MANUAL = "allow_manual"
        const val EXTRA_FEEDBACK = "feedback"
        const val EXTRA_CODE = "code"
        const val EXTRA_ERROR = "error"

        /** Нажали «Ввести вручную» */
        const val RESULT_MANUAL = RESULT_FIRST_USER

        private const val REQ_CAMERA = 11

        // UPC-A не включаем: иначе EAN-13 с нулём в начале читается 12 цифрами и не совпадает с каталогом
        private val FORMATS = listOf(
            BarcodeFormat.EAN_13,
            BarcodeFormat.EAN_8,
            BarcodeFormat.UPC_E,
            BarcodeFormat.CODE_128,
            BarcodeFormat.CODE_39,
            BarcodeFormat.CODE_93,
            BarcodeFormat.ITF,
            BarcodeFormat.QR_CODE,
            BarcodeFormat.DATA_MATRIX,
        )
    }

    private lateinit var barcodeView: DecoratedBarcodeView
    private lateinit var torchButton: Button
    private lateinit var scanner: HardwareScanner
    private var hasCamera = false
    private var torchOn = false
    private var finished = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_scan)
        SystemBars.setup(this, findViewById(R.id.scan_root), light = false)

        findViewById<TextView>(R.id.scan_title).text =
            intent.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() } ?: getString(R.string.scan_default_title)
        findViewById<View>(R.id.scan_close).setOnClickListener { finishWith(RESULT_CANCELED, null) }

        val manual = findViewById<Button>(R.id.scan_manual)
        if (intent.getBooleanExtra(EXTRA_ALLOW_MANUAL, false)) {
            manual.setOnClickListener { finishWith(RESULT_MANUAL, null) }
        } else {
            manual.visibility = View.GONE
        }

        torchButton = findViewById(R.id.scan_torch)
        if (packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_FLASH)) {
            torchButton.setOnClickListener { toggleTorch() }
        } else {
            torchButton.visibility = View.GONE
        }

        barcodeView = findViewById(R.id.barcode_view)
        barcodeView.barcodeView.decoderFactory = DefaultDecoderFactory(FORMATS)
        // Подсказку показываем в своей шапке
        barcodeView.statusView?.visibility = View.GONE
        barcodeView.decodeSingle(object : BarcodeCallback {
            override fun barcodeResult(result: BarcodeResult) {
                result.text?.trim()?.takeIf { it.isNotEmpty() }?.let { deliver(it) }
            }

            override fun possibleResultPoints(resultPoints: MutableList<ResultPoint>?) = Unit
        })

        scanner = HardwareScanner(this) { code, _ -> deliver(code) }

        hasCamera = checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        if (!hasCamera) requestPermissions(arrayOf(Manifest.permission.CAMERA), REQ_CAMERA)
    }

    override fun onResume() {
        super.onResume()
        if (hasCamera) barcodeView.resume()
        scanner.start()
    }

    override fun onPause() {
        super.onPause()
        barcodeView.pause()
        scanner.stop()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != REQ_CAMERA) return
        if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
            hasCamera = true
            barcodeView.resume()
        } else {
            finishWith(RESULT_CANCELED, null, error = "camera_denied")
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        finishWith(RESULT_CANCELED, null)
    }

    private fun toggleTorch() {
        torchOn = !torchOn
        if (torchOn) barcodeView.setTorchOn() else barcodeView.setTorchOff()
        torchButton.isActivated = torchOn
    }

    private fun deliver(code: String) {
        if (finished) return
        if (intent.getBooleanExtra(EXTRA_FEEDBACK, false)) vibrate()
        finishWith(RESULT_OK, code)
    }

    private fun finishWith(resultCode: Int, code: String?, error: String? = null) {
        if (finished) return
        finished = true
        val data = Intent().putExtra(EXTRA_REQUEST_ID, intent.getStringExtra(EXTRA_REQUEST_ID))
        code?.let { data.putExtra(EXTRA_CODE, it) }
        error?.let { data.putExtra(EXTRA_ERROR, it) }
        setResult(resultCode, data)
        finish()
    }

    @Suppress("DEPRECATION")
    private fun vibrate() {
        val vibrator = getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator ?: return
        if (Build.VERSION.SDK_INT >= 26) {
            vibrator.vibrate(VibrationEffect.createOneShot(40, VibrationEffect.DEFAULT_AMPLITUDE))
        } else {
            vibrator.vibrate(40)
        }
    }
}
