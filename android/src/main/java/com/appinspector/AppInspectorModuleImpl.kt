package com.appinspector

import android.os.Build
import android.os.Debug
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.Process
import android.os.SystemClock
import android.view.Choreographer
import android.view.FrameMetrics
import android.view.Window
import android.view.WindowInsets
import java.util.concurrent.atomic.AtomicBoolean
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.common.LifecycleState
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.File

/**
 * Native metrics for react-native-app-inspector:
 *  - UI-thread FPS via [Choreographer]
 *  - resident memory (total PSS) via [Debug]
 *  - process start time for true startup timing
 *
 * Streams an `AppInspectorMetrics` event every `intervalMs` while monitoring.
 *
 * Shared by the legacy (`src/oldarch`) and TurboModule (`src/newarch`) wrappers.
 */
class AppInspectorModuleImpl(private val reactContext: ReactApplicationContext) :
  Choreographer.FrameCallback {

  private var frameCount = 0
  private var windowStartNanos = WINDOW_UNSEEDED
  @Volatile private var uiFps = 0.0
  @Volatile private var monitoring = false
  private val handler = Handler(Looper.getMainLooper())
  private var emitRunnable: Runnable? = null
  private var lifecycleListener: LifecycleEventListener? = null
  private var lastCpuTicks = -1L
  private var lastCpuAt = 0L

  // Memory/CPU sampling (Debug.getMemoryInfo is a binder call into
  // system_server) and FrameMetrics callbacks run off the UI thread so the
  // measurement does not perturb the frame timing it measures.
  private val workerHandler: Handler by lazy {
    val thread = HandlerThread("AppInspectorWorker")
    thread.start()
    Handler(thread.looper)
  }

  companion object {
    const val NAME = "AppInspector"
    private const val WATCH_FRAME_TIMEOUT_MS = 3000L
    private const val WINDOW_UNSEEDED = -1L
  }

  fun getConstants(): Map<String, Any> =
    mapOf("networkCaptureAvailable" to AppInspectorNetwork.installed)

  fun startMonitoring(intervalMs: Double) {
    handler.post {
      if (monitoring) stopInternal()
      monitoring = true
      frameCount = 0
      uiFps = 0.0
      lastCpuTicks = -1L
      windowStartNanos = WINDOW_UNSEEDED

      // UI FPS is only measured while the host is resumed: no frames run
      // while it is paused, and that gap must not end up in a window.
      val listener = object : LifecycleEventListener {
        override fun onHostResume() = restartFrames()
        override fun onHostPause() = stopFrames()
        override fun onHostDestroy() {}
      }
      lifecycleListener = listener
      reactContext.addLifecycleEventListener(listener)
      if (reactContext.lifecycleState == LifecycleState.RESUMED) {
        restartFrames()
      }

      val runnable = object : Runnable {
        override fun run() {
          if (!monitoring) return
          emit()
          workerHandler.postDelayed(this, intervalMs.toLong())
        }
      }
      emitRunnable = runnable
      workerHandler.postDelayed(runnable, intervalMs.toLong())
    }
  }

  fun stopMonitoring() {
    handler.post { stopInternal() }
  }

  fun invalidate() {
    handler.post { stopInternal() }
  }

  private fun stopInternal() {
    monitoring = false
    lifecycleListener?.let { reactContext.removeLifecycleEventListener(it) }
    lifecycleListener = null
    stopFrames()
    emitRunnable?.let { workerHandler.removeCallbacks(it) }
    emitRunnable = null
  }

  private fun stopFrames() {
    Choreographer.getInstance().removeFrameCallback(this)
  }

  // Remove first: adding the listener may call onHostResume right away.
  private fun restartFrames() {
    if (!monitoring) return
    windowStartNanos = WINDOW_UNSEEDED
    frameCount = 0
    stopFrames()
    Choreographer.getInstance().postFrameCallback(this)
  }

  override fun doFrame(frameTimeNanos: Long) {
    if (!monitoring) return
    if (windowStartNanos == WINDOW_UNSEEDED) {
      windowStartNanos = frameTimeNanos
      frameCount = 0
      Choreographer.getInstance().postFrameCallback(this)
      return
    }
    frameCount++
    val elapsed = (frameTimeNanos - windowStartNanos) / 1_000_000_000.0
    if (elapsed >= 1.0) {
      uiFps = frameCount / elapsed
      frameCount = 0
      windowStartNanos = frameTimeNanos
    }
    Choreographer.getInstance().postFrameCallback(this)
  }

  // Runs on the worker thread.
  private fun emit() {
    val memoryMb = usedMemoryMb()
    val cpu = cpuPercent()
    if (!monitoring || !reactContext.hasActiveReactInstance()) return
    val map = Arguments.createMap()
    map.putDouble("uiFps", Math.round(uiFps).toDouble())
    map.putDouble("usedMemoryMb", memoryMb)
    map.putDouble("cpuPercent", cpu)
    reactContext
      .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
      .emit("AppInspectorMetrics", map)
  }

  private fun usedMemoryMb(): Double {
    val info = Debug.MemoryInfo()
    Debug.getMemoryInfo(info)
    // totalPss is reported in KB; round to 1 decimal MB.
    return Math.round(info.totalPss / 1024.0 * 10) / 10.0
  }

  // Process CPU usage as a percentage of one core (may exceed 100% across
  // cores). Derived from the delta of utime+stime in /proc/self/stat over the
  // wall-clock interval between emits.
  private fun cpuPercent(): Double {
    return try {
      val raw = File("/proc/self/stat").readText()
      // `comm` (field 2) is parenthesised and may contain spaces — skip past it.
      val after = raw.substring(raw.lastIndexOf(')') + 2).trim()
      val tokens = after.split(Regex("\\s+"))
      // After the ')': state is index 0, so utime (field 14) is index 11,
      // stime (field 15) is index 12.
      val ticks = tokens[11].toLong() + tokens[12].toLong()
      val nowMs = SystemClock.elapsedRealtime()
      var percent = 0.0
      if (lastCpuTicks >= 0 && nowMs > lastCpuAt) {
        // Android's clock tick (CLK_TCK) is 100 Hz.
        val cpuSeconds = (ticks - lastCpuTicks) / 100.0
        val wallSeconds = (nowMs - lastCpuAt) / 1000.0
        percent = cpuSeconds / wallSeconds * 100.0
      }
      lastCpuTicks = ticks
      lastCpuAt = nowMs
      Math.round(percent * 10) / 10.0
    } catch (e: Exception) {
      0.0
    }
  }

  // Presentation time (ms, uptime clock — same clock as MotionEvent.getEventTime)
  // of the next frame the app draws; -1.0 when nothing is drawn in time.
  fun watchNextFrame(promise: Promise) {
    handler.post {
      val window = reactContext.currentActivity?.window
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && window != null) {
        watchViaFrameMetrics(window, promise)
      } else {
        Choreographer.getInstance().postFrameCallback { frameTimeNanos ->
          promise.resolve(frameTimeNanos / 1_000_000.0)
        }
      }
    }
  }

  private fun watchViaFrameMetrics(window: Window, promise: Promise) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val resolved = AtomicBoolean(false)
    val listener = object : Window.OnFrameMetricsAvailableListener {
      override fun onFrameMetricsAvailable(
        w: Window,
        metrics: FrameMetrics,
        dropCountSinceLastInvocation: Int,
      ) {
        if (!resolved.compareAndSet(false, true)) return
        handler.post {
          try {
            window.removeOnFrameMetricsAvailableListener(this)
          } catch (e: Exception) {
          }
        }
        val presentedNanos =
          metrics.getMetric(FrameMetrics.VSYNC_TIMESTAMP) +
            metrics.getMetric(FrameMetrics.TOTAL_DURATION)
        promise.resolve(presentedNanos / 1_000_000.0)
      }
    }
    try {
      window.addOnFrameMetricsAvailableListener(listener, workerHandler)
    } catch (e: Exception) {
      Choreographer.getInstance().postFrameCallback { frameTimeNanos ->
        promise.resolve(frameTimeNanos / 1_000_000.0)
      }
      return
    }
    // A commit with no visual change draws no frame — don't hang the promise.
    handler.postDelayed({
      if (resolved.compareAndSet(false, true)) {
        try {
          window.removeOnFrameMetricsAvailableListener(listener)
        } catch (e: Exception) {
        }
        promise.resolve(-1.0)
      }
    }, WATCH_FRAME_TIMEOUT_MS)
  }

  fun startNetworkCapture(captureBodies: Boolean, maxBodyBytes: Double, captureHeaders: Boolean) {
    AppInspectorNetwork.enabled = true
    AppInspectorNetwork.captureBodies = captureBodies
    AppInspectorNetwork.captureHeaders = captureHeaders
    AppInspectorNetwork.maxBodyBytes = maxBodyBytes.toLong().coerceAtLeast(0L)
    AppInspectorNetwork.listener = { call ->
      if (reactContext.hasActiveReactInstance()) {
        val map = Arguments.createMap()
        map.putString("method", call.method)
        map.putString("url", call.url)
        map.putInt("status", call.status)
        map.putDouble("startedAt", call.startedAt.toDouble())
        map.putDouble("durationMs", call.durationMs.toDouble())
        map.putBoolean("upgrade", call.upgrade)
        call.requestBody?.let { map.putString("requestBody", it) }
        call.responseBody?.let { map.putString("responseBody", it) }
        call.requestHeaders?.let { map.putMap("requestHeaders", it.toWritableMap()) }
        call.responseHeaders?.let { map.putMap("responseHeaders", it.toWritableMap()) }
        reactContext
          .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
          .emit("AppInspectorNetwork", map)
      }
    }
  }

  fun stopNetworkCapture() {
    AppInspectorNetwork.enabled = false
    AppInspectorNetwork.listener = null
  }

  // System bar and cutout insets of the activity window, in dp. The panel pads
  // itself with these when its Modal is drawn edge-to-edge.
  fun getWindowInsets(promise: Promise) {
    handler.post {
      val map = Arguments.createMap()
      val rootInsets = reactContext.currentActivity?.window?.decorView?.rootWindowInsets
      var top = 0
      var right = 0
      var bottom = 0
      var left = 0
      if (rootInsets != null) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          val insets = rootInsets.getInsets(
            WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout(),
          )
          top = insets.top
          right = insets.right
          bottom = insets.bottom
          left = insets.left
        } else {
          // Stable insets: the system window ones grow with the keyboard.
          @Suppress("DEPRECATION")
          run {
            top = rootInsets.stableInsetTop
            right = rootInsets.stableInsetRight
            bottom = rootInsets.stableInsetBottom
            left = rootInsets.stableInsetLeft
          }
        }
      }
      val density = reactContext.resources.displayMetrics.density.toDouble()
      map.putDouble("top", top / density)
      map.putDouble("right", right / density)
      map.putDouble("bottom", bottom / density)
      map.putDouble("left", left / density)
      promise.resolve(map)
    }
  }

  fun getProcessStartTime(promise: Promise) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      val sinceStart = SystemClock.elapsedRealtime() - Process.getStartElapsedRealtime()
      promise.resolve((System.currentTimeMillis() - sinceStart).toDouble())
    } else {
      promise.resolve(0.0)
    }
  }

  private fun Map<String, String>.toWritableMap() =
    Arguments.createMap().also { map -> forEach { (k, v) -> map.putString(k, v) } }
}
