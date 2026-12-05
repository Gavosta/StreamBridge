package com.gavosta.streambridge;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.database.ContentObserver;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

@CapacitorPlugin(name = "MediaVolume")
public class MediaVolumePlugin extends Plugin {
  private AudioManager audioManager;
  private ContentObserver volumeObserver;
  private int lastObservedVolume = -1;

  private ScheduledExecutorService authScheduler;
  private ScheduledFuture<?> activePinTask;

  @Override
  public void load() {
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
  }

  @Override
  protected void handleOnDestroy() {
    stopAuthPolling();
    if (authScheduler != null) {
      authScheduler.shutdownNow();
      authScheduler = null;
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
}
