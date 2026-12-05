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
  val bellEnabled: Boolean,
  val timeFormat: String
)

data class AndroidDiagnosticsData(
  val nextTriggerMs: Long?,
  val lastFiredMs: Long?,
  val lastStatus: String?,
  val lastError: String?
)

object TimeChimeScheduleEngine {
  private const val PREFS_NAME = "timechime_native_prefs"
  private const val KEY_CONFIG_JSON = "schedule_config"
  private const val KEY_STAGED_MARKER = "staged_marker"
  private const val KEY_LAST_PLAYED_SLOT_MS = "last_played_slot_ms"
  private const val KEY_DIAG_NEXT_TRIGGER_MS = "diag_next_trigger_ms"
  private const val KEY_DIAG_LAST_FIRED_MS = "diag_last_fired_ms"
  private const val KEY_DIAG_LAST_STATUS = "diag_last_status"
  private const val KEY_DIAG_LAST_ERROR = "diag_last_error"

  private val ENGLISH_HOUR_WORDS = arrayOf(
    "twelve", "one", "two", "three", "four", "five",
    "six", "seven", "eight", "nine", "ten", "eleven"
  )

  private val HINDI_HOUR_WORDS = arrayOf(
    "बारह", "एक", "दो", "तीन", "चार", "पांच",
    "छह", "सात", "आठ", "नौ", "दस", "ग्यारह"
  )

  private val NUMBERS_TO_WORDS = arrayOf(
    "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
    "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
    "twenty", "twenty-one", "twenty-two", "twenty-three", "twenty-four", "twenty-five",
    "twenty-six", "twenty-seven", "twenty-eight", "twenty-nine",
    "thirty", "thirty-one", "thirty-two", "thirty-three", "thirty-four", "thirty-five",
    "thirty-six", "thirty-seven", "thirty-eight", "thirty-nine",
    "forty", "forty-one", "forty-two", "forty-three", "forty-four", "forty-five",
    "forty-six", "forty-seven", "forty-eight", "forty-nine",
    "fifty", "fifty-one", "fifty-two", "fifty-three", "fifty-four", "fifty-five",
    "fifty-six", "fifty-seven", "fifty-eight", "fifty-nine"
  )

  private fun prefs(context: Context) =
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  fun saveConfigJson(context: Context, json: String) {
    prefs(context).edit().putString(KEY_CONFIG_JSON, json).apply()
  }

  fun clearConfig(context: Context) {
    prefs(context).edit().remove(KEY_CONFIG_JSON).apply()
  }

  fun loadConfig(context: Context): TimeChimeNativeConfig? {
    return try {
      val raw = prefs(context).getString(KEY_CONFIG_JSON, null) ?: return null
      parseConfig(raw)
    } catch (_: Exception) {
      null
    }
  }

  fun getStagedMarker(context: Context): String? {
    return try {
      prefs(context).getString(KEY_STAGED_MARKER, null)
    } catch (_: Exception) {
      null
    }
  }

  fun setStagedMarker(context: Context, marker: String?) {
    val editor = prefs(context).edit()
    if (marker == null) {
      editor.remove(KEY_STAGED_MARKER)
    } else {
      editor.putString(KEY_STAGED_MARKER, marker)
    }
    editor.apply()
  }

  fun markSlotPlayed(context: Context, slotBoundaryMs: Long) {
    prefs(context).edit().putLong(KEY_LAST_PLAYED_SLOT_MS, slotBoundaryMs).apply()
  }

  fun wasSlotRecentlyPlayed(
    context: Context,
    slotBoundaryMs: Long,
    frequencyMinutes: Int
  ): Boolean {
    return try {
      val lastMs = prefs(context).getLong(KEY_LAST_PLAYED_SLOT_MS, -1L)
      if (lastMs <= 0L) return false
      val halfWindowMs = frequencyMinutes.coerceAtLeast(1) * 30L * 1000L
      kotlin.math.abs(slotBoundaryMs - lastMs) < halfWindowMs
    } catch (_: Exception) {
      false
    }
  }

  fun setNextTriggerDiagnostic(context: Context, triggerMs: Long?) {
    val editor = prefs(context).edit()
    if (triggerMs == null || triggerMs <= 0L) {
      editor.remove(KEY_DIAG_NEXT_TRIGGER_MS)
    } else {
      editor.putLong(KEY_DIAG_NEXT_TRIGGER_MS, triggerMs)
    }
    editor.apply()
  }

  fun recordAlarmDiagnostic(
    context: Context,
    firedMs: Long,
    status: String,
    error: String? = null
  ) {
    val editor = prefs(context).edit()
      .putLong(KEY_DIAG_LAST_FIRED_MS, firedMs)
      .putString(KEY_DIAG_LAST_STATUS, status)
    if (error.isNullOrEmpty()) {
      editor.remove(KEY_DIAG_LAST_ERROR)
    } else {
      editor.putString(KEY_DIAG_LAST_ERROR, error)
    }
    editor.apply()
  }

