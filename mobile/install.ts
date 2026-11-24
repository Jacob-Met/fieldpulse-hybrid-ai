import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const changes = new Map<string, string>();
const {version} = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const match = typeof version === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version);
if (!match) throw new Error('Native version metadata requires a numeric major.minor.patch package version.');
const major = Number(match[1]), minor = Number(match[2]), patch = Number(match[3]);
const versionCode = major * 1_000_000 + minor * 1_000 + patch;
if (!Number.isSafeInteger(versionCode) || versionCode < 1 || versionCode > 2_100_000_000 || minor >= 1000 || patch >= 1000) {
  throw new Error('Package version exceeds the distinct positive Android versionCode range.');
}
async function versionSetting(path: string, pattern: RegExp, value: string, expected: number) {
  const source = changes.get(path) ?? await readFile(join(root, path), 'utf8');
  let count = 0;
  const updated = source.replace(pattern, (_, prefix: string, suffix: string) => {
    count++;
    return prefix + value + suffix;
  });
  if (count !== expected) throw new Error(`Unexpected native version settings in ${path}.`);
  if (source !== updated) changes.set(path, updated);
}
async function edit(path: string, before: string, after: string, all = false) {
  const source = changes.get(path) ?? await readFile(join(root, path), 'utf8');
  if (source.includes(after)) return;
  if (!source.includes(before)) throw new Error(`Unknown native template at ${path}. Apply the FieldPulse integration manually.`);
  changes.set(path, all ? source.replaceAll(before, after) : source.replace(before, after));
}
async function installSource(from: string, to: string, original?: string, previousSHA?: string) {
  const desired = await readFile(join(import.meta.dir, from), 'utf8');
  let existing = '';
  try { existing = await readFile(join(root, to), 'utf8'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  if (existing === desired) return;
  if (existing && existing.trim() !== original && createHash('sha256').update(existing).digest('hex') !== previousSHA) throw new Error(`Existing custom source at ${to}. Merge ${from} manually.`);
  changes.set(to, desired);
}
const android = 'android/app/src/main/java/app/fieldpulse/inspector';
await installSource('android/MainActivity.java', `${android}/MainActivity.java`, 'package app.fieldpulse.inspector;\n\nimport com.getcapacitor.BridgeActivity;\n\npublic class MainActivity extends BridgeActivity {}');
await installSource('android/FieldPulseInferencePlugin.kt', `${android}/FieldPulseInferencePlugin.kt`, undefined, '75d94d7ea12e4e24d8eccbf6c8462cbfecb0b4869df0b042374a7b5b17a8d4f0');
await edit('android/build.gradle', "classpath 'com.android.tools.build:gradle:8.13.0'", "classpath 'com.android.tools.build:gradle:8.13.2'\n        classpath 'org.jetbrains.kotlin:kotlin-gradle-plugin:2.3.21'");
await edit('android/variables.gradle', 'minSdkVersion = 24', 'minSdkVersion = 26');
await edit('android/app/build.gradle', "apply plugin: 'com.android.application'", "apply plugin: 'com.android.application'\napply plugin: 'org.jetbrains.kotlin.android'\n\nkotlin {\n    compilerOptions { jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_21 }\n}");
await edit('android/app/build.gradle', "implementation project(':capacitor-android')", "implementation project(':capacitor-android')\n    implementation 'com.google.mlkit:genai-prompt:1.0.0-beta4'\n    implementation 'org.jetbrains.kotlinx:kotlinx-coroutines-core:1.10.2'");
await installSource('ios/FieldPulseInference.swift', 'ios/App/App/FieldPulseInference.swift', undefined, 'babdee8f2bdb190f3fea829ef68e235406f5c1de57515b8458e0e825ca8abd42');
await edit('ios/App/App/Base.lproj/Main.storyboard', 'customClass="CAPBridgeViewController" customModule="Capacitor"', 'customClass="FieldPulseBridgeViewController" customModule="App" customModuleProvider="target"');
const project = 'ios/App/App.xcodeproj/project.pbxproj';
const buildID = 'B9D80C8A043A4A29BAA8BE01';
const fileID = 'B9D80C8A043A4A29BAA8BE02';
await edit(project, '/* Begin PBXBuildFile section */', `/* Begin PBXBuildFile section */\n\t\t${buildID} /* FieldPulseInference.swift in Sources */ = {isa = PBXBuildFile; fileRef = ${fileID} /* FieldPulseInference.swift */; };`);
await edit(project, '/* Begin PBXFileReference section */', `/* Begin PBXFileReference section */\n\t\t${fileID} /* FieldPulseInference.swift */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = FieldPulseInference.swift; sourceTree = "<group>"; };`);
await edit(project, '504EC3071FED79650016851F /* AppDelegate.swift */,', `504EC3071FED79650016851F /* AppDelegate.swift */,\n\t\t\t\t${fileID} /* FieldPulseInference.swift */,`);
await edit(project, '504EC3081FED79650016851F /* AppDelegate.swift in Sources */,', `504EC3081FED79650016851F /* AppDelegate.swift in Sources */,\n\t\t\t\t${buildID} /* FieldPulseInference.swift in Sources */,`);
await edit('android/app/build.gradle', "implementation 'org.jetbrains.kotlinx:kotlinx-coroutines-core:1.10.2'",
  "implementation 'org.jetbrains.kotlinx:kotlinx-coroutines-core:1.10.2'\n    implementation platform('com.google.firebase:firebase-bom:35.2.0')\n    implementation 'com.google.firebase:firebase-appcheck-playintegrity'");
await installSource('ios/FieldPulse.entitlements', 'ios/App/App/FieldPulse.entitlements');
await edit('ios/App/App/Info.plist', '<key>CFBundleDevelopmentRegion</key>',
  '<key>NSCameraUsageDescription</key>\n\t<string>Capture site photos to attach to an inspection.</string>\n\t<key>NSPhotoLibraryUsageDescription</key>\n\t<string>Choose site photos to attach to an inspection.</string>\n\t<key>CFBundleDevelopmentRegion</key>');
await edit(project, 'CODE_SIGN_STYLE = Automatic;', 'CODE_SIGN_ENTITLEMENTS = App/FieldPulse.entitlements;\n\t\t\t\tCODE_SIGN_STYLE = Automatic;', true);
// Link products on the App target. Capacitor regenerates CapApp-SPM/Package.swift on sync.
const packageID = 'B9D80C8A043A4A29BAA8BE10';
const products = [
  {name:'FirebaseCore', ref:'B9D80C8A043A4A29BAA8BE11', build:'B9D80C8A043A4A29BAA8BE12'},
  {name:'FirebaseAppCheck', ref:'B9D80C8A043A4A29BAA8BE13', build:'B9D80C8A043A4A29BAA8BE14'}
];
const endBuild = '/* End PBXBuildFile section */';
const endProducts = '/* End XCSwiftPackageProductDependency section */';
await edit(project, endBuild, products.map(p => `\t\t${p.build} /* ${p.name} in Frameworks */ = {isa = PBXBuildFile; productRef = ${p.ref} /* ${p.name} */; };`).join('\n') + '\n' + endBuild);
await edit(project, endProducts, products.map(p => `\t\t${p.ref} /* ${p.name} */ = {isa = XCSwiftPackageProductDependency; package = ${packageID}; productName = ${p.name}; };`).join('\n') + '\n' + endProducts);
const frameworkRef = '4D22ABE92AF431CB00220026 /* CapApp-SPM in Frameworks */,';
const productRef = '4D22ABE82AF431CB00220026 /* CapApp-SPM */,';
await edit(project, frameworkRef, frameworkRef + products.map(p => `\n\t\t\t\t${p.build} /* ${p.name} in Frameworks */,`).join(''));
await edit(project, productRef, productRef + products.map(p => `\n\t\t\t\t${p.ref} /* ${p.name} */,`).join(''));
const localRef = 'D4C12C0A2AAA248700AAC8A2 /* XCLocalSwiftPackageReference "CapApp-SPM" */,';
await edit(project, localRef, localRef + '\n\t\t\t\t' + packageID + ' /* firebase-ios-sdk */,');
const localSection = '/* End XCLocalSwiftPackageReference section */';
await edit(project, localSection, localSection + `\n\n/* Begin XCRemoteSwiftPackageReference section */\n\t\t${packageID} /* firebase-ios-sdk */ = {isa = XCRemoteSwiftPackageReference; repositoryURL = "https://github.com/firebase/firebase-ios-sdk.git"; requirement = {kind = exactVersion; version = 13.2.0; }; };\n/* End XCRemoteSwiftPackageReference section */`);
await versionSetting('android/app/build.gradle', /^(\s*versionCode[ \t]+)\d+([ \t]*)$/gm, String(versionCode), 1);
await versionSetting('android/app/build.gradle', /^(\s*versionName[ \t]+")[^"]+("[ \t]*)$/gm, version, 1);
await versionSetting(project, /^(\s*MARKETING_VERSION = )[^;]+(;[ \t]*)$/gm, version, 2);
await versionSetting(project, /^(\s*CURRENT_PROJECT_VERSION = )[^;]+(;[ \t]*)$/gm, version, 2);
for (const [path, value] of changes) await writeFile(join(root, path), value);
console.log(`FieldPulse native bridges installed (${changes.size} changed files).`);
