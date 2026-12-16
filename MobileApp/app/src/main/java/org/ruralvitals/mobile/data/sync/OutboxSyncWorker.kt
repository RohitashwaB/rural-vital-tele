package org.ruralvitals.mobile.data.sync

import android.content.Context
import androidx.hilt.work.HiltWorker
import androidx.work.CoroutineWorker
import androidx.work.ListenableWorker
import androidx.work.WorkerParameters
import dagger.assisted.Assisted
import dagger.assisted.AssistedInject
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.ruralvitals.mobile.data.hardware.DualBleGattManager
import org.ruralvitals.mobile.data.local.AppDatabase
import org.ruralvitals.mobile.data.remote.EncounterSyncItemInput
import org.ruralvitals.mobile.data.remote.RuralVitalsApi
import org.ruralvitals.mobile.data.remote.SyncPushRequest
import org.ruralvitals.mobile.data.repository.OutboxRepository
import org.ruralvitals.mobile.data.security.AndroidKeystoreDeviceSigner
import org.ruralvitals.mobile.data.security.SessionTokenStore

@HiltWorker
class OutboxSyncWorker @AssistedInject constructor(
    @Assisted context: Context,
    @Assisted workerParams: WorkerParameters,
    private val api: RuralVitalsApi,
    private val db: AppDatabase,
    private val outboxRepository: OutboxRepository,
    private val deviceSigner: AndroidKeystoreDeviceSigner,
    private val tokenStore: SessionTokenStore,
    private val bleManager: DualBleGattManager
) : CoroutineWorker(context, workerParams) {

    override suspend fun doWork(): ListenableWorker.Result = withContext(Dispatchers.IO) {
        val pending = db.encounterDao().getPendingBatch(50)
        var needsRetry = false

        if (pending.isNotEmpty()) {
            val items = pending.map { enc ->
                EncounterSyncItemInput(
                    encounterId = enc.encounterId,
                    uuid = enc.encounterId,
                    deviceId = enc.deviceId.takeIf { runCatching { java.util.UUID.fromString(it) }.isSuccess },
                    cborPayloadB64 = enc.cborPayloadB64,
                    cborB64 = enc.cborPayloadB64,
                    payloadSha256Hex = enc.payloadSha256Hex,
                    ecdsaSigRawHex = enc.ecdsaSigRawHex,
                    sigB64 = null,
                    sigHex = enc.ecdsaSigRawHex,
                    recordedAtRtc = enc.recordedAtRtc,
                    rulesetId = enc.rulesetId?.takeIf { runCatching { java.util.UUID.fromString(it) }.isSuccess }
                )
            }

            val clientDeviceUuid = tokenStore.getEnrolledDeviceId() ?: deviceSigner.getHardwareSerial()
            val response = runCatching {
                api.syncPush(
                    SyncPushRequest(
                        clientDeviceUuid = clientDeviceUuid,
                        encounters = items
                    )
                )
            }.getOrNull() ?: return@withContext ListenableWorker.Result.retry()

            if (!response.isSuccessful) {
                return@withContext if (response.code() in 500..599 || response.code() == 429) {
                    ListenableWorker.Result.retry()
                } else {
                    ListenableWorker.Result.failure()
                }
            }

            val body = response.body()?.data
            val allResults = buildList {
                body?.results?.let(::addAll)
                body?.accepted?.let(::addAll)
                body?.duplicate?.let(::addAll)
                body?.retry?.let(::addAll)
                body?.rejected?.let(::addAll)
            }

            allResults.forEach { result ->
                val id = result.uuid ?: result.encounterId ?: return@forEach
                when (result.status?.uppercase()) {
                    "ACCEPTED" -> {
                        db.encounterDao().markSynced(id, null)
                        bleManager.sendRecordAck(id)
                    }
                    "DUPLICATE" -> {
                        db.encounterDao().markDuplicate(id)
                        bleManager.sendRecordAck(id)
                    }
                    "REJECTED" -> db.encounterDao().markRejected(id)
                    "RETRY" -> needsRetry = true
                }
            }
        }

        // Pull updated rulesets, JWKS revocations, and referrals
        outboxRepository.pullServerDeltas()

        if (needsRetry || db.encounterDao().pendingCount() > 0) {
            ListenableWorker.Result.retry()
        } else {
            ListenableWorker.Result.success()
        }
    }

    companion object {
        const val WORKER_TAG = "OutboxSyncWorker"
    }
}
