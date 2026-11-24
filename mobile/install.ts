import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const changes = new Map<string, string>();
async function edit(path: string, before: string, after: string) {
  const source = changes.get(path) ?? await readFile(join(root, path), 'utf8');
  if (source.includes(after)) return;
  if (!source.includes(before)) throw new Error(`Unknown native template at ${path}. Apply the FieldPulse integration manually.`);
  changes.set(path, source.replace(before, after));
}
async function installSource(from: string, to: string, original?: string) {
  const desired = await readFile(join(import.meta.dir, from), 'utf8');
  let existing = '';
  try { existing = await readFile(join(root, to), 'utf8'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  if (existing === desired) return;
  if (existing && existing.trim() !== original) throw new Error(`Existing custom source at ${to}. Merge ${from} manually.`);
  changes.set(to, desired);
}
const android = 'android/app/src/main/java/app/fieldpulse/inspector';
await installSource('android/MainActivity.java', `${android}/MainActivity.java`, 'package app.fieldpulse.inspector;\n\nimport com.getcapacitor.BridgeActivity;\n\npublic class MainActivity extends BridgeActivity {}');
await installSource('android/FieldPulseInferencePlugin.kt', `${android}/FieldPulseInferencePlugin.kt`);
await edit('android/build.gradle', "classpath 'com.android.tools.build:gradle:8.13.0'", "classpath 'com.android.tools.build:gradle:8.13.2'\n        classpath 'org.jetbrains.kotlin:kotlin-gradle-plugin:2.3.21'");
await edit('android/variables.gradle', 'minSdkVersion = 24', 'minSdkVersion = 26');
await edit('android/app/build.gradle', "apply plugin: 'com.android.application'", "apply plugin: 'com.android.application'\napply plugin: 'org.jetbrains.kotlin.android'\n\nkotlin {\n    compilerOptions { jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_21 }\n}");
await edit('android/app/build.gradle', "implementation project(':capacitor-android')", "implementation project(':capacitor-android')\n    implementation 'com.google.mlkit:genai-prompt:1.0.0-beta4'\n    implementation 'org.jetbrains.kotlinx:kotlinx-coroutines-core:1.10.2'");
await installSource('ios/FieldPulseInference.swift', 'ios/App/App/FieldPulseInference.swift');
await edit('ios/App/App/Base.lproj/Main.storyboard', 'customClass="CAPBridgeViewController" customModule="Capacitor"', 'customClass="FieldPulseBridgeViewController" customModule="App" customModuleProvider="target"');
const project = 'ios/App/App.xcodeproj/project.pbxproj';
const buildID = 'B9D80C8A043A4A29BAA8BE01';
const fileID = 'B9D80C8A043A4A29BAA8BE02';
await edit(project, '/* Begin PBXBuildFile section */', `/* Begin PBXBuildFile section */\n\t\t${buildID} /* FieldPulseInference.swift in Sources */ = {isa = PBXBuildFile; fileRef = ${fileID} /* FieldPulseInference.swift */; };`);
await edit(project, '/* Begin PBXFileReference section */', `/* Begin PBXFileReference section */\n\t\t${fileID} /* FieldPulseInference.swift */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = FieldPulseInference.swift; sourceTree = "<group>"; };`);
await edit(project, '504EC3071FED79650016851F /* AppDelegate.swift */,', `504EC3071FED79650016851F /* AppDelegate.swift */,\n\t\t\t\t${fileID} /* FieldPulseInference.swift */,`);
await edit(project, '504EC3081FED79650016851F /* AppDelegate.swift in Sources */,', `504EC3081FED79650016851F /* AppDelegate.swift in Sources */,\n\t\t\t\t${buildID} /* FieldPulseInference.swift in Sources */,`);
for (const [path, value] of changes) await writeFile(join(root, path), value);
console.log(`FieldPulse native bridges installed (${changes.size} changed files).`);
