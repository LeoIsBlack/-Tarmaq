package kz.tarmaq.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ScanChannelsTest {
    private fun keysOf(action: String) = ScanChannels.KNOWN.first { it.action == action }.keys

    @Test
    fun urovoString() {
        val extras = mapOf<String, Any?>("barcode_string" to "4870001234567\n", "barcodeType" to 11)
        assertEquals("4870001234567", ScanChannels.extract(extras, keysOf("android.intent.ACTION_DECODE_DATA")))
    }

    @Test
    fun bytesRespectLength() {
        val bytes = "4870001234567\u0000\u0000".toByteArray()
        val extras = mapOf<String, Any?>("barocode" to bytes, "length" to 13)
        assertEquals("4870001234567", ScanChannels.extract(extras, keysOf("scan.rcv.message")))
    }

    @Test
    fun newlandFailIsIgnored() {
        val keys = keysOf("nlscan.action.SCANNER_RESULT")
        assertNull(ScanChannels.extract(mapOf("SCAN_STATE" to "fail", "SCAN_BARCODE1" to ""), keys))
        assertEquals("ABC-123", ScanChannels.extract(mapOf("SCAN_STATE" to "ok", "SCAN_BARCODE1" to "ABC-123"), keys))
    }

    @Test
    fun zebraDataWedgeSkipsLabelType() {
        val extras = mapOf<String, Any?>(
            "com.symbol.datawedge.label_type" to "LABEL-TYPE-EAN13",
            "com.symbol.datawedge.data_string" to "4870001234567",
        )
        assertEquals("4870001234567", ScanChannels.extract(extras, keysOf(ScanChannels.OWN_ACTION)))
    }

    @Test
    fun unknownFirmwareFallsBackToFirstTextField() {
        val extras = mapOf<String, Any?>("codetype" to "EAN13", "scan_result" to " TARMAQ:7f3a9c\r\n")
        assertEquals("TARMAQ:7f3a9c", ScanChannels.extract(extras, emptyList()))
    }

    @Test
    fun emptyOrHugeValuesAreNotCodes() {
        assertNull(ScanChannels.extract(mapOf("data" to "   "), listOf("data")))
        assertNull(ScanChannels.extract(mapOf("data" to "1".repeat(ScanChannels.MAX_CODE_LENGTH + 1)), listOf("data")))
        assertNull(ScanChannels.extract(emptyMap(), listOf("data")))
    }
}
