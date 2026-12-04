package com.ghostmanssr.remotecontrolphone.accessibility

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Bitmap
import android.graphics.Path
import android.os.Build
import android.util.Base64
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executor

class RemoteAccessibilityService : AccessibilityService() {
  companion object {
    @Volatile
    var instance: RemoteAccessibilityService? = null
      private set
  }

  override fun onServiceConnected() {
    super.onServiceConnected()
    instance = this
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit

  override fun onInterrupt() = Unit

  override fun onDestroy() {
    if (instance === this) instance = null
    super.onDestroy()
  }

  fun capture(callback: (String?, String?) -> Unit) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
      callback(null, "Screen capture requires Android 11 or later")
      return
    }
    takeScreenshot(
      Display.DEFAULT_DISPLAY,
      Executor { command -> mainExecutor.execute(command) },
      object : TakeScreenshotCallback {
        override fun onSuccess(result: ScreenshotResult) {
          val buffer = result.hardwareBuffer
          try {
            val hardwareBitmap = Bitmap.wrapHardwareBuffer(buffer, result.colorSpace)
            if (hardwareBitmap == null) {
              callback(null, "Could not read the screen image")
              return
            }
            val bitmap = hardwareBitmap.copy(Bitmap.Config.ARGB_8888, false)
            hardwareBitmap.recycle()
            val output = ByteArrayOutputStream()
            bitmap.compress(Bitmap.CompressFormat.JPEG, 55, output)
            bitmap.recycle()
            callback(Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP), null)
          } catch (error: Exception) {
            callback(null, error.message ?: "Could not encode the screen image")
          } finally {
            buffer.close()
          }
        }

        override fun onFailure(errorCode: Int) {
          callback(null, "Android rejected screen capture (code $errorCode)")
        }
      }
    )
  }

  fun tap(x: Float, y: Float): Boolean {
    if (!isNormalized(x, y)) return false
    val metrics = resources.displayMetrics
    val path = Path().apply {
      moveTo(x * metrics.widthPixels, y * metrics.heightPixels)
    }
    val stroke = GestureDescription.StrokeDescription(path, 0, 90)
    return dispatchGesture(GestureDescription.Builder().addStroke(stroke).build(), null, null)
  }

  fun swipe(x1: Float, y1: Float, x2: Float, y2: Float, duration: Long): Boolean {
    if (!isNormalized(x1, y1) || !isNormalized(x2, y2)) return false
    val metrics = resources.displayMetrics
    val path = Path().apply {
      moveTo(x1 * metrics.widthPixels, y1 * metrics.heightPixels)
      lineTo(x2 * metrics.widthPixels, y2 * metrics.heightPixels)
    }
    val stroke = GestureDescription.StrokeDescription(path, 0, duration.coerceIn(100, 800))
    return dispatchGesture(GestureDescription.Builder().addStroke(stroke).build(), null, null)
  }

  fun goBack(): Boolean = performGlobalAction(GLOBAL_ACTION_BACK)

  fun goHome(): Boolean = performGlobalAction(GLOBAL_ACTION_HOME)

  private fun isNormalized(x: Float, y: Float): Boolean =
    x.isFinite() && y.isFinite() && x in 0f..1f && y in 0f..1f
}
