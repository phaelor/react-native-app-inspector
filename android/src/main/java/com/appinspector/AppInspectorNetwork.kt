package com.appinspector

import com.facebook.react.modules.network.OkHttpClientFactory
import com.facebook.react.modules.network.OkHttpClientProvider
import okhttp3.Interceptor
import okhttp3.MediaType
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.Response
import okio.Buffer
import okio.BufferedSink
import okio.ForwardingSink
import okio.buffer

data class CapturedCall(
  val method: String,
  val url: String,
  val status: Int,
  val startedAt: Long,
  val durationMs: Long,
  val requestBody: String?,
  val responseBody: String?,
  val requestHeaders: Map<String, String>?,
  val responseHeaders: Map<String, String>?,
  /** A WebSocket handshake; reported even when headers are not captured. */
  val upgrade: Boolean,
)

/**
 * OkHttp interceptor installed into RN's client factory at package
 * construction (before NetworkingModule builds its client). Inert until
 * enabled from JS.
 */
object AppInspectorNetwork {

  @Volatile var enabled = false
  @Volatile var captureBodies = true
  @Volatile var maxBodyBytes = 32L * 1024L
  @Volatile var captureHeaders = true
  @Volatile var listener: ((CapturedCall) -> Unit)? = null

  /** True once the interceptor is wired into RN's client; JS falls back to the XHR patch otherwise. */
  @Volatile var installed = false
    private set

  private var attempted = false

  /**
   * Chains onto any factory the host already registered. RN exposes no getter
   * for it, so it is read reflectively; if that read fails on some RN version
   * we do NOT install (replacing an unknown host factory silently would break
   * e.g. certificate pinning) and JS captures via XHR instead.
   */
  @Synchronized
  fun install() {
    if (attempted) return
    attempted = true
    val existing = try {
      // `sFactory` until the provider was rewritten in Kotlin, `factory` since.
      val field = try {
        OkHttpClientProvider::class.java.getDeclaredField("sFactory")
      } catch (e: NoSuchFieldException) {
        OkHttpClientProvider::class.java.getDeclaredField("factory")
      }
      field.isAccessible = true
      field.get(null) as? OkHttpClientFactory
    } catch (e: Throwable) {
      android.util.Log.w(
        "AppInspector",
        "Cannot read OkHttpClientProvider factory; native network capture disabled",
      )
      return
    }
    OkHttpClientProvider.setOkHttpClientFactory {
      val base =
        existing?.createNewNetworkModuleClient()
          ?: OkHttpClientProvider.createClientBuilder().build()
      base.newBuilder().addInterceptor(CaptureInterceptor()).build()
    }
    installed = true
  }

  private class CaptureInterceptor : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
      val request = chain.request()
      if (!enabled) return chain.proceed(request)
      val startedAt = System.currentTimeMillis()
      val body = request.body
      val copy =
        if (captureBodies && body != null && !body.isDuplex()) CopyingBody(body, maxBodyBytes)
        else null
      val sent =
        if (copy == null) request
        else request.newBuilder().method(request.method, copy).build()
      try {
        val response = chain.proceed(sent)
        report(
          request,
          response.code,
          startedAt,
          copy?.text(),
          if (captureBodies) readResponseBody(response) else null,
          if (captureHeaders) response.headers.toFlatMap() else null,
        )
        return response
      } catch (e: java.io.IOException) {
        report(request, 0, startedAt, copy?.text() ?: copy?.readUnsent(), null, null)
        throw e
      }
    }

    private fun readResponseBody(response: Response): String? =
      try {
        val peeked = response.peekBody(maxBodyBytes)
        val buffer = Buffer().apply { write(peeked.bytes()) }
        if (!buffer.isProbablyUtf8()) "[binary]" else buffer.readUtf8()
      } catch (e: Exception) {
        null
      }

    private fun report(
      request: Request,
      status: Int,
      startedAt: Long,
      requestBody: String?,
      responseBody: String?,
      responseHeaders: Map<String, String>?,
    ) {
      listener?.invoke(
        CapturedCall(
          method = request.method,
          url = request.url.toString(),
          status = status,
          startedAt = startedAt,
          durationMs = System.currentTimeMillis() - startedAt,
          requestBody = requestBody,
          responseBody = responseBody,
          requestHeaders = if (captureHeaders) request.headers.toFlatMap() else null,
          responseHeaders = responseHeaders,
          upgrade = request.header("Upgrade").equals("websocket", ignoreCase = true),
        ),
      )
    }
  }

  /**
   * Copies the first bytes of a body while OkHttp sends it. Reading it ahead of
   * time would use up a file stream, and RN hides which bodies are streams
   * (ProgressRequestBody does not forward `isOneShot`).
   */
  private class CopyingBody(
    private val body: RequestBody,
    private val limit: Long,
  ) : RequestBody() {
    private var copied: Buffer? = null

    override fun contentType(): MediaType? = body.contentType()

    override fun contentLength(): Long = body.contentLength()

    override fun isOneShot(): Boolean = body.isOneShot()

    override fun writeTo(sink: BufferedSink) {
      // A redirect or a retry writes the body again.
      val copy = Buffer()
      copied = copy
      val tee = object : ForwardingSink(sink) {
        override fun write(source: Buffer, byteCount: Long) {
          val wanted = minOf(limit - copy.size, byteCount)
          if (wanted > 0) source.copyTo(copy, 0, wanted)
          super.write(source, byteCount)
        }
      }.buffer()
      body.writeTo(tee)
      tee.emit()
    }

    /** `null` until something was sent. */
    fun text(): String? = copied?.let(::textOf)

    /**
     * A request that failed before its body was sent. Only a short JSON or form
     * body is read: anything else may be a stream the app still needs.
     */
    fun readUnsent(): String? =
      try {
        val type = body.contentType()
        val isText = type?.subtype == "json" || type?.subtype == "x-www-form-urlencoded"
        if (copied != null || !isText || body.isOneShot() || body.contentLength() !in 0..limit) {
          null
        } else {
          textOf(Buffer().also(body::writeTo))
        }
      } catch (e: Exception) {
        null
      }

    private fun textOf(bytes: Buffer): String =
      if (bytes.isProbablyUtf8()) bytes.clone().readUtf8() else "[binary]"
  }

  /** Repeated names (Set-Cookie) are comma-joined, like XHR's getAllResponseHeaders. */
  private fun okhttp3.Headers.toFlatMap(): Map<String, String> =
    toMultimap().mapValues { (_, values) -> values.joinToString(", ") }

  private fun Buffer.isProbablyUtf8(): Boolean {
    return try {
      val prefix = Buffer()
      copyTo(prefix, 0, minOf(size, 64))
      var checked = 0
      while (checked < 16 && !prefix.exhausted()) {
        val codePoint = prefix.readUtf8CodePoint()
        if (Character.isISOControl(codePoint) && !Character.isWhitespace(codePoint)) {
          return false
        }
        checked++
      }
      true
    } catch (e: Exception) {
      false
    }
  }
}
