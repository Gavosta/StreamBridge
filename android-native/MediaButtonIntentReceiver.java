package com.gavosta.streambridge;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.view.KeyEvent;

public class MediaButtonIntentReceiver extends BroadcastReceiver {
  private static boolean isSupportedMediaKey(int keyCode) {
    return (
      keyCode == KeyEvent.KEYCODE_MEDIA_PLAY ||
      keyCode == KeyEvent.KEYCODE_MEDIA_PAUSE ||
      keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE ||
      keyCode == KeyEvent.KEYCODE_HEADSETHOOK ||
      keyCode == KeyEvent.KEYCODE_MEDIA_NEXT ||
      keyCode == KeyEvent.KEYCODE_MEDIA_PREVIOUS ||
      keyCode == KeyEvent.KEYCODE_MEDIA_STOP
    );
  }

  @Override
  public void onReceive(Context context, Intent intent) {
    if (context == null || intent == null) return;
    if (!Intent.ACTION_MEDIA_BUTTON.equals(intent.getAction())) return;

    KeyEvent ke = Build.VERSION.SDK_INT >= 33
      ? intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT, KeyEvent.class)
      : getLegacyKeyEvent(intent);
    if (ke == null) return;

    int keyCode = ke.getKeyCode();
    if (!isSupportedMediaKey(keyCode)) return;

    try {
      if (isOrderedBroadcast()) {
        abortBroadcast();
      }
    } catch (Exception ignored) {
    }

    if (ke.getAction() != KeyEvent.ACTION_DOWN || ke.getRepeatCount() != 0) {
      return;
    }

    Intent serviceIntent = new Intent(context, MediaPlaybackService.class);
    serviceIntent.setAction(Intent.ACTION_MEDIA_BUTTON);
    serviceIntent.putExtra(Intent.EXTRA_KEY_EVENT, ke);
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        context.startForegroundService(serviceIntent);
      } else {
        context.startService(serviceIntent);
      }
    } catch (Exception ignored) {
    }
  }

  @SuppressWarnings("deprecation")
  private static KeyEvent getLegacyKeyEvent(Intent intent) {
    return intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
  }
}
