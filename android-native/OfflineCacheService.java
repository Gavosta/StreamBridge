package com.gavosta.streambridge;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

public class OfflineCacheService extends Service {
  public static final String CHANNEL_ID = "streambridge_offline_cache";
  public static final int NOTIFICATION_ID = 4201;

  public static final String ACTION_START = "com.gavosta.streambridge.action.START_CACHE";
  public static final String ACTION_UPDATE = "com.gavosta.streambridge.action.UPDATE_CACHE";
  public static final String ACTION_STOP = "com.gavosta.streambridge.action.STOP_CACHE";

  public static final String EXTRA_COMPLETED = "completed";
  public static final String EXTRA_TOTAL = "total";
  public static final String EXTRA_TITLE = "title";

  private static volatile boolean running = false;

  private PowerManager.WakeLock wakeLock;
  private WifiManager.WifiLock wifiLock;

  public static boolean isRunning() {
    return running;
  }

  public static void start(Context ctx, int completed, int total, String title) {
    if (ctx == null) return;
    Intent intent = new Intent(ctx, OfflineCacheService.class);
    intent.setAction(ACTION_START);
    intent.putExtra(EXTRA_COMPLETED, completed);
    intent.putExtra(EXTRA_TOTAL, total);
    intent.putExtra(EXTRA_TITLE, title != null ? title : "");
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        ctx.startForegroundService(intent);
      } else {
        ctx.startService(intent);
      }
    } catch (Exception ignored) {
    }
  }

  public static void updateNotification(Context ctx, int completed, int total, String title) {
    if (ctx == null) return;
    if (!running) {
      start(ctx, completed, total, title);
      return;
    }
    try {
      ensureChannel(ctx);
      NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm != null) {
        nm.notify(NOTIFICATION_ID, buildNotification(ctx, completed, total, title));
      }
    } catch (Exception ignored) {
    }
  }

  public static void stop(Context ctx) {
    if (ctx == null) return;
    running = false;
    try {
      Intent intent = new Intent(ctx, OfflineCacheService.class);
      intent.setAction(ACTION_STOP);
      ctx.startService(intent);
    } catch (Exception ignored) {
      try {
        ctx.stopService(new Intent(ctx, OfflineCacheService.class));
      } catch (Exception ignored2) {
      }
    }
  }

  private static void ensureChannel(Context ctx) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm == null) return;
      NotificationChannel existing = nm.getNotificationChannel(CHANNEL_ID);
      if (existing == null) {
        NotificationChannel channel = new NotificationChannel(
          CHANNEL_ID,
          "Mise en cache hors ligne",
          NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("Maintient le téléchargement hors ligne actif en arrière-plan");
        channel.setShowBadge(false);
        nm.createNotificationChannel(channel);
      }
    }
  }

  @SuppressWarnings("deprecation")
  private static Notification buildNotification(Context ctx, int completed, int total, String title) {
    Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
      ? new Notification.Builder(ctx, CHANNEL_ID)
      : new Notification.Builder(ctx);

    String cleanTitle = title != null ? title.trim() : "";
    String text;
    if (total > 0) {
      int clamped = Math.min(Math.max(0, completed), total);
      text = cleanTitle.isEmpty()
        ? clamped + " / " + total + " média(s)"
        : clamped + " / " + total + " — " + cleanTitle;
      builder.setProgress(total, clamped, false);
    } else {
      text = cleanTitle.isEmpty()
        ? "Mise en cache en arrière-plan active..."
        : cleanTitle;
      builder.setProgress(0, 0, true);
    }

    builder
      .setSmallIcon(android.R.drawable.stat_sys_download)
      .setContentTitle("StreamBridge · Cache hors ligne")
      .setContentText(text)
      .setOngoing(true)
      .setOnlyAlertOnce(true);

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
    }

    Intent launchIntent = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
    if (launchIntent != null) {
      launchIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
      int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        piFlags |= PendingIntent.FLAG_IMMUTABLE;
      }
      PendingIntent pi = PendingIntent.getActivity(ctx, 0, launchIntent, piFlags);
      builder.setContentIntent(pi);
    }

    return builder.build();
  }

  @Override
  public void onCreate() {
    super.onCreate();
    ensureChannel(this);
    acquireLocks();
  }

  @SuppressWarnings("deprecation")
  private void acquireLocks() {
    try {
      if (wakeLock == null) {
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm != null) {
          wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "StreamBridge:OfflineCacheWakeLock");
          wakeLock.setReferenceCounted(false);
        }
      }
      if (wakeLock != null && !wakeLock.isHeld()) {
        wakeLock.acquire(2 * 60 * 60 * 1000L);
      }
    } catch (Exception ignored) {
    }

    try {
      if (wifiLock == null) {
        WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wm != null) {
          int wifiMode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
            ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
            : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
          wifiLock = wm.createWifiLock(wifiMode, "StreamBridge:OfflineCacheWifiLock");
          wifiLock.setReferenceCounted(false);
        }
      }
      if (wifiLock != null && !wifiLock.isHeld()) {
        wifiLock.acquire();
      }
    } catch (Exception ignored) {
    }
  }

  private void releaseLocks() {
    try {
      if (wakeLock != null && wakeLock.isHeld()) {
        wakeLock.release();
      }
    } catch (Exception ignored) {
    }
    try {
      if (wifiLock != null && wifiLock.isHeld()) {
        wifiLock.release();
      }
    } catch (Exception ignored) {
    }
  }

  @Override
  public int onStartCommand(Intent intent, int flags, int startId) {
    String action = intent != null ? intent.getAction() : ACTION_START;
    if (ACTION_STOP.equals(action)) {
      running = false;
      releaseLocks();
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
          stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
          @SuppressWarnings("deprecation")
          boolean remove = true;
          stopForeground(remove);
        }
      } catch (Exception ignored) {
      }
      stopSelf();
      return START_NOT_STICKY;
    }

    running = true;
    acquireLocks();
    ensureChannel(this);

    int completed = intent != null ? intent.getIntExtra(EXTRA_COMPLETED, 0) : 0;
    int total = intent != null ? intent.getIntExtra(EXTRA_TOTAL, 0) : 0;
    String title = intent != null ? intent.getStringExtra(EXTRA_TITLE) : "";
    Notification notification = buildNotification(this, completed, total, title);

    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
      } else {
        startForeground(NOTIFICATION_ID, notification);
      }
    } catch (Exception ex) {
      running = false;
      releaseLocks();
      stopSelf();
      return START_NOT_STICKY;
    }

    return START_STICKY;
  }

  @Override
  public void onDestroy() {
    running = false;
    releaseLocks();
    super.onDestroy();
  }

  @Override
  public IBinder onBind(Intent intent) {
    return null;
  }
}
