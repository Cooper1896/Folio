import { randomUUID } from 'node:crypto';
import { net } from 'electron';
import PQueue from 'p-queue';
import type {
  AIProviderId,
  AIScopeSpec,
  AIStatus,
  AIThread,
  AIMessage,
  Citation,
  InlineEditAction,
  SpotlightPayload,
  TextQuoteAnchor,
} from '@shared/types/ai';
import type { AutoOrganizeProposal } from '@shared/types/db';
import type { FolioError } from '@shared/types/result';
import type { SettingsStore } from '../settings/SettingsStore';
import type { SecretStore } from '../settings/secrets';
import type { IndexClient } from '../index/IndexClient';
import type { DatabaseService } from '../db/DatabaseService';
import type { VaultManager } from '../vault/VaultManager';
import { AIProviderError, type AIProviderAdapter } from './providers/types';
import { openAICompatibleAdapter } from './providers/openaiCompatible';
import { geminiAdapter } from './providers/gemini';
import { anthropicAdapter } from './providers/anthropic';
import { ollamaAdapter, probeOllamaQuick } from './providers/ollama';
import { assembleContext } from './context/assemble';
import { retrieveHybridChunks } from './context/retrieval';
import { verifyAndNormalizeCitations } from './context/citations';
import { SpotlightStreamParser } from './spotlightParser';
import {
  buildAskVaultSystemPrompt,
  buildAutofillPrompt,
  buildAutoOrganizePrompt,
  buildBriefingSystemPrompt,
  buildCopilotSystemPrompt,
  buildInlineEditPrompt,
  buildSpotlightSystemPrompt,
  buildSynthesisSystemPrompt,
  SHARED_SYSTEM_RULES,
} from './prompts';
import { normalizeL2 } from '../index/vectorStore';
import { toPathKey } from '../vault/paths';
import { createLogger } from '../util/logger';

const log = createLogger('AIService');

const ADAPTERS: Record<AIProviderId, AIProviderAdapter> = {
  'openai-compatible': openAICompatibleAdapter,
  gemini: geminiAdapter,
  anthropic: anthropicAdapter,
  ollama: ollamaAdapter,
};

function toFolioAIError(e: unknown): FolioError {
  if (e instanceof AIProviderError) {
    return {
      code: e.code,
      message: e.message,
      retryable: e.retryable,
      ...(e.retryAfterSec !== undefined ? { details: { retryAfterSec: e.retryAfterSec } } : {}),
    };
  }
  const msg = e instanceof Error ? e.message : String(e);
  if (msg === 'AI_NOT_CONFIGURED') return { code: 'AI_NOT_CONFIGURED', message: msg, retryable: false };
  if (msg === 'AI_PRIVACY_BLOCKED') return { code: 'AI_PRIVACY_BLOCKED', message: msg, retryable: false };
  if (msg === 'AI_AUTH_ERROR') return { code: 'AI_AUTH_ERROR', message: msg, retryable: false };
  if (msg === 'AI_RATE_LIMITED') return { code: 'AI_RATE_LIMITED', message: msg, retryable: true };
  if (msg === 'AI_OFFLINE') return { code: 'AI_OFFLINE', message: msg, retryable: true };
  return {
    code: 'AI_PROVIDER_ERROR',
    message: msg,
    retryable: true,
  };
}

export interface AIStreamEmitter {
  delta(streamId: string, textDelta: string): void;
  citations(streamId: string, citations: Citation[]): void;
  spotlight(streamId: string, anchorId: string, spotlight: SpotlightPayload): void;
  done(streamId: string, fullText: string, messageId?: string): void;
  error(streamId: string, error: FolioError): void;
  statusChanged(status: AIStatus): void;
  autofillProgress(payload: {
    jobId: string;
    dbId: string;
    columnId: string;
    noteRelPath: string;
    status: 'running' | 'done' | 'error';
    value?: string;
    completed: number;
    total: number;
  }): void;
}

export class AIService {
  private abortControllers = new Map<string, AbortController>();
  private embedQueue = new PQueue({ concurrency: 2 });
  private autofillQueue = new PQueue({ concurrency: 2 });
  private vaultGeneration = 0;
  private lastError: string | undefined;
  private lastReachable = false;
  private ollamaDetected = false;
  private emitter: AIStreamEmitter | null = null;

  constructor(
    private readonly settings: SettingsStore,
    private readonly secrets: SecretStore,
    private readonly index: IndexClient,
    private readonly databases: DatabaseService,
    private readonly vault: VaultManager,
  ) {}

  setEmitter(emitter: AIStreamEmitter): void {
    this.emitter = emitter;
  }

