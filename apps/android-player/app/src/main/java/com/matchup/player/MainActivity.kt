package com.matchup.player

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
import android.content.pm.ActivityInfo
import android.content.pm.ApplicationInfo
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.StatFs
import android.os.SystemClock
import android.view.Display
import org.json.JSONObject
import android.util.Base64
import android.util.Log
import java.io.ByteArrayOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import java.time.ZonedDateTime

private const val PLAYER_URL = "https://matchup-yuki-ishibashis-projects.vercel.app/player"
private const val ERROR_RELOAD_DELAY_MS = 5_000L
private const val PREFS_NAME = "matchup_player"
private const val PREFS_ORIENTATION = "orientation"
private const val ACTION_SCHEDULE_FIRE = "com.matchup.player.ACTION_SCHEDULE_FIRE"
private const val ALARM_REQUEST_CODE = 1001
private const val TAG = "MatchUpPlayer"

private val ORIENTATIONS = listOf(
    ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE,
    ActivityInfo.SCREEN_ORIENTATION_PORTRAIT,
    ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE,
    ActivityInfo.SCREEN_ORIENTATION_REVERSE_PORTRAIT,
)

private val ORIENTATION_LABELS = mapOf(
    ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE to "横",
    ActivityInfo.SCREEN_ORIENTATION_PORTRAIT to "縦",
    ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE to "横逆",
    ActivityInfo.SCREEN_ORIENTATION_REVERSE_PORTRAIT to "縦逆",
)

class MainActivity : Activity() {
    private lateinit var webView: WebView
    private lateinit var prefs: SharedPreferences
    private lateinit var rotateBtn: Button
    private var currentSchedule: Schedule = Schedule(null, null)

    // rotate ボタンは普段は完全に非表示。
    // 右下角を 3 回連打 (800ms 以内) で表示 → 8 秒無操作で再び非表示。
    private var rotateBtnRevealed = false
    private val tapTimestamps = ArrayDeque<Long>()
    private val hideHandler = Handler(Looper.getMainLooper())
    private val hideRunnable = Runnable {
        rotateBtnRevealed = false
        rotateBtn.alpha = 0f
        tapTimestamps.clear()
    }

