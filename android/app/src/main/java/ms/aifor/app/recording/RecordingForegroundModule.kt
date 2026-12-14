package ms.aifor.app.recording

import android.content.Intent
import android.util.Log
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class RecordingForegroundModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    companion object {
        private const val TAG = "RecordingFGModule"
    }

    override fun getName(): String {
        return "RecordingForeground"
    }

    @ReactMethod
    fun start(title: String, content: String) {
        val context = reactApplicationContext
        val intent = Intent(context, RecordingForegroundService::class.java).apply {
            action = RecordingForegroundService.ACTION_START
            putExtra(RecordingForegroundService.EXTRA_TITLE, title)
            putExtra(RecordingForegroundService.EXTRA_CONTENT, content)
        }
        try {
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        } catch (e: Exception) {
            Log.w(TAG, "Failed to start RecordingForegroundService: ${e.message}")
        }
    }

    @ReactMethod
    fun update(title: String, content: String) {
        if (!RecordingForegroundService.isRunning) return
        val context = reactApplicationContext
        val intent = Intent(context, RecordingForegroundService::class.java).apply {
            action = RecordingForegroundService.ACTION_UPDATE
            putExtra(RecordingForegroundService.EXTRA_TITLE, title)
            putExtra(RecordingForegroundService.EXTRA_CONTENT, content)
        }
        try {
            context.startService(intent)
        } catch (e: Exception) {
            Log.w(TAG, "Failed to update RecordingForegroundService: ${e.message}")
        }
    }

    @ReactMethod
    fun stop() {
        if (!RecordingForegroundService.isRunning) return
        val context = reactApplicationContext
        val intent = Intent(context, RecordingForegroundService::class.java).apply {
            action = RecordingForegroundService.ACTION_STOP
        }
        try {
            context.startService(intent)
        } catch (e: Exception) {
            Log.w(TAG, "Failed to stop RecordingForegroundService: ${e.message}")
        }
    }
}
