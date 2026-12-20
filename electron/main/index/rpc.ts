import type { AIThread } from '@shared/types/ai';
import type { CloudProvider } from '@shared/types/vault';

export interface IndexProgressInfo {
  phase: 'scanning' | 'indexing' | 'embedding' | 'idle';
  completed: number;
  total: number;
}

export interface WorkerRpcMap {
  open: {
    req: {
      vaultRoot: string;
      dbPath: string;
      privateFolders: string[];
      cloudProvider: CloudProvider | null;
    };
    res: { rebuilt: boolean };
  };
  close: {
    req: undefined;
    res: void;
  };
  setPrivateFolders: {
    req: { folders: string[] };
    res: void;
  };
  reconcileAll: {
    req: { force: boolean; modelKey: string | null };
    res: { indexedCount: number };
  };
  indexSingleFile: {
    req: {
      relPath: string;
      buffer: Uint8Array;
      sizeBytes: number;
      mtimeMs: number;
      modelKey: string | null;
      hasConflictSibling?: boolean;
    };
    res: void;
  };
  removeSingleFile: {
    req: { pathKey: string; modelKey: string | null };
    res: void;
  };
  indexDatabaseFile: {
    req: { relPath: string; buffer: Uint8Array; mtimeMs: number };
    res: boolean;
  };
  removeDatabaseByPath: {
    req: { pathKey: string };
    res: void;
  };
  saveAiCache: {
    req: {
      dbId: string;
      notePathKey: string;
      columnId: string;
      sourceHash: string;
      valueText: string;
      modelKey: string;
    };
    res: void;
  };
  clearEmbeddings: {
    req: { modelKey: string };
    res: void;
  };
  saveChunkEmbeddings: {
    req: { modelKey: string; items: Array<{ textHash: string; vector: number[] }> };
    res: void;
  };
  recomputeNoteEmbeddings: {
    req: { modelKey: string };
    res: void;
  };
  createThread: {
    req: {
      threadId: string;
      kind: AIThread['kind'];
      noteKey: string | null;
      secKey: string | null;
      title: string;
      scopeJson: string;
      now: number;
      initialAnchor?: {
        anchorId: string;
        noteKey: string;
        blockId: string;
        quoteText: string;
        prefix: string;
        suffix: string;
      };
    };
    res: void;
  };
  updateAnchorState: {
    req: { anchorId: string; state: 'applied' | 'noted' | 'dismissed'; now: number };
    res: void;
  };
  insertUserAndAssistantMessages: {
    req: {
      threadId: string;
      userMsgId: string;
      prompt: string;
      assistantMsgId: string;
      modelKey: string;
      scopeJson: string;
      now: number;
    };
    res: void;
  };
  insertSpotlightAnchor: {
    req: {
      anchorId: string;
      threadId: string;
      messageId: string;
      noteKey: string;
      blockId: string;
      quoteText: string;
      prefix: string;
      suffix: string;
      rationale: string | null;
      suggestedReplacement: string | null;
      now: number;
    };
    res: void;
  };
  finalizeAssistantMessage: {
    req: {
      messageId: string;
      content: string;
      citationsJson: string;
      spotlightJson: string | null;
      status: 'done' | 'cancelled' | 'error';
      errorCode: string | null;
    };
    res: void;
  };
  saveBriefing: {
    req: {
      dateIso: string;
      contentMd: string;
      citationsJson: string;
      fingerprint: string;
      modelKey: string;
      now: number;
    };
    res: void;
  };
  setBriefingCollapsed: {
    req: { dateIso: string; collapsed: boolean };
    res: void;
  };
  importAiThreadsBackup: {
    req: {
      entries: Array<{
        table: 'ai_threads' | 'ai_messages' | 'spotlight_anchors';
        row: Record<string, unknown>;
      }>;
    };
    res: void;
  };
}

export type WorkerRpcMethod = keyof WorkerRpcMap;

export interface WorkerRpcRequest<M extends WorkerRpcMethod = WorkerRpcMethod> {
  id: number;
  method: M;
  params: WorkerRpcMap[M]['req'];
}

export type WorkerRpcResponse<M extends WorkerRpcMethod = WorkerRpcMethod> =
  | { id: number; ok: true; data: WorkerRpcMap[M]['res'] }
  | { id: number; ok: false; error: string };

export interface WorkerEventMessage {
  event: 'progress';
  payload: IndexProgressInfo;
}

export type WorkerInboundMessage = WorkerRpcResponse | WorkerEventMessage;
