package org.ruralvitals.mobile.data.hardware

import android.content.Context
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.core.cameraSelector
import androidx.camera.core.useCases
import androidx.camera.core.bindToLifecycle
import com.google.mlkit.vision.barcode.BarcodeScanner
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.Barcode
import com.google.mlkit.vision.barcode.BarcodeFormat
import com.google.mlkit.vision.common.InputImage
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** CameraX + ML Kit Base45 QR -> raw CBOR fallback scanner. */
class QrFallbackScanner private constructor(context: Context) {

    private val _scanResult = MutableStateFlow<String?>(null)
    val scanResult: StateFlow<String?> = _scanResult.asStateFlow()

    private var scanner: BarcodeScanner? = null

    fun initializeScanner() {
        val options = BarcodeScannerOptions.Builder()
            .setBarcodeFormats(BarcodeFormat.QR_CODE)
            .build()
        scanner = BarcodeScanning.getClient(options)
    }

    suspend fun analyzeImage(image: android.media.Image): String? = withContext(Dispatchers.Default) {
        val inputImage = InputImage.fromMediaImage(image, 0)
        scanner?.process(inputImage)?.addOnSuccessListener { barcodes ->
            barcodes.firstOrNull()?.rawValue?.let { value ->
                _scanResult.value = value
                return@addOnSuccessListener value
            }
        }
        null
    }

    fun bindCamera(cameraProvider: ProcessCameraProvider, lifecycleOwner: androidx.lifecycle.LifecycleOwner) {
        val preview = Preview.Builder().build().also {
            it.setSurfaceProvider(/* surfaceProvider */ null)
        }
        val analysis = ImageAnalysis.Builder().build()
        analysis.setAnalyzer(androidx.camera.core.ImageAnalysis.Builder().build().executor as java.util.concurrent.Executor) { image ->
            // ImageAnalysis.Analyzer stub
            image.close()
        }
        cameraProvider.bindToLifecycle(lifecycleOwner, androidx.camera.core.CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis)
    }

    fun stop() {
        _scanResult.value = null
        scanner = null
    }

    companion object {
        @Volatile private var instance: QrFallbackScanner? = null
        fun get(context: Context): QrFallbackScanner =
            instance ?: synchronized(this) { instance ?: QrFallbackScanner(context.applicationContext).also { instance = it } }
    }
}
