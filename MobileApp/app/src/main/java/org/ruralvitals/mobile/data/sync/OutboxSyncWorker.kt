package org.ruralvitals.mobile.data.sync

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import androidx.work.hilt.HiltWorker
import org.ruralvitals.mobile.data.local.AppDatabase
import org.ruralvitals.mobile.data.remote.RuralVitalsApi
import org.ruralvitals.mobile.data.remote.SyncPushRequest
import org.ruralvitals.mobile.data.remote.EncounterSyncItemInput
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import javax.inject.Inject

@HiltWorker
class OutboxSyncWorker @Inject constructor(
    context: Context,
    workerParams: WorkerParameters,
    private val api: RuralVitalsApi,
    private val db: AppDatabase
) : CoroutineWorker(context, workerParams) {

    override suspend fun doWork(): androidx.work.Result {
        val pending = db.encounterDao().getPendingBatch(50)
        if (pending.isEmpty()) return androidx.work.Result.success()

        val items = pending.map { enc ->
            EncounterSyncItemInput(
                encounterId = enc.encounterId,
                uuid = enc.encounterId,
                deviceId = enc.deviceId,
                cborPayloadB64 = enc.cborPayloadB64,
                cborB64 = enc.cborPayloadB64,
                payloadSha256Hex = enc.payloadSha256Hex,
                ecdsaSigRawHex = enc.ecdsaSigRawHex,
                sigB64 = null,
                sigHex = null,
                recordedAtRtc = enc.recordedAtRtc,
                rulesetId = enc.rulesetId
            )
        }

        val response = api.syncPush(SyncPushRequest(clientDeviceUuid = "android-device", encounters = items))

        return withContext(Dispatchers.IO) {
            if (response.isSuccessful) {
                response.body()?.results?.forEach { result ->
                    val id = result.uuid ?: result.encounterId ?: ""
                    when (result.status) {
                        "ACCEPTED" -> db.encounterDao().markSynced(id, result.syncSeq ?: "")
                        "DUPLICATE" -> db.encounterDao().markDuplicate(id)
                        "REJECTED" -> db.encounterDao().markRejected(id)
                        "RETRY" -> {} // leave unsynced for retry with backoff
                    }
                }
                androidx.work.Result.success()
            } else {
                androidx.work.Result.failure()
            }
        }
    }

    companion object {
        const val WORKER_TAG = "OutboxSyncWorker"
    }
}
