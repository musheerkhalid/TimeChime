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
    wakeLock?.acquire(15_000L)

    try {
      // Immediately chain the next scheduled occurrence
      TimeChimeAlarmScheduler.scheduleNext(context)

      val slotKey = intent?.getStringExtra(TimeChimeAlarmScheduler.EXTRA_SLOT_KEY) ?: ""
      val hour = intent?.getIntExtra(TimeChimeAlarmScheduler.EXTRA_HOUR, -1) ?: -1
      val minute = intent?.getIntExtra(TimeChimeAlarmScheduler.EXTRA_MINUTE, -1) ?: -1

      if (slotKey.isNotEmpty()) {
        val serviceIntent = Intent(context, TimeChimePlaybackService::class.java).apply {
          putExtra(TimeChimePlaybackService.EXTRA_SLOT_KEY, slotKey)
          putExtra(TimeChimePlaybackService.EXTRA_HOUR, hour)
          putExtra(TimeChimePlaybackService.EXTRA_MINUTE, minute)
        }
        ContextCompat.startForegroundService(context, serviceIntent)
      }
    } catch (_: Exception) {
    } finally {
      try {
        if (wakeLock?.isHeld == true) {
          wakeLock.release()
        }
      } catch (_: Exception) {
      }
    }
  }
}
