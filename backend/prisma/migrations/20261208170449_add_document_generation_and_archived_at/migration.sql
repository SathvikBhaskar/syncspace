-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "archived_at" TIMESTAMP(3),
ADD COLUMN     "generation" INTEGER NOT NULL DEFAULT 1;
