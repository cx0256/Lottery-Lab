package com.elijah.lottery_lab

import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.io.File
import java.io.FileOutputStream

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)

    val contentView = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(contentView) { view, insets ->
      val systemBars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
      view.setPadding(systemBars.left, systemBars.top, systemBars.right, systemBars.bottom)
      insets
    }
    ViewCompat.requestApplyInsets(contentView)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webView.addJavascriptInterface(PocketBridge(this), "PocketBridge")
  }
}

class PocketBridge(private val activity: MainActivity) {
  private fun decodePngDataUrl(dataUrl: String): ByteArray? {
    val cleanBase64 = dataUrl.substringAfter("base64,", dataUrl).trim()
    if (cleanBase64.isEmpty()) return null
    return Base64.decode(cleanBase64, Base64.DEFAULT)
  }

  private fun safeFileName(raw: String): String {
    val base = raw.replace(Regex("""[\\/:*?"<>|\s]+"""), "-").trim('-')
    val withName = if (base.isEmpty()) "lottery-share" else base
    return if (withName.endsWith(".png", ignoreCase = true)) withName else "$withName.png"
  }

  @Suppress("UNUSED_PARAMETER")
  @JavascriptInterface
  fun shareImage(dataUrl: String, fileName: String, text: String): Boolean {
    return try {
      val bytes = decodePngDataUrl(dataUrl) ?: return false
      val outFile = File(activity.cacheDir, safeFileName(fileName))
      FileOutputStream(outFile).use { it.write(bytes) }
      val uri = FileProvider.getUriForFile(
        activity,
        "${activity.packageName}.fileprovider",
        outFile,
      )
      activity.runOnUiThread {
        val sendIntent = Intent(Intent.ACTION_SEND).apply {
          type = "image/png"
          putExtra(Intent.EXTRA_STREAM, uri)
          clipData = ClipData.newUri(activity.contentResolver, "share_image", uri)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        val chooser = Intent.createChooser(sendIntent, "分享选号单到微信").apply {
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        activity.startActivity(chooser)
      }
      true
    } catch (_: Throwable) {
      false
    }
  }

  @JavascriptInterface
  fun saveImage(dataUrl: String, fileName: String): Boolean {
    return try {
      val bytes = decodePngDataUrl(dataUrl) ?: return false
      val safeName = safeFileName(fileName)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val values = ContentValues().apply {
          put(MediaStore.Images.Media.DISPLAY_NAME, safeName)
          put(MediaStore.Images.Media.MIME_TYPE, "image/png")
          put(
            MediaStore.Images.Media.RELATIVE_PATH,
            "${Environment.DIRECTORY_PICTURES}/LotteryLab",
          )
          put(MediaStore.Images.Media.IS_PENDING, 1)
        }
        val resolver = activity.contentResolver
        val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
          ?: return false
        resolver.openOutputStream(uri)?.use { it.write(bytes) } ?: return false
        values.clear()
        values.put(MediaStore.Images.Media.IS_PENDING, 0)
        resolver.update(uri, values, null, null)
        true
      } else {
        @Suppress("DEPRECATION")
        val dir = File(
          Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES),
          "LotteryLab",
        )
        if (!dir.exists()) dir.mkdirs()
        val file = File(dir, safeName)
        FileOutputStream(file).use { it.write(bytes) }
        true
      }
    } catch (_: Throwable) {
      false
    }
  }

  @JavascriptInterface
  fun copyText(content: String): Boolean {
    return try {
      val manager = activity.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        ?: return false
      manager.setPrimaryClip(ClipData.newPlainText("lottery_text", content))
      true
    } catch (_: Throwable) {
      false
    }
  }
}
