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

for (const fileName of [
  'MediaVolumePlugin.java',
  'OfflineCacheService.java',
  'MediaPlaybackService.java',
  'MediaButtonIntentReceiver.java',
]) {
  const src = path.join(root, 'android-native', fileName);
  const dst = path.join(pkgDir, fileName);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dst);
    console.log(`Copied ${fileName} into Android project.`);
  }
}

const androidAssetsPublicDir = path.join(androidMainDir, 'assets', 'public');
if (fs.existsSync(androidAssetsPublicDir)) {
  for (const entry of fs.readdirSync(androidAssetsPublicDir)) {
    if (
      entry === 'sw.js' ||
      entry === 'registerSW.js' ||
      entry.startsWith('workbox-')
    ) {
      fs.rmSync(path.join(androidAssetsPublicDir, entry), { force: true });
      console.log(`Removed Service Worker file ${entry} from Android assets/public.`);
    }
  }
}

if (fs.existsSync(mainActivityPath)) {
  const mainActivitySource = `package com.gavosta.streambridge;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.os.Build;
import android.os.Bundle;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends BridgeActivity {
  private static final Pattern ENTRY_ASSET_PATTERN = Pattern.compile(
    "(?:src|href)=[\\"'](?:/|\\\\./)?(assets/[^\\"']+\\\\.(?:js|css))[\\"']"
  );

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

  private static String readUtf8Bounded(File file, int maxBytes) {
    try (FileInputStream fis = new FileInputStream(file);
         ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
      byte[] buf = new byte[4096];
      int total = 0;
      int read;
      while (total < maxBytes && (read = fis.read(buf)) != -1) {
        baos.write(buf, 0, read);
        total += read;
      }
      return new String(baos.toByteArray(), StandardCharsets.UTF_8);
    } catch (Exception e) {
      return "";
    }
  }

  private static void stripServiceWorkersFromDir(File dir) {
    if (dir == null || !dir.isDirectory()) return;
    File[] files = dir.listFiles();
    if (files == null) return;
    for (File f : files) {
      String name = f.getName();
      if ("sw.js".equals(name) || "registerSW.js".equals(name) || name.startsWith("workbox-")) {
        //noinspection ResultOfMethodCallIgnored
        f.delete();
      }
    }
  }

  private static boolean isValidOtaDir(File dir) {
    if (dir == null || !dir.isDirectory()) return false;
    File indexFile = new File(dir, "index.html");
    if (!indexFile.isFile() || indexFile.length() < 100) return false;
    File assetsDir = new File(dir, "assets");
    if (!assetsDir.isDirectory()) return false;
    String[] files = assetsDir.list();
    if (files == null || files.length == 0) return false;

    String html = readUtf8Bounded(indexFile, 262144);
    if (html.isEmpty()) return false;

    Matcher matcher = ENTRY_ASSET_PATTERN.matcher(html);
    boolean verifiedEntryJs = false;
    while (matcher.find()) {
      String relPath = matcher.group(1);
      if (relPath == null || relPath.isEmpty()) continue;
      File assetFile = new File(dir, relPath);
      if (!assetFile.isFile() || assetFile.length() < 50) {
        return false;
      }
      if (relPath.endsWith(".js")) {
        verifiedEntryJs = true;
      }
    }

    if (verifiedEntryJs) return true;
    for (String f : files) {
      if (f != null && f.endsWith(".js")) return true;
    }
    return false;
  }

  private long getApkVersionCode() {
    try {
      PackageInfo pInfo = getPackageManager().getPackageInfo(getPackageName(), 0);
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        return pInfo.getLongVersionCode();
      }
      @SuppressWarnings("deprecation")
      long code = pInfo.versionCode;
      return code;
    } catch (Exception e) {
      return -1L;
    }
  }

  private void purgeWebViewServiceWorkerAndHttpCache() {
    try {
      String dataDirPath = getApplicationInfo().dataDir;
      if (dataDirPath != null && !dataDirPath.isEmpty()) {
        File dataDir = new File(dataDirPath);
        File appWebView = new File(dataDir, "app_webview");
        if (appWebView.exists()) {
          deleteDirRecursively(new File(appWebView, "Service Worker"));
          deleteDirRecursively(new File(appWebView, "Cache"));
          deleteDirRecursively(new File(appWebView, "Code Cache"));
          File defDir = new File(appWebView, "Default");
          if (defDir.exists()) {
            deleteDirRecursively(new File(defDir, "Service Worker"));
            deleteDirRecursively(new File(defDir, "Cache"));
            deleteDirRecursively(new File(defDir, "Code Cache"));
            deleteDirRecursively(new File(defDir, "GPUCache"));
          }
        }
      }
      File cacheDir = getCacheDir();
      if (cacheDir != null) {
        deleteDirRecursively(new File(cacheDir, "WebView"));
        deleteDirRecursively(new File(cacheDir, "org.chromium.android_webview"));
      }
    } catch (Exception ignored) {
    }
  }

  private void ensureValidOtaBundleBeforeBridgeInit() {
    try {
      SharedPreferences capPrefs = getSharedPreferences("CapWebViewSettings", Context.MODE_PRIVATE);
      SharedPreferences otaPrefs = getSharedPreferences("StreamBridgeOtaPrefs", Context.MODE_PRIVATE);

      long currentApkCode = getApkVersionCode();
      long savedApkCode = otaPrefs.getLong("apkVersionCode", -1L);
      boolean swPurgedNativeV2 = otaPrefs.getBoolean("swPurgedNativeV2", false);
      String otaPath = capPrefs.getString("serverBasePath", null);
      boolean hasOtaPath = otaPath != null && !otaPath.isEmpty();

      File defaultOtaDir = new File(getFilesDir(), "ota-dist");
      File defaultBackupDir = new File(getFilesDir(), "ota-dist-backup");

      boolean apkVersionChanged = currentApkCode != -1L && savedApkCode != currentApkCode;
      boolean untrackedLegacyOta = savedApkCode == -1L && (hasOtaPath || defaultOtaDir.exists());

      if (apkVersionChanged || untrackedLegacyOta) {
        if (hasOtaPath || defaultOtaDir.exists() || defaultBackupDir.exists()) {
          capPrefs.edit().remove("serverBasePath").commit();
          otaPrefs.edit().clear().commit();
          deleteDirRecursively(defaultOtaDir);
          deleteDirRecursively(defaultBackupDir);
          hasOtaPath = false;
        }
        purgeWebViewServiceWorkerAndHttpCache();
        otaPrefs.edit()
          .putLong("apkVersionCode", currentApkCode)
          .putBoolean("swPurgedNativeV2", true)
          .commit();
        return;
      }

      if (!swPurgedNativeV2) {
        purgeWebViewServiceWorkerAndHttpCache();
        otaPrefs.edit()
          .putLong("apkVersionCode", currentApkCode)
          .putBoolean("swPurgedNativeV2", true)
          .commit();
      }

      if (!hasOtaPath) return;

      boolean bootPending = otaPrefs.getBoolean("otaBootPending", false);
      int bootAttempts = otaPrefs.getInt("otaBootAttempts", 0);
      File otaDir = new File(otaPath);
      stripServiceWorkersFromDir(otaDir);

      if (!isValidOtaDir(otaDir) || (bootPending && bootAttempts >= 1)) {
        capPrefs.edit().remove("serverBasePath").commit();
        otaPrefs.edit()
          .clear()
          .putLong("apkVersionCode", currentApkCode)
          .putBoolean("swPurgedNativeV2", true)
          .commit();
        deleteDirRecursively(defaultOtaDir);
        deleteDirRecursively(defaultBackupDir);
        purgeWebViewServiceWorkerAndHttpCache();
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

    if (getBridge() != null && getBridge().getWebView() != null) {
      final WebView webView = getBridge().getWebView();
      try {
        WebSettings settings = webView.getSettings();
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
          settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        }
      } catch (Exception ignored) {
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        getBridge().setWebViewClient(new BridgeWebViewClient(getBridge()) {
        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
          runOnUiThread(() -> {
            try {
              recreate();
            } catch (Exception ignored) {
            }
          });
            return true;
          }
        });
      }
    }

    getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
      @Override
      public void handleOnBackPressed() {
        if (getBridge() != null && getBridge().getWebView() != null) {
          final WebView wv = getBridge().getWebView();
          wv.evaluateJavascript(
            "(function(){try{return window.__streamBridgeHandleBack ? Boolean(window.__streamBridgeHandleBack()) : false;}catch(e){return false;}})()",
            value -> {
              if ("true".equals(value)) {
                return;
              }
              runOnUiThread(() -> {
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
              });
            }
          );
        } else {
          setEnabled(false);
          getOnBackPressedDispatcher().onBackPressed();
          setEnabled(true);
        }
      }
    });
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
  public void onResume() {
    super.onResume();
    keepWebViewAliveIfNeeded();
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

  if (manifest.includes('<application') && !manifest.includes('android:usesCleartextTraffic=')) {
    manifest = manifest.replace(
      '<application',
      '<application android:usesCleartextTraffic="true"'
    );
  }

  const componentsToAdd = [];
  if (!manifest.includes('OfflineCacheService')) {
    componentsToAdd.push(
      '        <service\n' +
      '            android:name="com.gavosta.streambridge.OfflineCacheService"\n' +
      '            android:exported="false"\n' +
      '            android:foregroundServiceType="dataSync" />'
    );
  }
  if (!manifest.includes('MediaPlaybackService')) {
    componentsToAdd.push(
      '        <service\n' +
      '            android:name="com.gavosta.streambridge.MediaPlaybackService"\n' +
      '            android:exported="false"\n' +
      '            android:foregroundServiceType="mediaPlayback" />'
    );
  }
  if (!manifest.includes('MediaButtonIntentReceiver')) {
    componentsToAdd.push(
      '        <receiver\n' +
      '            android:name="com.gavosta.streambridge.MediaButtonIntentReceiver"\n' +
      '            android:exported="true">\n' +
      '            <intent-filter>\n' +
      '                <action android:name="android.intent.action.MEDIA_BUTTON" />\n' +
      '            </intent-filter>\n' +
      '        </receiver>'
    );
  }
  if (componentsToAdd.length > 0 && manifest.includes('</application>')) {
    manifest = manifest.replace(
      '</application>',
      `${componentsToAdd.join('\n')}\n    </application>`
    );
  }

  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('Patched AndroidManifest.xml with foreground services & media button receiver.');
}
