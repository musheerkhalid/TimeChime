package expo.modules.timechimenative

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.res.AssetFileDescriptor
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.app.NotificationCompat
import java.io.File
import java.util.Locale

sealed class ChimeSource {
  data class FileSource(val file: File) : ChimeSource()
  data class RawResSource(val resId: Int) : ChimeSource()
}

class TimeChimeAudioPlayer(private val context: Context) {
  companion object {
    const val ACTIVE_DIR_NAME = "timechime_active"
    const val ALERT_CHANNEL_ID = "timechime_alerts"
    const val ALERT_NOTIFICATION_ID = 4813

    // The launcher icon renders as a solid square in the status bar, so use the
    // white silhouette that the expo-notifications config plugin generates.
    fun resolveSmallIcon(context: Context): Int =
      context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
        .takeIf { it != 0 } ?: android.R.drawable.ic_lock_idle_alarm

    fun postSilentChimeNotification(
      context: Context,
      hour: Int,
      minute: Int,
      voiceId: String,
      timeFormat: String,
      isTest: Boolean = false
    ) {
      try {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
          ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
          manager.getNotificationChannel(ALERT_CHANNEL_ID) == null
        ) {
          val channel = NotificationChannel(
            ALERT_CHANNEL_ID,
            "Time Chime Announcements",
            NotificationManager.IMPORTANCE_DEFAULT
          ).apply {
            description = "Visual notifications when scheduled time chimes play"
            setSound(null, null)
            enableVibration(false)
            setShowBadge(false)
          }
          manager.createNotificationChannel(channel)
        }

        val titleBase = if (hour >= 0 && minute >= 0) {
          TimeChimeScheduleEngine.formatClockTitle(hour, minute, timeFormat)
        } else {
          "Time Chime"
        }
        val title = if (isTest) "$titleBase (Test Alarm)" else titleBase
        val body = if (hour >= 0 && minute >= 0) {
          TimeChimeScheduleEngine.formatAnnouncementText(hour, minute, voiceId)
        } else {
          "Time announcement played."
        }

        val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)
        val contentIntent = if (launchIntent != null) {
          PendingIntent.getActivity(
            context,
            ALERT_NOTIFICATION_ID,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
          )
        } else {
          null
        }

        val smallIcon = resolveSmallIcon(context)

        val notification = NotificationCompat.Builder(context, ALERT_CHANNEL_ID)
          .setContentTitle(title)
          .setContentText(body)
          .setSmallIcon(smallIcon)
          .setPriority(NotificationCompat.PRIORITY_DEFAULT)
          .setSilent(true)
          .setAutoCancel(true)
          .apply {
            if (contentIntent != null) setContentIntent(contentIntent)
          }
          .build()

        manager.notify(ALERT_NOTIFICATION_ID, notification)
      } catch (_: SecurityException) {
        // POST_NOTIFICATIONS not granted on Android 13+; audio still plays
      } catch (_: Exception) {
      }
    }
  }

  private val handler = Handler(Looper.getMainLooper())
  private var mediaPlayer: MediaPlayer? = null
  private var focusRequest: AudioFocusRequest? = null
  private var safetyRunnable: Runnable? = null
  private var finished = false
  private var onFinishCallback: ((Boolean, String?) -> Unit)? = null

  fun playSequence(
    voiceId: String,
    slotKey: String,
    volumePercent: Int,
    speechRate: Double,
    bellEnabled: Boolean,
    onFinished: (played: Boolean, error: String?) -> Unit
  ) {
    finished = false
    onFinishCallback = onFinished

    val voiceSource = resolveVoiceSource(voiceId, slotKey)
    if (voiceSource == null) {
      complete(false, "Missing audio clip for $voiceId/$slotKey")
      return
    }

    val bellSource = if (bellEnabled) resolveBellSource() else null
    val volume = (volumePercent.coerceIn(0, 100) / 100.0f)
    val rate = speechRate.toFloat().coerceIn(0.5f, 2.0f)

    scheduleSafetyTimeout()
    requestAudioFocus()

    if (bellSource != null) {
      playSingle(bellSource, volume, 1.0f) { bellError ->
        if (finished) return@playSingle
        if (bellError != null) {
          // Even if bell fails, still attempt voice clip
        }
        handler.postDelayed({
          if (finished) return@postDelayed
          playSingle(voiceSource, volume, rate) { voiceError ->
            complete(voiceError == null, voiceError)
          }
        }, 250L)
      }
    } else {
      playSingle(voiceSource, volume, rate) { voiceError ->
        complete(voiceError == null, voiceError)
      }
    }
  }

  fun cancel() {
    complete(false, "Cancelled")
  }

  private fun resolveVoiceSource(voiceId: String, slotKey: String): ChimeSource? {
    val activeDir = File(context.filesDir, ACTIVE_DIR_NAME)
    val stagedFile = File(activeDir, "tc_${slotKey}.wav")
    if (stagedFile.exists() && stagedFile.length() > 44L) {
      return ChimeSource.FileSource(stagedFile)
    }

    val rawName = "assets_voices_tc_${voiceId.lowercase(Locale.ROOT)}_${slotKey.lowercase(Locale.ROOT)}"
    val resId = context.resources.getIdentifier(rawName, "raw", context.packageName)
    if (resId != 0) {
      return ChimeSource.RawResSource(resId)
    }
    return null
  }

  private fun resolveBellSource(): ChimeSource? {
    val activeDir = File(context.filesDir, ACTIVE_DIR_NAME)
    val stagedBell = File(activeDir, "tc_bell.wav")
    if (stagedBell.exists() && stagedBell.length() > 44L) {
      return ChimeSource.FileSource(stagedBell)
    }

    val resId = context.resources.getIdentifier("assets_voices_tc_bell", "raw", context.packageName)
    if (resId != 0) {
      return ChimeSource.RawResSource(resId)
    }
    return null
  }

  private fun playSingle(
    source: ChimeSource,
    volume: Float,
    speed: Float,
    onDone: (error: String?) -> Unit
  ) {
    releasePlayer()
    try {
      val player = MediaPlayer()
      player.setAudioAttributes(
        AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_MEDIA)
          .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
          .build()
      )

      when (source) {
        is ChimeSource.FileSource -> player.setDataSource(source.file.absolutePath)
        is ChimeSource.RawResSource -> {
          val afd: AssetFileDescriptor = context.resources.openRawResourceFd(source.resId)
            ?: throw IllegalStateException("Raw resource ${source.resId} unavailable")
          try {
            player.setDataSource(afd.fileDescriptor, afd.startOffset, afd.length)
          } finally {
            afd.close()
          }
        }
      }

      player.prepare()
      player.setVolume(volume, volume)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && kotlin.math.abs(speed - 1.0f) > 0.01f) {
        val params = player.playbackParams
        params.speed = speed
        player.playbackParams = params
      }
      player.setOnCompletionListener { onDone(null) }
      player.setOnErrorListener { _, what, extra ->
        onDone("MediaPlayer error $what/$extra")
        true
      }
      if (!player.isPlaying) {
        player.start()
      }
      mediaPlayer = player
    } catch (e: Exception) {
      onDone(e.message ?: "MediaPlayer exception")
    }
  }

  private fun requestAudioFocus() {
    val am = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
          .setAudioAttributes(
            AudioAttributes.Builder()
              .setUsage(AudioAttributes.USAGE_MEDIA)
              .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
              .build()
          )
          .build()
        focusRequest = req
        am.requestAudioFocus(req)
      } else {
        @Suppress("DEPRECATION")
        am.requestAudioFocus(
          null,
          AudioManager.STREAM_MUSIC,
          AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK
        )
      }
    } catch (_: Exception) {
    }
  }

  private fun abandonAudioFocus() {
    val am = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        focusRequest?.let { am.abandonAudioFocusRequest(it) }
        focusRequest = null
      } else {
        @Suppress("DEPRECATION")
        am.abandonAudioFocus(null)
      }
    } catch (_: Exception) {
    }
  }

  private fun scheduleSafetyTimeout() {
    safetyRunnable?.let { handler.removeCallbacks(it) }
    val r = Runnable { complete(false, "Playback timeout") }
    safetyRunnable = r
    handler.postDelayed(r, 22_000L)
  }

  private fun releasePlayer() {
    try {
      mediaPlayer?.release()
    } catch (_: Exception) {
    } finally {
      mediaPlayer = null
    }
  }

  private fun complete(played: Boolean, error: String?) {
    if (finished) return
    finished = true
    safetyRunnable?.let { handler.removeCallbacks(it) }
    safetyRunnable = null
    handler.removeCallbacksAndMessages(null)
    releasePlayer()
    abandonAudioFocus()
    val cb = onFinishCallback
    onFinishCallback = null
    cb?.invoke(played, error)
  }
}
