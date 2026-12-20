-- 1. Schema & vault metadata
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

INSERT INTO meta (key, value) VALUES ('schema_version', '1');

-- 2. Canonical notes index
CREATE TABLE notes (
  path_key             TEXT PRIMARY KEY,
  note_uid             TEXT NOT NULL,
  rel_path             TEXT NOT NULL UNIQUE,
  folder               TEXT NOT NULL,
  filename_stem        TEXT NOT NULL,
  stem_lower           TEXT NOT NULL,
  title                TEXT NOT NULL,
  frontmatter_json     TEXT NOT NULL DEFAULT '{}',
  excerpt              TEXT NOT NULL DEFAULT '',
  word_count           INTEGER NOT NULL DEFAULT 0,
  char_count           INTEGER NOT NULL DEFAULT 0,
  size_bytes           INTEGER NOT NULL,
  mtime_ms             INTEGER NOT NULL,
  content_hash         TEXT NOT NULL,
  body_hash            TEXT NOT NULL,
  eol                  TEXT NOT NULL DEFAULT 'LF' CHECK (eol IN ('LF', 'CRLF')),
  has_bom              INTEGER NOT NULL DEFAULT 0 CHECK (has_bom IN (0, 1)),
  created_at           TEXT,
  updated_at           TEXT NOT NULL,
  is_daily             INTEGER NOT NULL DEFAULT 0 CHECK (is_daily IN (0, 1)),
  daily_date           TEXT,
  is_pinned            INTEGER NOT NULL DEFAULT 0 CHECK (is_pinned IN (0, 1)),
  is_private           INTEGER NOT NULL DEFAULT 0 CHECK (is_private IN (0, 1)),
  has_conflict_sibling INTEGER NOT NULL DEFAULT 0 CHECK (has_conflict_sibling IN (0, 1))
) STRICT;

CREATE INDEX idx_notes_stem_lower ON notes(stem_lower);
CREATE INDEX idx_notes_folder     ON notes(folder);
CREATE INDEX idx_notes_daily_date ON notes(daily_date) WHERE is_daily = 1;
CREATE INDEX idx_notes_updated_at ON notes(updated_at DESC);

-- 3. Frontmatter aliases
CREATE TABLE note_aliases (
  note_path_key TEXT NOT NULL REFERENCES notes(path_key) ON DELETE CASCADE,
  alias         TEXT NOT NULL,
  alias_lower   TEXT NOT NULL,
  PRIMARY KEY (note_path_key, alias_lower)
) STRICT;

CREATE INDEX idx_note_aliases_lower ON note_aliases(alias_lower);

