-- Phase 4: Stored Generated Weighted TSVector Columns & GIN Indexes for Indexed FTS Search

ALTER TABLE "documents"
  ADD COLUMN IF NOT EXISTS "search_vector" tsvector
  GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce("title", '')), 'A') ||
    setweight(to_tsvector('english', coalesce("plain_text", '')), 'B')
  ) STORED;

ALTER TABLE "boards"
  ADD COLUMN IF NOT EXISTS "search_vector" tsvector
  GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce("name", '')), 'A') ||
    setweight(to_tsvector('english', coalesce("description", '')), 'B')
  ) STORED;

ALTER TABLE "tasks"
  ADD COLUMN IF NOT EXISTS "search_vector" tsvector
  GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce("title", '')), 'A') ||
    setweight(to_tsvector('english', coalesce("description", '')), 'B')
  ) STORED;

CREATE INDEX IF NOT EXISTS "documents_search_vector_gin_idx"
  ON "documents" USING GIN ("search_vector");

CREATE INDEX IF NOT EXISTS "boards_search_vector_gin_idx"
  ON "boards" USING GIN ("search_vector");

CREATE INDEX IF NOT EXISTS "tasks_search_vector_gin_idx"
  ON "tasks" USING GIN ("search_vector");

ANALYZE "documents";
ANALYZE "boards";
ANALYZE "tasks";
