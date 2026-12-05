package expo.modules.timechimenative

import android.content.Context
import org.json.JSONObject
import java.util.Calendar
import java.util.Locale

data class TimeChimeNativeConfig(
  val enabled: Boolean,
  val paused: Boolean,
  val notificationsEnabled: Boolean,
  val frequencyMinutes: Int,
  val windowStartHour: Int,
  val windowStartMinute: Int,
  val windowEndHour: Int,
  val windowEndMinute: Int,
  val allDay: Boolean,
  val activeDays: Set<Int>, // 0 = Sunday .. 6 = Saturday
  val voiceId: String,
  val voiceVolumePercent: Int,
  val speechRate: Double,
  val bellEnabled: Boolean
)

object TimeChimeScheduleEngine {
  private const val PREFS_NAME = "timechime_native_prefs"
  private const val KEY_CONFIG_JSON = "schedule_config"

  fun saveConfigJson(context: Context, json: String) {
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .edit()
      .putString(KEY_CONFIG_JSON, json)
      .apply()
  }

  fun clearConfig(context: Context) {
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .edit()
      .remove(KEY_CONFIG_JSON)
      .apply()
  }

  fun loadConfig(context: Context): TimeChimeNativeConfig? {
    return try {
      val raw = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .getString(KEY_CONFIG_JSON, null) ?: return null
      parseConfig(raw)
    } catch (_: Exception) {
      null
    }
  }

  fun parseConfig(rawJson: String): TimeChimeNativeConfig {
    val obj = JSONObject(rawJson)
    val daysArr = obj.optJSONArray("activeDays")
    val days = mutableSetOf<Int>()
    if (daysArr != null) {
      for (i in 0 until daysArr.length()) {
        val d = daysArr.optInt(i, -1)
        if (d in 0..6) days.add(d)
      }
    }

    return TimeChimeNativeConfig(
      enabled = obj.optBoolean("enabled", true),
      paused = obj.optBoolean("paused", false),
      notificationsEnabled = obj.optBoolean("notificationsEnabled", true),
      frequencyMinutes = obj.optInt("frequencyMinutes", 15).coerceAtLeast(1),
      windowStartHour = obj.optInt("windowStartHour", 9).coerceIn(0, 23),
      windowStartMinute = obj.optInt("windowStartMinute", 0).coerceIn(0, 59),
      windowEndHour = obj.optInt("windowEndHour", 18).coerceIn(0, 23),
      windowEndMinute = obj.optInt("windowEndMinute", 0).coerceIn(0, 59),
      allDay = obj.optBoolean("allDay", false),
      activeDays = days,
      voiceId = obj.optString("voiceId", "af_heart"),
      voiceVolumePercent = obj.optInt("voiceVolumePercent", 80).coerceIn(0, 100),
      speechRate = obj.optDouble("speechRate", 1.0).coerceIn(0.5, 2.0),
      bellEnabled = obj.optBoolean("bellEnabled", false)
    )
  }

  fun isInActiveWindow(cal: Calendar, config: TimeChimeNativeConfig): Boolean {
    // Calendar.DAY_OF_WEEK: 1 = Sunday .. 7 = Saturday -> map to 0..6
    val currentDay = cal.get(Calendar.DAY_OF_WEEK) - 1
    if (config.allDay) {
      return config.activeDays.contains(currentDay)
    }

    val startSec = config.windowStartHour * 3600 + config.windowStartMinute * 60
    val endSec = config.windowEndHour * 3600 + config.windowEndMinute * 60
    val currentSec = cal.get(Calendar.HOUR_OF_DAY) * 3600 +
      cal.get(Calendar.MINUTE) * 60 +
      cal.get(Calendar.SECOND)

    if (startSec < endSec) {
      return currentSec in startSec until endSec && config.activeDays.contains(currentDay)
    }

    if (startSec > endSec) {
      if (currentSec >= startSec) {
        return config.activeDays.contains(currentDay)
      }
      if (currentSec < endSec) {
        val prevDay = (currentDay + 6) % 7
        return config.activeDays.contains(prevDay)
      }
      return false
    }

    return false
  }

  fun calculateNextOccurrence(now: Calendar, config: TimeChimeNativeConfig): Calendar? {
    if (!config.enabled || config.paused || !config.notificationsEnabled) {
      return null
    }
    if (config.frequencyMinutes <= 0 || config.activeDays.isEmpty()) {
      return null
    }

    val totalSeconds = now.get(Calendar.MINUTE) * 60 + now.get(Calendar.SECOND)
    val intervalSec = config.frequencyMinutes * 60
    val remainderSec = totalSeconds % intervalSec

    val candidate = now.clone() as Calendar
    if (remainderSec == 0 && now.get(Calendar.SECOND) == 0 && now.get(Calendar.MILLISECOND) == 0) {
      candidate.add(Calendar.MINUTE, config.frequencyMinutes)
    } else {
      val addSec = intervalSec - remainderSec
      candidate.add(Calendar.SECOND, addSec)
      candidate.set(Calendar.MILLISECOND, 0)
    }

    val searchLimitMs = now.timeInMillis + 8L * 24L * 3600L * 1000L
    while (candidate.timeInMillis <= searchLimitMs) {
      if (isInActiveWindow(candidate, config)) {
        return candidate
      }
      candidate.add(Calendar.MINUTE, config.frequencyMinutes)
      candidate.set(Calendar.SECOND, 0)
      candidate.set(Calendar.MILLISECOND, 0)
    }

    return null
  }

  fun toCanonicalSlotKey(voiceId: String, hour: Int, minute: Int): String {
    val isHindi = voiceId.lowercase(Locale.ROOT).startsWith("h")
    val h = if (isHindi) ((hour % 24) + 24) % 24 else ((hour % 12) + 12) % 12
    val m = ((minute % 60) + 60) % 60
    return String.format(Locale.US, "%02d%02d", h, m)
  }
}
