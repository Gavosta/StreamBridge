package com.gavosta.streambridge;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.database.ContentObserver;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.webkit.WebView;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONObject;

@CapacitorPlugin(name = "MediaVolume")
public class MediaVolumePlugin extends Plugin {
  private static final String CAP_WEBVIEW_PREFS = "CapWebViewSettings";
  private static final String CAP_SERVER_PATH_KEY = "serverBasePath";
  private static final String OTA_PREFS = "StreamBridgeOtaPrefs";
  private static final String OTA_DIR_NAME = "ota-dist";

  private AudioManager audioManager;
  private ContentObserver volumeObserver;
  private int lastObservedVolume = -1;

  private ScheduledExecutorService authScheduler;
  private ScheduledFuture<?> activePinTask;
  private ExecutorService otaExecutor;
  private ExecutorService downloadExecutor;
  private ExecutorService vaultExecutor;
  private final Object vaultLock = new Object();

  @Override
  public void load() {
    resetStaleOtaIfApkUpgraded();

    audioManager = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
    if (audioManager != null) {
      lastObservedVolume = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
    }

    volumeObserver = new ContentObserver(new Handler(Looper.getMainLooper())) {
      @Override
      public void onChange(boolean selfChange) {
        super.onChange(selfChange);
        if (audioManager == null) return;
        int current = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
        if (current != lastObservedVolume) {
          lastObservedVolume = current;
          emitCurrentVolume();
        }
      }
    };

    getContext()
      .getContentResolver()
      .registerContentObserver(Settings.System.CONTENT_URI, true, volumeObserver);

    MediaPlaybackService.setControlListener((action, seekPositionMs) -> {
      JSObject payload = new JSObject();
      payload.put("action", action);
      if (seekPositionMs >= 0L) {
        payload.put("positionSec", (double) seekPositionMs / 1000.0);
      }
      Activity activity = getActivity();
      if (activity != null && getBridge() != null && getBridge().getWebView() != null) {
        final WebView wv = getBridge().getWebView();
        activity.runOnUiThread(() -> {
          try {
            wv.onResume();
            wv.resumeTimers();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
              wv.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
            }
          } catch (Exception ignored) {
          }
          notifyListeners("mediaControl", payload);
        });
      } else {
        notifyListeners("mediaControl", payload);
      }
    });
  }

  @Override
  protected void handleOnDestroy() {
    MediaPlaybackService.setControlListener(null);
    Activity activity = getActivity();
    if (activity != null && activity.isFinishing() && !MediaPlaybackService.isPlayingNow()) {
      MediaPlaybackService.stop(getContext());
    }
    if (activity != null && activity.isFinishing()) {
      OfflineCacheService.stop(getContext());
    }
    stopAuthPolling();
    if (authScheduler != null) {
      authScheduler.shutdownNow();
      authScheduler = null;
    }
    if (otaExecutor != null) {
      otaExecutor.shutdownNow();
      otaExecutor = null;
    }
    if (downloadExecutor != null) {
      downloadExecutor.shutdownNow();
      downloadExecutor = null;
    }
    if (vaultExecutor != null) {
      vaultExecutor.shutdown();
      try {
        vaultExecutor.awaitTermination(1500, TimeUnit.MILLISECONDS);
      } catch (InterruptedException ignored) {
        Thread.currentThread().interrupt();
      }
      vaultExecutor = null;
    }
    if (volumeObserver != null) {
      getContext().getContentResolver().unregisterContentObserver(volumeObserver);
      volumeObserver = null;
    }
    super.handleOnDestroy();
  }

  private synchronized void stopAuthPolling() {
    if (activePinTask != null) {
      activePinTask.cancel(true);
      activePinTask = null;
    }
  }

  private void bringAppToForeground() {
    Activity activity = getActivity();
    if (activity == null) return;
    activity.runOnUiThread(() -> {
      try {
        Intent back = new Intent(activity, activity.getClass());
        back.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        activity.startActivity(back);
      } catch (Exception ignored) {
      }
    });
  }

  private JSObject buildPayload() {
    JSObject ret = new JSObject();
    if (audioManager == null) {
      ret.put("volume", 1.0);
      ret.put("current", 1);
      ret.put("max", 1);
      ret.put("muted", false);
      return ret;
    }
    int max = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
    int current = Math.max(0, audioManager.getStreamVolume(AudioManager.STREAM_MUSIC));
    double normalized = Math.min(1.0, Math.max(0.0, (double) current / (double) max));
    ret.put("volume", normalized);
    ret.put("current", current);
    ret.put("max", max);
    ret.put("muted", current == 0);
    return ret;
  }

  private void emitCurrentVolume() {
    notifyListeners("volumeChanged", buildPayload());
  }

  @PluginMethod
  public void getVolume(PluginCall call) {
    call.resolve(buildPayload());
  }

  @PluginMethod
  public void setVolume(PluginCall call) {
    if (audioManager == null) {
      call.reject("AudioManager indisponible");
      return;
    }
    Double requested = call.getDouble("volume");
    Boolean muted = call.getBoolean("muted", false);

    int max = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
    int target;
    if (Boolean.TRUE.equals(muted)) {
      target = 0;
    } else {
      double clamped = requested != null ? Math.min(1.0, Math.max(0.0, requested)) : 1.0;
      target = (int) Math.round(clamped * max);
    }

    lastObservedVolume = target;
    audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, target, 0);
    call.resolve(buildPayload());
  }

  @PluginMethod
  public void openAuthTab(PluginCall call) {
    String url = call.getString("url", "");
    if (url == null || url.isEmpty()) {
      call.reject("URL manquante");
      return;
    }
    String pinId = call.getString("pinId", "");
    String clientId = call.getString("clientId", "");
    String code = call.getString("code", "");

    Activity activity = getActivity();
    if (activity == null) {
      call.reject("Activity indisponible");
      return;
    }

    stopAuthPolling();

    activity.runOnUiThread(() -> {
      try {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        Bundle extras = new Bundle();
        extras.putBinder("android.support.customtabs.extra.SESSION", null);
        intent.putExtras(extras);
        intent.putExtra("android.support.customtabs.extra.TOOLBAR_COLOR", 0xFF090A0D);
        activity.startActivity(intent);
      } catch (Exception ex) {
        Intent fallback = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        activity.startActivity(fallback);
      }
    });

    if (pinId != null && !pinId.isEmpty() && clientId != null && !clientId.isEmpty()) {
      if (authScheduler == null || authScheduler.isShutdown()) {
        authScheduler = Executors.newSingleThreadScheduledExecutor();
      }
      final long startedAt = System.currentTimeMillis();
      activePinTask = authScheduler.scheduleAtFixedRate(() -> {
        if (System.currentTimeMillis() - startedAt > 5 * 60_000L) {
          stopAuthPolling();
          return;
        }
        HttpURLConnection conn = null;
        try {
          StringBuilder target = new StringBuilder("https://plex.tv/api/v2/pins/");
          target.append(URLEncoder.encode(pinId, "UTF-8"));
          if (code != null && !code.isEmpty()) {
            target.append("?code=").append(URLEncoder.encode(code, "UTF-8"));
          }
          conn = (HttpURLConnection) new URL(target.toString()).openConnection();
          conn.setRequestMethod("GET");
          conn.setConnectTimeout(4000);
          conn.setReadTimeout(4000);
          conn.setRequestProperty("Accept", "application/json");
          conn.setRequestProperty("X-Plex-Client-Identifier", clientId);

          if (conn.getResponseCode() == 200) {
            BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream()));
            StringBuilder body = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) {
              body.append(line);
            }
            reader.close();
            JSONObject json = new JSONObject(body.toString());
            if (!json.isNull("authToken")) {
              String token = json.optString("authToken", "");
              if (!token.isEmpty()) {
                stopAuthPolling();
                bringAppToForeground();
                JSObject payload = new JSObject();
                payload.put("authorized", true);
                payload.put("authToken", token);
                payload.put("clientId", clientId);
                payload.put("pinId", pinId);
                notifyListeners("plexAuthCompleted", payload);
              }
            }
          }
        } catch (Exception ignored) {
        } finally {
          if (conn != null) conn.disconnect();
        }
      }, 1500, 1500, TimeUnit.MILLISECONDS);
    }

    JSObject res = new JSObject();
    res.put("opened", true);
    call.resolve(res);
  }

  @PluginMethod
  public void closeAuthTab(PluginCall call) {
    stopAuthPolling();
    bringAppToForeground();
    JSObject res = new JSObject();
    res.put("closed", true);
    call.resolve(res);
  }

  @PluginMethod
  public void openExternalUrl(PluginCall call) {
    String url = call.getString("url", "");
    if (url == null || url.trim().isEmpty()) {
      call.reject("URL manquante");
      return;
    }
    String cleanUrl = url.trim();
    if (!cleanUrl.startsWith("https://") && !cleanUrl.startsWith("http://")) {
      call.reject("URL externe invalide");
      return;
    }
    Activity activity = getActivity();
    if (activity == null) {
      call.reject("Activity indisponible");
      return;
    }
    activity.runOnUiThread(() -> {
      try {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(cleanUrl));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        activity.startActivity(intent);
        JSObject res = new JSObject();
        res.put("opened", true);
        call.resolve(res);
      } catch (Exception ex) {
        call.reject(ex.getMessage() != null ? ex.getMessage() : "Impossible d'ouvrir l'URL.");
      }
    });
  }

  private long getApkVersionCode() {
    try {
      PackageInfo pInfo = getContext()
        .getPackageManager()
        .getPackageInfo(getContext().getPackageName(), 0);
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

  private static final Pattern ENTRY_ASSET_PATTERN = Pattern.compile(
    "(?:src|href)=[\"'](?:/|\\./)?(assets/[^\"']+\\.(?:js|css))[\"']"
  );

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

  private void purgeWebViewSwAndHttpCache() {
    try {
      String dataDirPath = getContext().getApplicationInfo().dataDir;
      if (dataDirPath != null && !dataDirPath.isEmpty()) {
        File appWebView = new File(dataDirPath, "app_webview");
        if (appWebView.exists()) {
          deleteRecursively(new File(appWebView, "Service Worker"));
          deleteRecursively(new File(appWebView, "Cache"));
          deleteRecursively(new File(appWebView, "Code Cache"));
          File defDir = new File(appWebView, "Default");
          if (defDir.exists()) {
            deleteRecursively(new File(defDir, "Service Worker"));
            deleteRecursively(new File(defDir, "Cache"));
            deleteRecursively(new File(defDir, "Code Cache"));
            deleteRecursively(new File(defDir, "GPUCache"));
          }
        }
      }
      File cacheDir = getContext().getCacheDir();
      if (cacheDir != null) {
        deleteRecursively(new File(cacheDir, "WebView"));
        deleteRecursively(new File(cacheDir, "org.chromium.android_webview"));
      }
    } catch (Exception ignored) {
    }
  }

  private boolean hasValidOtaBundle(File dir) {
    if (dir == null || !dir.isDirectory()) return false;
    File indexFile = new File(dir, "index.html");
    if (!indexFile.isFile() || indexFile.length() < 100) return false;
    File assetsDir = new File(dir, "assets");
    if (!assetsDir.isDirectory()) return false;
    String[] children = assetsDir.list();
    if (children == null || children.length == 0) return false;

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
    for (String name : children) {
      if (name != null && name.endsWith(".js")) {
        return true;
      }
    }
    return false;
  }

  private void resetStaleOtaIfApkUpgraded() {
    try {
      SharedPreferences otaPrefs = getContext().getSharedPreferences(OTA_PREFS, Context.MODE_PRIVATE);
      SharedPreferences capPrefs = getContext().getSharedPreferences(CAP_WEBVIEW_PREFS, Context.MODE_PRIVATE);
      long savedApkCode = otaPrefs.getLong("apkVersionCode", -1L);
      long currentApkCode = getApkVersionCode();
      String otaPath = capPrefs.getString(CAP_SERVER_PATH_KEY, null);
      File otaDir = new File(getContext().getFilesDir(), OTA_DIR_NAME);
      File backupDir = new File(getContext().getFilesDir(), OTA_DIR_NAME + "-backup");
      boolean hasAnyOta = (otaPath != null && !otaPath.isEmpty()) || otaDir.exists() || backupDir.exists();
      boolean untrackedLegacy = savedApkCode == -1L && hasAnyOta;
      boolean apkChanged = currentApkCode != -1L && savedApkCode != currentApkCode;

      if (untrackedLegacy || (apkChanged && hasAnyOta)) {
        deleteRecursively(otaDir);
        deleteRecursively(backupDir);
        purgeWebViewSwAndHttpCache();
        otaPrefs.edit()
          .clear()
          .putLong("apkVersionCode", currentApkCode)
          .putBoolean("swPurgedNativeV2", true)
          .commit();
        capPrefs.edit().remove(CAP_SERVER_PATH_KEY).commit();
        Activity activity = getActivity();
        if (activity != null && getBridge() != null) {
          activity.runOnUiThread(() -> {
            try {
              WebView wv = getBridge().getWebView();
              if (wv != null) {
                wv.clearCache(true);
              }
              getBridge().setServerAssetPath("public");
            } catch (Exception ignored) {
            }
          });
        }
      } else if (apkChanged) {
        otaPrefs.edit().putLong("apkVersionCode", currentApkCode).commit();
      }
    } catch (Exception ignored) {
    }
  }

  private boolean isAllowedGitHubAssetUrl(String rawUrl) {
    try {
      URL u = new URL(rawUrl);
      if (!"https".equalsIgnoreCase(u.getProtocol())) return false;
      String host = u.getHost();
      if (host == null) return false;
      String h = host.toLowerCase(Locale.US);
      return (
        h.equals("github.com") ||
        h.equals("objects.githubusercontent.com") ||
        h.equals("release-assets.githubusercontent.com") ||
        h.equals("codeload.github.com") ||
        h.endsWith(".githubusercontent.com")
      );
    } catch (Exception e) {
      return false;
    }
  }

  private void downloadFileWithRedirects(String rawUrl, File targetFile) throws IOException {
    String currentUrl = rawUrl;
    for (int hop = 0; hop < 6; hop++) {
      if (!isAllowedGitHubAssetUrl(currentUrl)) {
        throw new IOException("URL de redirection OTA non autorisée.");
      }
      HttpURLConnection conn = (HttpURLConnection) new URL(currentUrl).openConnection();
      conn.setInstanceFollowRedirects(false);
      conn.setConnectTimeout(20000);
      conn.setReadTimeout(60000);
      conn.setUseCaches(false);
      conn.setRequestProperty("User-Agent", "StreamBridge-Android-OTA/1.2");
      conn.setRequestProperty("Accept", "application/octet-stream, application/zip, */*");
      try {
        int code = conn.getResponseCode();
        if (code == HttpURLConnection.HTTP_MOVED_PERM ||
            code == HttpURLConnection.HTTP_MOVED_TEMP ||
            code == HttpURLConnection.HTTP_SEE_OTHER ||
            code == 307 ||
            code == 308) {
          String location = conn.getHeaderField("Location");
          if (location == null || location.isEmpty()) {
            throw new IOException("Redirection HTTP invalide lors du téléchargement OTA.");
          }
          URL resolved = new URL(new URL(currentUrl), location);
          currentUrl = resolved.toString();
          continue;
        }
        if (code < 200 || code >= 300) {
          throw new IOException("Téléchargement OTA impossible (HTTP " + code + ")");
        }
        try (InputStream in = new BufferedInputStream(conn.getInputStream());
             FileOutputStream out = new FileOutputStream(targetFile)) {
          byte[] buf = new byte[32768];
          int read;
          while ((read = in.read(buf)) != -1) {
            out.write(buf, 0, read);
          }
        }
        if (targetFile.length() == 0) {
          throw new IOException("Archive OTA vide reçue.");
        }
        return;
      } finally {
        conn.disconnect();
      }
    }
    throw new IOException("Trop de redirections lors du téléchargement OTA.");
  }

  private void unzipDirectory(File zipFile, File destDir) throws IOException {
    if (!destDir.exists() && !destDir.mkdirs()) {
      throw new IOException("Impossible de créer le dossier OTA temporaire.");
    }
    String destCanonical = destDir.getCanonicalPath();
    byte[] buf = new byte[32768];
    long totalExtracted = 0L;
    final long maxExtractedBytes = 250L * 1024L * 1024L;
    try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(zipFile)))) {
      ZipEntry entry;
      while ((entry = zis.getNextEntry()) != null) {
        String name = entry.getName();
        if (name == null || name.isEmpty()) {
          zis.closeEntry();
          continue;
        }
        String normalized = name.replace('\\', '/');
        String baseName = normalized.contains("/")
          ? normalized.substring(normalized.lastIndexOf('/') + 1)
          : normalized;
        if (
          "sw.js".equalsIgnoreCase(baseName) ||
          "registerSW.js".equalsIgnoreCase(baseName) ||
          baseName.toLowerCase(Locale.US).startsWith("workbox-")
        ) {
          zis.closeEntry();
          continue;
        }
        File outFile = new File(destDir, name);
        String outCanonical = outFile.getCanonicalPath();
        if (!outCanonical.equals(destCanonical) && !outCanonical.startsWith(destCanonical + File.separator)) {
          throw new SecurityException("Entrée ZIP non autorisée: " + name);
        }
        if (entry.isDirectory()) {
          if (!outFile.exists() && !outFile.mkdirs()) {
            throw new IOException("Impossible de créer le dossier: " + outCanonical);
          }
        } else {
          File parent = outFile.getParentFile();
          if (parent != null && !parent.exists() && !parent.mkdirs()) {
            throw new IOException("Impossible de créer le dossier parent: " + parent.getAbsolutePath());
          }
          try (FileOutputStream fos = new FileOutputStream(outFile)) {
            int len;
            while ((len = zis.read(buf)) != -1) {
              totalExtracted += len;
              if (totalExtracted > maxExtractedBytes) {
                throw new IOException("Archive OTA trop volumineuse après décompression.");
              }
              fos.write(buf, 0, len);
            }
          }
        }
        zis.closeEntry();
      }
    }
  }

  private void deleteRecursively(File target) {
    if (target == null || !target.exists()) return;
    if (target.isDirectory()) {
      File[] children = target.listFiles();
      if (children != null) {
        for (File child : children) {
          deleteRecursively(child);
        }
      }
    }
    //noinspection ResultOfMethodCallIgnored
    target.delete();
  }

  private void copyDirectory(File src, File dst) throws IOException {
    if (src.isDirectory()) {
      if (!dst.exists() && !dst.mkdirs()) {
        throw new IOException("Impossible de créer " + dst.getAbsolutePath());
      }
      File[] children = src.listFiles();
      if (children != null) {
        for (File child : children) {
          copyDirectory(child, new File(dst, child.getName()));
        }
      }
    } else {
      try (InputStream in = new BufferedInputStream(new FileInputStream(src));
           FileOutputStream out = new FileOutputStream(dst)) {
        byte[] buf = new byte[16384];
        int len;
        while ((len = in.read(buf)) != -1) {
          out.write(buf, 0, len);
        }
      }
    }
  }

  @PluginMethod
  public void getOtaStatus(PluginCall call) {
    SharedPreferences otaPrefs = getContext().getSharedPreferences(OTA_PREFS, Context.MODE_PRIVATE);
    File activeDir = new File(getContext().getFilesDir(), OTA_DIR_NAME);
    boolean hasBundle = hasValidOtaBundle(activeDir);
    JSObject res = new JSObject();
    res.put("hasOtaBundle", hasBundle);
    res.put("activeOtaVersion", hasBundle ? otaPrefs.getString("activeOtaVersion", null) : null);
    res.put("apkVersionCode", getApkVersionCode());
    call.resolve(res);
  }

  @PluginMethod
  public void confirmOtaBoot(PluginCall call) {
    SharedPreferences otaPrefs = getContext().getSharedPreferences(OTA_PREFS, Context.MODE_PRIVATE);
    if (otaPrefs.getBoolean("otaBootPending", false) || otaPrefs.getInt("otaBootAttempts", 0) != 0) {
      otaPrefs.edit()
        .putBoolean("otaBootPending", false)
        .putInt("otaBootAttempts", 0)
        .commit();
    }
    JSObject res = new JSObject();
    res.put("ok", true);
    call.resolve(res);
  }

  @PluginMethod
  public void rollbackFailedOta(PluginCall call) {
    try {
      deleteRecursively(new File(getContext().getFilesDir(), OTA_DIR_NAME));
      deleteRecursively(new File(getContext().getFilesDir(), OTA_DIR_NAME + "-backup"));
      purgeWebViewSwAndHttpCache();
      SharedPreferences otaPrefs = getContext().getSharedPreferences(OTA_PREFS, Context.MODE_PRIVATE);
      otaPrefs.edit()
        .clear()
        .putLong("apkVersionCode", getApkVersionCode())
        .putBoolean("swPurgedNativeV2", true)
        .commit();
      SharedPreferences capPrefs = getContext().getSharedPreferences(CAP_WEBVIEW_PREFS, Context.MODE_PRIVATE);
      capPrefs.edit().remove(CAP_SERVER_PATH_KEY).commit();

      Activity activity = getActivity();
      if (activity != null && getBridge() != null) {
        activity.runOnUiThread(() -> {
          try {
            WebView wv = getBridge().getWebView();
            if (wv != null) {
              wv.clearCache(true);
            }
            getBridge().setServerAssetPath("public");
          } catch (Exception ignored) {
          }
        });
      }
      JSObject res = new JSObject();
      res.put("ok", true);
      call.resolve(res);
    } catch (Exception ex) {
      call.reject(ex.getMessage() != null ? ex.getMessage() : "Échec de restauration OTA.");
    }
  }

  @PluginMethod
  public void applyGitHubOta(PluginCall call) {
    String bundleUrl = call.getString("bundleUrl", "");
    String rawVersion = call.getString("version", "");
    final String version = rawVersion != null
      ? rawVersion.substring(0, Math.min(rawVersion.length(), 48))
      : "";

    if (bundleUrl == null || !isAllowedGitHubAssetUrl(bundleUrl)) {
      call.reject("URL de mise à jour interne GitHub invalide.");
      return;
    }

    if (otaExecutor == null || otaExecutor.isShutdown()) {
      otaExecutor = Executors.newSingleThreadExecutor();
    }

    otaExecutor.execute(() -> {
      File tempZip = new File(getContext().getCacheDir(), "streambridge-ota-" + System.currentTimeMillis() + ".zip");
      File stagingDir = new File(getContext().getFilesDir(), "ota-staging-" + System.currentTimeMillis());
      File backupDir = new File(getContext().getFilesDir(), OTA_DIR_NAME + "-backup");
      try {
        downloadFileWithRedirects(bundleUrl, tempZip);
        unzipDirectory(tempZip, stagingDir);

        File bundleSource = stagingDir;
        if (!new File(bundleSource, "index.html").exists()) {
          File nestedDist = new File(stagingDir, "dist");
          if (new File(nestedDist, "index.html").exists()) {
            bundleSource = nestedDist;
          }
        }
        if (!hasValidOtaBundle(bundleSource)) {
          throw new IOException("Archive de mise à jour invalide ou incomplète (index.html/assets manquants).");
        }

        File activeDir = new File(getContext().getFilesDir(), OTA_DIR_NAME);
        deleteRecursively(backupDir);
        boolean hadBackup = false;
        if (activeDir.exists()) {
          hadBackup = activeDir.renameTo(backupDir);
          if (!hadBackup) {
            deleteRecursively(activeDir);
          }
        }

        boolean installed = bundleSource.renameTo(activeDir);
        if (!installed) {
          copyDirectory(bundleSource, activeDir);
        }
        if (!hasValidOtaBundle(activeDir)) {
          deleteRecursively(activeDir);
          if (hadBackup && backupDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            backupDir.renameTo(activeDir);
          }
          throw new IOException("Échec de vérification du paquet OTA extrait.");
        }
        deleteRecursively(backupDir);

        SharedPreferences capPrefs = getContext().getSharedPreferences(CAP_WEBVIEW_PREFS, Context.MODE_PRIVATE);
        capPrefs.edit().putString(CAP_SERVER_PATH_KEY, activeDir.getAbsolutePath()).commit();

        SharedPreferences otaPrefs = getContext().getSharedPreferences(OTA_PREFS, Context.MODE_PRIVATE);
        otaPrefs.edit()
          .putString("activeOtaVersion", version)
          .putLong("apkVersionCode", getApkVersionCode())
          .putLong("updatedAt", System.currentTimeMillis())
          .putBoolean("swPurgedNativeV2", true)
          .putBoolean("otaBootPending", true)
          .putInt("otaBootAttempts", 0)
          .commit();

        purgeWebViewSwAndHttpCache();

        JSObject res = new JSObject();
        res.put("ok", true);
        res.put("version", version);
        res.put("path", activeDir.getAbsolutePath());
        call.resolve(res);

        Activity activity = getActivity();
        if (activity != null && getBridge() != null) {
          final String nextPath = activeDir.getAbsolutePath();
          new Handler(Looper.getMainLooper()).postDelayed(() -> {
            try {
              WebView wv = getBridge().getWebView();
              if (wv != null) {
                wv.clearCache(true);
              }
              getBridge().setServerBasePath(nextPath);
            } catch (Exception ignored) {
            }
          }, 350);
        }
      } catch (Exception ex) {
        String msg = ex.getMessage();
        call.reject(msg != null && !msg.isEmpty() ? msg : "Échec de l’installation interne de la mise à jour.");
      } finally {
        if (tempZip.exists()) {
          //noinspection ResultOfMethodCallIgnored
          tempZip.delete();
        }
        deleteRecursively(stagingDir);
        deleteRecursively(backupDir);
      }
    });
  }

  private void keepWebViewAwakeInBackground(boolean keepAwake) {
    Activity activity = getActivity();
    if (activity == null || getBridge() == null || getBridge().getWebView() == null) return;
    final WebView wv = getBridge().getWebView();
    final boolean shouldKeep =
      keepAwake || OfflineCacheService.isRunning() || MediaPlaybackService.isSessionActive();
    activity.runOnUiThread(() -> {
      try {
        if (shouldKeep) {
          wv.onResume();
          wv.resumeTimers();
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            wv.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
          }
        } else {
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            wv.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_BOUND, true);
          }
        }
      } catch (Exception ignored) {
      }
    });
  }

  private void ensureNotificationPermissionIfNeeded() {
    if (Build.VERSION.SDK_INT >= 33) {
      Activity activity = getActivity();
      if (
        activity != null &&
        activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
          != PackageManager.PERMISSION_GRANTED
      ) {
        try {
          activity.requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 4202);
        } catch (Exception ignored) {
        }
      }
    }
  }

  @PluginMethod
  public void updateMediaPlayback(PluginCall call) {
    boolean active = Boolean.TRUE.equals(call.getBoolean("active", true));
    boolean isPlaying = Boolean.TRUE.equals(call.getBoolean("isPlaying", false));
    boolean isBuffering = Boolean.TRUE.equals(call.getBoolean("isBuffering", false));
    String title = call.getString("title", "StreamBridge");
    String artist = call.getString("artist", "");
    String album = call.getString("album", "");
    Double durationSec = call.getDouble("duration", 0.0);
    Double positionSec = call.getDouble("position", 0.0);

    if (!active) {
      MediaPlaybackService.stop(getContext());
      keepWebViewAwakeInBackground(false);
      JSObject res = new JSObject();
      res.put("active", false);
      call.resolve(res);
      return;
    }

    if (!MediaPlaybackService.isSessionActive() && !isPlaying && !isBuffering) {
      JSObject res = new JSObject();
      res.put("active", false);
      call.resolve(res);
      return;
    }

    if (!MediaPlaybackService.isSessionActive()) {
      ensureNotificationPermissionIfNeeded();
    }

    long durationMs = durationSec != null ? Math.max(0L, Math.round(durationSec * 1000.0)) : 0L;
    long positionMs = positionSec != null ? Math.max(0L, Math.round(positionSec * 1000.0)) : 0L;

    MediaPlaybackService.startOrUpdate(
      getContext(),
      isPlaying,
      isBuffering,
      title,
      artist,
      album,
      durationMs,
      positionMs
    );
    keepWebViewAwakeInBackground(true);

    JSObject res = new JSObject();
    res.put("active", true);
    call.resolve(res);
  }

  @PluginMethod
  public void stopMediaPlayback(PluginCall call) {
    MediaPlaybackService.stop(getContext());
    keepWebViewAwakeInBackground(false);

    JSObject res = new JSObject();
    res.put("stopped", true);
    call.resolve(res);
  }

  @PluginMethod
  public void startBackgroundCache(PluginCall call) {
    int completed = call.getInt("completed", 0);
    int total = call.getInt("total", 0);
    String title = call.getString("title", "");

    ensureNotificationPermissionIfNeeded();

    OfflineCacheService.start(getContext(), completed, total, title);
    keepWebViewAwakeInBackground(true);

    JSObject res = new JSObject();
    res.put("started", true);
    call.resolve(res);
  }

  @PluginMethod
  public void updateBackgroundCache(PluginCall call) {
    int completed = call.getInt("completed", 0);
    int total = call.getInt("total", 0);
    String title = call.getString("title", "");

    OfflineCacheService.updateNotification(getContext(), completed, total, title);

    JSObject res = new JSObject();
    res.put("updated", true);
    call.resolve(res);
  }

  @PluginMethod
  public void stopBackgroundCache(PluginCall call) {
    OfflineCacheService.stop(getContext());
    keepWebViewAwakeInBackground(false);

    JSObject res = new JSObject();
    res.put("stopped", true);
    call.resolve(res);
  }

  @PluginMethod
  public void isBackgroundCacheRunning(PluginCall call) {
    JSObject res = new JSObject();
    res.put("running", OfflineCacheService.isRunning());
    call.resolve(res);
  }

  private static boolean isSameHttpOrigin(URL a, URL b) {
    if (a == null || b == null) return false;
    int portA = a.getPort() != -1 ? a.getPort() : a.getDefaultPort();
    int portB = b.getPort() != -1 ? b.getPort() : b.getDefaultPort();
    return (
      a.getProtocol().equalsIgnoreCase(b.getProtocol()) &&
      a.getHost().equalsIgnoreCase(b.getHost()) &&
      portA == portB
    );
  }

  private static void applyCustomHeaders(
    HttpURLConnection conn,
    JSObject headersObj,
    boolean includeAuth
  ) {
    if (headersObj == null) return;
    Iterator<String> keys = headersObj.keys();
    while (keys.hasNext()) {
      String key = keys.next();
      if (key == null || key.trim().isEmpty()) continue;
      if (!includeAuth && "authorization".equalsIgnoreCase(key.trim())) continue;
      String val = headersObj.optString(key, "");
      if (val != null && !val.isEmpty()) {
        conn.setRequestProperty(key.trim(), val);
      }
    }
  }

  @PluginMethod
  public void httpRequest(PluginCall call) {
    String rawUrl = call.getString("url", "");
    if (rawUrl == null || rawUrl.trim().isEmpty()) {
      call.reject("URL manquante");
      return;
    }
    final String initialUrl = rawUrl.trim();
    final URL initialParsed;
    try {
      initialParsed = new URL(initialUrl);
      String proto = initialParsed.getProtocol();
      if (!"http".equalsIgnoreCase(proto) && !"https".equalsIgnoreCase(proto)) {
        call.reject("Protocole non pris en charge");
        return;
      }
    } catch (Exception ex) {
      call.reject("URL invalide");
      return;
    }

    String rawMethod = call.getString("method", "GET");
    final String method =
      rawMethod != null && !rawMethod.trim().isEmpty()
        ? rawMethod.trim().toUpperCase(Locale.US)
        : "GET";
    final JSObject headersObj = call.getObject("headers");
    final String bodyText = call.getString("body", null);
    Integer timeoutObj = call.getInt("timeoutMs", 15000);
    final int timeoutMs = Math.max(2000, Math.min(60000, timeoutObj != null ? timeoutObj : 15000));

    if (downloadExecutor == null || downloadExecutor.isShutdown()) {
      downloadExecutor = Executors.newFixedThreadPool(3);
    }

    downloadExecutor.execute(() -> {
      String currentUrl = initialUrl;
      String activeMethod = method;
      String activeBody = bodyText;
      try {
        for (int hop = 0; hop < 6; hop++) {
          URL target = new URL(currentUrl);
          String proto = target.getProtocol();
          if (!"http".equalsIgnoreCase(proto) && !"https".equalsIgnoreCase(proto)) {
            throw new IOException("Redirection non autorisée.");
          }
          HttpURLConnection conn = (HttpURLConnection) target.openConnection();
          conn.setInstanceFollowRedirects(false);
          conn.setConnectTimeout(timeoutMs);
          conn.setReadTimeout(timeoutMs);
          conn.setRequestMethod(activeMethod);
          conn.setRequestProperty("User-Agent", "StreamBridge-Android/1.2");
          conn.setRequestProperty("Accept", "application/json, text/plain, */*");
          applyCustomHeaders(conn, headersObj, isSameHttpOrigin(initialParsed, target));

          if (
            activeBody != null &&
            ("POST".equals(activeMethod) || "PUT".equals(activeMethod) || "PATCH".equals(activeMethod))
          ) {
            byte[] payloadBytes = activeBody.getBytes(StandardCharsets.UTF_8);
            conn.setDoOutput(true);
            conn.setFixedLengthStreamingMode(payloadBytes.length);
            try (OutputStream os = conn.getOutputStream()) {
              os.write(payloadBytes);
            }
          }

          try {
            int code = conn.getResponseCode();
            if (
              code == HttpURLConnection.HTTP_MOVED_PERM ||
              code == HttpURLConnection.HTTP_MOVED_TEMP ||
              code == HttpURLConnection.HTTP_SEE_OTHER ||
              code == 307 ||
              code == 308
            ) {
              String location = conn.getHeaderField("Location");
              if (location == null || location.isEmpty()) {
                throw new IOException("Redirection invalide (HTTP " + code + ")");
              }
              if (code != 307 && code != 308) {
                activeMethod = "GET";
                activeBody = null;
              }
              currentUrl = new URL(target, location).toString();
              continue;
            }

            InputStream stream = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
            String respBody = "";
            if (stream != null) {
              try (
                BufferedInputStream bis = new BufferedInputStream(stream);
                ByteArrayOutputStream baos = new ByteArrayOutputStream()
              ) {
                byte[] buf = new byte[8192];
                int read;
                int total = 0;
                while (total < 16 * 1024 * 1024 && (read = bis.read(buf)) != -1) {
                  baos.write(buf, 0, read);
                  total += read;
                }
                respBody = new String(baos.toByteArray(), StandardCharsets.UTF_8);
              }
            }

            JSObject res = new JSObject();
            res.put("status", code);
            res.put("ok", code >= 200 && code < 300);
            res.put("contentType", conn.getContentType() != null ? conn.getContentType() : "");
            res.put("body", respBody);
            call.resolve(res);
            return;
          } finally {
            conn.disconnect();
          }
        }
        throw new IOException("Trop de redirections HTTP");
      } catch (Exception ex) {
        String msg = ex.getMessage();
        call.reject(msg != null && !msg.isEmpty() ? msg : "Échec de la requête réseau native");
      }
    });
  }

  @PluginMethod
  public void downloadUrlToTempFile(PluginCall call) {
    String rawUrl = call.getString("url", "");
    if (rawUrl == null || rawUrl.trim().isEmpty()) {
      call.reject("URL manquante");
      return;
    }
    final String initialUrl = rawUrl.trim();
    final URL initialParsed;
    try {
      initialParsed = new URL(initialUrl);
      String proto = initialParsed.getProtocol();
      if (!"http".equalsIgnoreCase(proto) && !"https".equalsIgnoreCase(proto)) {
        call.reject("Protocole non pris en charge");
        return;
      }
    } catch (Exception ex) {
      call.reject("URL invalide");
      return;
    }

    final JSObject headersObj = call.getObject("headers");

    if (downloadExecutor == null || downloadExecutor.isShutdown()) {
      downloadExecutor = Executors.newFixedThreadPool(3);
    }

    downloadExecutor.execute(() -> {
      File tempFile = new File(
        getContext().getCacheDir(),
        "sb_dl_" + UUID.randomUUID().toString() + ".tmp"
      );
      String currentUrl = initialUrl;
      boolean completed = false;
      try {
        for (int hop = 0; hop < 6; hop++) {
          URL target = new URL(currentUrl);
          String proto = target.getProtocol();
          if (!"http".equalsIgnoreCase(proto) && !"https".equalsIgnoreCase(proto)) {
            throw new IOException("Redirection non autorisée.");
          }
          HttpURLConnection conn = (HttpURLConnection) target.openConnection();
          conn.setInstanceFollowRedirects(false);
          conn.setConnectTimeout(25000);
          conn.setReadTimeout(90000);
          conn.setRequestProperty("User-Agent", "StreamBridge-Android/1.2");
          conn.setRequestProperty("Accept", "audio/*,*/*;q=0.8");
          applyCustomHeaders(conn, headersObj, isSameHttpOrigin(initialParsed, target));
          try {
            int code = conn.getResponseCode();
            if (
              code == HttpURLConnection.HTTP_MOVED_PERM ||
              code == HttpURLConnection.HTTP_MOVED_TEMP ||
              code == HttpURLConnection.HTTP_SEE_OTHER ||
              code == 307 ||
              code == 308
            ) {
              String location = conn.getHeaderField("Location");
              if (location == null || location.isEmpty()) {
                throw new IOException("Redirection invalide (HTTP " + code + ")");
              }
              currentUrl = new URL(target, location).toString();
              continue;
            }
            if (code < 200 || code >= 300) {
              throw new IOException("Échec du téléchargement (HTTP " + code + ")");
            }
            String contentType = conn.getContentType();
            if (contentType != null && contentType.toLowerCase(Locale.US).contains("text/html")) {
              throw new IOException("Contenu HTML reçu à la place du média");
            }
            try (
              InputStream in = new BufferedInputStream(conn.getInputStream());
              FileOutputStream out = new FileOutputStream(tempFile)
            ) {
              byte[] buf = new byte[32768];
              int read;
              while ((read = in.read(buf)) != -1) {
                out.write(buf, 0, read);
              }
            }
            if (tempFile.length() <= 0) {
              throw new IOException("Fichier média vide reçu");
            }
            completed = true;
            JSObject res = new JSObject();
            res.put("path", tempFile.getAbsolutePath());
            res.put("size", tempFile.length());
            res.put("contentType", contentType != null ? contentType : "audio/mpeg");
            call.resolve(res);
            return;
          } finally {
            conn.disconnect();
          }
        }
        throw new IOException("Trop de redirections HTTP");
      } catch (Exception ex) {
        String msg = ex.getMessage();
        call.reject(msg != null && !msg.isEmpty() ? msg : "Échec du téléchargement natif");
      } finally {
        if (!completed && tempFile.exists()) {
          //noinspection ResultOfMethodCallIgnored
          tempFile.delete();
        }
      }
    });
  }

  @PluginMethod
  public void deleteTempFile(PluginCall call) {
    String path = call.getString("path", "");
    if (path != null && !path.isEmpty()) {
      try {
        File cacheDir = getContext().getCacheDir().getCanonicalFile();
        File target = new File(path).getCanonicalFile();
        if (
          target.getPath().startsWith(cacheDir.getPath() + File.separator) &&
          target.getName().startsWith("sb_dl_") &&
          target.exists()
        ) {
          //noinspection ResultOfMethodCallIgnored
          target.delete();
        }
      } catch (Exception ignored) {
      }
    }
    JSObject res = new JSObject();
    res.put("ok", true);
    call.resolve(res);
  }

  @PluginMethod
  public void consumePendingMediaControl(PluginCall call) {
    MediaPlaybackService.consumePendingControl((action, seekPositionMs) -> {
      JSObject payload = new JSObject();
      payload.put("action", action);
      if (seekPositionMs >= 0L) {
        payload.put("positionSec", (double) seekPositionMs / 1000.0);
      }
      Activity activity = getActivity();
      if (activity != null) {
        activity.runOnUiThread(() -> notifyListeners("mediaControl", payload));
      } else {
        notifyListeners("mediaControl", payload);
      }
    });
    JSObject res = new JSObject();
    res.put("ok", true);
    call.resolve(res);
  }

  private static final String VAULT_FILE_NAME = "streambridge-vault.json";
  private static final String VAULT_PREFS = "StreamBridgeVaultPrefs";

  private synchronized ExecutorService ensureVaultExecutor() {
    if (vaultExecutor == null || vaultExecutor.isShutdown()) {
      vaultExecutor = Executors.newSingleThreadExecutor();
    }
    return vaultExecutor;
  }

  @PluginMethod
  public void savePersistentVault(PluginCall call) {
    final String data = call.getString("data", "");
    if (data == null || data.isEmpty()) {
      call.reject("Données du coffre manquantes");
      return;
    }
    final Context appContext = getContext().getApplicationContext();
    ensureVaultExecutor().execute(() -> {
      synchronized (vaultLock) {
        try {
          File vaultFile = new File(appContext.getFilesDir(), VAULT_FILE_NAME);
          File tempFile = new File(appContext.getFilesDir(), VAULT_FILE_NAME + ".tmp");
          try (FileOutputStream fos = new FileOutputStream(tempFile)) {
            fos.write(data.getBytes(StandardCharsets.UTF_8));
            fos.getFD().sync();
          }
          if (!tempFile.renameTo(vaultFile)) {
            try (FileOutputStream fos = new FileOutputStream(vaultFile)) {
              fos.write(data.getBytes(StandardCharsets.UTF_8));
              fos.getFD().sync();
            }
            //noinspection ResultOfMethodCallIgnored
            tempFile.delete();
          }

          try {
            JSONObject parsed = new JSONObject(data);
            SharedPreferences vaultPrefs = appContext.getSharedPreferences(VAULT_PREFS, Context.MODE_PRIVATE);
            SharedPreferences.Editor editor = vaultPrefs.edit();
            if (parsed.has("updatedAt")) {
              editor.putLong("updatedAt", parsed.optLong("updatedAt", System.currentTimeMillis()));
            }
            if (parsed.has("servers")) {
              editor.putString("serversJson", parsed.getJSONArray("servers").toString());
            }
            if (parsed.has("playlists")) {
              editor.putString("playlistsJson", parsed.getJSONArray("playlists").toString());
            }
            if (parsed.has("githubRepo")) {
              editor.putString("githubRepo", parsed.optString("githubRepo", "Gavosta/StreamBridge"));
            }
            if (parsed.has("plexClientId")) {
              editor.putString("plexClientId", parsed.optString("plexClientId", ""));
            }
            editor.apply();
          } catch (Exception ignored) {
          }

          JSObject res = new JSObject();
          res.put("ok", true);
          call.resolve(res);
        } catch (Exception ex) {
          call.reject(ex.getMessage() != null ? ex.getMessage() : "Erreur sauvegarde coffre natif.");
        }
      }
    });
  }

  @PluginMethod
  public void loadPersistentVault(PluginCall call) {
    final Context appContext = getContext().getApplicationContext();
    ensureVaultExecutor().execute(() -> {
      synchronized (vaultLock) {
        try {
          File vaultFile = new File(appContext.getFilesDir(), VAULT_FILE_NAME);
          File targetFile = vaultFile.isFile() ? vaultFile : new File(appContext.getFilesDir(), VAULT_FILE_NAME + ".tmp");
          String data = null;
          if (targetFile.isFile() && targetFile.length() > 0) {
            data = readUtf8Bounded(targetFile, 32 * 1024 * 1024);
          }
          SharedPreferences vaultPrefs = appContext.getSharedPreferences(VAULT_PREFS, Context.MODE_PRIVATE);
          JSObject res = new JSObject();
          res.put("data", data != null && !data.isEmpty() ? data : null);
          res.put("updatedAt", vaultPrefs.getLong("updatedAt", 0L));
          res.put("serversFallback", vaultPrefs.getString("serversJson", null));
          res.put("playlistsFallback", vaultPrefs.getString("playlistsJson", null));
          res.put("githubRepoFallback", vaultPrefs.getString("githubRepo", null));
          res.put("plexClientIdFallback", vaultPrefs.getString("plexClientId", null));
          call.resolve(res);
        } catch (Exception ex) {
          JSObject res = new JSObject();
          res.put("data", null);
          call.resolve(res);
        }
      }
    });
  }
}
