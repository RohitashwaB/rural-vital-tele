package org.ruralvitals.mobile.data.hardware

import android.app.Activity
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.nfc.NdefMessage
import android.nfc.NdefRecord
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.nfc.tech.Ndef
import android.os.Build
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import javax.inject.Inject
import javax.inject.Singleton

data class NfcCardTapEvent(
    val uidHex: String,
    val payloadBytes: ByteArray,
    val rawText: String,
    val tag: Tag?,
    val tappedAtMillis: Long = System.currentTimeMillis()
)

@Singleton
class NfcCardManager @Inject constructor(
    @ApplicationContext private val appContext: Context
) {
    companion object {
        const val MIME_RURAL_CBOR = "application/vnd.ruralhealth.cbor"
    }

    private val nfcAdapter: NfcAdapter? = NfcAdapter.getDefaultAdapter(appContext)

    private val _lastTapEvent = MutableStateFlow<NfcCardTapEvent?>(null)
    val lastTapEvent: StateFlow<NfcCardTapEvent?> = _lastTapEvent.asStateFlow()

    private val _cardTapEvents = MutableSharedFlow<NfcCardTapEvent>(extraBufferCapacity = 8)
    val cardTapEvents: SharedFlow<NfcCardTapEvent> = _cardTapEvents.asSharedFlow()

    fun isAvailable(): Boolean = nfcAdapter != null && nfcAdapter.isEnabled

    fun enableForegroundDispatch(activity: Activity, intent: PendingIntent) {
        runCatching {
            nfcAdapter?.enableForegroundDispatch(activity, intent, null, null)
        }
    }

    fun disableForegroundDispatch(activity: Activity) {
        runCatching {
            nfcAdapter?.disableForegroundDispatch(activity)
        }
    }

    @Suppress("DEPRECATION")
    fun processIntent(intent: Intent): NfcCardTapEvent? {
        val action = intent.action ?: return null
        if (action != NfcAdapter.ACTION_NDEF_DISCOVERED &&
            action != NfcAdapter.ACTION_TECH_DISCOVERED &&
            action != NfcAdapter.ACTION_TAG_DISCOVERED
        ) {
            return null
        }

        val tag: Tag? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(NfcAdapter.EXTRA_TAG, Tag::class.java)
        } else {
            intent.getParcelableExtra(NfcAdapter.EXTRA_TAG)
        }
        val uidHex = tag?.id?.joinToString("") { "%02X".format(it) }.orEmpty()

        val messages = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableArrayExtra(NfcAdapter.EXTRA_NDEF_MESSAGES, NdefMessage::class.java)
        } else {
            intent.getParcelableArrayExtra(NfcAdapter.EXTRA_NDEF_MESSAGES)
                ?.mapNotNull { it as? NdefMessage }
                ?.toTypedArray()
        }

        val payload = messages?.firstOrNull()?.let(::extractPayload) ?: ByteArray(0)
        val event = NfcCardTapEvent(
            uidHex = uidHex,
            payloadBytes = payload,
            rawText = String(payload, Charsets.UTF_8),
            tag = tag
        )
        _lastTapEvent.value = event
        _cardTapEvents.tryEmit(event)
        return event
    }

    fun extractPayload(ndefMessage: NdefMessage): ByteArray? {
        for (record in ndefMessage.records) {
            val mime = String(record.type, Charsets.UTF_8)
            if (record.tnf == NdefRecord.TNF_MIME_MEDIA && mime == MIME_RURAL_CBOR) {
                return record.payload
            }
        }
        return ndefMessage.records.firstOrNull()?.payload
    }

    /** Writes CBOR payload onto NTAG215 card in < 100ms. */
    suspend fun writeNdef(tag: Tag, cborBytes: ByteArray): Boolean = withContext(Dispatchers.IO) {
        val ndef = Ndef.get(tag) ?: return@withContext false
        if (!ndef.isWritable) return@withContext false
        val record = NdefRecord.createMime(MIME_RURAL_CBOR, cborBytes)
        val message = NdefMessage(arrayOf(record))
        if (ndef.maxSize > 0 && message.toByteArray().size > ndef.maxSize) {
            return@withContext false
        }
        runCatching {
            ndef.connect()
            ndef.writeNdefMessage(message)
            ndef.close()
            true
        }.getOrElse {
            runCatching { ndef.close() }
            false
        }
    }
}
