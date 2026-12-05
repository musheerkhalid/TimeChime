package expo.modules.timechimenative

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import java.util.Locale

class TimeChimePlaybackService : Service() {
  companion object {
    const val CHANNEL_ID = "timechime_playback"
    const val NOTIFICATION_ID = 4811
    const val EXTRA_SLOT_KEY = "tc_slot_key"
    const val EXTRA_HOUR = "tc_hour"
    const val EXTRA_MINUTE = "tc_minute"
    const val EXTRA_TRIGGER_MS = "tc_trigger_ms"
    const val EXTRA_IS_TEST = "tc_is_test"
    const val ACTIVE_DIR_NAME = TimeChimeAudioPlayer.ACTIVE_DIR_NAME
  }

  private var audioPlayer: TimeChimeAudioPlayer? = null
  private var wakeLock: PowerManager.WakeLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val slotKey = intent?.getStringExtra(EXTRA_SLOT_KEY) ?: ""
    val hour = intent?.getIntExtra(EXTRA_HOUR, -1) ?: -1
    val minute = intent?.getIntExtra(EXTRA_MINUTE, -1) ?: -1
    val triggerMs = intent?.getLongExtra(EXTRA_TRIGGER_MS, System.currentTimeMillis())
      ?: System.currentTimeMillis()
    val isTest = intent?.getBooleanExtra(EXTRA_IS_TEST, false) ?: false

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

    val config = TimeChimeScheduleEngine.loadConfig(applicationContext)
    val voiceId = config?.voiceId ?: "af_heart"
    val volume = config?.voiceVolumePercent ?: 80
    val rate = config?.speechRate ?: 1.0
    val bell = config?.bellEnabled ?: false
    val timeFormat = config?.timeFormat ?: "12h"

    if (slotKey.isEmpty()) {
      TimeChimeScheduleEngine.recordAlarmDiagnostic(
        applicationContext,
        System.currentTimeMillis(),
        "skipped_empty_slot",
        "No slot key provided"
      )
      finishPlayback()
      return START_NOT_STICKY
    }

    TimeChimeAudioPlayer.postSilentChimeNotification(
      applicationContext,
      hour,
      minute,
      voiceId,
      timeFormat,
      isTest
    )

    if (!isTest) {
      TimeChimeScheduleEngine.markSlotPlayed(applicationContext, triggerMs)
    }

    audioPlayer?.cancel()
    val player = TimeChimeAudioPlayer(applicationContext)
    audioPlayer = player
    player.playSequence(voiceId, slotKey, volume, rate, bell) { played, error ->
      val status = if (played) {
        if (isTest) "test_played_service" else "played_service"
      } else {
        "missing_or_failed_service"
      }
      TimeChimeScheduleEngine.recordAlarmDiagnostic(
        applicationContext,
        System.currentTimeMillis(),
        status,
        error
      )
      finishPlayback()
    }

    return START_NOT_STICKY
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

  private fun finishPlayback() {
    audioPlayer = null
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
    audioPlayer?.cancel()
    audioPlayer = null
    try {
      if (wakeLock?.isHeld == true) {
        wakeLock?.release()
      }
    } catch (_: Exception) {
    }
    super.onDestroy()
  }
}
