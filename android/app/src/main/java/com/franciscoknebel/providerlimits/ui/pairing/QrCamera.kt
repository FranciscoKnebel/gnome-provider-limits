package com.franciscoknebel.providerlimits.ui.pairing

import android.view.WindowManager
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.franciscoknebel.providerlimits.R
import com.google.zxing.BarcodeFormat
import com.google.zxing.DecodeHintType
import com.google.zxing.client.android.Intents
import com.journeyapps.barcodescanner.BarcodeCallback
import com.journeyapps.barcodescanner.BarcodeResult
import com.journeyapps.barcodescanner.CameraPreview
import com.journeyapps.barcodescanner.DecoratedBarcodeView
import com.journeyapps.barcodescanner.DefaultDecoderFactory

@Composable
internal fun QrCamera(onScanned: (String) -> Unit, onError: () -> Unit, onCancel: () -> Unit) {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val window = LocalActivity.current?.window
    val scanned by rememberUpdatedState(onScanned)
    val failed by rememberUpdatedState(onError)
    val instruction = stringResource(R.string.scan_qr_instruction)
    val scanner = remember(context) {
        DecoratedBarcodeView(context).apply {
            decoderFactory = DefaultDecoderFactory(
                listOf(BarcodeFormat.QR_CODE),
                mapOf(DecodeHintType.TRY_HARDER to true),
                null,
                Intents.Scan.NORMAL_SCAN,
            )
            barcodeView.addStateListener(object : CameraPreview.StateListener {
                override fun previewSized() = Unit
                override fun previewStarted() = Unit
                override fun previewStopped() = Unit
                override fun cameraClosed() = Unit
                override fun cameraError(error: Exception) = failed()
            })
            decodeSingle(object : BarcodeCallback {
                override fun barcodeResult(result: BarcodeResult) = scanned(result.text)
            })
        }
    }

    DisposableEffect(scanner, lifecycle, window) {
        val secure = WindowManager.LayoutParams.FLAG_SECURE
        val wasSecure = ((window?.attributes?.flags ?: 0) and secure) != 0
        window?.addFlags(secure)
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_RESUME -> scanner.resume()
                Lifecycle.Event.ON_PAUSE -> scanner.pause()
                else -> Unit
            }
        }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            scanner.pause()
            if (!wasSecure) window?.clearFlags(secure)
        }
    }

    Column(Modifier.fillMaxSize()) {
        AndroidView(
            factory = { scanner },
            update = { it.setStatusText(instruction) },
            modifier = Modifier.fillMaxWidth().weight(1f),
        )
        TextButton(onClick = onCancel) { Text(stringResource(R.string.pairing_cancel)) }
    }
}
