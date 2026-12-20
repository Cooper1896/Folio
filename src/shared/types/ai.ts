import type { FolioErrorCode } from './result';

export type AIProviderId = 'openai-compatible' | 'gemini' | 'anthropic' | 'ollama';
export type AIScopeKind = 'current' | 'linked' | 'vault';

export interface AIScopeSpec {
  scopes: AIScopeKind[];
  currentNotePath?: string;
  secondaryNotePath?: string;
}

export interface Citation {
  sourceIndex: number;
  noteRelPath: string;
  noteTitle: string;
  blockId?: string;
  headingPath?: string;
  snippet: string;
}

export interface TextQuoteAnchor {
  blockId: string;
  quoteText: string;
  prefix: string;
  suffix: string;
}

export interface SpotlightPayload extends TextQuoteAnchor {
  rationale?: string;
  suggestedReplacement?: string;
}

export interface AIMessage {
  messageId: string;
  threadId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  citations: Citation[];
  spotlight: SpotlightPayload | null;
  status: 'streaming' | 'done' | 'cancelled' | 'error';
  errorCode?: FolioErrorCode;
  createdAt: number;
}

export interface AIThread {
  threadId: string;
  kind: 'copilot' | 'spotlight' | 'synthesis' | 'ask_vault';
  noteRelPath: string | null;
  secondaryRelPath: string | null;
  title: string;
  scope: AIScopeSpec;
  messages: AIMessage[];
  activeAnchor:
    | (SpotlightPayload & {
        anchorId: string;
        state: 'active' | 'applied' | 'noted' | 'dismissed';
      })
    | null;
}

export interface AIStatus {
  online: boolean;
  chatConfigured: boolean;
  chatReachable: boolean;
  activeChatProvider: AIProviderId | null;
  activeChatModel: string | null;
  embeddingMode: 'vector' | 'bm25-only';
  activeEmbedModel: string | null;
  embeddedNotes: number;
  totalNotes: number;
  restrictToLocalScope: boolean;
  ollamaDetected?: boolean;
  lastError?: string;
}

export type InlineEditAction = 'rewrite' | 'condense' | 'expand' | 'extract_tasks' | 'custom';