  resetVaultJobs(): void {
    this.vaultGeneration++;
    for (const ac of this.abortControllers.values()) {
      ac.abort();
    }
    this.abortControllers.clear();
    this.embedQueue.clear();
    this.autofillQueue.clear();
  }

  loadActiveVectors(): number {
    if (!this.index.isOpen()) return 0;
    const embedCfg = this.getActiveEmbedConfig();
    if (!embedCfg) return 0;
    return this.index.loadVectors(embedCfg.modelKey);
  }

  getActiveChatConfig(): { id: AIProviderId; adapter: AIProviderAdapter; baseUrl: string; model: string; apiKey: string | null } | null {
    const s = this.settings.get();
    const id = s.activeChatProvider;
    if (!id) return null;
    const cfg = s.providers[id];
    if (!cfg || !cfg.chatModel.trim()) return null;
    const apiKey = this.secrets.get(id);
    if (id !== 'ollama' && !apiKey) return null;
    return { id, adapter: ADAPTERS[id], baseUrl: cfg.baseUrl, model: cfg.chatModel, apiKey };
  }

  getActiveEmbedConfig(): { id: Exclude<AIProviderId, 'anthropic'>; adapter: AIProviderAdapter; baseUrl: string; model: string; apiKey: string | null; modelKey: string } | null {
    const s = this.settings.get();
    const id = s.activeEmbedProvider;
    if (!id) return null;
    const cfg = s.providers[id];
    if (!cfg || !cfg.embedModel?.trim()) return null;
    const apiKey = this.secrets.get(id);
    if (id !== 'ollama' && !apiKey) return null;
    const adapter = ADAPTERS[id];
    if (!adapter.supportsEmbeddings || !adapter.embed) return null;
    return {
      id,
      adapter,
      baseUrl: cfg.baseUrl,
      model: cfg.embedModel,
      apiKey,
      modelKey: `${id}:${cfg.embedModel}`,
    };
  }

  async getStatus(): Promise<AIStatus> {
    const s = this.settings.get();
    const chat = this.getActiveChatConfig();
    const embed = this.getActiveEmbedConfig();
    const online = net.isOnline();
    this.ollamaDetected = await probeOllamaQuick(s.providers.ollama.baseUrl);
    if (chat?.id === 'ollama') {
      this.lastReachable = this.ollamaDetected;
    } else if (chat) {
      this.lastReachable = online;
    } else {
      this.lastReachable = false;
    }
    const embStats = this.index.getEmbeddingStats(embed?.modelKey ?? null);
    return {
      online,
      chatConfigured: chat !== null,
      chatReachable: this.lastReachable,
      activeChatProvider: chat?.id ?? null,
      activeChatModel: chat?.model ?? null,
      embeddingMode: embed && embStats.embeddedNotes > 0 ? 'vector' : 'bm25-only',
      activeEmbedModel: embed?.model ?? null,
      embeddedNotes: embStats.embeddedNotes,
      totalNotes: embStats.totalNotes,
      restrictToLocalScope: s.privacy.restrictToLocalScope,
      ollamaDetected: this.ollamaDetected,
      lastError: this.lastError,
    };
  }

  async testProvider(id: AIProviderId): Promise<{ reachable: boolean; latencyMs: number; availableModels: string[]; error?: string }> {
    const s = this.settings.get();
    const cfg = s.providers[id];
    const apiKey = this.secrets.get(id);
    const start = Date.now();
    try {
      const models = await ADAPTERS[id].listModels({ baseUrl: cfg.baseUrl, apiKey });
      this.lastError = undefined;
      this.lastReachable = true;
      return { reachable: true, latencyMs: Date.now() - start, availableModels: models };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.lastError = msg;
      return { reachable: false, latencyMs: Date.now() - start, availableModels: [], error: msg };
    }
  }

  cancelStream(streamId: string): void {
    const ac = this.abortControllers.get(streamId);
    if (ac) {
      ac.abort();
      this.abortControllers.delete(streamId);
    }
  }

