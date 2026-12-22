package org.ruralvitals.mobile.data.local

import androidx.room.ColumnInfo
import androidx.room.Database
import androidx.room.RoomDatabase
import androidx.room.Entity
import androidx.room.PrimaryKey
import androidx.room.Dao
import androidx.room.Insert
import androidx.room.Query
import androidx.room.OnConflictStrategy
import androidx.room.Transaction
import kotlinx.coroutines.flow.Flow

object EncounterSyncStatus {
    const val PENDING = 0
    const val SYNCED = 1
    const val DUPLICATE = 2
    const val REJECTED = 3
}

@Entity(tableName = "encounter_outbox")
data class EncounterEntity(
    @PrimaryKey val encounterId: String,
    val patientId: String?,
    val cardId: String?,
    val deviceId: String,
    val facilityId: String?,
    val chwUserId: String?,
    val rulesetId: String?,
    val recordedAtRtc: String,
    val vitalsJson: String,
    val news2InputsJson: String,
    val news2TotalScore: Int,
    val triageTier: String,
    val cborPayloadB64: String?,
    val payloadSha256Hex: String?,
    val ecdsaSigRawHex: String?,
    @ColumnInfo(name = "synced") val syncStatus: Int = EncounterSyncStatus.PENDING,
    val syncSeq: String? = null,
    val createdAtMillis: Long = System.currentTimeMillis()
) {
    val isSynced: Boolean
        get() = syncStatus == EncounterSyncStatus.SYNCED || syncStatus == EncounterSyncStatus.DUPLICATE

    val isRejected: Boolean
        get() = syncStatus == EncounterSyncStatus.REJECTED
}

@Entity(tableName = "cached_jwks")
data class CachedJwksEntity(
    @PrimaryKey val kid: String,
    val jwkJson: String,
    val status: String?,
    val revokedAt: String?,
    val cachedAtMillis: Long
)

@Entity(tableName = "cached_ruleset")
data class CachedRulesetEntity(
    @PrimaryKey val versionTag: String,
    val rulesetJson: String,
    val sha256Digest: String?,
    val cachedAtMillis: Long
)

@Entity(tableName = "sync_cursor")
data class SyncCursorEntity(
    @PrimaryKey val entityName: String,
    val cursor: String
)

@Database(
    entities = [
        EncounterEntity::class,
        CachedJwksEntity::class,
        CachedRulesetEntity::class,
        SyncCursorEntity::class
    ],
    version = 1,
    exportSchema = false
)
abstract class AppDatabase : RoomDatabase() {
    abstract fun encounterDao(): EncounterDaoRoom
    abstract fun jwksDao(): JwksDao
    abstract fun rulesetDao(): RulesetDao
    abstract fun syncCursorDao(): SyncCursorDao
}

@Dao
interface EncounterDaoRoom {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertPending(encounter: EncounterEntity)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertPendingBatch(encounters: List<EncounterEntity>)

    @Query("SELECT * FROM encounter_outbox WHERE synced = 0 ORDER BY createdAtMillis ASC LIMIT :limit")
    suspend fun getPendingBatch(limit: Int): List<EncounterEntity>

    @Query("SELECT * FROM encounter_outbox WHERE synced = 0 ORDER BY createdAtMillis DESC")
    fun observeUnsynced(): Flow<List<EncounterEntity>>

    @Query("SELECT * FROM encounter_outbox ORDER BY createdAtMillis DESC")
    fun observeAll(): Flow<List<EncounterEntity>>

    @Transaction
    suspend fun markSynced(encounterId: String, syncSeq: String?) {
        markSyncedOnly(encounterId)
        if (syncSeq != null) updateSyncSeq(encounterId, syncSeq)
    }

    @Query("UPDATE encounter_outbox SET synced = 1 WHERE encounterId = :encounterId")
    suspend fun markSyncedOnly(encounterId: String)

    @Query("UPDATE encounter_outbox SET syncSeq = :syncSeq WHERE encounterId = :encounterId")
    suspend fun updateSyncSeq(encounterId: String, syncSeq: String)

    @Query("UPDATE encounter_outbox SET synced = 2 WHERE encounterId = :encounterId")
    suspend fun markDuplicate(encounterId: String)

    @Query("UPDATE encounter_outbox SET synced = 3 WHERE encounterId = :encounterId")
    suspend fun markRejected(encounterId: String)

    @Query(
        "UPDATE encounter_outbox SET deviceId = :deviceId, facilityId = :facilityId, " +
            "chwUserId = :chwUserId, rulesetId = :rulesetId, cborPayloadB64 = :cborB64, " +
            "payloadSha256Hex = :sha256, ecdsaSigRawHex = :sigHex, synced = 0 " +
            "WHERE encounterId = :encounterId"
    )
    suspend fun updateSignedArtifacts(
        encounterId: String,
        deviceId: String,
        facilityId: String?,
        chwUserId: String?,
        rulesetId: String?,
        cborB64: String,
        sha256: String,
        sigHex: String
    )

    @Query("SELECT COUNT(*) FROM encounter_outbox WHERE synced = 0")
    suspend fun pendingCount(): Int

    @Query("SELECT COUNT(*) FROM encounter_outbox WHERE synced = 3")
    fun observeQuarantinedCount(): Flow<Int>

    @Query("UPDATE encounter_outbox SET synced = 0 WHERE synced = 3")
    suspend fun requeueQuarantined(): Int

    @Query("DELETE FROM encounter_outbox WHERE synced = 3")
    suspend fun clearQuarantined(): Int

    @Query("SELECT * FROM encounter_outbox WHERE encounterId = :encounterId")
    suspend fun getById(encounterId: String): EncounterEntity?
}

@Dao
interface JwksDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(jwks: List<CachedJwksEntity>)

    @Query("SELECT * FROM cached_jwks WHERE kid = :kid")
    suspend fun get(kid: String): CachedJwksEntity?

    @Query("DELETE FROM cached_jwks")
    suspend fun clearAll()
}

@Dao
interface RulesetDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(ruleset: CachedRulesetEntity)

    @Query("SELECT * FROM cached_ruleset ORDER BY cachedAtMillis DESC LIMIT 1")
    suspend fun getActive(): CachedRulesetEntity?
}

@Dao
interface SyncCursorDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(cursor: SyncCursorEntity)

    @Query("SELECT cursor FROM sync_cursor WHERE entityName = :entityName")
    suspend fun getCursor(entityName: String): String?
}
