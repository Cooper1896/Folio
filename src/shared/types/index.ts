import type { NoteDocument } from './vault';
import type { Citation } from './ai';

export interface NoteSummary {
  pathKey: string;
  relPath: string;
  folder: string;
  title: string;
  excerpt: string;
  tags: string[];
  updatedAt: string;
  wordCount: number;
  backlinkCount: number;
  isPinned: boolean;
  isDaily: boolean;
  dailyDate: string | null;
}

export interface BacklinkItem {
  sourcePathKey: string;
  sourceRelPath: string;
  sourceTitle: string;
  sourceBlockId: string | null;
  contextSnippet: string;
  origin: 'body' | 'frontmatter';
  updatedAt: string;
}

export interface UnlinkedMention {
  sourcePathKey: string;
  sourceRelPath: string;
  sourceTitle: string;
  blockId: string;
  snippet: string;
  matchFrom: number;
  matchTo: number;
}

export interface OutlineHeading {
  level: 1 | 2 | 3 | 4 | 5 | 6;
  text: string;
  slug: string;
  blockId: string;
  lineStart: number;
}

export interface SearchHit {
  kind: 'note' | 'database';
  pathKey: string;
  relPath: string;
  folder: string;
  title: string;
  snippetHtml: string;
  score: number;
  tags: string[];
  backlinkCount: number;
  updatedAt: string;
}

export interface GraphNode {
  pathKey: string;
  relPath: string;
  title: string;
  folder: string;
  tags: string[];
  excerpt: string;
  degree: number;
  aiLinkCount: number;
  isPinned: boolean;
  isDaily: boolean;
  isOrphan: boolean;
  statusTone: 'primary' | 'secondary' | 'tertiary' | 'error' | 'neutral';
}

export interface GraphEdge {
  source: string;
  target: string;
  kind: 'wiki' | 'semantic';
  weight: number;
}

export interface GraphSnapshot {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface SyncedTaskItem {
  taskId: string;
  noteRelPath: string;
  noteTitle: string;
  blockId: string;
  lineNumber: number;
  itemOrdinal: number;
  checked: boolean;
  text: string;
  dueDate: string | null;
  isCarryOver: boolean;
}

export interface DailyBundle {
  date: string;
  isoWeek: number;
  note: NoteDocument;
  syncedTasks: SyncedTaskItem[];
  todaysLinkedNotes: NoteSummary[];
  calendarMonthDots: Record<string, 'primary' | 'secondary' | 'tertiary'>;
  onThisDay: Array<{ year: number; note: NoteSummary; quote: string }>;
  cachedBriefing: {
    contentMd: string;
    citations: Citation[];
    collapsed: boolean;
    isStale: boolean;
  } | null;
}

export interface NoteContextPayload {
  summary: NoteSummary | null;
  backlinks: BacklinkItem[];
  outbound: NoteSummary[];
  unlinkedMentions: UnlinkedMention[];
  headings: OutlineHeading[];
  localGraph: GraphSnapshot;
}
