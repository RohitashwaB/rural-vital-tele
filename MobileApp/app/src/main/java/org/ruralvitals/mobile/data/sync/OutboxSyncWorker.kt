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
import org.ruralvitals.mobile.data.repository.OutboxRepository

@HiltWorker
class OutboxSyncWorker @AssistedInject constructor(
    @Assisted context: Context,
    @Assisted workerParams: WorkerParameters,
    private val outboxRepository: OutboxRepository,
    private val bleManager: DualBleGattManager
) : CoroutineWorker(context, workerParams) {

    override suspend fun doWork(): ListenableWorker.Result = withContext(Dispatchers.IO) {
        val summary = outboxRepository.pushPendingEncountersNow { id ->
            bleManager.sendRecordAck(id)
        }

        // Pull updated rulesets, JWKS revocations, and referrals
        outboxRepository.pullServerDeltas()

        val hasRetryableHttp = summary.startsWith("Sync network error") ||
            summary.contains("HTTP 429") ||
            Regex("HTTP 5\\d\\d").containsMatchIn(summary)
        val hasServerRetry = summary.contains(" retry") && !summary.contains("0 retry")
        val isHardClientError = summary.startsWith("Sync failed: HTTP 4") && !summary.contains("HTTP 429")

        when {
            hasRetryableHttp || hasServerRetry -> ListenableWorker.Result.retry()
            isHardClientError -> ListenableWorker.Result.failure()
            else -> ListenableWorker.Result.success()
        }
    }

    companion object {
        const val WORKER_TAG = "OutboxSyncWorker"
    }
}
