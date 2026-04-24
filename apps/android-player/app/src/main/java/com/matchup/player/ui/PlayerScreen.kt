package com.matchup.player.ui

import android.view.ViewGroup
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import com.matchup.player.api.MatchUpClient
import com.matchup.player.api.PlayLogBatch
import com.matchup.player.api.PlayLogEntry
import com.matchup.player.api.PlayerConfig
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import java.time.Instant
import java.util.UUID

private const val CONFIG_REFRESH_MS = 5L * 60_000L
private const val LOG_FLUSH_MS = 30L * 1000L
private const val LOG_FLUSH_THRESHOLD = 10
private const val HEARTBEAT_MS = 60L * 1000L

@Composable
fun PlayerScreen(serverUrl: String, apiKey: String, onResetKey: () -> Unit) {
    val ctx = LocalContext.current
    val client = remember(serverUrl, apiKey) { MatchUpClient(serverUrl, apiKey) }

    // 状態 (config / 現在 index / 進捗カウンタ / pending logs / status)
    val configFlow = remember { MutableStateFlow<PlayerConfig?>(null) }
    val config by configFlow.collectAsState()
    var step by remember { mutableStateOf(0) }
    val pending = remember { mutableStateListOf<PlayLogEntry>() }
    var lastError by remember { mutableStateOf<String?>(null) }
    var sentLogs by remember { mutableStateOf(0) }
    var showOverlay by remember { mutableStateOf(true) }

    // ExoPlayer の生成と破棄
    val exo = remember {
        ExoPlayer.Builder(ctx).build().apply {
            playWhenReady = true
            volume = 1f
        }
    }
    DisposableEffect(Unit) { onDispose { exo.release() } }

    // ── 5min ごとに config 取得 ──
    LaunchedEffect(client) {
        while (true) {
            try {
                val cfg = client.fetchConfig()
                configFlow.update { cfg }
                lastError = null
            } catch (e: Throwable) {
                lastError = e.message
            }
            delay(CONFIG_REFRESH_MS)
        }
    }

    // ── 1分ごとに heartbeat ──
    LaunchedEffect(client) {
        while (true) {
            delay(HEARTBEAT_MS)
            runCatching { client.heartbeat() }
        }
    }

    // ── 30秒ごと or 10件超で flush ──
    LaunchedEffect(client, config?.playerId) {
        val playerId = config?.playerId ?: return@LaunchedEffect
        while (true) {
            delay(LOG_FLUSH_MS)
            if (pending.isEmpty()) continue
            val batch = pending.toList()
            try {
                client.postLogs(PlayLogBatch(playerId = playerId, entries = batch))
                pending.removeAll(batch)
                sentLogs += batch.size
            } catch (e: Throwable) {
                lastError = "logs: ${e.message}"
            }
        }
    }

    val items = config?.playlist?.items.orEmpty()

    // ── 現在 item を ExoPlayer に流し、終了で次へ ──
    LaunchedEffect(items, step) {
        if (items.isEmpty()) {
            exo.stop()
            return@LaunchedEffect
        }
        val cur = items[step % items.size]
        val impressionId = UUID.randomUUID().toString()
        val startedAt = Instant.now()

        exo.setMediaItem(MediaItem.fromUri(cur.mediaUrl))
        exo.prepare()
        exo.play()

        // 動画は ended で次へ、画像は時間で次へ。MediaItem 種別は URL から判定
        val isVideo = cur.mediaUrl.matches(Regex(".*\\.(mp4|webm)(\\?.*)?$", RegexOption.IGNORE_CASE))
        val advanceListener = object : Player.Listener {
            override fun onPlaybackStateChanged(state: Int) {
                if (isVideo && state == Player.STATE_ENDED) {
                    val durSec = ((Instant.now().toEpochMilli() - startedAt.toEpochMilli()) / 1000).toInt().coerceAtLeast(1)
                    pending.add(PlayLogEntry(cur.adId, startedAt.toString(), durSec, true, impressionId))
                    if (pending.size >= LOG_FLUSH_THRESHOLD) { /* flush は別ループに任せる */ }
                    step += 1
                    exo.removeListener(this)
                }
            }
        }
        exo.addListener(advanceListener)

        if (!isVideo) {
            // 画像はタイマー
            delay(cur.durationSec * 1000L)
            val durSec = cur.durationSec
            pending.add(PlayLogEntry(cur.adId, startedAt.toString(), durSec, true, impressionId))
            step += 1
        }
    }

    Box(modifier = Modifier.fillMaxSize().background(Color.Black)) {
        if (items.isEmpty()) {
            Column(
                modifier = Modifier.fillMaxSize(),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                Text(
                    if (lastError != null) "接続エラー: $lastError" else "配信待機中...",
                    color = Color(0xFFAAAAAA),
                )
            }
        } else {
            AndroidView(
                modifier = Modifier.fillMaxSize(),
                factory = {
                    PlayerView(it).apply {
                        useController = false
                        layoutParams = ViewGroup.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT,
                        )
                        player = exo
                    }
                },
            )
        }

        if (showOverlay) {
            Column(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(12.dp)
                    .background(Color(0xCC1F2937))
                    .padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text("Player 状態", color = Color.White)
                Text("再生中: ${if (items.isEmpty()) "—" else "${(step % items.size) + 1}/${items.size}"}", color = Color(0xFFCCCCCC))
                Text("logs pending/sent: ${pending.size}/$sentLogs", color = Color(0xFFCCCCCC))
                lastError?.let { Text("err: $it", color = Color(0xFFEF4444)) }
                Button(onClick = onResetKey) { Text("API キーを再設定") }
                Button(onClick = { showOverlay = false }) { Text("オーバーレイを閉じる") }
            }
        } else {
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(8.dp)
                    .size(40.dp)
                    .background(Color(0xCC374151))
                    .clickable { showOverlay = true },
                contentAlignment = Alignment.Center,
            ) {
                Text("⚙", color = Color.White)
            }
        }
    }
}
