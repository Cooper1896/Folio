export type DbColumnType =
  | 'title'
  | 'text'
  | 'number'
  | 'progress'
  | 'select'
  | 'multi_select'
  | 'date'
  | 'checkbox'
  | 'relation'
  | 'tags'
  | 'ai_autofill';

export interface DbSelectOption {
  value: string;
  tone: 'neutral' | 'primary' | 'success' | 'warning' | 'danger';
}

export interface DbColumnSchema {
  id: string;
  name: string;
  type: DbColumnType;
  property?: string;
  width?: number;
  options?: DbSelectOption[];
  aiPrompt?: string;
  autoRefreshOnSave?: boolean;
}

export interface DbFilterRule {
  columnId: string;
  op: 'eq' | 'neq' | 'contains' | 'in' | 'is_empty' | 'is_not_empty' | 'gt' | 'lt';
  value?: unknown;
}

export interface DbSortRule {
  columnId: string;
  dir: 'asc' | 'desc';
}

export interface DbViewSpec {
  id: string;
  name: string;
  type: 'table' | 'kanban' | 'calendar' | 'gallery';
  groupBy?: string;
  dateColumn?: string;
  sort: DbSortRule[];
  filter: DbFilterRule[];
  visibleColumns?: string[];
  cardFields?: string[];
  excerptLines?: number;
}

export interface DatabaseRow {
  notePathKey: string;
  noteRelPath: string;
  title: string;
  excerpt: string;
  isPinned: boolean;
  linkCount: number;
  updatedAt: string;
  cells: Record<string, unknown>;
  aiCellMeta: Record<string, { status: 'fresh' | 'stale' | 'empty' | 'running'; updatedAt?: number }>;
}

export interface DatabasePayload {
  dbId: string;
  relPath: string;
  name: string;
  columns: DbColumnSchema[];
  views: DbViewSpec[];
  rows: DatabaseRow[];
}

export interface DatabaseListItem {
  dbId: string;
  relPath: string;
  name: string;
  rowCount: number;
}

export interface AutoOrganizeProposal {
  noteRelPath: string;
  title: string;
  changes: Record<string, { from: unknown; to: unknown }>;
  reason: string;
}
