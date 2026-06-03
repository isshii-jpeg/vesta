package com.matchup.player

import android.annotation.SuppressLint
import android.app.Activity
import android.content.SharedPreferences
import android.content.pm.ActivityInfo
import android.content.pm.ApplicationInfo
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout

private const val PLAYER_URL = "https://matchup-yuki-ishibashis-projects.vercel.app/player"
private const val ERROR_RELOAD_DELAY_MS = 5_000L
private const val PREFS_NAME = "matchup_player"
private const val PREFS_ORIENTATION = "orientation"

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
            loadUrl(PLAYER_URL)
        }

        rotateBtn = Button(this).apply {
            text = orientationLabel(requestedOrientation)
            textSize = 11f
            alpha = 0.4f
            setBackgroundColor(Color.argb(160, 0, 0, 0))
            setTextColor(Color.WHITE)
            setPadding(0, 0, 0, 0)
            setOnClickListener { cycleOrientation() }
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
        webView.destroy()
        super.onDestroy()
    }
}
