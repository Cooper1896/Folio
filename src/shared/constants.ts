export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_FTS_BODY_BYTES = 2 * 1024 * 1024;
export const CHUNK_TARGET_TOKENS = 380;
export const CHUNK_HARD_MAX_TOKENS = 480;
export const CONTEXT_BUDGET_TOKENS = 8500;
export const AUTOSAVE_DEBOUNCE_MS = 600;
export const WORKSPACE_SAVE_DEBOUNCE_MS = 1000;
export const SELF_WRITE_TTL_MS = 4000;
export const RENAME_PAIR_WINDOW_MS = 250;
export const WATCHER_DEBOUNCE_MS = 120;
export const STREAM_BATCH_MS = 16;
export const MOUNTED_EDITOR_LRU_CAP = 5;

export const IGNORED_BASENAMES = new Set([
  '.DS_Store',
  'Thumbs.db',
  'desktop.ini',
  '.gitignore',
]);

export const IGNORED_DIRS = new Set(['.git', 'node_modules']);

export const DEFAULT_DAILY_FOLDER = 'Daily';
export const DEFAULT_ATTACHMENTS_FOLDER = 'Attachments';
export const DATABASE_EXTENSION = '.folio.yaml';
export const MARKDOWN_EXTENSION = '.md';

export const ALLOWED_CALLOUT_TYPES = new Set([
  'note',
  'tip',
  'info',
  'warning',
  'danger',
  'quote',
]);

export const STATUS_TONE_MAP: Record<string, 'primary' | 'secondary' | 'tertiary' | 'error' | 'neutral'> = {
  done: 'secondary',
  reviewed: 'secondary',
  synced: 'secondary',
  'in progress': 'tertiary',
  reading: 'tertiary',
  review: 'primary',
  backlog: 'neutral',
};