  scheduleBackgroundEmbedding(force = false): void {
    const embedCfg = this.getActiveEmbedConfig();
    if (!embedCfg || !this.index.isOpen()) return;
    const gen = this.vaultGeneration;

    if (!force) {
      this.index.loadVectors(embedCfg.modelKey);
    }

    void this.embedQueue.add(async () => {
      try {
        if (!this.index.isOpen() || this.vaultGeneration !== gen) return;
        if (force) {
          await this.index.clearEmbeddings(embedCfg.modelKey);
        } else {
          this.index.loadVectors(embedCfg.modelKey);
        }

        let embeddedAny = false;
        while (this.index.isOpen() && this.vaultGeneration === gen) {
          const missing = this.index.getMissingChunkTexts(embedCfg.modelKey, 32);
          if (missing.length === 0) break;
          const vecs = await embedCfg.adapter.embed!({
            model: embedCfg.model,
            baseUrl: embedCfg.baseUrl,
            apiKey: embedCfg.apiKey,
            texts: missing.map((m) => m.text),
          });
          if (!this.index.isOpen() || this.vaultGeneration !== gen) return;
          if (vecs.length !== missing.length) break;
          await this.index.saveChunkEmbeddings(
            embedCfg.modelKey,
            missing.map((m, i) => ({ textHash: m.textHash, vector: vecs[i] })),
          );
          embeddedAny = true;
        }

        if (embeddedAny && this.index.isOpen() && this.vaultGeneration === gen) {
          await this.index.recomputeNoteEmbeddings(embedCfg.modelKey);
        }
        if (this.vaultGeneration === gen) {
          const st = await this.getStatus();
          this.emitter?.statusChanged(st);
        }
      } catch (e) {
        log.warn('Background embedding paused:', e);
      }
    });
  }

  async getOrCreateThread(opts: {
    kind: AIThread['kind'];
    noteRelPath?: string;
    secondaryRelPath?: string;
    initialAnchor?: TextQuoteAnchor;
  }): Promise<AIThread> {
    const db = this.index.getReadDb();
    const noteKey = opts.noteRelPath ? toPathKey(opts.noteRelPath) : null;
    const secKey = opts.secondaryRelPath ? toPathKey(opts.secondaryRelPath) : null;

    const existing = db
      .prepare(
        `SELECT * FROM ai_threads
         WHERE kind = ? AND COALESCE(note_path_key, '') = COALESCE(?, '')
           AND COALESCE(secondary_path_key, '') = COALESCE(?, '')
         ORDER BY updated_at DESC LIMIT 1`,
      )
      .get(opts.kind, noteKey, secKey) as
      | {
          thread_id: string;
          kind: AIThread['kind'];
          note_path_key: string | null;
          secondary_path_key: string | null;
          title: string;
          scope_json: string;
        }
      | undefined;

    const threadId = existing?.thread_id ?? randomUUID();
    const defaultScope: AIScopeSpec = {
      scopes: opts.kind === 'ask_vault' ? ['vault'] : ['current', 'linked'],
      currentNotePath: opts.noteRelPath,
      secondaryNotePath: opts.secondaryRelPath,
    };

    if (!existing || (opts.initialAnchor && noteKey)) {
      const now = Date.now();
      await this.index.createThread({
        threadId,
        kind: opts.kind,
        noteKey,
        secKey,
        title: opts.noteRelPath ? opts.noteRelPath.split('/').pop() ?? 'Discussion' : 'Vault Chat',
        scopeJson: JSON.stringify(defaultScope),
        now,
        initialAnchor:
          opts.initialAnchor && noteKey
            ? {
                anchorId: randomUUID(),
                noteKey,
                blockId: opts.initialAnchor.blockId,
                quoteText: opts.initialAnchor.quoteText,
                prefix: opts.initialAnchor.prefix,
                suffix: opts.initialAnchor.suffix,
              }
            : undefined,
      });
    }

    return this.loadThread(threadId, opts.noteRelPath ?? null, opts.secondaryRelPath ?? null);
  }

  private loadThread(threadId: string, noteRelPath: string | null, secondaryRelPath: string | null): AIThread {
    const db = this.index.getReadDb();
    const t = db.prepare('SELECT * FROM ai_threads WHERE thread_id = ?').get(threadId) as {
      thread_id: string;
      kind: AIThread['kind'];
      title: string;
      scope_json: string;
    };
    const msgRows = db
      .prepare('SELECT * FROM ai_messages WHERE thread_id = ? ORDER BY created_at ASC')
      .all(threadId) as Array<{
      message_id: string;
      thread_id: string;
      role: AIMessage['role'];
      content: string;
      citations_json: string;
      spotlight_json: string | null;
      status: AIMessage['status'];
      error_code: AIMessage['errorCode'] | null;
      created_at: number;
    }>;

    const anchorRow = db
      .prepare("SELECT * FROM spotlight_anchors WHERE thread_id = ? AND state = 'active' ORDER BY updated_at DESC LIMIT 1")
      .get(threadId) as
      | {
          anchor_id: string;
          block_id: string;
          quote_text: string;
          prefix: string;
          suffix: string;
          rationale: string | null;
          suggested_replacement: string | null;
          state: 'active' | 'applied' | 'noted' | 'dismissed';
        }
      | undefined;

    return {
      threadId: t.thread_id,
      kind: t.kind,
      noteRelPath,
      secondaryRelPath,
      title: t.title,
      scope: JSON.parse(t.scope_json) as AIScopeSpec,
      messages: msgRows.map((m) => ({
        messageId: m.message_id,
        threadId: m.thread_id,
        role: m.role,
        content: m.content,
        citations: JSON.parse(m.citations_json) as Citation[],
        spotlight: m.spotlight_json ? (JSON.parse(m.spotlight_json) as SpotlightPayload) : null,
        status: m.status,
        errorCode: m.error_code ?? undefined,
        createdAt: m.created_at,
      })),
      activeAnchor: anchorRow
        ? {
            anchorId: anchorRow.anchor_id,
            blockId: anchorRow.block_id,
            quoteText: anchorRow.quote_text,
            prefix: anchorRow.prefix,
            suffix: anchorRow.suffix,
            rationale: anchorRow.rationale ?? undefined,
            suggestedReplacement: anchorRow.suggested_replacement ?? undefined,
            state: anchorRow.state,
          }
        : null,
    };
  }

