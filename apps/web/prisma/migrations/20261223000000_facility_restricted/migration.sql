-- 施設の「制限モード」。既存の施設はすべて false (これまでどおり) で始まる。
ALTER TABLE "User" ADD COLUMN "facilityRestricted" BOOLEAN NOT NULL DEFAULT false;

ALTER TYPE "AuditAction" ADD VALUE 'FACILITY_RESTRICTION_CHANGED';
