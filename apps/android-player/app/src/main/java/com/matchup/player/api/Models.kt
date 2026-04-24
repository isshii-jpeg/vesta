package com.matchup.player.api

import kotlinx.serialization.Serializable

/**
 * @matchup/shared-types の PlayerConfig と契約一致。
 * mode = PLAYLIST | DYNAMIC. DYNAMIC は Phase 4 で使う。
 */
@Serializable
data class PlayerConfig(
    val playerId: String,
    val mode: String,
    val playlist: PlaylistConfig? = null,
    val ruleset: RulesetConfig? = null,
)

@Serializable
data class PlaylistConfig(
    val id: String,
    val items: List<PlaylistItem> = emptyList(),
)

@Serializable
data class PlaylistItem(
    val adId: String,
    val mediaUrl: String,
    val durationSec: Int,
    val orderIndex: Int,
)

@Serializable
data class RulesetConfig(
    val id: String,
    val ads: List<RulesetAd> = emptyList(),
    // dsl は今のところ参照しない
)

@Serializable
data class RulesetAd(
    val adId: String,
    val mediaUrl: String,
    val durationSec: Int,
    val priority: Int,
)

@Serializable
data class PlayLogEntry(
    val adId: String,
    val playedAt: String, // ISO 8601 datetime
    val durationSec: Int,
    val completed: Boolean,
    val impressionId: String,
)

@Serializable
data class PlayLogBatch(
    val playerId: String,
    val entries: List<PlayLogEntry>,
)
