package app.pithos.android

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.health.connect.client.PermissionController

/**
 * Pithos for Android: the Pithos web app in a WebView, plus a bridge to Health Connect
 * (window.PithosAndroid) so the Today screen can send meals and water to Samsung Health.
 */
class MainActivity : ComponentActivity() {
    companion object {
        const val HOST = "armaankazemi.github.io"
        const val START_URL = "https://armaankazemi.github.io/MacroTracker/"
    }

    private lateinit var web: WebView
    private lateinit var health: HealthBridge

    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private val pickFiles = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(r.resultCode, r.data))
        fileCallback = null
    }

    private var pendingCamera: PermissionRequest? = null
    private val cameraPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        pendingCamera?.let { if (ok) it.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) else it.deny() }
        pendingCamera = null
    }

    val healthPermissions = registerForActivityResult(PermissionController.createRequestPermissionResultContract()) { granted ->
        health.onPermissionResult(granted)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.parseColor("#12110E")
        window.navigationBarColor = Color.parseColor("#12110E")

        web = WebView(this)
        web.setBackgroundColor(Color.parseColor("#12110E"))
        setContentView(web)
        health = HealthBridge(this, web)

        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                if (url.host == HOST) return false
                // Links to other sites open in the browser
                runCatching { startActivity(Intent(Intent.ACTION_VIEW, url)) }
                return true
            }
            override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
                health.pageHost = url?.let { Uri.parse(it).host }
            }
            override fun onPageFinished(view: WebView, url: String?) {
                health.pageHost = url?.let { Uri.parse(it).host }
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                return try {
                    pickFiles.launch(params.createIntent()); true
                } catch (e: Exception) {
                    fileCallback = null; false
                }
            }
            // The barcode scanner asks for the camera
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread {
                    val wantsCamera = PermissionRequest.RESOURCE_VIDEO_CAPTURE in request.resources
                    if (request.origin.host != HOST || !wantsCamera) { request.deny(); return@runOnUiThread }
                    if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                        request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                    } else {
                        pendingCamera = request
                        cameraPermission.launch(Manifest.permission.CAMERA)
                    }
                }
            }
        }
        web.addJavascriptInterface(health, "PithosAndroid")

        if (savedInstanceState != null) web.restoreState(savedInstanceState) else web.loadUrl(START_URL)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (web.canGoBack()) web.goBack() else finish()
            }
        })
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }
}