  async updateAnchorState(anchorId: string, state: 'applied' | 'noted' | 'dismissed'): Promise<void> {
    await this.index.updateAnchorState(anchorId, state);
    void this.vault.exportAiThreadsBackup();
  }

  async sendMessage(opts: {
    threadId: string;
    prompt: string;
    scope: AIScopeSpec;
    editorSnapshot?: { relPath: string; bodyMarkdown: string };
    activeAnchor?: TextQuoteAnchor;
  }): Promise<{ streamId: string; assistantMessageId: string }> {
    const chat = this.getActiveChatConfig();
    if (!chat) {
      throw new Error('AI_NOT_CONFIGURED');
    }

    const s = this.settings.get();
    const excludePrivate = s.privacy.restrictToLocalScope && chat.id !== 'ollama';
    const db = this.index.getReadDb();

    // Check if active note itself is private when using cloud provider
    if (excludePrivate && opts.scope.currentNotePath) {
      const noteRow = db
        .prepare('SELECT is_private FROM notes WHERE path_key = ?')
        .get(toPathKey(opts.scope.currentNotePath)) as { is_private: number } | undefined;
      if (noteRow?.is_private === 1) {
        throw new Error('AI_PRIVACY_BLOCKED');
      }
    }

    const threadRow = db.prepare('SELECT kind, note_path_key FROM ai_threads WHERE thread_id = ?').get(opts.threadId) as {
      kind: AIThread['kind'];
      note_path_key: string | null;
    };

    const userMsgId = randomUUID();
    const assistantMsgId = randomUUID();
    const streamId = randomUUID();
    const now = Date.now();
    const gen = this.vaultGeneration;

    await this.index.insertUserAndAssistantMessages({
      threadId: opts.threadId,
      userMsgId,
      prompt: opts.prompt,
      assistantMsgId,
      modelKey: `${chat.id}:${chat.model}`,
      scopeJson: JSON.stringify(opts.scope),
      now,
    });

    const historyRows = db
      .prepare(
        `SELECT role, content FROM ai_messages
         WHERE thread_id = ? AND status = 'done' AND message_id != ?
         ORDER BY created_at DESC LIMIT 8`,
      )
      .all(opts.threadId, userMsgId) as Array<{ role: 'user' | 'assistant'; content: string }>;
    historyRows.reverse();

    const ac = new AbortController();
    this.abortControllers.set(streamId, ac);

    void (async () => {
      let visibleFull = '';
      let emittedSpotlight: SpotlightPayload | null = null;
      let assembledSources: Citation[] = [];
      const pendingWrites: Promise<void>[] = [];

      try {
        let queryVector: Float32Array | null = null;
        this.loadActiveVectors();
        const embedCfg = this.getActiveEmbedConfig();
        if (embedCfg && this.index.vectors.size() > 0) {
          try {
            const embedAc = new AbortController();
            const onAbort = () => embedAc.abort();
            ac.signal.addEventListener('abort', onAbort, { once: true });
            const timer = setTimeout(() => embedAc.abort(), 3000);
            try {
              const vecs = await embedCfg.adapter.embed!({
                model: embedCfg.model,
                baseUrl: embedCfg.baseUrl,
                apiKey: embedCfg.apiKey,
                texts: [opts.prompt],
                signal: embedAc.signal,
              });
              if (vecs[0]) queryVector = normalizeL2(vecs[0]);
            } finally {
              clearTimeout(timer);
              ac.signal.removeEventListener('abort', onAbort);
            }
          } catch {
            // Automatic fallback to BM25
          }
        }

        let secondaryBody: string | undefined;
        if (opts.scope.secondaryNotePath) {
          try {
            secondaryBody = (await this.vault.readNote(opts.scope.secondaryNotePath)).bodyMarkdown;
          } catch {
            secondaryBody = undefined;
          }
        }

        const assembled = assembleContext(this.index.getReadDb(), this.index.vectors, {
          scope: opts.scope,
          prompt: opts.prompt,
          editorSnapshot: opts.editorSnapshot,
          secondaryBody,
          activeAnchor: opts.activeAnchor,
          excludePrivate,
          queryVector,
        });
        assembledSources = assembled.sources;

        let systemPrompt: string;
        if (threadRow.kind === 'spotlight') {
          systemPrompt = buildSpotlightSystemPrompt(assembled.contextXml, opts.activeAnchor?.quoteText);
        } else if (threadRow.kind === 'synthesis') {
          systemPrompt = buildSynthesisSystemPrompt(assembled.contextXml);
        } else {
          systemPrompt = buildCopilotSystemPrompt(assembled.contextXml);
        }

        const parser = threadRow.kind === 'spotlight' || threadRow.kind === 'copilot' ? new SpotlightStreamParser() : null;

        await chat.adapter.streamChat({
          model: chat.model,
          baseUrl: chat.baseUrl,
          apiKey: chat.apiKey,
          signal: ac.signal,
          messages: [
            { role: 'system', content: systemPrompt },
            ...historyRows,
            { role: 'user', content: opts.prompt },
          ],
          onDelta: (rawDelta) => {
            if (parser) {
              const step = parser.push(rawDelta);
              if (step.spotlight) {
                emittedSpotlight = step.spotlight;
                const anchorId = randomUUID();
                const noteKey = threadRow.note_path_key ?? (opts.scope.currentNotePath ? toPathKey(opts.scope.currentNotePath) : '');
                if (noteKey && this.index.isOpen() && this.vaultGeneration === gen) {
                  const ts = Date.now();
                  pendingWrites.push(
                    this.index
                      .insertSpotlightAnchor({
                        anchorId,
                        threadId: opts.threadId,
                        messageId: assistantMsgId,
                        noteKey,
                        blockId: step.spotlight.blockId,
                        quoteText: step.spotlight.quoteText,
                        prefix: step.spotlight.prefix,
                        suffix: step.spotlight.suffix,
                        rationale: step.spotlight.rationale ?? null,
                        suggestedReplacement: step.spotlight.suggestedReplacement ?? null,
                        now: ts,
                      })
                      .catch((err) => log.warn('Failed saving spotlight anchor:', err)),
                  );
                }
                this.emitter?.spotlight(streamId, anchorId, step.spotlight);
              }
              if (step.visibleDelta) {
                visibleFull += step.visibleDelta;
                this.emitter?.delta(streamId, step.visibleDelta);
              }
            } else {
              visibleFull += rawDelta;
              this.emitter?.delta(streamId, rawDelta);
            }
          },
        });

        if (parser) {
          const tail = parser.flush();
          if (tail.visibleDelta) {
            visibleFull += tail.visibleDelta;
            this.emitter?.delta(streamId, tail.visibleDelta);
          }
        }

        await Promise.all(pendingWrites);

        if (ac.signal.aborted) {
          throw new Error('CANCELLED');
        }

        const verified = verifyAndNormalizeCitations(this.index.getReadDb(), visibleFull, assembledSources);
        await this.index.finalizeAssistantMessage({
          messageId: assistantMsgId,
          content: verified.markdown,
          citationsJson: JSON.stringify(verified.citations),
          spotlightJson: emittedSpotlight ? JSON.stringify(emittedSpotlight) : null,
          status: 'done',
          errorCode: null,
        });

        this.emitter?.citations(streamId, verified.citations);
        this.emitter?.done(streamId, verified.markdown, assistantMsgId);
        void this.vault.exportAiThreadsBackup();
      } catch (e) {
        await Promise.all(pendingWrites).catch(() => undefined);
        const isAbort = ac.signal.aborted;
        if (isAbort) {
          let finalText = visibleFull;
          let finalCitations: Citation[] = [];
          if (visibleFull && this.index.isOpen()) {
            try {
              const verified = verifyAndNormalizeCitations(this.index.getReadDb(), visibleFull, assembledSources);
              finalText = verified.markdown;
              finalCitations = verified.citations;
            } catch {
              finalText = visibleFull;
            }
          }
          if (this.index.isOpen() && this.vaultGeneration === gen) {
            await this.index
              .finalizeAssistantMessage({
                messageId: assistantMsgId,
                content: finalText,
                citationsJson: JSON.stringify(finalCitations),
                spotlightJson: emittedSpotlight ? JSON.stringify(emittedSpotlight) : null,
                status: 'cancelled',
                errorCode: 'CANCELLED',
              })
              .catch(() => undefined);
          }
          if (finalCitations.length > 0) {
            this.emitter?.citations(streamId, finalCitations);
          }
          this.emitter?.done(streamId, finalText, assistantMsgId);
        } else {
          const errObj = toFolioAIError(e);
          this.lastError = errObj.message;
          if (this.index.isOpen() && this.vaultGeneration === gen) {
            await this.index
              .finalizeAssistantMessage({
                messageId: assistantMsgId,
                content: visibleFull,
                citationsJson: '[]',
                spotlightJson: emittedSpotlight ? JSON.stringify(emittedSpotlight) : null,
                status: 'error',
                errorCode: errObj.code,
              })
              .catch(() => undefined);
          }
          this.emitter?.error(streamId, errObj);
        }
      } finally {
        this.abortControllers.delete(streamId);
      }
    })();

    return { streamId, assistantMessageId: assistantMsgId };
  }

