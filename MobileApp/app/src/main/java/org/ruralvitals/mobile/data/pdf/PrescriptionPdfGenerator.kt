package org.ruralvitals.mobile.data.pdf

import android.content.ContentValues
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.pdf.PdfDocument
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.core.content.FileProvider
import dagger.hilt.android.qualifiers.ApplicationContext
import org.ruralvitals.mobile.data.local.NearbyHealthcareProvider
import org.ruralvitals.mobile.data.local.PatientRegistrationProfile
import org.ruralvitals.mobile.data.local.SavedPrescription
import org.ruralvitals.mobile.data.security.SessionTokenStore
import java.io.File
import java.io.FileOutputStream
import javax.inject.Inject
import javax.inject.Singleton

data class PdfExportResult(
    val success: Boolean,
    val fileName: String,
    val displayLocation: String,
    val fileUri: Uri? = null,
    val errorMessage: String? = null
)

@Singleton
class PrescriptionPdfGenerator @Inject constructor(
    @ApplicationContext private val context: Context,
    private val tokenStore: SessionTokenStore
) {
    fun exportPrescriptionPdf(
        rx: SavedPrescription,
        profile: PatientRegistrationProfile?,
        nearbyProviders: List<NearbyHealthcareProvider>
    ): PdfExportResult {
        val safeCode = rx.prescriptionId.take(8).uppercase()
        val fileName = "RuralVitals_Prescription_$safeCode.pdf"

        val document = PdfDocument()
        try {
            // Standard A4 size in points (595 x 842)
            val pageInfo = PdfDocument.PageInfo.Builder(595, 842, 1).create()
            val page = document.startPage(pageInfo)
            val canvas = page.canvas

            val bgPaint = Paint().apply { color = Color.WHITE }
            canvas.drawRect(0f, 0f, 595f, 842f, bgPaint)

            // Header Banner (Clinical Teal #0F766E)
            val headerPaint = Paint().apply { color = Color.rgb(15, 118, 110) }
            canvas.drawRect(0f, 0f, 595f, 86f, headerPaint)

            val titlePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.WHITE
                textSize = 18f
                typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            }
            val subHeaderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.rgb(204, 251, 241)
                textSize = 11f
            }
            canvas.drawText("RURAL VITALS TELE-TRIAGE • E-PRESCRIPTION", 36f, 38f, titlePaint)
            val facilityName = tokenStore.getCurrentSession()?.facilityName?.takeIf { it.isNotBlank() }
                ?: "Rural Vitals Referral Network"
            canvas.drawText("$facilityName", 36f, 58f, subHeaderPaint)
            canvas.drawText("Rx ID: $safeCode  |  Issued: ${rx.issuedAtIso.take(16).replace('T', ' ')} UTC", 36f, 75f, subHeaderPaint)

            val sectionPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.rgb(15, 118, 110)
                textSize = 12f
                typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            }
            val bodyBoldPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.rgb(15, 23, 42)
                textSize = 11f
                typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            }
            val bodyPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.rgb(30, 41, 59)
                textSize = 10.5f
            }
            val mutedPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.rgb(100, 116, 139)
                textSize = 9.5f
            }
            val dividerPaint = Paint().apply {
                color = Color.rgb(203, 213, 225)
                strokeWidth = 1f
            }
            val cardFillPaint = Paint().apply {
                color = Color.rgb(248, 250, 252)
            }

            var y = 112f

            // Patient Information Box
            canvas.drawRect(36f, y - 14f, 559f, y + 78f, cardFillPaint)
            canvas.drawText("PATIENT DETAILS", 46f, y, sectionPaint)
            y += 17f

            val resolvedName = profile?.fullName?.takeIf { it.isNotBlank() } ?: rx.patientName
            val resolvedId = profile?.patientId?.takeIf { it.isNotBlank() } ?: rx.patientId
            val resolvedAgeSex = profile?.let { "${it.age} yrs / ${it.gender}" }
                ?: rx.patientAgeGender.ifBlank { "Adult / Outpatient" }
            val resolvedBlood = profile?.bloodGroup?.takeIf { it.isNotBlank() } ?: "Not Recorded"
            val resolvedPhone = profile?.phoneNumber?.takeIf { it.isNotBlank() }
                ?: rx.patientPhone.ifBlank { "N/A" }
            val resolvedAddress = profile?.formattedAddress()?.takeIf { it.isNotBlank() }
                ?: rx.patientAddress.ifBlank { "Rural Catchment Area" }

            canvas.drawText("Name: $resolvedName   (Patient ID: $resolvedId)", 46f, y, bodyBoldPaint)
            y += 15f
            canvas.drawText("Age/Gender: $resolvedAgeSex   |   Blood Group: $resolvedBlood   |   Phone: $resolvedPhone", 46f, y, bodyPaint)
            y += 15f
            y = drawWrappedText(
                canvas = canvas,
                text = "Address: $resolvedAddress",
                x = 46f,
                startY = y,
                maxWidth = 500f,
                paint = bodyPaint,
                lineHeight = 14f
            )

            y += 16f
            canvas.drawLine(36f, y, 559f, y, dividerPaint)
            y += 18f

            // Prescribing Physician & Acuity
            canvas.drawText("PRESCRIBING PHYSICIAN & CLINICAL TRIAGE", 36f, y, sectionPaint)
            y += 17f
            canvas.drawText("Physician: ${rx.doctorName}  [${rx.doctorId}]   |   Triage Acuity Tier: ${rx.triageTier}", 36f, y, bodyBoldPaint)
            y += 15f
            if (rx.vitalsSummary.isNotBlank()) {
                y = drawWrappedText(
                    canvas = canvas,
                    text = "Recorded Vitals: ${rx.vitalsSummary}",
                    x = 36f,
                    startY = y,
                    maxWidth = 520f,
                    paint = bodyPaint,
                    lineHeight = 14f
                )
            }

            y += 12f
            canvas.drawLine(36f, y, 559f, y, dividerPaint)
            y += 20f

            // Rx Section
            val rxSymbolPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.rgb(15, 118, 110)
                textSize = 20f
                typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            }
            canvas.drawText("Rx  PRESCRIBED MEDICATIONS", 36f, y, rxSymbolPaint)
            y += 22f

            y = drawWrappedText(
                canvas = canvas,
                text = rx.drugAndStrength,
                x = 44f,
                startY = y,
                maxWidth = 510f,
                paint = bodyBoldPaint,
                lineHeight = 16f
            )

            y += 12f
            canvas.drawText("DOSAGE / ADMINISTRATION (SIG):", 36f, y, sectionPaint)
            y += 16f
            y = drawWrappedText(
                canvas = canvas,
                text = rx.dosageSig,
                x = 44f,
                startY = y,
                maxWidth = 510f,
                paint = bodyPaint,
                lineHeight = 15f
            )

            y += 14f
            canvas.drawText("CLINICAL ADVICE & FOLLOW-UP INSTRUCTIONS:", 36f, y, sectionPaint)
            y += 16f
            y = drawWrappedText(
                canvas = canvas,
                text = rx.clinicalNotes.ifBlank { "Follow physician advice and return if symptoms worsen." },
                x = 44f,
                startY = y,
                maxWidth = 510f,
                paint = bodyPaint,
                lineHeight = 15f
            )

            // Nearby Healthcare Emergency Contacts Box near bottom
            val contactBoxTop = maxOf(y + 22f, 640f)
            if (contactBoxTop < 775f) {
                canvas.drawRect(36f, contactBoxTop, 559f, 792f, cardFillPaint)
                var cy = contactBoxTop + 16f
                canvas.drawText("NEARBY HEALTHCARE & EMERGENCY HELPLINE NUMBERS", 46f, cy, sectionPaint)
                cy += 15f
                nearbyProviders.take(3).forEach { prov ->
                    if (cy < 785f) {
                        canvas.drawText(
                            "• ${prov.facilityName} (${prov.upazila}): ${prov.phoneNumber}",
                            46f,
                            cy,
                            bodyPaint
                        )
                        cy += 14f
                    }
                }
            }

            // Footer
            canvas.drawLine(36f, 804f, 559f, 804f, dividerPaint)
            canvas.drawText(
                "Offline-First Clinical Record • Rural Vitals Mobile • Emergency Helpline: 999 / 16263",
                36f,
                820f,
                mutedPaint
            )

            document.finishPage(page)

            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, fileName)
                    put(MediaStore.Downloads.MIME_TYPE, "application/pdf")
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                val resolver = context.contentResolver
                val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    ?: throw IllegalStateException("Unable to create Downloads entry")
                resolver.openOutputStream(uri)?.use { out ->
                    document.writeTo(out)
                } ?: throw IllegalStateException("Unable to open PDF output stream")
                values.clear()
                values.put(MediaStore.Downloads.IS_PENDING, 0)
                resolver.update(uri, values, null, null)

                PdfExportResult(
                    success = true,
                    fileName = fileName,
                    displayLocation = "Downloads/$fileName",
                    fileUri = uri
                )
            } else {
                val dir = context.getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS) ?: context.filesDir
                if (!dir.exists()) dir.mkdirs()
                val outFile = File(dir, fileName)
                FileOutputStream(outFile).use { out ->
                    document.writeTo(out)
                }
                val contentUri = FileProvider.getUriForFile(
                    context,
                    "${context.packageName}.fileprovider",
                    outFile
                )
                PdfExportResult(
                    success = true,
                    fileName = fileName,
                    displayLocation = outFile.absolutePath,
                    fileUri = contentUri
                )
            }
        } catch (t: Throwable) {
            return PdfExportResult(
                success = false,
                fileName = fileName,
                displayLocation = "",
                errorMessage = t.message ?: "PDF export failed"
            )
        } finally {
            document.close()
        }
    }

    private fun drawWrappedText(
        canvas: Canvas,
        text: String,
        x: Float,
        startY: Float,
        maxWidth: Float,
        paint: Paint,
        lineHeight: Float
    ): Float {
        var y = startY
        val paragraphs = text.split("\n")
        for (para in paragraphs) {
            val words = para.split(" ")
            var line = StringBuilder()
            for (word in words) {
                val candidate = if (line.isEmpty()) word else "$line $word"
                if (paint.measureText(candidate) <= maxWidth) {
                    line = StringBuilder(candidate)
                } else {
                    canvas.drawText(line.toString(), x, y, paint)
                    y += lineHeight
                    line = StringBuilder(word)
                }
            }
            if (line.isNotEmpty()) {
                canvas.drawText(line.toString(), x, y, paint)
                y += lineHeight
            }
        }
        return y
    }
}
