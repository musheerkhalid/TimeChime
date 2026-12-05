package expo.modules.timechimenative

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PowerManager
import java.util.Calendar

data class NativeAlarmResult(
  val scheduled: Boolean,
  val nextTriggerMs: Long?,
  val exactAlarmAllowed: Boolean
)

object TimeChimeAlarmScheduler {
  private const val ALARM_REQUEST_CODE = 4810
  private const val TEST_ALARM_REQUEST_CODE = 4812
  private const val SHOW_INTENT_REQUEST_CODE = 4814

  const val EXTRA_SLOT_KEY = "tc_slot_key"
  const val EXTRA_HOUR = "tc_hour"
  const val EXTRA_MINUTE = "tc_minute"
  const val EXTRA_TRIGGER_MS = "tc_trigger_ms"
  const val EXTRA_IS_TEST = "tc_is_test"

  fun canScheduleExactAlarms(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
      return true
    }
    val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return false
    return alarmManager.canScheduleExactAlarms()
  }

  fun isIgnoringBatteryOptimizations(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
      return true
    }
    val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return false
    return pm.isIgnoringBatteryOptimizations(context.packageName)
  }

  private fun buildPendingIntent(
    context: Context,
    requestCode: Int,
    slotKey: String,
    hour: Int,
    minute: Int,
    triggerMs: Long,
    isTest: Boolean
  ): PendingIntent {
    val intent = Intent(context, TimeChimeAlarmReceiver::class.java).apply {
      putExtra(EXTRA_SLOT_KEY, slotKey)
      putExtra(EXTRA_HOUR, hour)
      putExtra(EXTRA_MINUTE, minute)
      putExtra(EXTRA_TRIGGER_MS, triggerMs)
      putExtra(EXTRA_IS_TEST, isTest)
    }
    return PendingIntent.getBroadcast(
      context,
      requestCode,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }

  private fun buildShowIntent(context: Context): PendingIntent? {
    val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)
      ?: return null
    return PendingIntent.getActivity(
      context,
      SHOW_INTENT_REQUEST_CODE,
      launchIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }

  private fun setAlarmBestAvailable(
    context: Context,
    alarmManager: AlarmManager,
    triggerMs: Long,
    pendingIntent: PendingIntent,
    exactAllowed: Boolean
  ): Boolean {
    if (exactAllowed) {
      try {
        val showIntent = buildShowIntent(context)
        alarmManager.setAlarmClock(
          AlarmManager.AlarmClockInfo(triggerMs, showIntent),
          pendingIntent
        )
        return true
      } catch (_: SecurityException) {
        // Fall through to setExactAndAllowWhileIdle / setAndAllowWhileIdle
      } catch (_: Exception) {
      }

      try {
        alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerMs, pendingIntent)
        return true
      } catch (_: SecurityException) {
        alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerMs, pendingIntent)
        return false
      }
    }

    alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerMs, pendingIntent)
    return false
  }

  fun cancel(context: Context) {
    val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    val intent = Intent(context, TimeChimeAlarmReceiver::class.java)
    val pending = PendingIntent.getBroadcast(
      context,
      ALARM_REQUEST_CODE,
      intent,
      PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
    )
    if (pending != null) {
      alarmManager.cancel(pending)
      pending.cancel()
    }
    TimeChimeScheduleEngine.setNextTriggerDiagnostic(context, null)
  }

  fun scheduleNext(context: Context, minAfterMs: Long? = null): NativeAlarmResult {
    val exactAllowed = canScheduleExactAlarms(context)
    val config = TimeChimeScheduleEngine.loadConfig(context)
    if (config == null || !config.enabled || config.paused || !config.notificationsEnabled) {
      cancel(context)
      return NativeAlarmResult(false, null, exactAllowed)
    }

    val nextCal = TimeChimeScheduleEngine.calculateNextOccurrence(
      Calendar.getInstance(),
      config,
      minAfterMs
    )
    if (nextCal == null) {
      cancel(context)
      return NativeAlarmResult(false, null, exactAllowed)
    }

    val hour = nextCal.get(Calendar.HOUR_OF_DAY)
    val minute = nextCal.get(Calendar.MINUTE)
    val slotKey = TimeChimeScheduleEngine.toCanonicalSlotKey(config.voiceId, hour, minute)
    val triggerMs = nextCal.timeInMillis

    val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
      ?: return NativeAlarmResult(false, null, exactAllowed)

    cancel(context)

    val pendingIntent = buildPendingIntent(
      context,
      ALARM_REQUEST_CODE,
      slotKey,
      hour,
      minute,
      triggerMs,
      isTest = false
    )
    val usedExact = setAlarmBestAvailable(context, alarmManager, triggerMs, pendingIntent, exactAllowed)
    TimeChimeScheduleEngine.setNextTriggerDiagnostic(context, triggerMs)

    return NativeAlarmResult(true, triggerMs, usedExact)
  }

  fun scheduleTestAlarm(context: Context, delaySeconds: Int): NativeAlarmResult {
    val exactAllowed = canScheduleExactAlarms(context)
    val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
      ?: return NativeAlarmResult(false, null, exactAllowed)

    val clampedDelay = delaySeconds.coerceIn(3, 120)
    val cal = Calendar.getInstance().apply {
      add(Calendar.SECOND, clampedDelay)
    }

    val config = TimeChimeScheduleEngine.loadConfig(context)
    val voiceId = config?.voiceId ?: "af_heart"

    // Snap test slot to nearest quarter-hour so a real bundled/staged voice clip plays
    val totalMinutes = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE)
    val snapped = ((Math.round(totalMinutes / 15.0) * 15).toInt() % 1440 + 1440) % 1440
    val slotHour = snapped / 60
    val slotMinute = snapped % 60
    val slotKey = TimeChimeScheduleEngine.toCanonicalSlotKey(voiceId, slotHour, slotMinute)
    val triggerMs = cal.timeInMillis

    val pendingIntent = buildPendingIntent(
      context,
      TEST_ALARM_REQUEST_CODE,
      slotKey,
      slotHour,
      slotMinute,
      triggerMs,
      isTest = true
    )
    val usedExact = setAlarmBestAvailable(context, alarmManager, triggerMs, pendingIntent, exactAllowed)
    return NativeAlarmResult(true, triggerMs, usedExact)
  }
}