  async startInlineEdit(opts: {
    relPath: string;
    action: InlineEditAction;
    customInstruction?: string;
    selectionMarkdown: string;
    surroundingContext: string;
  }): Promise<{ streamId: string }> {
    const chat = this.getActiveChatConfig();
    if (!chat) throw new Error('AI_NOT_CONFIGURED');

    const s = this.settings.get();
    const excludePrivate = s.privacy.restrictToLocalScope && chat.id !== 'ollama';
    if (excludePrivate) {
      const noteRow = this.index
        .getReadDb()
        .prepare('SELECT is_private FROM notes WHERE path_key = ?')
        .get(toPathKey(opts.relPath)) as { is_private: number } | undefined;
      if (noteRow?.is_private === 1) {
        throw new Error('AI_PRIVACY_BLOCKED');
      }
    }

    const streamId = randomUUID();
    const ac = new AbortController();
    this.abortControllers.set(streamId, ac);

    void (async () => {
      try {
        const prompt = buildInlineEditPrompt(
          opts.action,
          opts.selectionMarkdown,
          opts.surroundingContext,
          opts.customInstruction,
        );
        const full = await chat.adapter.streamChat({
          model: chat.model,
          baseUrl: chat.baseUrl,
          apiKey: chat.apiKey,
          signal: ac.signal,
          messages: [
            { role: 'system', content: SHARED_SYSTEM_RULES },
            { role: 'user', content: prompt },
          ],
          onDelta: (d) => this.emitter?.delta(streamId, d),
        });
        this.emitter?.done(streamId, full.trim());
      } catch (e) {
        if (!ac.signal.aborted) {
          this.emitter?.error(streamId, toFolioAIError(e));
        }
      } finally {
        this.abortControllers.delete(streamId);
      }
    })();

    return { streamId };
  }

