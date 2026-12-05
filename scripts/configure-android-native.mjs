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

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import java.io.File;

public class MainActivity extends BridgeActivity {
  private static void deleteDirRecursively(File target) {
    if (target == null || !target.exists()) return;
    if (target.isDirectory()) {
      File[] children = target.listFiles();
      if (children != null) {
        for (File child : children) {
          deleteDirRecursively(child);
        }
      }
    }
    //noinspection ResultOfMethodCallIgnored
    target.delete();
  }

  private static boolean isValidOtaDir(File dir) {
    if (dir == null || !dir.isDirectory()) return false;
    File indexFile = new File(dir, "index.html");
    if (!indexFile.isFile() || indexFile.length() < 100) return false;
    File assetsDir = new File(dir, "assets");
    if (!assetsDir.isDirectory()) return false;
    String[] files = assetsDir.list();
    if (files == null || files.length == 0) return false;
    for (String f : files) {
      if (f != null && f.endsWith(".js")) return true;
    }
    return false;
  }

  private void ensureValidOtaBundleBeforeBridgeInit() {
    try {
      SharedPreferences capPrefs = getSharedPreferences("CapWebViewSettings", Context.MODE_PRIVATE);
      String otaPath = capPrefs.getString("serverBasePath", null);
      if (otaPath == null || otaPath.isEmpty()) return;

      SharedPreferences otaPrefs = getSharedPreferences("StreamBridgeOtaPrefs", Context.MODE_PRIVATE);
      boolean bootPending = otaPrefs.getBoolean("otaBootPending", false);
      int bootAttempts = otaPrefs.getInt("otaBootAttempts", 0);
      File otaDir = new File(otaPath);

      if (!isValidOtaDir(otaDir) || (bootPending && bootAttempts >= 2)) {
        capPrefs.edit().remove("serverBasePath").commit();
        otaPrefs.edit().clear().commit();
        deleteDirRecursively(new File(getFilesDir(), "ota-dist"));
        deleteDirRecursively(new File(getFilesDir(), "ota-dist-backup"));
        return;
      }

      if (bootPending) {
        otaPrefs.edit().putInt("otaBootAttempts", bootAttempts + 1).commit();
      }
    } catch (Exception ignored) {
    }
  }

  @Override
  public void onCreate(Bundle savedInstanceState) {
    ensureValidOtaBundleBeforeBridgeInit();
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
  console.log('Patched MainActivity.java with MediaVolumePlugin, OTA boot watchdog & background keepalive.');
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
