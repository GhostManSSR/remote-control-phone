package com.ghostmanssr.remotecontrolphone.accessibility

import android.content.Intent
import android.provider.Settings
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class RemoteAccessibilityModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("RemoteAccessibility")

    Function("isEnabled") {
      RemoteAccessibilityService.instance != null
    }

    Function("openSettings") {
      val context = appContext.reactContext
        ?: throw IllegalStateException("React context is unavailable")
      context.startActivity(
        Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      )
    }

    AsyncFunction("capture") { promise: Promise ->
      val service = RemoteAccessibilityService.instance
      if (service == null) {
        promise.reject("SERVICE_DISABLED", "Enable the accessibility service first", null)
      } else {
        service.capture { image, error ->
          if (image != null) {
            promise.resolve(image)
          } else {
            promise.reject("SCREEN_CAPTURE_FAILED", error ?: "Screen capture failed", null)
          }
        }
      }
    }

    Function("tap") { x: Double, y: Double ->
      RemoteAccessibilityService.instance?.tap(x.toFloat(), y.toFloat()) ?: false
    }

    Function("swipe") { x1: Double, y1: Double, x2: Double, y2: Double, duration: Double ->
      RemoteAccessibilityService.instance?.swipe(
        x1.toFloat(), y1.toFloat(), x2.toFloat(), y2.toFloat(), duration.toLong()
      ) ?: false
    }

    Function("back") {
      RemoteAccessibilityService.instance?.goBack() ?: false
    }

    Function("home") {
      RemoteAccessibilityService.instance?.goHome() ?: false
    }
  }
}