  async askVaultInstant(query: string): Promise<{ streamId: string; sources: Citation[] }> {
    const chat = this.getActiveChatConfig();
    if (!chat) throw new Error('AI_NOT_CONFIGURED');
    const s = this.settings.get();
    const excludePrivate = s.privacy.restrictToLocalScope && chat.id !== 'ollama';

    if (this.index.vectors.size() === 0) {
      this.loadActiveVectors();
    }

    let queryVector: Float32Array | null = null;
    const embedCfg = this.getActiveEmbedConfig();
    if (embedCfg && this.index.vectors.size() > 0) {
      const embedAc = new AbortController();
      const timer = setTimeout(() => embedAc.abort(), 2500);
      try {
        const vecs = await embedCfg.adapter.embed!({
          model: embedCfg.model,
          baseUrl: embedCfg.baseUrl,
          apiKey: embedCfg.apiKey,
          texts: [query],
          signal: embedAc.signal,
        });
        if (vecs[0]) queryVector = normalizeL2(vecs[0]);
      } catch {
        // Automatic BM25 fallback
      } finally {
        clearTimeout(timer);
      }
    }

    const chunks = retrieveHybridChunks(this.index.getReadDb(), this.index.vectors, {
      query,
      queryVector,
      excludePrivate,
      limit: 6,
      maxPerNote: 2,
    });
    const sources: Citation[] = chunks.map((c, idx) => ({
      sourceIndex: idx + 1,
      noteRelPath: c.noteRelPath,
      noteTitle: c.noteTitle,
      headingPath: c.headingPath,
      blockId: c.blockIds[0],
      snippet: c.text.slice(0, 160),
    }));
    const contextXml = chunks
      .map(
        (c, idx) =>
          `<source id="S${idx + 1}" title="${c.noteTitle.replace(/"/g, '&quot;')}" path="${c.noteRelPath}">\n${c.text}\n</source>`,
      )
      .join('\n\n');

    const streamId = randomUUID();
    const ac = new AbortController();
    this.abortControllers.set(streamId, ac);

    void (async () => {
      try {
        const full = await chat.adapter.streamChat({
          model: chat.model,
          baseUrl: chat.baseUrl,
          apiKey: chat.apiKey,
          signal: ac.signal,
          maxTokens: 280,
          messages: [
            { role: 'system', content: buildAskVaultSystemPrompt(contextXml) },
            { role: 'user', content: query },
          ],
          onDelta: (d) => this.emitter?.delta(streamId, d),
        });
        const verified = verifyAndNormalizeCitations(this.index.getReadDb(), full, sources);
        this.emitter?.citations(streamId, verified.citations);
        this.emitter?.done(streamId, verified.markdown);
      } catch (e) {
        if (!ac.signal.aborted) {
          this.emitter?.error(streamId, toFolioAIError(e));
        }
      } finally {
        this.abortControllers.delete(streamId);
      }
    })();

    return { streamId, sources };
  }