  fun getDiagnostics(context: Context): AndroidDiagnosticsData {
    val p = prefs(context)
    val nextMs = if (p.contains(KEY_DIAG_NEXT_TRIGGER_MS)) {
      p.getLong(KEY_DIAG_NEXT_TRIGGER_MS, 0L).takeIf { it > 0L }
    } else {
      null
    }
    val firedMs = if (p.contains(KEY_DIAG_LAST_FIRED_MS)) {
      p.getLong(KEY_DIAG_LAST_FIRED_MS, 0L).takeIf { it > 0L }
    } else {
      null
    }
    return AndroidDiagnosticsData(
      nextTriggerMs = nextMs,
      lastFiredMs = firedMs,
      lastStatus = p.getString(KEY_DIAG_LAST_STATUS, null),
      lastError = p.getString(KEY_DIAG_LAST_ERROR, null)
    )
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

    val rawFormat = obj.optString("timeFormat", "12h")
    val timeFormat = if (rawFormat == "24h") "24h" else "12h"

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
      bellEnabled = obj.optBoolean("bellEnabled", false),
      timeFormat = timeFormat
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

  fun calculateNextOccurrence(
    now: Calendar,
    config: TimeChimeNativeConfig,
    minAfterMs: Long? = null
  ): Calendar? {
    if (!config.enabled || config.paused || !config.notificationsEnabled) {
      return null
    }
    if (config.frequencyMinutes <= 0 || config.activeDays.isEmpty()) {
      return null
    }

    val effectiveNow = (now.clone() as Calendar).apply {
      if (minAfterMs != null && minAfterMs > timeInMillis) {
        timeInMillis = minAfterMs
      }
    }

    val totalSeconds = effectiveNow.get(Calendar.MINUTE) * 60 + effectiveNow.get(Calendar.SECOND)
    val intervalSec = config.frequencyMinutes * 60
    val remainderSec = totalSeconds % intervalSec

    val candidate = effectiveNow.clone() as Calendar
    if (remainderSec == 0 && effectiveNow.get(Calendar.SECOND) == 0 && effectiveNow.get(Calendar.MILLISECOND) == 0) {
      candidate.add(Calendar.MINUTE, config.frequencyMinutes)
    } else {
      val addSec = intervalSec - remainderSec
      candidate.add(Calendar.SECOND, addSec)
      candidate.set(Calendar.MILLISECOND, 0)
    }

    val searchLimitMs = effectiveNow.timeInMillis + 8L * 24L * 3600L * 1000L
    while (candidate.timeInMillis <= searchLimitMs) {
      val afterThreshold = minAfterMs == null || candidate.timeInMillis > minAfterMs
      if (afterThreshold && isInActiveWindow(candidate, config)) {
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

  fun formatClockTitle(hour: Int, minute: Int, timeFormat: String): String {
    val h = ((hour % 24) + 24) % 24
    val m = ((minute % 60) + 60) % 60
    if (timeFormat == "24h") {
      return String.format(Locale.US, "Time Chime · %02d:%02d", h, m)
    }
    val period = if (h >= 12) "PM" else "AM"
    val h12 = if (h % 12 == 0) 12 else h % 12
    return String.format(Locale.US, "Time Chime · %02d:%02d %s", h12, m, period)
  }

  fun formatAnnouncementText(hour: Int, minute: Int, voiceId: String): String {
    val h = ((hour % 24) + 24) % 24
    val m = ((minute % 60) + 60) % 60
    val isHindi = voiceId.lowercase(Locale.ROOT).startsWith("h")
    if (isHindi) {
      val period = when {
        h in 4 until 12 -> "सुबह के"
        h in 12 until 16 -> "दोपहर के"
        h in 16 until 20 -> "शाम के"
        else -> "रात के"
      }
      val displayHour = h % 12
      val hourWord = HINDI_HOUR_WORDS[displayHour]
      return when (m) {
        0 -> "अभी $period $hourWord बज रहे हैं।"
        15 -> "अभी $period सवा $hourWord बजे हैं।"
        30 -> {
          val halfWord = when (displayHour) {
            1 -> "डेढ़"
            2 -> "ढाई"
            else -> "साढ़े $hourWord"
          }
          "अभी $period $halfWord बजे हैं।"
        }
        45 -> {
          val nextHourWord = HINDI_HOUR_WORDS[(displayHour + 1) % 12]
          "अभी $period पौने $nextHourWord बजे हैं।"
        }
        else -> "अभी $period $hourWord बजकर $m मिनट हुए हैं।"
      }
    }

    val displayHour = h % 12
    val hourWord = ENGLISH_HOUR_WORDS[displayHour]
    if (m == 0) {
      return "It's $hourWord o'clock."
    }
    val minuteWord = when {
      m == 15 -> "fifteen"
      m == 30 -> "thirty"
      m == 45 -> "forty-five"
      m < 10 -> "oh ${NUMBERS_TO_WORDS[m]}"
      else -> NUMBERS_TO_WORDS[m]
    }
    return "It's $hourWord $minuteWord."
  }
}
