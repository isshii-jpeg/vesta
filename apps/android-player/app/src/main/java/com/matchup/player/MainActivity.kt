package com.matchup.player

import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import com.matchup.player.data.Settings
import com.matchup.player.ui.PlayerScreen
import com.matchup.player.ui.SetupScreen
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        setContent {
            MatchUpTheme {
                AppRoot()
            }
        }
    }
}

@Composable
fun MatchUpTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = darkColorScheme(
            primary = Color(0xFFDC2626), // brand red-600
            background = Color.Black,
            surface = Color(0xFF111111),
        ),
    ) {
        Surface(
            modifier = Modifier.fillMaxSize().background(Color.Black),
            color = Color.Black,
            content = content,
        )
    }
}

@Composable
fun AppRoot() {
    val ctx = LocalContext.current
    val settings = remember { Settings(ctx) }
    val scope = rememberCoroutineScope()
    val state by settings.data.collectAsState(initial = null)
    val snap = state ?: return

    if (snap.apiKey.isNullOrBlank()) {
        SetupScreen(
            currentServerUrl = snap.serverUrl,
            onSubmit = { url, key ->
                scope.launch {
                    if (url != snap.serverUrl) settings.setServerUrl(url)
                    settings.setApiKey(key)
                }
            },
        )
    } else {
        PlayerScreen(
            serverUrl = snap.serverUrl,
            apiKey = snap.apiKey,
            onResetKey = { scope.launch { settings.clearApiKey() } },
        )
    }
}
