import Capacitor
#if canImport(FoundationModels)
import FoundationModels
#endif

@objc(FieldPulseInferencePlugin)
public final class FieldPulseInferencePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "FieldPulseInferencePlugin"
    public let jsName = "FieldPulseInference"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "availability", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "generate", returnType: CAPPluginReturnPromise)
    ]

    @objc func availability(_ call: CAPPluginCall) {
        #if canImport(FoundationModels)
        if #available(iOS 26.0, *), case .available = SystemLanguageModel.default.availability {
            call.resolve(["status": "available"])
            return
        }
        #endif
        call.resolve(["status": "unavailable"])
    }

    @objc func generate(_ call: CAPPluginCall) {
        guard let prompt = call.getString("prompt"), !prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              prompt.utf16.count <= 24000 else {
            call.reject("Invalid inference prompt.")
            return
        }
        #if canImport(FoundationModels)
        if #available(iOS 26.0, *), case .available = SystemLanguageModel.default.availability {
            Task {
                do {
                    let response = try await LanguageModelSession().respond(to: prompt)
                    call.resolve(["text": response.content])
                } catch {
                    call.reject("On-device generation is unavailable.")
                }
            }
            return
        }
        #endif
        call.reject("On-device generation is unavailable.")
    }
}

@objc(FieldPulseBridgeViewController)
final class FieldPulseBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(FieldPulseInferencePlugin())
    }
}
