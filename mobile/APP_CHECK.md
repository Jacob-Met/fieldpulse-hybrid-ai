# Native App Check provisioning

The Capacitor shell supplies an attestation token to the Firebase JavaScript custom provider when a signed-in inspector requests cloud processing. Local capture and on-device inference work independently of native Firebase configuration. The native bridge returns the SDK token and its actual expiration in Unix milliseconds. Native attestation errors leave the cloud operation pending.

## Android

1. Register the application ID `app.fieldpulse.inspector` in the same Firebase project as the web client. Register the release signing certificate’s SHA-256 fingerprint. Link that Google Cloud project in Play Console’s Play Integrity configuration.
2. Download the matching `google-services.json` to `android/app/google-services.json`. The Android Gradle Google Services plugin creates Firebase resources when this file is present.
3. In Firebase App Check, register the Android app for Play Integrity and configure integrity verdicts for the distribution channel you actually test.
4. Run `bun mobile/install.ts`, `bun run native:sync`, then build and sign with the Android SDK. Test a cloud escalation on the registered physical device or supported Play testing track.

The installer links Firebase BoM 35.2.0 and the Play Integrity provider. The plugin requests a cached or renewed token using `getAppCheckToken(false)`. Configuration and token acquisition occur when the cloud route requests attestation. [Android setup](https://firebase.google.com/docs/app-check/android/play-integrity-provider) · [App Check token fields](https://firebase.google.com/docs/reference/android/com/google/firebase/appcheck/AppCheckToken)

## iOS

1. Register the exact app bundle identifier in the same Firebase project as the web client. In Xcode, add the downloaded `GoogleService-Info.plist` to the **App** target’s Copy Bundle Resources. Both native configuration filenames are git-ignored.
2. Enable App Attest for the app ID and provisioning profile in the Apple Developer account. The installer links FirebaseCore and FirebaseAppCheck from Firebase Apple SDK 13.2.0 and sets the app target’s App Attest entitlement to `production`, as required by Firebase.
3. Register the iOS app for App Attest in Firebase App Check. Configure DeviceCheck for eligible devices that lack App Attest support. Supply the DeviceCheck credential through the Firebase console.
4. Run `bun mobile/install.ts` and `bun run native:sync`. Open the Xcode project, resolve packages, select the signing team and build for a supported physical device. Verify cloud access and App Check metrics in the matching project.

The provider factory selects App Attest when the hardware supports it, then DeviceCheck on supported fallback devices. The plugin checks the bundled configuration and its bundle ID before initializing Firebase. [Apple App Attest setup](https://firebase.google.com/docs/app-check/ios/app-attest-provider) · [DeviceCheck setup](https://firebase.google.com/docs/app-check/ios/devicecheck-provider) · [Token API](https://firebase.google.com/docs/reference/swift/firebaseappcheck/api/reference/Classes/AppCheck)

## Verification

Use a correctly provisioned, signed device build for native attestation. The shipped native configuration uses production providers. The desktop Chromium suite exercises the web routes. The unit tests in `tests/native-bridge.test.ts` exercise token transport and rejection cases with explicit stubs. Use App Check metrics for a staged rollout before enabling enforcement on production services.
