package com.gavosta.streambridge;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.view.KeyEvent;
import java.util.concurrent.atomic.AtomicReference;

public class MediaPlaybackService extends Service {
  public static final String CHANNEL_ID = "streambridge_media_playback";
  public static final int NOTIFICATION_ID = 4202;

  public static final String ACTION_UPDATE = "com.gavosta.streambridge.action.MEDIA_UPDATE";
  public static final String ACTION_STOP = "com.gavosta.streambridge.action.MEDIA_STOP";
  public static final String ACTION_TOGGLE = "com.gavosta.streambridge.action.MEDIA_TOGGLE";
  public static final String ACTION_NEXT = "com.gavosta.streambridge.action.MEDIA_NEXT";
  public static final String ACTION_PREV = "com.gavosta.streambridge.action.MEDIA_PREV";

  public static final String EXTRA_PLAYING = "isPlaying";
  public static final String EXTRA_BUFFERING = "isBuffering";
  public static final String EXTRA_TITLE = "title";
  public static final String EXTRA_ARTIST = "artist";
  public static final String EXTRA_ALBUM = "album";
  public static final String EXTRA_DURATION_MS = "durationMs";
  public static final String EXTRA_POSITION_MS = "positionMs";

  public interface ControlListener {
    void onMediaControl(String action, long seekPositionMs);
  }

  private static final long PAUSE_LOCK_GRACE_MS = 15 * 60 * 1000L;
  private static final AtomicReference<MediaPlaybackService> instanceRef = new AtomicReference<>(null);
  private static final AtomicReference<ControlListener> controlListenerRef = new AtomicReference<>(null);
  private static final Object pendingControlLock = new Object();

  private static volatile boolean sessionActive = false;
  private static volatile boolean playingNow = false;
  private static volatile boolean bufferingNow = false;
  private static volatile String lastTitle = "StreamBridge";
  private static volatile String lastArtist = "";
  private static volatile String lastAlbum = "";
  private static volatile long lastDurationMs = 0L;
  private static volatile long lastPositionMs = 0L;

  private static String pendingControlAction = null;
  private static long pendingSeekPositionMs = -1L;

  private MediaSession mediaSession;
  private AudioManager audioManager;
  private AudioFocusRequest audioFocusRequest;
  private volatile boolean hasAudioFocus = false;
  private volatile boolean pausedByTransientFocusLoss = false;
  private volatile boolean foregroundStarted = false;
  private PowerManager.WakeLock wakeLock;
  private WifiManager.WifiLock wifiLock;
  private final Handler mainHandler = new Handler(Looper.getMainLooper());
  private final Runnable releaseLocksRunnable = this::releaseLocks;

  private final AudioManager.OnAudioFocusChangeListener audioFocusChangeListener = focusChange -> {
    switch (focusChange) {
      case AudioManager.AUDIOFOCUS_GAIN:
        hasAudioFocus = true;
        if (pausedByTransientFocusLoss) {
          pausedByTransientFocusLoss = false;
          mainHandler.post(this::handleExternalPlayRequest);
        }
        break;
      case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT:
      case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK:
        if (playingNow || bufferingNow) {
          pausedByTransientFocusLoss = true;
          mainHandler.post(this::handleExternalPauseRequest);
        }
        break;
      case AudioManager.AUDIOFOCUS_LOSS:
        hasAudioFocus = false;
        pausedByTransientFocusLoss = false;
        if (playingNow || bufferingNow) {
          mainHandler.post(this::handleExternalPauseRequest);
        }
        break;
      default:
        break;
    }
  };

  private final BroadcastReceiver becomingNoisyReceiver = new BroadcastReceiver() {
    @Override
    public void onReceive(Context context, Intent intent) {
      if (intent != null && AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) {
        if (playingNow || bufferingNow) {
          pausedByTransientFocusLoss = false;
          mainHandler.post(() -> handleExternalPauseRequest());
        }
      }
    }
  };
  private boolean noisyReceiverRegistered = false;

  public static void setControlListener(ControlListener listener) {
    controlListenerRef.set(listener);
  }