-- 4. Tags (YAML frontmatter + inline #tag)
CREATE TABLE note_tags (
  note_path_key TEXT NOT NULL REFERENCES notes(path_key) ON DELETE CASCADE,
  tag           TEXT NOT NULL,
  source        TEXT NOT NULL CHECK (source IN ('frontmatter', 'inline')),
  PRIMARY KEY (note_path_key, tag, source)
) STRICT;

CREATE INDEX idx_note_tags_tag ON note_tags(tag);

-- 5. Document outline headings
CREATE TABLE note_headings (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  note_path_key TEXT NOT NULL REFERENCES notes(path_key) ON DELETE CASCADE,
  ordinal       INTEGER NOT NULL,
  level         INTEGER NOT NULL CHECK (level BETWEEN 1 AND 6),
  text          TEXT NOT NULL,
  slug          TEXT NOT NULL,
  block_id      TEXT NOT NULL,
  line_start    INTEGER NOT NULL
) STRICT;

CREATE INDEX idx_note_headings_note ON note_headings(note_path_key, ordinal);

-- 6. Deterministic top-level blocks
CREATE TABLE note_blocks (
  note_path_key   TEXT NOT NULL REFERENCES notes(path_key) ON DELETE CASCADE,
  block_id        TEXT NOT NULL,
  explicit_anchor TEXT,
  ordinal         INTEGER NOT NULL,
  node_type       TEXT NOT NULL,
  heading_path    TEXT NOT NULL DEFAULT '',
  plain_text      TEXT NOT NULL,
  text_hash       TEXT NOT NULL,
  line_start      INTEGER NOT NULL,
  line_end        INTEGER NOT NULL,
  PRIMARY KEY (note_path_key, block_id)
) STRICT;

CREATE INDEX idx_note_blocks_ordinal ON note_blocks(note_path_key, ordinal);
CREATE INDEX idx_note_blocks_anchor  ON note_blocks(note_path_key, explicit_anchor) WHERE explicit_anchor IS NOT NULL;

-- 7. Bidirectional [[wiki-links]] and ![[embeds]]
CREATE TABLE wiki_links (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  source_path_key   TEXT NOT NULL REFERENCES notes(path_key) ON DELETE CASCADE,
  source_block_id   TEXT,
  ordinal           INTEGER NOT NULL,
  raw_target        TEXT NOT NULL,
  target_stem       TEXT NOT NULL,
  target_stem_lower TEXT NOT NULL,
  target_heading    TEXT,
  target_block_ref  TEXT,
  alias             TEXT,
  is_embed          INTEGER NOT NULL DEFAULT 0 CHECK (is_embed IN (0, 1)),
  origin            TEXT NOT NULL CHECK (origin IN ('body', 'frontmatter')),
  resolved_path_key TEXT REFERENCES notes(path_key) ON DELETE SET NULL,
  context_snippet   TEXT NOT NULL DEFAULT ''
) STRICT;

CREATE INDEX idx_wiki_links_source     ON wiki_links(source_path_key, ordinal);
CREATE INDEX idx_wiki_links_resolved   ON wiki_links(resolved_path_key);
CREATE INDEX idx_wiki_links_unresolved ON wiki_links(target_stem_lower) WHERE resolved_path_key IS NULL;

-- 8. Extracted Markdown tasks
CREATE TABLE tasks (
  task_id             TEXT PRIMARY KEY,
  note_path_key       TEXT NOT NULL REFERENCES notes(path_key) ON DELETE CASCADE,
  block_id            TEXT NOT NULL,
  line_number         INTEGER NOT NULL,
  item_ordinal        INTEGER NOT NULL,
  checked             INTEGER NOT NULL CHECK (checked IN (0, 1)),
  text                TEXT NOT NULL,
  due_date            TEXT,
  linked_targets_json TEXT NOT NULL DEFAULT '[]'
) STRICT;

CREATE INDEX idx_tasks_note    ON tasks(note_path_key, item_ordinal);
CREATE INDEX idx_tasks_checked ON tasks(checked, due_date);

-- 9. Dual FTS5 full-text indexes (Latin unicode61 + CJK trigram)
CREATE VIRTUAL TABLE notes_fts USING fts5(
  path_key UNINDEXED,
  title,
  aliases,
  tags,
  headings,
  body,
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE VIRTUAL TABLE notes_fts_cjk USING fts5(
  path_key UNINDEXED,
  title,
  body,
  tokenize = 'trigram'
);

-- 10. RAG chunks, chunk FTS5 (BM25), and vector embeddings
CREATE TABLE rag_chunks (
  chunk_id       TEXT PRIMARY KEY,
  note_path_key  TEXT NOT NULL REFERENCES notes(path_key) ON DELETE CASCADE,
  ordinal        INTEGER NOT NULL,
  heading_path   TEXT NOT NULL,
  block_ids_json TEXT NOT NULL,
  text           TEXT NOT NULL,
  text_hash      TEXT NOT NULL,
  token_estimate INTEGER NOT NULL
) STRICT;

CREATE INDEX idx_rag_chunks_note ON rag_chunks(note_path_key, ordinal);
CREATE INDEX idx_rag_chunks_hash ON rag_chunks(text_hash);

CREATE VIRTUAL TABLE chunks_fts USING fts5(
  chunk_id UNINDEXED,
  note_path_key UNINDEXED,
  heading_path,
  text,
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE VIRTUAL TABLE chunks_fts_cjk USING fts5(
  chunk_id UNINDEXED,
  note_path_key UNINDEXED,
  text,
  tokenize = 'trigram'
);

CREATE TABLE chunk_embeddings (
  text_hash  TEXT NOT NULL,
  model_key  TEXT NOT NULL,
  dims       INTEGER NOT NULL,
  vector_f32 BLOB NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (text_hash, model_key)
) STRICT;

CREATE TABLE note_embeddings (
  note_path_key TEXT NOT NULL REFERENCES notes(path_key) ON DELETE CASCADE,
  model_key     TEXT NOT NULL,
  dims          INTEGER NOT NULL,
  vector_f32    BLOB NOT NULL,
  updated_at    INTEGER NOT NULL,
  PRIMARY KEY (note_path_key, model_key)
) STRICT;

CREATE TABLE semantic_edges (
  source_path_key TEXT NOT NULL REFERENCES notes(path_key) ON DELETE CASCADE,
  target_path_key TEXT NOT NULL REFERENCES notes(path_key) ON DELETE CASCADE,
  score           REAL NOT NULL,
  method          TEXT NOT NULL CHECK (method IN ('vector', 'bm25')),
  updated_at      INTEGER NOT NULL,
  PRIMARY KEY (source_path_key, target_path_key)
) STRICT;

CREATE INDEX idx_semantic_edges_target ON semantic_edges(target_path_key);

-- 11. Multi-view database definitions & AI column cache
CREATE TABLE databases (
  db_id         TEXT PRIMARY KEY,
  path_key      TEXT NOT NULL UNIQUE,
  rel_path      TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  source_folder TEXT,
  source_tag    TEXT,
  schema_json   TEXT NOT NULL,
  views_json    TEXT NOT NULL,
  mtime_ms      INTEGER NOT NULL,
  content_hash  TEXT NOT NULL
) STRICT;

CREATE TABLE db_ai_cache (
  db_id         TEXT NOT NULL REFERENCES databases(db_id) ON DELETE CASCADE,
  note_path_key TEXT NOT NULL REFERENCES notes(path_key) ON DELETE CASCADE,
  column_id     TEXT NOT NULL,
  source_hash   TEXT NOT NULL,
  value_text    TEXT NOT NULL,
  model_key     TEXT NOT NULL,
  updated_at    INTEGER NOT NULL,
  PRIMARY KEY (db_id, note_path_key, column_id)
) STRICT;

-- 12. AI Copilot threads, messages, spotlight anchors & daily briefings
CREATE TABLE ai_threads (
  thread_id          TEXT PRIMARY KEY,
  kind               TEXT NOT NULL CHECK (kind IN ('copilot', 'spotlight', 'synthesis', 'ask_vault')),
  note_path_key      TEXT,
  secondary_path_key TEXT,
  title              TEXT NOT NULL,
  scope_json         TEXT NOT NULL,
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL
) STRICT;

CREATE INDEX idx_ai_threads_note ON ai_threads(note_path_key, updated_at DESC);

CREATE TABLE ai_messages (
  message_id     TEXT PRIMARY KEY,
  thread_id      TEXT NOT NULL REFERENCES ai_threads(thread_id) ON DELETE CASCADE,
  role           TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content        TEXT NOT NULL,
  citations_json TEXT NOT NULL DEFAULT '[]',
  spotlight_json TEXT,
  model_key      TEXT,
  status         TEXT NOT NULL CHECK (status IN ('streaming', 'done', 'cancelled', 'error')),
  error_code     TEXT,
  created_at     INTEGER NOT NULL
) STRICT;

CREATE INDEX idx_ai_messages_thread ON ai_messages(thread_id, created_at ASC);

CREATE TABLE spotlight_anchors (
  anchor_id             TEXT PRIMARY KEY,
  thread_id             TEXT NOT NULL REFERENCES ai_threads(thread_id) ON DELETE CASCADE,
  message_id            TEXT REFERENCES ai_messages(message_id) ON DELETE SET NULL,
  note_path_key         TEXT NOT NULL,
  block_id              TEXT NOT NULL,
  quote_text            TEXT NOT NULL,
  prefix                TEXT NOT NULL DEFAULT '',
  suffix                TEXT NOT NULL DEFAULT '',
  rationale             TEXT,
  suggested_replacement TEXT,
  state                 TEXT NOT NULL CHECK (state IN ('active', 'applied', 'noted', 'dismissed')),
  created_at            INTEGER NOT NULL,
  updated_at            INTEGER NOT NULL
) STRICT;

CREATE INDEX idx_spotlight_anchors_note ON spotlight_anchors(note_path_key, state);

CREATE TABLE daily_briefings (
  daily_date         TEXT PRIMARY KEY,
  content_md         TEXT NOT NULL,
  citations_json     TEXT NOT NULL DEFAULT '[]',
  source_fingerprint TEXT NOT NULL,
  model_key          TEXT NOT NULL,
  collapsed          INTEGER NOT NULL DEFAULT 0 CHECK (collapsed IN (0, 1)),
  updated_at         INTEGER NOT NULL
) STRICT;