    // 既存スケジュールに従って次の境界を AlarmManager に予約し、
    // 現在時刻の状態 (awake / sleep) を即時に画面輝度に反映する。
    private val scheduleReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action != ACTION_SCHEDULE_FIRE) return
            Log.i(TAG, "AlarmManager fired schedule transition")
            applyCurrentScheduleState()
            scheduleNextAlarm()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
        requestedOrientation = prefs.getInt(
            PREFS_ORIENTATION,
            ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE,
        )

        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        applyImmersiveMode()

        val filter = IntentFilter(ACTION_SCHEDULE_FIRE)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(scheduleReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            registerReceiver(scheduleReceiver, filter)
        }

        if ((applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        webView = WebView(this).apply {
            setBackgroundColor(Color.BLACK)
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = false
                loadWithOverviewMode = true
                useWideViewPort = true
                cacheMode = WebSettings.LOAD_DEFAULT
                userAgentString = "$userAgentString MatchUpAndroidShell/0.1"
            }
            webViewClient = object : WebViewClient() {
                override fun onReceivedError(
                    view: WebView,
                    request: WebResourceRequest,
                    error: WebResourceError,
                ) {
                    if (request.isForMainFrame) {
                        view.postDelayed({ view.loadUrl(PLAYER_URL) }, ERROR_RELOAD_DELAY_MS)
                    }
                }
            }
            // JS から MatchUpBridge.applySchedule(jsonString) で schedule を渡せる
            addJavascriptInterface(MatchUpBridge(), "MatchUpBridge")
            loadUrl(PLAYER_URL)
        }

        rotateBtn = Button(this).apply {
            text = orientationLabel(requestedOrientation)
            textSize = 11f
            alpha = 0f
            setBackgroundColor(Color.argb(160, 0, 0, 0))
            setTextColor(Color.WHITE)
            setPadding(0, 0, 0, 0)
            setOnClickListener { handleRotateBtnTap() }
        }

        val density = resources.displayMetrics.density
        val btnSize = (density * 48).toInt()
        val btnMargin = (density * 8).toInt()
        val root = FrameLayout(this).apply {
            addView(
                webView,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT,
                ),
            )
            addView(
                rotateBtn,
                FrameLayout.LayoutParams(btnSize, btnSize).apply {
                    gravity = Gravity.BOTTOM or Gravity.END
                    rightMargin = btnMargin
                    bottomMargin = btnMargin
                },
            )
        }
        setContentView(root)
    }

    private fun cycleOrientation() {
        val idx = ORIENTATIONS.indexOf(requestedOrientation).coerceAtLeast(0)
        val next = ORIENTATIONS[(idx + 1) % ORIENTATIONS.size]
        requestedOrientation = next
        prefs.edit().putInt(PREFS_ORIENTATION, next).apply()
        rotateBtn.text = orientationLabel(next)
    }

    // 右下のタップで:
    //   - 表示中なら向きを回転 + 非表示タイマーを延長
    //   - 非表示中は 800ms 以内の連打を数え、3 回で表示する
    private fun handleRotateBtnTap() {
        if (rotateBtnRevealed) {
            cycleOrientation()
            scheduleHideRotateBtn()
            return
        }
        val now = System.currentTimeMillis()
        tapTimestamps.addLast(now)
        while (tapTimestamps.isNotEmpty() && now - tapTimestamps.first() > 800) {
            tapTimestamps.removeFirst()
        }
        if (tapTimestamps.size >= 3) {
            rotateBtnRevealed = true
            rotateBtn.alpha = 0.4f
            tapTimestamps.clear()
            scheduleHideRotateBtn()
        }
    }

    private fun scheduleHideRotateBtn() {
        hideHandler.removeCallbacks(hideRunnable)
        hideHandler.postDelayed(hideRunnable, 8_000L)
    }

    private fun orientationLabel(o: Int): String = ORIENTATION_LABELS[o] ?: "?"

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) applyImmersiveMode()
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        // 誤操作でサイネージが終了しないよう、戻るキーを握り潰す
        if (keyCode == KeyEvent.KEYCODE_BACK) return true
        return super.onKeyDown(keyCode, event)
    }

    @Suppress("DEPRECATION")
    private fun applyImmersiveMode() {
        window.decorView.systemUiVisibility = (
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_FULLSCREEN
                or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            )
    }

    override fun onDestroy() {
        try {
            unregisterReceiver(scheduleReceiver)
        } catch (_: IllegalArgumentException) {
            // 未登録なら無視
        }
        cancelExistingAlarm()
        webView.destroy()
        super.onDestroy()
    }

    // ── JS から呼ばれる ──
    private inner class MatchUpBridge {
        // 管理画面の「画面設定」で決めた向き (LANDSCAPE / PORTRAIT / REVERSE_LANDSCAPE / REVERSE_PORTRAIT)。
        // 現地の回転ボタンで選んだ向きはこれで上書きされる (同じく SharedPreferences に保存)。
        @JavascriptInterface
        fun setOrientation(name: String) {
            val next = when (name) {
                "PORTRAIT" -> ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                "REVERSE_LANDSCAPE" -> ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE
                "REVERSE_PORTRAIT" -> ActivityInfo.SCREEN_ORIENTATION_REVERSE_PORTRAIT
                "LANDSCAPE" -> ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
                else -> return
            }
            runOnUiThread {
                if (requestedOrientation == next) return@runOnUiThread
                Log.i(TAG, "setOrientation from JS: $name")
                requestedOrientation = next
                prefs.edit().putInt(PREFS_ORIENTATION, next).apply()
                rotateBtn.text = orientationLabel(next)
            }
        }

        @JavascriptInterface
        fun applySchedule(scheduleJson: String) {
            Log.i(TAG, "applySchedule from JS: $scheduleJson")
            val parsed = parseSchedule(scheduleJson)
            runOnUiThread {
                currentSchedule = parsed
                applyCurrentScheduleState()
                scheduleNextAlarm()
            }
        }

        // WebView の現在のレンダー結果を JPEG/base64 で返す。
        // 注: bridge メソッドは binder スレッドで呼ばれるため、WebView 操作は
        // UI スレッドで実行し、CountDownLatch で完了を待つ。
        @JavascriptInterface
        fun captureScreen(): String {
            val latch = CountDownLatch(1)
            var result = ""
            runOnUiThread {
                try {
                    val w = webView.width
                    val h = webView.height
                    if (w > 0 && h > 0) {
                        // 1080p で RGB_565 → 約 4MB の bitmap。後で JPEG 圧縮するので OK。
                        val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.RGB_565)
                        val canvas = Canvas(bitmap)
                        webView.draw(canvas)
                        val out = ByteArrayOutputStream()
                        bitmap.compress(Bitmap.CompressFormat.JPEG, 60, out)
                        bitmap.recycle()
                        result = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "captureScreen failed", e)
                } finally {
                    latch.countDown()
                }
            }
            // 5秒以上 UI スレッドが返ってこないなら諦める (動画再生で main thread が
            // ブロックされてるケース)。空文字を返して JS 側で skip させる。
            return if (latch.await(5, TimeUnit.SECONDS)) result else ""
        }

        // 端末自身の電源・画面の状態を JSON で返す (Web Player が heartbeat に載せる)。
        // 管理画面 / MCP の「電源ついてる？」に答えるための材料。
        // 注: HDMI スティック型では、テレビ本体の電源 (HDMI の先) はここからは分からない。
        @JavascriptInterface
        fun getDeviceState(): String {
            val json = JSONObject()
            try {
                val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                json.put("interactive", pm.isInteractive)
                val state = when (webView.display?.state) {
                    Display.STATE_ON -> "ON"
                    Display.STATE_OFF -> "OFF"
                    Display.STATE_DOZE, Display.STATE_DOZE_SUSPEND -> "DOZE"
                    null -> "UNKNOWN"
                    else -> "OTHER"
                }
                json.put("displayState", state)
                json.put("appScreenSleeping", screenSleeping)
                json.put("appVersion", packageManager.getPackageInfo(packageName, 0).versionName ?: "")
                json.put("androidVersion", Build.VERSION.RELEASE)
                json.put("model", "${Build.MANUFACTURER} ${Build.MODEL}".take(80))
                json.put("uptimeSec", SystemClock.elapsedRealtime() / 1000)
                val fs = StatFs(filesDir.absolutePath)
                json.put("freeStorageBytes", fs.availableBytes)
                json.put("totalStorageBytes", fs.totalBytes)
            } catch (e: Exception) {
                Log.w(TAG, "getDeviceState failed", e)
            }
            return json.toString()
        }
    }

    private fun applyCurrentScheduleState() {
        val awake = isAwakeAt(currentSchedule, ZonedDateTime.now())
        setScreenSleeping(!awake)
    }

    // 画面を真っ黒 + KEEP_SCREEN_ON 解除で system のスリープ機構に任せる。
    // バックライト完全 off は KEYCODE_POWER を投げないと不確実だが、
    // 商用 root なし運用での最大値はここ (TV 機種によっては実際に off になる)。
    // 営業時間外で画面を消している最中か (getDeviceState で報告する)
    @Volatile
    private var screenSleeping = false

    private fun setScreenSleeping(sleeping: Boolean) {
        Log.i(TAG, "setScreenSleeping($sleeping)")
        screenSleeping = sleeping
        val attrs = window.attributes
        attrs.screenBrightness = if (sleeping) 0f else -1f
        window.attributes = attrs
        if (sleeping) {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    private fun scheduleNextAlarm() {
        val next = nextTransitionAt(currentSchedule, ZonedDateTime.now())
        if (next == null) {
            cancelExistingAlarm()
            Log.i(TAG, "no next transition (schedule empty)")
            return
        }
        val triggerAtMillis = next.toInstant().toEpochMilli()
        Log.i(TAG, "next transition at $next (epoch=$triggerAtMillis)")
        val alarmMgr = getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pi = buildAlarmIntent()
        // exact alarm にして Doze 中も発火させる。
        // Android 11 (this app's minSdk=26 で常時利用可、API 31+ も signage 用途で許可される想定)。
        try {
            alarmMgr.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMillis, pi)
        } catch (e: SecurityException) {
            // SCHEDULE_EXACT_ALARM 拒否時は inexact にフォールバック (端末によっては数分の誤差)
            Log.w(TAG, "setExactAndAllowWhileIdle denied, falling back to setAndAllowWhileIdle", e)
            alarmMgr.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMillis, pi)
        }
    }

    private fun cancelExistingAlarm() {
        val alarmMgr = getSystemService(Context.ALARM_SERVICE) as AlarmManager
        alarmMgr.cancel(buildAlarmIntent())
    }

    private fun buildAlarmIntent(): PendingIntent {
        val intent = Intent(ACTION_SCHEDULE_FIRE).setPackage(packageName)
        return PendingIntent.getBroadcast(
            this,
            ALARM_REQUEST_CODE,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }
}