  public static void consumePendingControl(ControlListener listener) {
    if (listener == null) return;
    String action;
    long pos;
    synchronized (pendingControlLock) {
      action = pendingControlAction;
      pos = pendingSeekPositionMs;
      pendingControlAction = null;
      pendingSeekPositionMs = -1L;
    }
    if (action != null) {
      listener.onMediaControl(action, pos);
    }
  }

  public static boolean isSessionActive() {
    return sessionActive;
  }

  public static boolean isPlayingNow() {
    return playingNow || bufferingNow;
  }

  private static void dispatchControl(String action, long seekPositionMs) {
    if ("play".equals(action) || "next".equals(action) || "previous".equals(action) || "seekTo".equals(action)) {
      MediaPlaybackService existing = instanceRef.get();
      if (existing != null) {
        existing.mainHandler.post(existing::acquireLocks);
      }
    }

    ControlListener listener = controlListenerRef.get();
    if (listener != null) {
      synchronized (pendingControlLock) {
        pendingControlAction = null;
        pendingSeekPositionMs = -1L;
      }
      listener.onMediaControl(action, seekPositionMs);
      return;
    }

    if ("play".equals(action) || "next".equals(action) || "previous".equals(action) || "seekTo".equals(action)) {
      synchronized (pendingControlLock) {
        pendingControlAction = action;
        pendingSeekPositionMs = seekPositionMs;
      }
      MediaPlaybackService existing = instanceRef.get();
      if (existing != null) {
        existing.mainHandler.post(() -> {
          try {
            Intent launch = existing.getPackageManager().getLaunchIntentForPackage(existing.getPackageName());
            if (launch != null) {
              launch.addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK |
                Intent.FLAG_ACTIVITY_SINGLE_TOP |
                Intent.FLAG_ACTIVITY_CLEAR_TOP
              );
              existing.startActivity(launch);
            }
          } catch (Exception ignored) {
          }
        });
      }
    }
  }

  public static void startOrUpdate(
    Context ctx,
    boolean isPlaying,
    boolean isBuffering,
    String title,
    String artist,
    String album,
    long durationMs,
    long positionMs
  ) {
    if (ctx == null) return;
    sessionActive = true;
    playingNow = isPlaying;
    bufferingNow = isBuffering;
    lastTitle = title != null && !title.trim().isEmpty() ? title.trim() : "StreamBridge";
    lastArtist = artist != null ? artist.trim() : "";
    lastAlbum = album != null ? album.trim() : "";
    lastDurationMs = Math.max(0L, durationMs);
    lastPositionMs = Math.max(0L, positionMs);

    MediaPlaybackService existing = instanceRef.get();
    if (existing != null) {
      existing.mainHandler.post(() -> existing.applyStateAndNotification(
        playingNow,
        bufferingNow,
        lastTitle,
        lastArtist,
        lastAlbum,
        lastDurationMs,
        lastPositionMs
      ));
      return;
    }

    if (!isPlaying && !isBuffering) {
      sessionActive = false;
      return;
    }

    Intent intent = new Intent(ctx, MediaPlaybackService.class);
    intent.setAction(ACTION_UPDATE);
    intent.putExtra(EXTRA_PLAYING, playingNow);
    intent.putExtra(EXTRA_BUFFERING, bufferingNow);
    intent.putExtra(EXTRA_TITLE, lastTitle);
    intent.putExtra(EXTRA_ARTIST, lastArtist);
    intent.putExtra(EXTRA_ALBUM, lastAlbum);
    intent.putExtra(EXTRA_DURATION_MS, lastDurationMs);
    intent.putExtra(EXTRA_POSITION_MS, lastPositionMs);
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        ctx.startForegroundService(intent);
      } else {
        ctx.startService(intent);
      }
    } catch (Exception ignored) {
    }
  }

  public static void stop(Context ctx) {
    sessionActive = false;
    playingNow = false;
    bufferingNow = false;
    synchronized (pendingControlLock) {
      pendingControlAction = null;
      pendingSeekPositionMs = -1L;
    }
    if (ctx == null) return;
    MediaPlaybackService existing = instanceRef.get();
    if (existing != null) {
      existing.mainHandler.post(existing::shutdownService);
      return;
    }
    try {
      Intent intent = new Intent(ctx, MediaPlaybackService.class);
      intent.setAction(ACTION_STOP);
      ctx.startService(intent);
    } catch (Exception ignored) {
      try {
        ctx.stopService(new Intent(ctx, MediaPlaybackService.class));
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
          "Lecture audio en arrière-plan",
          NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("Contrôles de lecture et maintien de la session audio écran éteint");
        channel.setShowBadge(false);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(channel);
      }
    }
  }

  private PendingIntent createServiceActionIntent(String action, int requestCode) {
    Intent intent = new Intent(this, MediaPlaybackService.class);
    intent.setAction(action);
    int flags = PendingIntent.FLAG_UPDATE_CURRENT;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      flags |= PendingIntent.FLAG_IMMUTABLE;
    }
    return PendingIntent.getService(this, requestCode, intent, flags);
  }

  @SuppressWarnings("deprecation")
  private Notification buildNotification(
    boolean isPlaying,
    boolean isBuffering,
    String title,
    String artist,
    String album
  ) {
    ensureChannel(this);
    Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
      ? new Notification.Builder(this, CHANNEL_ID)
      : new Notification.Builder(this);

    String cleanTitle = title != null && !title.trim().isEmpty() ? title.trim() : "StreamBridge";
    String subText = artist != null && !artist.trim().isEmpty()
      ? artist.trim()
      : (album != null && !album.trim().isEmpty() ? album.trim() : "Lecture audio");

    PendingIntent prevPi = createServiceActionIntent(ACTION_PREV, 11);
    PendingIntent togglePi = createServiceActionIntent(ACTION_TOGGLE, 12);
    PendingIntent nextPi = createServiceActionIntent(ACTION_NEXT, 13);

    int toggleIcon = (isPlaying || isBuffering)
      ? android.R.drawable.ic_media_pause
      : android.R.drawable.ic_media_play;
    String toggleLabel = (isPlaying || isBuffering) ? "Pause" : "Lecture";

    builder
      .setSmallIcon(android.R.drawable.ic_media_play)
      .setContentTitle(cleanTitle)
      .setContentText(subText)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setOngoing(isPlaying || isBuffering)
      .setOnlyAlertOnce(true)
      .addAction(
        new Notification.Action.Builder(android.R.drawable.ic_media_previous, "Précédent", prevPi).build()
      )
      .addAction(
        new Notification.Action.Builder(toggleIcon, toggleLabel, togglePi).build()
      )
      .addAction(
        new Notification.Action.Builder(android.R.drawable.ic_media_next, "Suivant", nextPi).build()
      );

    if (mediaSession != null) {
      builder.setStyle(
        new Notification.MediaStyle()
          .setMediaSession(mediaSession.getSessionToken())
          .setShowActionsInCompactView(0, 1, 2)
      );
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
    }

    Intent launchIntent = getPackageManager().getLaunchIntentForPackage(getPackageName());
    if (launchIntent != null) {
      launchIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
      int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        piFlags |= PendingIntent.FLAG_IMMUTABLE;
      }
      PendingIntent pi = PendingIntent.getActivity(this, 10, launchIntent, piFlags);
      builder.setContentIntent(pi);
    }

    return builder.build();
  }

  @SuppressWarnings("deprecation")
  private void requestAudioFocus() {
    if (audioManager == null) {
      audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
    }
    if (audioManager == null || hasAudioFocus) return;
    try {
      int result;
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        if (audioFocusRequest == null) {
          AudioAttributes attrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
            .build();
          audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(attrs)
            .setWillPauseWhenDucked(false)
            .setAcceptsDelayedFocusGain(true)
            .setOnAudioFocusChangeListener(audioFocusChangeListener, mainHandler)
            .build();
        }
        result = audioManager.requestAudioFocus(audioFocusRequest);
      } else {
        result = audioManager.requestAudioFocus(
          audioFocusChangeListener,
          AudioManager.STREAM_MUSIC,
          AudioManager.AUDIOFOCUS_GAIN
        );
      }
      hasAudioFocus = result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
    } catch (Exception ignored) {
    }
  }

  @SuppressWarnings("deprecation")
  private void abandonAudioFocus() {
    hasAudioFocus = false;
    pausedByTransientFocusLoss = false;
    if (audioManager == null) return;
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && audioFocusRequest != null) {
        audioManager.abandonAudioFocusRequest(audioFocusRequest);
      } else {
        audioManager.abandonAudioFocus(audioFocusChangeListener);
      }
    } catch (Exception ignored) {
    }
  }

  private void handleExternalPlayRequest() {
    pausedByTransientFocusLoss = false;
    acquireLocks();
    requestAudioFocus();
    if (!playingNow && !bufferingNow) {
      bufferingNow = true;
      sessionActive = true;
      applyStateAndNotification(
        false,
        true,
        lastTitle,
        lastArtist,
        lastAlbum,
        lastDurationMs,
        lastPositionMs
      );
    }
    dispatchControl("play", -1L);
  }

  private void handleExternalPauseRequest() {
    if (playingNow || bufferingNow) {
      playingNow = false;
      bufferingNow = false;
      sessionActive = true;
      applyStateAndNotification(
        false,
        false,
        lastTitle,
        lastArtist,
        lastAlbum,
        lastDurationMs,
        lastPositionMs
      );
    }
    dispatchControl("pause", -1L);
  }

  @SuppressWarnings("deprecation")
  private void initMediaSession() {
    if (mediaSession != null) return;
    mediaSession = new MediaSession(this, "StreamBridgeMediaSession");
    mediaSession.setFlags(
      MediaSession.FLAG_HANDLES_MEDIA_BUTTONS | MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS
    );
    mediaSession.setCallback(new MediaSession.Callback() {
      @Override
      @SuppressWarnings("deprecation")
      public boolean onMediaButtonEvent(Intent mediaButtonIntent) {
        if (
          mediaButtonIntent != null &&
          Intent.ACTION_MEDIA_BUTTON.equals(mediaButtonIntent.getAction())
        ) {
          KeyEvent ke = Build.VERSION.SDK_INT >= 33
            ? mediaButtonIntent.getParcelableExtra(Intent.EXTRA_KEY_EVENT, KeyEvent.class)
            : mediaButtonIntent.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
          if (ke != null && ke.getAction() == KeyEvent.ACTION_DOWN) {
            int code = ke.getKeyCode();
            if (code == KeyEvent.KEYCODE_MEDIA_PLAY) {
              handleExternalPlayRequest();
              return true;
            }
            if (code == KeyEvent.KEYCODE_MEDIA_PAUSE || code == KeyEvent.KEYCODE_MEDIA_STOP) {
              pausedByTransientFocusLoss = false;
              handleExternalPauseRequest();
              return true;
            }
            if (code == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE || code == KeyEvent.KEYCODE_HEADSETHOOK) {
              if (playingNow || bufferingNow) {
                pausedByTransientFocusLoss = false;
                handleExternalPauseRequest();
              } else {
                handleExternalPlayRequest();
              }
              return true;
            }
            if (code == KeyEvent.KEYCODE_MEDIA_NEXT) {
              acquireLocks();
              requestAudioFocus();
              dispatchControl("next", -1L);
              return true;
            }
            if (code == KeyEvent.KEYCODE_MEDIA_PREVIOUS) {
              acquireLocks();
              requestAudioFocus();
              dispatchControl("previous", -1L);
              return true;
            }
          }
        }
        return super.onMediaButtonEvent(mediaButtonIntent);
      }

      @Override
      public void onPlay() {
        handleExternalPlayRequest();
      }

      @Override
      public void onPause() {
        pausedByTransientFocusLoss = false;
        handleExternalPauseRequest();
      }

      @Override
      public void onSkipToNext() {
        acquireLocks();
        requestAudioFocus();
        dispatchControl("next", -1L);
      }

      @Override
      public void onSkipToPrevious() {
        acquireLocks();
        requestAudioFocus();
        dispatchControl("previous", -1L);
      }

      @Override
      public void onStop() {
        // Keep session active & paused so external Bluetooth / Android Auto devices can resume seamlessly later
        pausedByTransientFocusLoss = false;
        handleExternalPauseRequest();
      }

      @Override
      public void onSeekTo(long pos) {
        acquireLocks();
        dispatchControl("seekTo", Math.max(0L, pos));
      }
    }, mainHandler);
    mediaSession.setActive(true);
  }

  private void updateMediaSessionState(
    boolean isPlaying,
    boolean isBuffering,
    String title,
    String artist,
    String album,
    long durationMs,
    long positionMs
  ) {
    initMediaSession();
    if (mediaSession == null) return;

    MediaMetadata.Builder meta = new MediaMetadata.Builder()
      .putString(MediaMetadata.METADATA_KEY_TITLE, title != null && !title.isEmpty() ? title : "StreamBridge")
      .putString(MediaMetadata.METADATA_KEY_ARTIST, artist != null ? artist : "")
      .putString(MediaMetadata.METADATA_KEY_ALBUM, album != null ? album : "");
    if (durationMs > 0L) {
      meta.putLong(MediaMetadata.METADATA_KEY_DURATION, durationMs);
    }
    mediaSession.setMetadata(meta.build());

    int state = isBuffering
      ? PlaybackState.STATE_BUFFERING
      : isPlaying
      ? PlaybackState.STATE_PLAYING
      : PlaybackState.STATE_PAUSED;

    long actions =
      PlaybackState.ACTION_PLAY |
      PlaybackState.ACTION_PAUSE |
      PlaybackState.ACTION_PLAY_PAUSE |
      PlaybackState.ACTION_SKIP_TO_NEXT |
      PlaybackState.ACTION_SKIP_TO_PREVIOUS |
      PlaybackState.ACTION_STOP |
      PlaybackState.ACTION_SEEK_TO;

    PlaybackState pbState = new PlaybackState.Builder()
      .setActions(actions)
      .setState(state, Math.max(0L, positionMs), isPlaying ? 1.0f : 0.0f)
      .build();
    mediaSession.setPlaybackState(pbState);
    mediaSession.setActive(sessionActive);
  }

  @SuppressWarnings("deprecation")
  private void acquireLocks() {
    mainHandler.removeCallbacks(releaseLocksRunnable);
    try {
      if (wakeLock == null) {
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm != null) {
          wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "StreamBridge:PlaybackWakeLock");
          wakeLock.setReferenceCounted(false);
        }
      }
      if (wakeLock != null && !wakeLock.isHeld()) {
        wakeLock.acquire(12 * 60 * 60 * 1000L);
      }
    } catch (Exception ignored) {
    }

    try {
      if (wifiLock == null) {
        WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wm != null) {
          wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "StreamBridge:PlaybackWifiLock");
          wifiLock.setReferenceCounted(false);
        }
      }
      if (wifiLock != null && !wifiLock.isHeld()) {
        wifiLock.acquire();
      }
    } catch (Exception ignored) {
    }
  }

  private void scheduleLockReleaseIfPaused() {
    mainHandler.removeCallbacks(releaseLocksRunnable);
    if (!playingNow && !bufferingNow) {
      mainHandler.postDelayed(releaseLocksRunnable, PAUSE_LOCK_GRACE_MS);
    }
  }

  private void releaseLocks() {
    mainHandler.removeCallbacks(releaseLocksRunnable);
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

  private boolean ensureForegroundNotification(Notification notification) {
    if (foregroundStarted) return true;
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
      } else {
        startForeground(NOTIFICATION_ID, notification);
      }
      foregroundStarted = true;
      return true;
    } catch (Exception ex) {
      return false;
    }
  }

  private void applyStateAndNotification(
    boolean isPlaying,
    boolean isBuffering,
    String title,
    String artist,
    String album,
    long durationMs,
    long positionMs
  ) {
    if (isPlaying || isBuffering) {
      pausedByTransientFocusLoss = false;
      acquireLocks();
      requestAudioFocus();
    } else {
      scheduleLockReleaseIfPaused();
    }
    updateMediaSessionState(isPlaying, isBuffering, title, artist, album, durationMs, positionMs);
    Notification notification = buildNotification(isPlaying, isBuffering, title, artist, album);
    if (!foregroundStarted) {
      ensureForegroundNotification(notification);
    }
    try {
      NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm != null) {
        nm.notify(NOTIFICATION_ID, notification);
      }
    } catch (Exception ignored) {
    }
  }

  private void shutdownService() {
    sessionActive = false;
    playingNow = false;
    bufferingNow = false;
    foregroundStarted = false;
    abandonAudioFocus();
    releaseLocks();
    if (mediaSession != null) {
      try {
        mediaSession.setActive(false);
        mediaSession.release();
      } catch (Exception ignored) {
      }
      mediaSession = null;
    }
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
  }

  @Override
  public void onCreate() {
    super.onCreate();
    instanceRef.set(this);
    audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
    ensureChannel(this);
    initMediaSession();
    try {
      IntentFilter filter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        registerReceiver(becomingNoisyReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
      } else {
        registerReceiver(becomingNoisyReceiver, filter);
      }
      noisyReceiverRegistered = true;
    } catch (Exception ignored) {
    }
  }

  @Override
  public int onStartCommand(Intent intent, int flags, int startId) {
    if (intent == null && !playingNow && !bufferingNow && !sessionActive) {
      shutdownService();
      return START_NOT_STICKY;
    }
    String action = intent != null ? intent.getAction() : ACTION_UPDATE;
    if (ACTION_STOP.equals(action)) {
      shutdownService();
      return START_NOT_STICKY;
    }
    if (ACTION_TOGGLE.equals(action) || ACTION_NEXT.equals(action) || ACTION_PREV.equals(action)) {
      if (!foregroundStarted) {
        ensureForegroundNotification(
          buildNotification(playingNow, bufferingNow, lastTitle, lastArtist, lastAlbum)
        );
      }
      if (ACTION_TOGGLE.equals(action)) {
        if (playingNow || bufferingNow) {
          pausedByTransientFocusLoss = false;
          handleExternalPauseRequest();
        } else {
          handleExternalPlayRequest();
        }
      } else if (ACTION_NEXT.equals(action)) {
        acquireLocks();
        requestAudioFocus();
        dispatchControl("next", -1L);
      } else {
        acquireLocks();
        requestAudioFocus();
        dispatchControl("previous", -1L);
      }
      return START_STICKY;
    }

    sessionActive = true;
    if (intent != null) {
      playingNow = intent.getBooleanExtra(EXTRA_PLAYING, playingNow);
      bufferingNow = intent.getBooleanExtra(EXTRA_BUFFERING, bufferingNow);
      String t = intent.getStringExtra(EXTRA_TITLE);
      String a = intent.getStringExtra(EXTRA_ARTIST);
      String al = intent.getStringExtra(EXTRA_ALBUM);
      if (t != null && !t.isEmpty()) lastTitle = t;
      if (a != null) lastArtist = a;
      if (al != null) lastAlbum = al;
      if (intent.hasExtra(EXTRA_DURATION_MS)) {
        lastDurationMs = Math.max(0L, intent.getLongExtra(EXTRA_DURATION_MS, 0L));
      }
      if (intent.hasExtra(EXTRA_POSITION_MS)) {
        lastPositionMs = Math.max(0L, intent.getLongExtra(EXTRA_POSITION_MS, 0L));
      }
    }

    if (playingNow || bufferingNow) {
      pausedByTransientFocusLoss = false;
      acquireLocks();
      requestAudioFocus();
    } else {
      scheduleLockReleaseIfPaused();
    }

    updateMediaSessionState(
      playingNow,
      bufferingNow,
      lastTitle,
      lastArtist,
      lastAlbum,
      lastDurationMs,
      lastPositionMs
    );

    Notification notification = buildNotification(
      playingNow,
      bufferingNow,
      lastTitle,
      lastArtist,
      lastAlbum
    );

    if (!ensureForegroundNotification(notification)) {
      shutdownService();
      return START_NOT_STICKY;
    }

    return START_STICKY;
  }

  @Override
  public void onTaskRemoved(Intent rootIntent) {
    if (!playingNow && !bufferingNow) {
      shutdownService();
    }
    super.onTaskRemoved(rootIntent);
  }

  @Override
  public void onDestroy() {
    instanceRef.compareAndSet(this, null);
    sessionActive = false;
    playingNow = false;
    bufferingNow = false;
    foregroundStarted = false;
    if (noisyReceiverRegistered) {
      try {
        unregisterReceiver(becomingNoisyReceiver);
      } catch (Exception ignored) {
      }
      noisyReceiverRegistered = false;
    }
    abandonAudioFocus();
    releaseLocks();
    if (mediaSession != null) {
      try {
        mediaSession.setActive(false);
        mediaSession.release();
      } catch (Exception ignored) {
      }
      mediaSession = null;
    }
    super.onDestroy();
  }

  @Override
  public IBinder onBind(Intent intent) {
    return null;
  }
}
