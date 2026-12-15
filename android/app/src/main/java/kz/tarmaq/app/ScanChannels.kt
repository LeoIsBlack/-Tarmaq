package kz.tarmaq.app

/**
 * Рассылки (Intent broadcast), которыми встроенные сканеры ТСД отдают код, если сканер
 * переключён в режим «рассылка / Intent / Broadcast». В режиме «эмуляция клавиатуры»
 * код приходит нажатиями клавиш — это страница ловит сама, без этого списка.
 *
 * Названия собраны по документации производителей и проверены не на всех моделях:
 * для незнакомого сканера в настройках приложения есть поля «действие» и «поле с кодом».
 */
object ScanChannels {
    data class Channel(val action: String, val label: String, val keys: List<String>)

    /** Своё действие: его можно указать в Zebra DataWedge или Honeywell, ключ — любой из перечисленных */
    const val OWN_ACTION = "kz.tarmaq.app.SCAN"

    val KNOWN: List<Channel> = listOf(
        Channel(OWN_ACTION, "Tarmaq", listOf("com.symbol.datawedge.data_string", "data", "barcode", "barcode_string")),
        Channel("android.intent.ACTION_DECODE_DATA", "Urovo", listOf("barcode_string", "barocode", "barcode")),
        Channel("urovo.rcv.message", "Urovo", listOf("barocode", "barcode_string", "barcode")),
        Channel("scan.rcv.message", "ТСД (scan.rcv.message)", listOf("barocode", "barcode")),
        Channel("nlscan.action.SCANNER_RESULT", "Newland", listOf("SCAN_BARCODE1", "SCAN_BARCODE2")),
        Channel("com.scanner.broadcast", "Chainway", listOf("data", "barcode")),
        Channel("android.intent.action.SCANRESULT", "iData", listOf("value")),
        Channel("com.android.server.scannerservice.broadcast", "Seuic / M3", listOf("scannerdata", "m3scannerdata")),
        Channel("com.sunmi.scanner.ACTION_DATA_CODE_RECEIVED", "Sunmi", listOf("data")),
        Channel("com.datalogic.decodewedge.decode_action", "Datalogic", listOf("com.datalogic.decode.intentwedge.barcode_string")),
        Channel("unitech.scanservice.data", "Unitech", listOf("text")),
        Channel("kr.co.bluebird.android.bbapi.action.BARCODE_CALLBACK_DECODING_DATA", "Bluebird", listOf("EXTRA_BARCODE_DECODING_DATA")),
        Channel("com.cipherlab.barcodebaseapi.PASS_DATA_2_APP", "CipherLab", listOf("Decoder_Data")),
    )

    /** Служебные поля рассылок: это не сам код */
    private val META_KEYS = setOf(
        "SCAN_STATE", "length", "barcodeType", "barcodetype", "codetype", "codeType", "codeId", "aimId",
        "symbology", "charset", "timestamp", "version", "type", "TYPE", "source",
        "com.symbol.datawedge.label_type", "com.symbol.datawedge.source", "com.symbol.datawedge.decode_mode",
        "com.symbol.datawedge.decode_data", "com.symbol.datawedge.decoded_mode",
    )

    /** Самый длинный код, который принимаем (QR с адресом, DataMatrix маркировки) */
    const val MAX_CODE_LENGTH = 512

    /**
     * Код из полей рассылки. [extras] — содержимое Intent (String, CharSequence или byte[]),
     * [keys] — где искать в первую очередь. Если там пусто, берём первое текстовое поле,
     * кроме служебных: так работает и прошивка, о которой мы не знаем.
     */
    fun extract(extras: Map<String, Any?>, keys: List<String>): String? {
        // Newland сообщает о неудачном считывании отдельным сообщением
        if ((extras["SCAN_STATE"] as? String)?.equals("fail", ignoreCase = true) == true) return null
        for (key in keys) valueOf(extras, key)?.let { return it }
        for (key in extras.keys) {
            if (key in META_KEYS || key in keys) continue
            valueOf(extras, key)?.let { return it }
        }
        return null
    }

    private fun valueOf(extras: Map<String, Any?>, key: String): String? {
        val text = when (val v = extras[key]) {
            is String -> v
            is CharSequence -> v.toString()
            is ByteArray -> {
                val len = ((extras["length"] as? Number)?.toInt() ?: v.size).coerceIn(0, v.size)
                String(v, 0, len, Charsets.UTF_8)
            }
            else -> return null
        }
        // Сканеры дописывают в конец Enter, табуляцию или нулевые байты
        val clean = text.trim { it <= ' ' }
        return clean.takeIf { it.isNotEmpty() && it.length <= MAX_CODE_LENGTH }
    }
}
