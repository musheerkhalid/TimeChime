package expo.modules.timechimenative

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class TimeChimeBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    try {
      TimeChimeAlarmScheduler.scheduleNext(context)
    } catch (_: Exception) {
      // Locked boot may occur before credential-encrypted SharedPreferences are readable
    }
  }
}
