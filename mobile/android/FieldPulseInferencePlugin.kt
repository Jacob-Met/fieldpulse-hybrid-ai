package app.fieldpulse.inspector

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.appcheck.FirebaseAppCheck
import com.google.firebase.appcheck.playintegrity.PlayIntegrityAppCheckProviderFactory
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.prompt.Generation
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

@CapacitorPlugin(name = "FieldPulseInference")
class FieldPulseInferencePlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val model = lazy { Generation.getClient() }

    private val attestation: FirebaseAppCheck? by lazy {
        val options = FirebaseOptions.fromResource(context) ?: return@lazy null
        val app = FirebaseApp.getApps(context).firstOrNull { it.name == FirebaseApp.DEFAULT_APP_NAME }
            ?: FirebaseApp.initializeApp(context, options)
        FirebaseAppCheck.getInstance(app).apply {
            installAppCheckProviderFactory(PlayIntegrityAppCheckProviderFactory.getInstance())
            setTokenAutoRefreshEnabled(false)
        }
    }

    @PluginMethod
    fun appCheckToken(call: PluginCall) {
        try {
            val appCheck = attestation
            if (appCheck == null) {
                call.reject("Native App Check unavailable. Supply the Android Firebase configuration.")
                return
            }
            appCheck.getAppCheckToken(false)
                .addOnSuccessListener { result ->
                    if (result.token.isBlank() || result.expireTimeMillis <= System.currentTimeMillis()) {
                        call.reject("Native App Check returned an invalid or expired token.")
                    } else {
                        call.resolve(JSObject().put("token", result.token).put("expireTimeMillis", result.expireTimeMillis))
                    }
                }
                .addOnFailureListener { call.reject("Play Integrity attestation failed.") }
        } catch (error: Exception) {
            call.reject("Native App Check initialization failed.")
        }
    }

    @PluginMethod
    fun availability(call: PluginCall) {
        scope.launch {
            val ready = runCatching { model.value.checkStatus() == FeatureStatus.AVAILABLE }.getOrDefault(false)
            call.resolve(JSObject().put("status", if (ready) "available" else "unavailable"))
        }
    }

    @PluginMethod
    fun generate(call: PluginCall) {
        val prompt = call.getString("prompt")
        if (prompt.isNullOrBlank() || prompt.length > 24000) {
            call.reject("Invalid inference prompt.")
            return
        }
        scope.launch {
            try {
                val client = model.value
                check(client.checkStatus() == FeatureStatus.AVAILABLE)
                val text = client.generateContent(prompt).candidates.firstOrNull()?.text
                require(!text.isNullOrBlank())
                call.resolve(JSObject().put("text", text))
            } catch (error: Exception) {
                call.reject("On-device generation is unavailable.")
            }
        }
    }

    override fun handleOnDestroy() {
        scope.cancel()
        if (model.isInitialized()) model.value.close()
        super.handleOnDestroy()
    }
}
