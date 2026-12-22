package org.ruralvitals.mobile.data.repository

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.ruralvitals.mobile.domain.model.News2Inputs
import org.ruralvitals.mobile.domain.model.TriageTier
import org.ruralvitals.mobile.domain.model.VitalsFrame
import org.ruralvitals.mobile.domain.triage.DeterministicNews2Engine

class OutboxRepositoryPolicyTest {

    @Test
    fun classifiesRecoverableVsPermanentRejections() {
        assertTrue(OutboxRepository.isRecoverableSyncRejection("INVALID_PAYLOAD", "Unknown edge device"))
        assertTrue(OutboxRepository.isRecoverableSyncRejection("INVALID_PAYLOAD", "facility_id mismatch"))
        assertTrue(OutboxRepository.isRecoverableSyncRejection("INVALID_PAYLOAD", "chw_user_id mismatch"))
        assertTrue(OutboxRepository.isRecoverableSyncRejection("STALE_RULESET", "non-active ruleset"))

        assertFalse(OutboxRepository.isRecoverableSyncRejection("INVALID_ECDSA_SIG", "Signature invalid"))
        assertFalse(OutboxRepository.isRecoverableSyncRejection("SCORE_MISMATCH", "NEWS2 mismatch"))
        assertFalse(OutboxRepository.isRecoverableSyncRejection("REVOKED_DEVICE", "Device is REVOKED"))
        assertFalse(OutboxRepository.isRecoverableSyncRejection("CLOCK_SKEW", "Future timestamp"))
    }

    @Test
    fun retryPolicyHandlesAllCountsEndingInZero() {
        for (retries in listOf(1, 10, 20, 30, 40, 50)) {
            assertTrue(
                "Expected retry=$retries to schedule retry",
                SyncPushOutcome(retry = retries, summary = "Sync complete: $retries retry").shouldRetryWork
            )
        }
        assertFalse(SyncPushOutcome(accepted = 1, retry = 0, summary = "0 retry").shouldRetryWork)
        assertTrue(SyncPushOutcome(networkError = true, summary = "drop").shouldRetryWork)
        for (code in listOf(408, 429, 500, 502, 503)) {
            assertTrue("HTTP $code should retry", SyncPushOutcome(httpErrorCode = code, summary = "HTTP $code").shouldRetryWork)
            assertFalse("HTTP $code is not hard client error", SyncPushOutcome(httpErrorCode = code, summary = "HTTP $code").isHardClientError)
        }
        for (code in listOf(400, 403, 422)) {
            val outcome = SyncPushOutcome(httpErrorCode = code, summary = "HTTP $code")
            assertFalse("HTTP $code should not retry", outcome.shouldRetryWork)
            assertTrue("HTTP $code should be hard client error", outcome.isHardClientError)
        }
    }

    @Test
    fun deterministicNews2EngineMatchesGoldenParityVectors() {
        val engine = DeterministicNews2Engine()
        val now = "2026-12-22T12:00:00Z"

        val green = engine.evaluate(
            VitalsFrame(98, 70, 36.8, 120, 80, "MANUAL_CUFF_ENTRY", 95, now),
            News2Inputs(16, false, "A")
        )
        assertEquals(0, green.score.totalScore)
        assertEquals(TriageTier.GREEN, green.tier)

        val yellow = engine.evaluate(
            VitalsFrame(94, 95, 38.5, 105, 70, "MANUAL_CUFF_ENTRY", 95, now),
            News2Inputs(22, false, "A")
        )
        assertEquals(6, yellow.score.totalScore)
        assertEquals(TriageTier.YELLOW, yellow.tier)

        val red = engine.evaluate(
            VitalsFrame(90, 135, 39.5, 85, 55, "BLE_GATT_0x1810", 95, now),
            News2Inputs(26, true, "P")
        )
        assertEquals(19, red.score.totalScore)
        assertEquals(TriageTier.RED, red.tier)

        val singleParam3 = engine.evaluate(
            VitalsFrame(91, 70, 36.8, 120, 80, "BLE_GATT_0x1810", 95, now),
            News2Inputs(16, false, "A")
        )
        assertEquals(3, singleParam3.score.totalScore)
        assertEquals(TriageTier.RED, singleParam3.tier)
    }
}
