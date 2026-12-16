package org.ruralvitals.mobile.data.local

import org.ruralvitals.mobile.domain.model.EncounterRecord

/** Transactional outbox queries for pending encounters. */
interface EncounterDao {
    suspend fun insertPending(record: EncounterRecord)
    suspend fun insertPendingBatch(records: List<EncounterRecord>)
    suspend fun getPendingBatch(limit: Int): List<EncounterRecord>
    suspend fun markSynced(encounterId: String, syncSeq: String?)
    suspend fun markDuplicate(encounterId: String)
    suspend fun markRejected(encounterId: String)
    suspend fun pendingCount(): Int
    suspend fun requeueQuarantined(): Int
    suspend fun clearQuarantined(): Int
}
