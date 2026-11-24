package app.fieldpulse.inspector

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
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
