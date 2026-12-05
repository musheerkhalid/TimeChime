package expo.modules.timechimenative

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.PowerManager
import androidx.core.content.ContextCompat

class TimeChimeAlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
    val wakeLock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "TimeChime:AlarmReceiver")
    wakeLock?.acquire(25_000L)

    val nowMs = System.currentTimeMillis()
    val slotKey = intent?.getStringExtra(TimeChimeAlarmScheduler.EXTRA_SLOT_KEY) ?: ""
    val hour = intent?.getIntExtra(TimeChimeAlarmScheduler.EXTRA_HOUR, -1) ?: -1
    val minute = intent?.getIntExtra(TimeChimeAlarmScheduler.EXTRA_MINUTE, -1) ?: -1
    val triggerMs = intent?.getLongExtra(TimeChimeAlarmScheduler.EXTRA_TRIGGER_MS, nowMs) ?: nowMs
    val isTest = intent?.getBooleanExtra(TimeChimeAlarmScheduler.EXTRA_IS_TEST, false) ?: false

    var wakeLockTransferred = false

    try {
      if (!isTest) {
        // Guarantee next chime is strictly after the fired boundary even if alarm fired slightly early
        val minAfterMs = maxOf(nowMs, triggerMs + 1000L)
        TimeChimeAlarmScheduler.scheduleNext(context, minAfterMs)
      }

      if (slotKey.isEmpty()) {
        TimeChimeScheduleEngine.recordAlarmDiagnostic(
          context,
          nowMs,
          "skipped_empty_slot",
          "Alarm intent missing slot key"
        )
        return
      }

      val config = TimeChimeScheduleEngine.loadConfig(context)
      if (!isTest && config != null &&
        TimeChimeScheduleEngine.wasSlotRecentlyPlayed(context, triggerMs, config.frequencyMinutes)
      ) {
        TimeChimeScheduleEngine.recordAlarmDiagnostic(
          context,
          nowMs,
          "skipped_foreground_already_played",
          null
        )
        return
      }

      val serviceIntent = Intent(context, TimeChimePlaybackService::class.java).apply {
        putExtra(TimeChimePlaybackService.EXTRA_SLOT_KEY, slotKey)
        putExtra(TimeChimePlaybackService.EXTRA_HOUR, hour)
        putExtra(TimeChimePlaybackService.EXTRA_MINUTE, minute)
        putExtra(TimeChimePlaybackService.EXTRA_TRIGGER_MS, triggerMs)
        putExtra(TimeChimePlaybackService.EXTRA_IS_TEST, isTest)
      }

      try {
        ContextCompat.startForegroundService(context, serviceIntent)
      } catch (fgEx: Exception) {
        // Android 12+ may throw ForegroundServiceStartNotAllowedException for inexact alarms;
        // fall back to goAsync() direct playback while holding the WakeLock until completion.
        val pendingResult = goAsync()
        wakeLockTransferred = true

        val voiceId = config?.voiceId ?: "af_heart"
        val volume = config?.voiceVolumePercent ?: 80
        val rate = config?.speechRate ?: 1.0
        val bell = config?.bellEnabled ?: false
        val timeFormat = config?.timeFormat ?: "12h"

        TimeChimeAudioPlayer.postSilentChimeNotification(
          context,
          hour,
          minute,
          voiceId,
          timeFormat,
          isTest
        )
        if (!isTest) {
          TimeChimeScheduleEngine.markSlotPlayed(context, triggerMs)
        }

        val player = TimeChimeAudioPlayer(context.applicationContext)
        player.playSequence(voiceId, slotKey, volume, rate, bell) { played, error ->
          val status = if (played) {
            if (isTest) "test_played_fallback" else "played_fallback"
          } else {
            "failed_fallback"
          }
          TimeChimeScheduleEngine.recordAlarmDiagnostic(
            context,
            System.currentTimeMillis(),
            status,
            error ?: fgEx.message
          )
          try {
            if (wakeLock?.isHeld == true) {
              wakeLock.release()
            }
          } catch (_: Exception) {
          }
          pendingResult.finish()
        }
      }
    } catch (ex: Exception) {
      TimeChimeScheduleEngine.recordAlarmDiagnostic(
        context,
        nowMs,
        "receiver_error",
        ex.message
      )
    } finally {
      if (!wakeLockTransferred) {
        try {
          if (wakeLock?.isHeld == true) {
            wakeLock.release()
          }
        } catch (_: Exception) {
        }
      }
    }
  }
}
