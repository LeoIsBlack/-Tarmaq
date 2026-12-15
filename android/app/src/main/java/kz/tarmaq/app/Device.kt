package kz.tarmaq.app

import android.os.Build

object Device {
    // Производители терминалов сбора данных (ТСД), которые продают в Казахстане и рядом
    private val TSD_BRANDS = Regex(
        "\\b(urovo|newland|nlscan|zebra|symbol|honeywell|intermec|chainway|idata|seuic|autoid|sunmi|" +
            "cipherlab|datalogic|unitech|bluebird|point ?mobile|mindeo|kaicom|mertech|atol|cilico|supoin|m3 ?mobile)\\b"
    )

    /** Похоже на ТСД со встроенным сканером, а не на обычный телефон */
    val isTsd: Boolean by lazy {
        TSD_BRANDS.containsMatchIn("${Build.MANUFACTURER} ${Build.BRAND} ${Build.MODEL}".lowercase())
    }

    /** «Urovo DT50» */
    val name: String by lazy {
        val maker = Build.MANUFACTURER.orEmpty().trim().replaceFirstChar { it.uppercase() }
        val model = Build.MODEL.orEmpty().trim()
        if (model.startsWith(maker, ignoreCase = true)) model else "$maker $model".trim()
    }
}
