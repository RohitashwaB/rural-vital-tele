package org.ruralvitals.mobile.domain.crypto
enum class CardDemoStatus { DEMO_ONLY, INVALID, UNAVAILABLE }
interface OfflineCardVerifier { fun verify(payload:ByteArray):CardDemoStatus }
class DemoOfflineCardVerifier:OfflineCardVerifier { override fun verify(payload:ByteArray)=CardDemoStatus.DEMO_ONLY }
