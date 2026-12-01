package org.ruralvitals.mobile.data.hardware

import android.app.PendingIntent
import android.content.Context
import android.content.IntentFilter
import android.nfc.NfcAdapter
import android.nfc.NdefMessage
import android.nfc.NdefRecord
import android.nfc.tech.Ndef
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** NDEF MIME reader/writer for NTAG215 (application/vnd.ruralhealth.cbor), <100ms. */
class NfcCardManager private constructor(context: Context) {

    private val nfcAdapter: NfcAdapter? = NfcAdapter.getDefaultAdapter(context)

    private val _cardPayload = MutableStateFlow<ByteArray?>(null)
    val cardPayload: StateFlow<ByteArray?> = _cardPayload.asStateFlow()

    fun isAvailable(): Boolean = nfcAdapter != null && nfcAdapter!!.isEnabled

    fun enableForegroundDispatch(context: Context, intent: PendingIntent) {
        nfcAdapter?.enableForegroundDispatch(context, intent, null, null)
    }

    fun disableForegroundDispatch(context: Context) {
        nfcAdapter?.disableForegroundDispatch(context)
    }

    fun readNdef(ndefMessage: NdefMessage): String? {
        ndefMessage.records.firstOrNull()?.let { record ->
            if (record.tnf == NdefRecord.TNF_MIME_MEDIA &&
                String(record.type, charset = Charsets.UTF_8) == "application/vnd.ruralhealth.cbor") {
                val payload = record.payload
                _cardPayload.value = payload
                return String(payload, charset = Charsets.UTF_8)
            }
        }
        return null
    }

    suspend fun writeNdef(tag: android.nfc.Tag, cborBytes: ByteArray): Boolean = withContext(Dispatchers.IO) {
        val ndef = Ndef.get(tag) ?: return@withContext false
        if (!ndef.isWritable) return@withContext false
        val record = NdefRecord.createMime("application/vnd.ruralhealth.cbor", cborBytes)
        val message = NdefMessage(arrayOf(record))
        try {
            ndef.writeMessage(message)
            true
        } catch (_: Exception) {
            false
        }
    }

    companion object {
        @Volatile private var instance: NfcCardManager? = null
        fun get(context: Context): NfcCardManager =
            instance ?: synchronized(this) { instance ?: NfcCardManager(context.applicationContext).also { instance = it } }
    }
}
