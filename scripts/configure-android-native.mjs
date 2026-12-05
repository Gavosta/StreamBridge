import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const androidMainDir = path.join(root, 'android', 'app', 'src', 'main');
const pkgDir = path.join(androidMainDir, 'java', 'com', 'gavosta', 'streambridge');
const mainActivityPath = path.join(pkgDir, 'MainActivity.java');
const manifestPath = path.join(androidMainDir, 'AndroidManifest.xml');

if (!fs.existsSync(pkgDir)) {
  console.log('Android package directory not found, skipping native Android setup.');
  process.exit(0);
}

for (const fileName of ['MediaVolumePlugin.java', 'OfflineCacheService.java']) {
  const src = path.join(root, 'android-native', fileName);
  const dst = path.join(pkgDir, fileName);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dst);
    console.log(`Copied ${fileName} into Android project.`);
  }
}

if (fs.existsSync(mainActivityPath)) {
  const mainActivitySource = `package com.gavosta.streambridge;

import android.os.Build;
import android.os.Bundle;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
  @Override
  public void onCreate(Bundle savedInstanceState) {
    registerPlugin(MediaVolumePlugin.class);
    super.onCreate(savedInstanceState);
  }

  private void keepCacheWebViewAliveIfNeeded() {
    if (!OfflineCacheService.isRunning() || getBridge() == null) return;
    WebView wv = getBridge().getWebView();
    if (wv == null) return;
    try {
      wv.onResume();
      wv.resumeTimers();
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        wv.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
      }
    } catch (Exception ignored) {
    }
  }

  @Override
  public void onPause() {
    super.onPause();
    keepCacheWebViewAliveIfNeeded();
  }

  @Override
  public void onStop() {
    super.onStop();
    keepCacheWebViewAliveIfNeeded();
  }
}
`;
  fs.writeFileSync(mainActivityPath, mainActivitySource, 'utf8');
  console.log('Patched MainActivity.java with MediaVolumePlugin & background cache keepalive.');
}

if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');

  const requiredPermissions = [
    'android.permission.FOREGROUND_SERVICE',
    'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
    'android.permission.WAKE_LOCK',
    'android.permission.ACCESS_WIFI_STATE',
    'android.permission.POST_NOTIFICATIONS',
  ];

  const missingPermissions = requiredPermissions.filter(
    (perm) => !manifest.includes(`android:name="${perm}"`)
  );
  if (missingPermissions.length > 0 && manifest.includes('<application')) {
    const permTags = missingPermissions
      .map((perm) => `    <uses-permission android:name="${perm}" />`)
      .join('\n');
    manifest = manifest.replace('<application', `${permTags}\n\n    <application`);
  }

  if (!manifest.includes('OfflineCacheService') && manifest.includes('</application>')) {
    const serviceTag =
      '        <service\n' +
      '            android:name="com.gavosta.streambridge.OfflineCacheService"\n' +
      '            android:exported="false"\n' +
      '            android:foregroundServiceType="dataSync" />\n    </application>';
    manifest = manifest.replace('</application>', serviceTag);
  }

  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('Patched AndroidManifest.xml with foreground dataSync service & permissions.');
}
