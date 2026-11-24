import Capacitor
import DeviceCheck
import FirebaseAppCheck
import FirebaseCore
import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

private final class FieldPulseProviderFactory: NSObject, AppCheckProviderFactory {
    func createProvider(with app: FirebaseApp) -> AppCheckProvider? {
        if DCAppAttestService.shared.isSupported {
            return AppAttestProvider(app: app)
        }
        return DCDevice.current.isSupported ? DeviceCheckProvider(app: app) : nil
    }
}

@objc(FieldPulseInferencePlugin)
public final class FieldPulseInferencePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "FieldPulseInferencePlugin"
    public let jsName = "FieldPulseInference"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "appCheckToken", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "availability", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "generate", returnType: CAPPluginReturnPromise)
    ]

    @objc func appCheckToken(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard let path = Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist"),
                  let options = FirebaseOptions(contentsOfFile: path),
                  options.bundleID == Bundle.main.bundleIdentifier else {
                call.reject("Native App Check unavailable. Supply the iOS Firebase configuration for this bundle.")
                return
            }
            guard DCAppAttestService.shared.isSupported || DCDevice.current.isSupported else {
                call.reject("Native App Check requires a device with App Attest or DeviceCheck.")
                return
            }
            if FirebaseApp.app() == nil {
                AppCheck.setAppCheckProviderFactory(FieldPulseProviderFactory())
                FirebaseApp.configure(options: options)
            }
            do {
                let result = try await AppCheck.appCheck().token(forcingRefresh: false)
                let expires = Int64(result.expirationDate.timeIntervalSince1970 * 1000)
                guard !result.token.isEmpty, result.expirationDate > Date() else {
                    call.reject("Native App Check returned an invalid or expired token.")
                    return
                }
                call.resolve(["token": result.token, "expireTimeMillis": expires])
            } catch {
                call.reject("Apple device attestation failed.")
            }
        }
    }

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
