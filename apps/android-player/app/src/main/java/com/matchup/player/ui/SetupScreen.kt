package com.matchup.player.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp

@Composable
fun SetupScreen(
    currentServerUrl: String,
    onSubmit: (serverUrl: String, apiKey: String) -> Unit,
) {
    var url by remember { mutableStateOf(currentServerUrl) }
    var key by remember { mutableStateOf("") }
    var showKey by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier.fillMaxSize().padding(32.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("MatchUp Player セットアップ", color = Color.White)
        Text(
            "管理画面で発行した端末 APIキー (vsk_...) を入力してください",
            color = Color(0xFFAAAAAA),
        )

        OutlinedTextField(
            value = url,
            onValueChange = { url = it.trim() },
            label = { Text("Server URL") },
            singleLine = true,
            modifier = Modifier.widthIn(min = 480.dp),
        )
        OutlinedTextField(
            value = key,
            onValueChange = { key = it.trim() },
            label = { Text("API Key") },
            singleLine = true,
            visualTransformation = if (showKey) VisualTransformation.None else PasswordVisualTransformation(),
            modifier = Modifier.widthIn(min = 480.dp),
        )
        Button(
            enabled = key.startsWith("vsk_") && url.startsWith("http"),
            onClick = { onSubmit(url, key) },
        ) {
            Text("開始")
        }
        Button(onClick = { showKey = !showKey }) {
            Text(if (showKey) "Key を隠す" else "Key を表示")
        }
    }
}
