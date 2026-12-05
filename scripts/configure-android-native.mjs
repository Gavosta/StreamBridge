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

for (const fileName of ['MediaVolumePlugin.java', 'OfflineCacheService.java', 'MediaPlaybackService.java']) {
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

  private void keepWebViewAliveIfNeeded() {
    boolean keepAlive =
      OfflineCacheService.isRunning() || MediaPlaybackService.isSessionActive();
    if (!keepAlive || getBridge() == null) return;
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
    keepWebViewAliveIfNeeded();
  }

  @Override
  public void onStop() {
    super.onStop();
    keepWebViewAliveIfNeeded();
  }
}
`;
  fs.writeFileSync(mainActivityPath, mainActivitySource, 'utf8');
  console.log('Patched MainActivity.java with MediaVolumePlugin & background playback/cache keepalive.');
}

if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');

  const requiredPermissions = [
    'android.permission.FOREGROUND_SERVICE',
    'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
    'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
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

  const servicesToAdd = [];
  if (!manifest.includes('OfflineCacheService')) {
    servicesToAdd.push(
      '        <service\n' +
      '            android:name="com.gavosta.streambridge.OfflineCacheService"\n' +
      '            android:exported="false"\n' +
      '            android:foregroundServiceType="dataSync" />'
    );
  }
  if (!manifest.includes('MediaPlaybackService')) {
    servicesToAdd.push(
      '        <service\n' +
      '            android:name="com.gavosta.streambridge.MediaPlaybackService"\n' +
      '            android:exported="false"\n' +
      '            android:foregroundServiceType="mediaPlayback" />'
    );
  }
  if (servicesToAdd.length > 0 && manifest.includes('</application>')) {
    manifest = manifest.replace(
      '</application>',
      `${servicesToAdd.join('\n')}\n    </application>`
    );
  }

  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('Patched AndroidManifest.xml with foreground dataSync & mediaPlayback services.');
}