  async generateDailyBriefing(dateIso: string, force: boolean): Promise<{ streamId: string }> {
    const streamId = randomUUID();
    const cached = this.index.getCachedBriefing(dateIso);
    const fingerprint = this.index.computeBriefingFingerprint(dateIso);

    if (!force && cached && cached.sourceFingerprint === fingerprint) {
      setTimeout(() => {
        this.emitter?.citations(streamId, cached.citations);
        this.emitter?.done(streamId, cached.contentMd);
      }, 0);
      return { streamId };
    }

    const chat = this.getActiveChatConfig();
    if (!chat) throw new Error('AI_NOT_CONFIGURED');

    const bundle = await this.vault.getDailyBundle(dateIso);
    const tasksSummary = bundle.syncedTasks
      .map((t) => `- [${t.checked ? 'x' : ' '}] ${t.text} (${t.isCarryOver ? 'carry-over from ' : 'in '}[[${t.noteTitle}]])`)
      .join('\n');
    const otdSummary = bundle.onThisDay.map((o) => `[[${o.note.title}]] (${o.year}): ${o.quote}`).join('\n');
    const contextXml = `<source id="S1" title="Daily Tasks">\n${tasksSummary || 'No open tasks.'}\n</source>\n<source id="S2" title="On This Day">\n${otdSummary || 'None'}\n</source>`;

    const ac = new AbortController();
    this.abortControllers.set(streamId, ac);
    const gen = this.vaultGeneration;

    void (async () => {
      try {
        const full = await chat.adapter.streamChat({
          model: chat.model,
          baseUrl: chat.baseUrl,
          apiKey: chat.apiKey,
          signal: ac.signal,
          maxTokens: 260,
          messages: [
            { role: 'system', content: buildBriefingSystemPrompt(contextXml) },
            { role: 'user', content: `Generate my concise briefing for ${dateIso}.` },
          ],
          onDelta: (d) => this.emitter?.delta(streamId, d),
        });
        const verified = verifyAndNormalizeCitations(this.index.getReadDb(), full, []);
        if (this.vaultGeneration === gen && this.index.isOpen()) {
          await this.index.saveBriefing(
            dateIso,
            verified.markdown,
            verified.citations,
            fingerprint,
            `${chat.id}:${chat.model}`,
          );
        }
        this.emitter?.citations(streamId, verified.citations);
        this.emitter?.done(streamId, verified.markdown);
      } catch (e) {
        if (!ac.signal.aborted) {
          this.emitter?.error(streamId, toFolioAIError(e));
        }
      } finally {
        this.abortControllers.delete(streamId);
      }
    })();

    return { streamId };
  }

