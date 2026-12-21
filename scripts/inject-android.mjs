import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const javaSrcDir = path.join(root, 'native-android');
const javaDestDir = path.join(root, 'android', 'app', 'src', 'main', 'java', 'com', 'srujan', 'jonathan');
const manifestPath = path.join(root, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');

// 1. Copy all 5 native Java classes
fs.mkdirSync(javaDestDir, { recursive: true });
const javaFiles = [
  'MainActivity.java',
  'JonathanAlarmPlugin.java',
  'JonathanAlarmService.java',
  'AlarmReceiver.java',
  'BootReceiver.java'
];

for (const file of javaFiles) {
  const from = path.join(javaSrcDir, file);
  const to = path.join(javaDestDir, file);
  fs.copyFileSync(from, to);
  console.log(`Injected ${file}`);
}

// 2. Patch AndroidManifest.xml
let manifest = fs.readFileSync(manifestPath, 'utf8');

const permissions = [
  'android.permission.SCHEDULE_EXACT_ALARM',
  'android.permission.USE_EXACT_ALARM',
  'android.permission.WAKE_LOCK',
  'android.permission.USE_FULL_SCREEN_INTENT',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.VIBRATE',
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS'
];

const missingPerms = permissions
  .filter((p) => !manifest.includes(p))
  .map((p) => `    <uses-permission android:name="${p}" />`)
  .join('\n');

if (missingPerms) {
  manifest = manifest.replace('<application', `${missingPerms}\n\n    <application`);
}

// Enable lock-screen display on MainActivity
if (!manifest.includes('android:showWhenLocked="true"')) {
  manifest = manifest.replace(
    /android:name="\.MainActivity"/,
    'android:name=".MainActivity"\n            android:showWhenLocked="true"\n            android:turnScreenOn="true"'
  );
}

// Register Foreground Service + Receivers (including TIME_SET & exact alarm permission change)
if (!manifest.includes('android:name=".JonathanAlarmService"')) {
  const componentsXml = `
        <service
            android:name=".JonathanAlarmService"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="mediaPlayback" />

        <receiver
            android:name=".AlarmReceiver"
            android:enabled="true"
            android:exported="false" />

        <receiver
            android:name=".BootReceiver"
            android:enabled="true"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
                <action android:name="android.intent.action.TIMEZONE_CHANGED" />
                <action android:name="android.intent.action.TIME_SET" />
                <action android:name="android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED" />
            </intent-filter>
        </receiver>
    </application>`;

  manifest = manifest.replace('</application>', componentsXml);
}

fs.writeFileSync(manifestPath, manifest, 'utf8');
console.log('Patched AndroidManifest.xml with Jedidiah Alarm Service, Receivers, and permissions.');


// 3. Inject custom Jedidiah App Launcher Icons into Android res/mipmap-*
const iconsSrcDir = path.join(root, 'native-android', 'icons');
const resDir = path.join(root, 'android', 'app', 'src', 'main', 'res');
if (fs.existsSync(iconsSrcDir)) {
  const densities = ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'];
  for (const d of densities) {
    const src = path.join(iconsSrcDir, `ic_launcher_${d}.png`);
    const mipmapDir = path.join(resDir, `mipmap-${d}`);
    if (fs.existsSync(src)) {
      fs.mkdirSync(mipmapDir, { recursive: true });
      fs.copyFileSync(src, path.join(mipmapDir, 'ic_launcher.png'));
      fs.copyFileSync(src, path.join(mipmapDir, 'ic_launcher_round.png'));
      const fgSrc = path.join(iconsSrcDir, 'ic_launcher_foreground.png');
      if (fs.existsSync(fgSrc)) {
        fs.copyFileSync(fgSrc, path.join(mipmapDir, 'ic_launcher_foreground.png'));
      }
    }
  }
  const valuesDir = path.join(resDir, 'values');
  fs.mkdirSync(valuesDir, { recursive: true });
  const bgXmlPath = path.join(valuesDir, 'ic_launcher_background.xml');
  fs.writeFileSync(
    bgXmlPath,
    '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#15253E</color>\n</resources>\n',
    'utf8'
  );
  console.log('Injected Jedidiah custom Android launcher icons across all mipmap densities.');
}
