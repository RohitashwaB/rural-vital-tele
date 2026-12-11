package org.ruralvitals.mobile.data.hardware
import kotlinx.coroutines.delay
data class FakeReading(val spo2:Int,val pulse:Int,val temperature:Double,val systolic:Int,val diastolic:Int,val respiratoryRate:Int)
class FakeVitalsDeviceManager {
 suspend fun connect():Boolean { delay(700); return true }
 suspend fun read():FakeReading { delay(500); return FakeReading(97,82,36.8,118,76,16) }
}
