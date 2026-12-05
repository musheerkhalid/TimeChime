package expo.modules.timechimenative

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.net.URL

class TimeChimeNativeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("TimeChimeNative")

    AsyncFunction("canScheduleExactAlarms") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      TimeChimeAlarmScheduler.canScheduleExactAlarms(context)
    }

    AsyncFunction("openExactAlarmSettings") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
        return@AsyncFunction false
      }
      val intent = Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM).apply {
        data = Uri.parse("package:${context.packageName}")
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(intent)
      true
    }

    AsyncFunction("isIgnoringBatteryOptimizations") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      TimeChimeAlarmScheduler.isIgnoringBatteryOptimizations(context)
    }

    AsyncFunction("openBatteryOptimizationSettings") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
        return@AsyncFunction false
      }
      val intent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(intent)
      true
    }

    AsyncFunction("markSlotPlayed") { slotBoundaryMs: Double ->
      val context = appContext.reactContext ?: return@AsyncFunction Unit
      TimeChimeScheduleEngine.markSlotPlayed(context, slotBoundaryMs.toLong())
      Unit
    }

    AsyncFunction("getAndroidStagedState") {
      val context = appContext.reactContext
        ?: return@AsyncFunction mapOf("marker" to null, "fileCount" to 0, "files" to emptyList<String>())
      val dir = File(context.filesDir, TimeChimePlaybackService.ACTIVE_DIR_NAME)
      val files = if (dir.exists()) {
        dir.listFiles()?.filter { it.isFile && it.name.endsWith(".wav", ignoreCase = true) }
          ?.map { it.name }?.sorted() ?: emptyList()
      } else {
        emptyList()
      }
      mapOf(
        "marker" to TimeChimeScheduleEngine.getStagedMarker(context),
        "fileCount" to files.size,
        "files" to files
      )
    }

    AsyncFunction("setAndroidStagedMarker") { marker: String ->
      val context = appContext.reactContext ?: return@AsyncFunction Unit
      TimeChimeScheduleEngine.setStagedMarker(context, marker)
      Unit
    }

    AsyncFunction("pruneAndroidStagedAudio") { keepFilenames: List<String> ->
      val context = appContext.reactContext ?: return@AsyncFunction 0
      val dir = File(context.filesDir, TimeChimePlaybackService.ACTIVE_DIR_NAME)
      if (!dir.exists()) return@AsyncFunction 0
      val keepSet = keepFilenames.toSet()
      var removed = 0
      dir.listFiles()?.forEach { file ->
        if (file.isFile && file.name.endsWith(".wav", ignoreCase = true) && !keepSet.contains(file.name)) {
          if (file.delete()) removed += 1
        }
      }
      removed
    }

    AsyncFunction("clearAndroidStagedAudio") {
      val context = appContext.reactContext ?: return@AsyncFunction 0
      val dir = File(context.filesDir, TimeChimePlaybackService.ACTIVE_DIR_NAME)
      TimeChimeScheduleEngine.setStagedMarker(context, null)
      if (!dir.exists()) return@AsyncFunction 0
      var removed = 0
      dir.listFiles()?.forEach { file ->
        if (file.isFile && file.name.endsWith(".wav", ignoreCase = true)) {
          if (file.delete()) removed += 1
        }
      }
      removed
    }

    AsyncFunction("stageAndroidAudioFile") { sourceUri: String, targetFilename: String ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("React context unavailable")
      val dir = File(context.filesDir, TimeChimePlaybackService.ACTIVE_DIR_NAME)
      if (!dir.exists()) {
        dir.mkdirs()
      }
      val safeName = File(targetFilename).name
      val outFile = File(dir, safeName)

      openSourceStream(context, sourceUri).use { input ->
        FileOutputStream(outFile).use { output ->
          input.copyTo(output)
        }
      }
      outFile.absolutePath
    }

    AsyncFunction("scheduleAndroidAlarmChain") { configJson: String ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("React context unavailable")
      TimeChimeScheduleEngine.saveConfigJson(context, configJson)
      val res = TimeChimeAlarmScheduler.scheduleNext(context)
      mapOf(
        "scheduled" to res.scheduled,
        "nextTriggerMs" to res.nextTriggerMs?.toDouble(),
        "exactAlarmAllowed" to res.exactAlarmAllowed
      )
    }

    AsyncFunction("scheduleTestAndroidAlarm") { delaySeconds: Int ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("React context unavailable")
      val res = TimeChimeAlarmScheduler.scheduleTestAlarm(context, delaySeconds)
      mapOf(
        "scheduled" to res.scheduled,
        "nextTriggerMs" to res.nextTriggerMs?.toDouble(),
        "exactAlarmAllowed" to res.exactAlarmAllowed
      )
    }

    AsyncFunction("cancelAndroidAlarmChain") {
      val context = appContext.reactContext ?: return@AsyncFunction Unit
      TimeChimeScheduleEngine.clearConfig(context)
      TimeChimeAlarmScheduler.cancel(context)
      Unit
    }

    AsyncFunction("getAndroidDiagnostics") {
      val context = appContext.reactContext ?: return@AsyncFunction mapOf(
        "nextTriggerMs" to null,
        "lastFiredMs" to null,
        "lastStatus" to null,
        "lastError" to null,
        "ignoringBatteryOptimizations" to false
      )
      val diag = TimeChimeScheduleEngine.getDiagnostics(context)
      mapOf(
        "nextTriggerMs" to diag.nextTriggerMs?.toDouble(),
        "lastFiredMs" to diag.lastFiredMs?.toDouble(),
        "lastStatus" to diag.lastStatus,
        "lastError" to diag.lastError,
        "ignoringBatteryOptimizations" to TimeChimeAlarmScheduler.isIgnoringBatteryOptimizations(context)
      )
    }
  }

  private fun openSourceStream(context: android.content.Context, uriString: String): InputStream {
    if (uriString.startsWith("/")) {
      return File(uriString).inputStream()
    }
    if (uriString.startsWith("file:///android_asset/")) {
      val assetPath = uriString.removePrefix("file:///android_asset/")
      return context.assets.open(assetPath)
    }
    if (uriString.startsWith("file:///android_res/")) {
      val rel = uriString.removePrefix("file:///android_res/")
      val parts = rel.split("/", limit = 2)
      if (parts.size == 2) {
        val rawBase = parts[1].substringBeforeLast(".")
        val resId = context.resources.getIdentifier(rawBase, parts[0], context.packageName)
        if (resId != 0) {
          return context.resources.openRawResource(resId)
        }
      }
    }
    if (uriString.startsWith("asset:/")) {
      val assetPath = uriString.removePrefix("asset:/").trimStart('/')
      return context.assets.open(assetPath)
    }
    if (!uriString.contains(":") && !uriString.contains("/")) {
      val rawBase = uriString.substringBeforeLast(".")
      val resId = context.resources.getIdentifier(rawBase, "raw", context.packageName)
      if (resId != 0) {
        return context.resources.openRawResource(resId)
      }
    }
    val parsed = Uri.parse(uriString)
    return when (parsed.scheme?.lowercase()) {
      "file" -> File(requireNotNull(parsed.path)).inputStream()
      "content" -> requireNotNull(context.contentResolver.openInputStream(parsed))
      "http", "https" -> URL(uriString).openStream()
      else -> File(uriString).inputStream()
    }
  }
}
