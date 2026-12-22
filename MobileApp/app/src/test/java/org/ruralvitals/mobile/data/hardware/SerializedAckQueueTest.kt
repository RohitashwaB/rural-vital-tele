package org.ruralvitals.mobile.data.hardware

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SerializedAckQueueTest {

    @Test
    fun emptyQueueDispatchesNothingBeforeSyncAcceptance() {
        val queue = SerializedAckQueue()
        assertFalse(queue.hasPending())
        assertEquals(0, queue.pendingCount())
        assertNull(queue.nextToDispatch())
    }

    @Test
    fun multipleAcksDispatchStrictlyOneAtATime() {
        val queue = SerializedAckQueue()
        queue.enqueue("enc-1")
        queue.enqueue("enc-2")
        queue.enqueue("enc-3")
        assertEquals(3, queue.pendingCount())

        // First write dispatched; subsequent dispatches must block until callback
        assertEquals("enc-1", queue.nextToDispatch())
        assertNull(queue.nextToDispatch())

        // Success advances to the next pending ACK
        assertTrue(queue.onWriteCompleted(true))
        assertEquals(2, queue.pendingCount())
        assertEquals("enc-2", queue.nextToDispatch())
        assertNull(queue.nextToDispatch())

        assertTrue(queue.onWriteCompleted(true))
        assertEquals("enc-3", queue.nextToDispatch())
        assertFalse(queue.onWriteCompleted(true))
        assertEquals(0, queue.pendingCount())
        assertNull(queue.nextToDispatch())
    }

    @Test
    fun failedWriteAndDisconnectRetainUnconfirmedAckForRetry() {
        val queue = SerializedAckQueue()
        queue.enqueue("enc-1")
        queue.enqueue("enc-2")

        assertEquals("enc-1", queue.nextToDispatch())
        // Failure keeps enc-1 in pendingIds and does not tight-loop
        assertFalse(queue.onWriteCompleted(false))
        assertEquals(2, queue.pendingCount())

        // Retrying dispatches enc-1 again
        assertEquals("enc-1", queue.nextToDispatch())
        queue.onDisconnected()
        assertEquals(2, queue.pendingCount())
        assertEquals("enc-1", queue.nextToDispatch())

        // Write start failure releases inFlightId without dropping enc-1
        queue.onWriteStartFailed("enc-1")
        assertEquals(2, queue.pendingCount())
        assertEquals("enc-1", queue.nextToDispatch())
        assertTrue(queue.onWriteCompleted(true))
        assertEquals("enc-2", queue.nextToDispatch())
    }
}