  async runDatabaseAutofill(
    dbId: string,
    columnId: string,
    onlyStale: boolean,
    noteRelPaths?: string[],
  ): Promise<{ jobId: string; queuedCount: number }> {
    const chat = this.getActiveChatConfig();
    if (!chat) throw new Error('AI_NOT_CONFIGURED');

    const dbSpec = this.databases.getSpecById(dbId);
    if (!dbSpec) throw new Error(`Database not found: ${dbId}`);
    const col = dbSpec.spec.columns.find((c) => c.id === columnId);
    if (!col || col.type !== 'ai_autofill') throw new Error(`AI column not found: ${columnId}`);
    const loaded = this.databases.loadDatabase(dbSpec.relPath);
    if (!loaded) throw new Error('Database load failed');

    const targetSet = noteRelPaths ? new Set(noteRelPaths) : null;
    const rowsToRun = loaded.rows.filter((r) => {
      if (targetSet && !targetSet.has(r.noteRelPath)) return false;
      if (onlyStale && r.aiCellMeta[columnId]?.status === 'fresh') return false;
      return true;
    });

    const jobId = randomUUID();
    const total = rowsToRun.length;
    if (total === 0) {
      return { jobId, queuedCount: 0 };
    }

    const jobAc = new AbortController();
    this.abortControllers.set(jobId, jobAc);
    const gen = this.vaultGeneration;
    let completed = 0;

    const tasks = rowsToRun.map((row) =>
      this.autofillQueue.add(async () => {
        if (jobAc.signal.aborted || this.vaultGeneration !== gen || !this.index.isOpen()) {
          return;
        }
        this.emitter?.autofillProgress({
          jobId,
          dbId,
          columnId,
          noteRelPath: row.noteRelPath,
          status: 'running',
          completed,
          total,
        });
        try {
          const noteDoc = await this.vault.readNote(row.noteRelPath);
          if (jobAc.signal.aborted || this.vaultGeneration !== gen) return;
          const prompt = buildAutofillPrompt(
            col.aiPrompt ?? 'Summarize this note in one crisp sentence.',
            noteDoc.title,
            noteDoc.bodyMarkdown,
          );
          const out = (
            await chat.adapter.streamChat({
              model: chat.model,
              baseUrl: chat.baseUrl,
              apiKey: chat.apiKey,
              signal: jobAc.signal,
              maxTokens: 96,
              temperature: 0.2,
              messages: [{ role: 'user', content: prompt }],
              onDelta: () => undefined,
            })
          )
            .replace(/^["']|["']$/g, '')
            .replace(/\s+/g, ' ')
            .trim();

          if (jobAc.signal.aborted || this.vaultGeneration !== gen) return;
          const propKey = col.property ?? col.id;
          await this.vault.patchFrontmatter(row.noteRelPath, { [propKey]: out });
          await this.databases.saveAiCache(
            dbId,
            row.notePathKey,
            columnId,
            noteDoc.bodyHash,
            out,
            `${chat.id}:${chat.model}`,
          );
          completed++;
          this.emitter?.autofillProgress({
            jobId,
            dbId,
            columnId,
            noteRelPath: row.noteRelPath,
            status: 'done',
            value: out,
            completed,
            total,
          });
        } catch {
          if (jobAc.signal.aborted) return;
          completed++;
          this.emitter?.autofillProgress({
            jobId,
            dbId,
            columnId,
            noteRelPath: row.noteRelPath,
            status: 'error',
            completed,
            total,
          });
        }
      }),
    );

    void Promise.allSettled(tasks).finally(() => {
      this.abortControllers.delete(jobId);
    });

    return { jobId, queuedCount: total };
  }

  async proposeAutoOrganize(dbId: string): Promise<{ proposals: AutoOrganizeProposal[] }> {
    const chat = this.getActiveChatConfig();
    if (!chat) throw new Error('AI_NOT_CONFIGURED');
    const dbSpec = this.databases.getSpecById(dbId);
    if (!dbSpec) throw new Error('Database not found');
    const loaded = this.databases.loadDatabase(dbSpec.relPath);
    if (!loaded) throw new Error('Database load failed');

    const prompt = buildAutoOrganizePrompt(
      loaded.name,
      JSON.stringify(loaded.columns),
      JSON.stringify(loaded.rows.map((r) => ({ noteRelPath: r.noteRelPath, title: r.title, excerpt: r.excerpt, cells: r.cells }))),
    );
    const ac = new AbortController();
    const raw = await chat.adapter.streamChat({
      model: chat.model,
      baseUrl: chat.baseUrl,
      apiKey: chat.apiKey,
      signal: ac.signal,
      maxTokens: 1200,
      temperature: 0.2,
      messages: [{ role: 'user', content: prompt }],
      onDelta: () => undefined,
    });

    const jsonMatch = /\[[\s\S]*\]/.exec(raw);
    if (!jsonMatch) return { proposals: [] };
    try {
      const parsed = JSON.parse(jsonMatch[0]) as AutoOrganizeProposal[];
      return { proposals: Array.isArray(parsed) ? parsed : [] };
    } catch {
      return { proposals: [] };
    }
  }
}
