-- 端末設定 (割当 / 時間帯スロット / モード / 稼働スケジュール) の変更を監査対象にする。
-- これらは「端末に何が出るか」を直接変える操作なのに記録が残っておらず、
-- 「誰も設定した覚えがない時間帯スロットが割当を上書きしていた」を追跡できなかった。
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'PLAYER_SETTINGS_CHANGED';
