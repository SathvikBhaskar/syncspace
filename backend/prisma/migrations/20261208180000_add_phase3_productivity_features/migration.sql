-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'TASK_UPDATED';
ALTER TYPE "NotificationType" ADD VALUE 'ROLE_CHANGED';

-- AlterEnum
ALTER TYPE "TaskPriority" ADD VALUE 'NONE';

-- AlterTable
ALTER TABLE "board_columns" ADD COLUMN     "archived_at" TIMESTAMP(3),
ADD COLUMN     "is_archived" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "boards" ADD COLUMN     "archived_at" TIMESTAMP(3),
ADD COLUMN     "created_by_id" UUID,
ADD COLUMN     "is_archived" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "comments" ADD COLUMN     "edited_at" TIMESTAMP(3),
ADD COLUMN     "mentioned_user_ids" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "dedupe_key" TEXT,
ADD COLUMN     "metadata" JSONB;

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "archived_at" TIMESTAMP(3),
ADD COLUMN     "board_id" UUID NOT NULL,
ADD COLUMN     "completed_at" TIMESTAMP(3),
ADD COLUMN     "is_archived" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "labels" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- CreateIndex
CREATE INDEX "boards_workspace_id_is_archived_updated_at_idx" ON "boards"("workspace_id", "is_archived", "updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_dedupe_key_key" ON "notifications"("dedupe_key");

-- CreateIndex
CREATE INDEX "tasks_board_id_column_id_position_idx" ON "tasks"("board_id", "column_id", "position");

-- CreateIndex
CREATE INDEX "tasks_workspace_id_is_archived_updated_at_idx" ON "tasks"("workspace_id", "is_archived", "updated_at");

-- AddForeignKey
ALTER TABLE "boards" ADD CONSTRAINT "boards_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_board_id_fkey" FOREIGN KEY ("board_id") REFERENCES "boards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Phase 3 PostgreSQL Full-Text & Trigram Search Extensions & Indexes
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX "documents_fts_gin_idx"
  ON "documents"
  USING GIN (to_tsvector('english', coalesce("title", '') || ' ' || coalesce("plain_text", '')));

CREATE INDEX "boards_fts_gin_idx"
  ON "boards"
  USING GIN (to_tsvector('english', coalesce("name", '') || ' ' || coalesce("description", '')));

CREATE INDEX "tasks_fts_gin_idx"
  ON "tasks"
  USING GIN (to_tsvector('english', coalesce("title", '') || ' ' || coalesce("description", '')));

CREATE INDEX "documents_title_trgm_idx" ON "documents" USING GIN ("title" gin_trgm_ops);
CREATE INDEX "boards_name_trgm_idx" ON "boards" USING GIN ("name" gin_trgm_ops);
CREATE INDEX "tasks_title_trgm_idx" ON "tasks" USING GIN ("title" gin_trgm_ops);
