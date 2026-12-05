package expo.modules.timechimenative

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import java.util.Calendar

data class NativeAlarmResult(
  val scheduled: Boolean,
  val nextTriggerMs: Long?,
  val exactAlarmAllowed: Boolean
)

object TimeChimeAlarmScheduler {
  private const val ALARM_REQUEST_CODE = 4810

  const val EXTRA_SLOT_KEY = "tc_slot_key"
  const val EXTRA_HOUR = "tc_hour"
  const val EXTRA_MINUTE = "tc_minute"
  const val EXTRA_TRIGGER_MS = "tc_trigger_ms"

  fun canScheduleExactAlarms(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
      return true
    }
    val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return false
    return alarmManager.canScheduleExactAlarms()
  }

  private fun buildPendingIntent(
    context: Context,
    slotKey: String,
    hour: Int,
    minute: Int,
    triggerMs: Long
  ): PendingIntent {
    val intent = Intent(context, TimeChimeAlarmReceiver::class.java).apply {
      putExtra(EXTRA_SLOT_KEY, slotKey)
      putExtra(EXTRA_HOUR, hour)
      putExtra(EXTRA_MINUTE, minute)
      putExtra(EXTRA_TRIGGER_MS, triggerMs)
    }
    return PendingIntent.getBroadcast(
      context,
      ALARM_REQUEST_CODE,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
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
  }

  fun scheduleNext(context: Context): NativeAlarmResult {
    val exactAllowed = canScheduleExactAlarms(context)
    val config = TimeChimeScheduleEngine.loadConfig(context)
    if (config == null || !config.enabled || config.paused || !config.notificationsEnabled) {
      cancel(context)
      return NativeAlarmResult(false, null, exactAllowed)
    }

    val nextCal = TimeChimeScheduleEngine.calculateNextOccurrence(Calendar.getInstance(), config)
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

    val pendingIntent = buildPendingIntent(context, slotKey, hour, minute, triggerMs)
    val usedExact = if (exactAllowed) {
      try {
        alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerMs, pendingIntent)
        true
      } catch (_: SecurityException) {
        alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerMs, pendingIntent)
        false
      }
    } else {
      alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerMs, pendingIntent)
      false
    }

    return NativeAlarmResult(true, triggerMs, usedExact)
  }
}
