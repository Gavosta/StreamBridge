package com.gavosta.streambridge;

import android.content.Context;
import android.database.ContentObserver;
import android.media.AudioManager;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "MediaVolume")
public class MediaVolumePlugin extends Plugin {
  private AudioManager audioManager;
  private ContentObserver volumeObserver;
  private int lastObservedVolume = -1;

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
    if (volumeObserver != null) {
      getContext().getContentResolver().unregisterContentObserver(volumeObserver);
      volumeObserver = null;
    }
    super.handleOnDestroy();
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
      double clamped = requested != null ? Math.min(1.0, Math.max(0.0, requested)) : 0.8;
      target = (int) Math.round(clamped * max);
    }

    lastObservedVolume = target;
    audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, target, 0);
    call.resolve(buildPayload());
  }
}
