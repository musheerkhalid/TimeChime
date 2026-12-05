package expo.modules.timechimenative

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import java.io.File
import java.util.Locale

class TimeChimePlaybackService : Service() {
  companion object {
    const val CHANNEL_ID = "timechime_playback"
    const val NOTIFICATION_ID = 4811
    const val EXTRA_SLOT_KEY = "tc_slot_key"
    const val EXTRA_HOUR = "tc_hour"
    const val EXTRA_MINUTE = "tc_minute"
    const val ACTIVE_DIR_NAME = "timechime_active"
  }

  private val handler = Handler(Looper.getMainLooper())
  private var mediaPlayer: MediaPlayer? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private var safetyRunnable: Runnable? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val slotKey = intent?.getStringExtra(EXTRA_SLOT_KEY) ?: ""
    val hour = intent?.getIntExtra(EXTRA_HOUR, -1) ?: -1
    val minute = intent?.getIntExtra(EXTRA_MINUTE, -1) ?: -1

    ensureChannel()
    val label = if (hour >= 0 && minute >= 0) {
      String.format(Locale.US, "Announcing %02d:%02d", hour, minute)
    } else {
      "Speaking time announcement"
    }
    val notification = buildNotification(label)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(
        NOTIFICATION_ID,
        notification,
        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
      )
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }

    acquireWakeLock()
    scheduleSafetyStop()

    val config = TimeChimeScheduleEngine.loadConfig(applicationContext)
    if (config == null || slotKey.isEmpty()) {
      finishPlayback()
      return START_NOT_STICKY
    }

    val activeDir = File(applicationContext.filesDir, ACTIVE_DIR_NAME)
    val voiceFile = File(activeDir, "tc_${slotKey}.wav")
    val bellFile = File(activeDir, "tc_bell.wav")

    if (!voiceFile.exists()) {
      finishPlayback()
      return START_NOT_STICKY
    }

    val volume = (config.voiceVolumePercent.coerceIn(0, 100) / 100.0f)
    val speechRate = config.speechRate.toFloat().coerceIn(0.5f, 2.0f)

    if (config.bellEnabled && bellFile.exists()) {
      playAudioFile(bellFile, volume, 1.0f) {
        handler.postDelayed({
          playAudioFile(voiceFile, volume, speechRate) {
            finishPlayback()
          }
        }, 250L)
      }
    } else {
      playAudioFile(voiceFile, volume, speechRate) {
        finishPlayback()
      }
    }

    return START_NOT_STICKY
  }

  private fun playAudioFile(
    file: File,
    volume: Float,
    speed: Float,
    onDone: () -> Unit
  ) {
    releaseMediaPlayer()
    try {
      val player = MediaPlayer().apply {
        setAudioAttributes(
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        )
        setDataSource(file.absolutePath)
        prepare()
        setVolume(volume, volume)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && kotlin.math.abs(speed - 1.0f) > 0.01f) {
          val params = playbackParams
          params.speed = speed
          playbackParams = params
        }
        setOnCompletionListener { onDone() }
        setOnErrorListener { _, _, _ ->
          onDone()
          true
        }
        if (!isPlaying) {
          start()
        }
      }
      mediaPlayer = player
    } catch (_: Exception) {
      onDone()
    }
  }

  private fun ensureChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    if (manager.getNotificationChannel(CHANNEL_ID) != null) return

    val channel = NotificationChannel(
      CHANNEL_ID,
      "Time Chime Audio Playback",
      NotificationManager.IMPORTANCE_LOW
    ).apply {
      description = "Short-lived notification while speaking scheduled time announcements"
      setSound(null, null)
      enableVibration(false)
      setShowBadge(false)
    }
    manager.createNotificationChannel(channel)
  }

  private fun buildNotification(contentText: String): Notification {
    val smallIcon = applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.ic_lock_idle_alarm
    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setContentTitle("Time Chime")
      .setContentText(contentText)
      .setSmallIcon(smallIcon)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setSilent(true)
      .setOngoing(true)
      .build()
  }

  private fun acquireWakeLock() {
    if (wakeLock?.isHeld == true) return
    val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "TimeChime:Playback").apply {
      acquire(25_000L)
    }
  }

  private fun scheduleSafetyStop() {
    safetyRunnable?.let { handler.removeCallbacks(it) }
    val runnable = Runnable { finishPlayback() }
    safetyRunnable = runnable
    handler.postDelayed(runnable, 22_000L)
  }

  private fun releaseMediaPlayer() {
    try {
      mediaPlayer?.release()
    } catch (_: Exception) {
    } finally {
      mediaPlayer = null
    }
  }

  private fun finishPlayback() {
    safetyRunnable?.let { handler.removeCallbacks(it) }
    safetyRunnable = null
    handler.removeCallbacksAndMessages(null)
    releaseMediaPlayer()
    try {
      if (wakeLock?.isHeld == true) {
        wakeLock?.release()
      }
    } catch (_: Exception) {
    } finally {
      wakeLock = null
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      stopForeground(STOP_FOREGROUND_REMOVE)
    } else {
      @Suppress("DEPRECATION")
      stopForeground(true)
    }
    stopSelf()
  }

  override fun onDestroy() {
    releaseMediaPlayer()
    try {
      if (wakeLock?.isHeld == true) {
        wakeLock?.release()
      }
    } catch (_: Exception) {
    }
    super.onDestroy()
  }
}
