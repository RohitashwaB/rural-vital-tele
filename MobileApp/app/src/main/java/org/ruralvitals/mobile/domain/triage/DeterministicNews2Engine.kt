package org.ruralvitals.mobile.domain.triage

import org.ruralvitals.mobile.domain.model.News2Inputs
import org.ruralvitals.mobile.domain.model.News2Score
import org.ruralvitals.mobile.domain.model.TriageTier
import org.ruralvitals.mobile.domain.model.VitalsFrame
import javax.inject.Inject
import javax.inject.Singleton

data class TriageEvaluation(
    val score: News2Score,
    val heartRateSubscore: Int,
    val tier: TriageTier,
    val redFlagReasons: List<String>
)

@Singleton
class DeterministicNews2Engine @Inject constructor() {

    companion object {
        const val MASK_RESP = 1 shl 0
        const val MASK_SPO2 = 1 shl 1
        const val MASK_O2 = 1 shl 2
        const val MASK_SBP = 1 shl 3
        const val MASK_HR = 1 shl 4
        const val MASK_TEMP = 1 shl 5
        const val MASK_AVPU = 1 shl 6
    }

    fun evaluate(vitals: VitalsFrame, inputs: News2Inputs): TriageEvaluation {
        val reasons = mutableListOf<String>()

        val respSub = scoreRespiratoryRate(inputs.respiratoryRateBpm)
        if (respSub == 3) reasons.add("Critical Respiratory Rate (${inputs.respiratoryRateBpm} bpm)")

        val spo2Sub = scoreSpo2Scale1(vitals.spo2Pct)
        if (spo2Sub == 3) reasons.add("Critical Hypoxemia (SpO2 ${vitals.spo2Pct}%)")

        val o2Sub = if (inputs.supplementalOxygen) 2 else 0

        val sbpSub = scoreSystolicBp(vitals.systolicBpMmHg)
        if (sbpSub == 3) reasons.add("Critical Systolic BP (${vitals.systolicBpMmHg} mmHg)")

        val hrSub = scoreHeartRate(vitals.heartRateBpm)
        if (hrSub == 3) reasons.add("Critical Heart Rate (${vitals.heartRateBpm} bpm)")

        val tempSub = scoreTemperature(vitals.bodyTempC)
        if (tempSub == 3) reasons.add("Critical Temperature (${vitals.bodyTempC}°C)")

        val avpuSub = scoreAcvpu(inputs.consciousnessAcvpu)
        if (avpuSub == 3) reasons.add("Altered Consciousness (${inputs.consciousnessAcvpu.uppercase()})")

        val total = respSub + spo2Sub + o2Sub + sbpSub + hrSub + tempSub + avpuSub

        var mask = 0
        if (respSub > 0) mask = mask or MASK_RESP
        if (spo2Sub > 0) mask = mask or MASK_SPO2
        if (o2Sub > 0) mask = mask or MASK_O2
        if (sbpSub > 0) mask = mask or MASK_SBP
        if (hrSub > 0) mask = mask or MASK_HR
        if (tempSub > 0) mask = mask or MASK_TEMP
        if (avpuSub > 0) mask = mask or MASK_AVPU

        val hasSingleParamThree = listOf(respSub, spo2Sub, sbpSub, hrSub, tempSub, avpuSub).any { it >= 3 }
        val tier = when {
            total >= 7 || hasSingleParamThree -> TriageTier.RED
            total >= 5 -> TriageTier.YELLOW
            else -> TriageTier.GREEN
        }

        if (total >= 7 && reasons.isEmpty()) {
            reasons.add("Aggregate NEWS2 Score $total (High Clinical Risk)")
        }

        return TriageEvaluation(
            score = News2Score(
                totalScore = total,
                respSubscore = respSub,
                spo2Subscore = spo2Sub,
                sbpSubscore = sbpSub,
                tempSubscore = tempSub,
                avpuSubscore = avpuSub,
                o2Subscore = o2Sub,
                triggeredParamMask = mask
            ),
            heartRateSubscore = hrSub,
            tier = tier,
            redFlagReasons = reasons
        )
    }

    fun scoreRespiratoryRate(rr: Int): Int = when {
        rr <= 8 -> 3
        rr in 9..11 -> 1
        rr in 12..20 -> 0
        rr in 21..24 -> 2
        else -> 3
    }

    fun scoreSpo2Scale1(spo2: Int): Int = when {
        spo2 <= 91 -> 3
        spo2 in 92..93 -> 2
        spo2 in 94..95 -> 1
        else -> 0
    }

    fun scoreSystolicBp(sbp: Int): Int = when {
        sbp <= 90 -> 3
        sbp in 91..100 -> 2
        sbp in 101..110 -> 1
        sbp in 111..219 -> 0
        else -> 3
    }

    fun scoreHeartRate(hr: Int): Int = when {
        hr <= 0 -> 0
        hr <= 40 -> 3
        hr in 41..50 -> 1
        hr in 51..90 -> 0
        hr in 91..110 -> 1
        hr in 111..130 -> 2
        else -> 3
    }

    fun scoreTemperature(tempC: Double): Int = when {
        tempC <= 0.0 -> 0
        tempC <= 35.0 -> 3
        tempC <= 36.0 -> 1
        tempC <= 38.0 -> 0
        tempC <= 39.0 -> 1
        else -> 2
    }

    fun scoreAcvpu(acvpu: String): Int =
        if (acvpu.trim().uppercase() == "A" || acvpu.trim().uppercase() == "ALERT") 0 else 3
}
