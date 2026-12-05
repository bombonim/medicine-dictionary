package com.bombonim.family_diary

import android.app.Activity
import android.content.Intent
import android.provider.MediaStore
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

// 사진 고르기: "갤러리"는 휴대폰의 갤러리 앱을 바로 열고(ACTION_PICK),
// "파일"은 파일 선택(ACTION_GET_CONTENT)을 엽니다.
class MainActivity : FlutterActivity() {
    private var pending: MethodChannel.Result? = null
    private val requestCode = 4127

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "family/picker").setMethodCallHandler { call, result ->
            if (call.method != "pick") {
                result.notImplemented()
                return@setMethodCallHandler
            }
            pending?.success(emptyList<String>())
            pending = result
            val source = call.argument<String>("source") ?: "gallery"
            val multiple = call.argument<Boolean>("multiple") ?: false
            val mime = call.argument<String>("mime") ?: "image/*"

            val fileIntent = Intent(Intent.ACTION_GET_CONTENT).apply {
                type = mime
                addCategory(Intent.CATEGORY_OPENABLE)
                putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)
            }
            val intent = if (source == "gallery") {
                Intent(Intent.ACTION_PICK).apply {
                    setDataAndType(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, "image/*")
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)
                }
            } else fileIntent

            try {
                startActivityForResult(intent, requestCode)
            } catch (e: Exception) {
                try {
                    startActivityForResult(fileIntent, requestCode)
                } catch (e2: Exception) {
                    pending?.success(emptyList<String>())
                    pending = null
                }
            }
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != this.requestCode) return
        val out = ArrayList<String>()
        if (resultCode == Activity.RESULT_OK && data != null) {
            val clip = data.clipData
            if (clip != null) {
                for (i in 0 until clip.itemCount) out.add(clip.getItemAt(i).uri.toString())
            } else {
                data.data?.let { out.add(it.toString()) }
            }
        }
        pending?.success(out)
        pending = null
    }
}
