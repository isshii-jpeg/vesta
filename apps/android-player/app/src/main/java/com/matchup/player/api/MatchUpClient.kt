package com.matchup.player.api

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

/**
 * MatchUp Player API のシン client。
 * - Authorization: Bearer <apiKey>
 * - JSON body / response
 * - 失敗時は例外スロー
 */
class MatchUpClient(
    private val baseUrl: String,
    private val apiKey: String,
) {
    private val http = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .build()

    private val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
    }

    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    suspend fun fetchConfig(): PlayerConfig = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("$baseUrl/api/player/config")
            .header("Authorization", "Bearer $apiKey")
            .get()
            .build()
        http.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) error("config HTTP ${resp.code}: ${resp.body?.string()}")
            val body = resp.body?.string() ?: error("empty body")
            json.decodeFromString(PlayerConfig.serializer(), body)
        }
    }

    suspend fun postLogs(batch: PlayLogBatch) = withContext(Dispatchers.IO) {
        val body = json.encodeToString(PlayLogBatch.serializer(), batch).toRequestBody(jsonMedia)
        val req = Request.Builder()
            .url("$baseUrl/api/player/logs")
            .header("Authorization", "Bearer $apiKey")
            .post(body)
            .build()
        http.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) error("logs HTTP ${resp.code}: ${resp.body?.string()}")
        }
    }

    suspend fun heartbeat() = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("$baseUrl/api/player/heartbeat")
            .header("Authorization", "Bearer $apiKey")
            .post("".toRequestBody(jsonMedia))
            .build()
        http.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) error("heartbeat HTTP ${resp.code}")
        }
    }
}
