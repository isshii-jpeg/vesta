-- CreateEnum
CREATE TYPE "Transition" AS ENUM ('NONE', 'FADE');

-- AlterTable
ALTER TABLE "PlaylistItem" ADD COLUMN     "transition" "Transition" NOT NULL DEFAULT 'NONE';
