import { useEffect, useRef, useState } from 'react';
import { Link2, Send, Sparkle, Square } from 'lucide-react';
import type { AIScopeKind } from '@shared/types/ai';
import type { UnlinkedMention } from '@shared/types/index';
import { useFolioStore } from '@renderer/store';
import { cn } from '@renderer/lib/cn';
import { getApi } from '@renderer/lib/api';
import { isImeKeyEvent } from '@renderer/lib/shortcuts';
import { SegmentedTabs, AICard } from '@renderer/components/primitives/Surfaces';
import { WikiChip } from '@renderer/components/primitives/Chips';
import { AISetupCard } from './AISetupCard';

const SCOPE_LABELS: Record<AIScopeKind, string> = {
  current: '@Current Note',
  linked: '@Linked Notes',
  vault: '@Whole Vault',
};

function renderMarkdownWithCitations(text: string, onOpenTitle: (title: string) => void) {
  const parts = text.split(/(\[\[[^[\]\n]+?\]\])/g);
  return parts.map((p, idx) => {
    if (p.startsWith('[[') && p.endsWith(']]')) {
      const inner = p.slice(2, -2).split('|')[0].trim();
      return (
        <WikiChip
          key={`${inner}-${idx}`}
          label={inner}
          onClick={() => onOpenTitle(inner)}
          className="mx-0.5 text-[11px]"
        />
      );
    }
    return <span key={idx}>{p}</span>;
  });
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function patchUnlinkedMention(body: string, title: string, stem: string): string | null {
  const candidates = [title, stem].filter((v, i, arr) => v.trim().length > 0 && arr.indexOf(v) === i);
  if (candidates.length === 0) return null;
  const pattern = candidates.map(escapeRegExp).join('|');
  const lines = body.split('\n');
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (/^\s*#/.test(line)) continue;

    // Split line into protected wiki-link/inline-code spans vs plain text
    const parts = line.split(/(\[\[[^[\]\n]+?\]\]|`[^`\n]+`)/g);
    let replaced = false;
    const nextParts = parts.map((part) => {
      if (replaced) return part;
      if (part.startsWith('[[') || part.startsWith('`')) return part;
      const re = new RegExp(`(?<![\\w/])${pattern}(?![\\w])`, 'i');
      const m = re.exec(part);
      if (!m) return part;
      replaced = true;
      const matched = m[0];
      const linkSyntax = matched === title ? `[[${title}]]` : `[[${title}|${matched}]]`;
      return part.slice(0, m.index) + linkSyntax + part.slice(m.index + matched.length);
    });
    if (replaced) {
      lines[i] = nextParts.join('');
      return lines.join('\n');
    }
  }
  return null;
}

export function Inspector({ relPath }: { relPath: string }) {
  const pendingInspectorFocusToken = useFolioStore((s) => s.pendingInspectorFocusToken);
  const copilotInputRef = useRef<HTMLInputElement | null>(null);

  // §6.4 branch (3): Ctrl/⌘+J outside the editor focuses the Inspector AI Copilot input.
  useEffect(() => {
    if (!pendingInspectorFocusToken) return;
    const input = copilotInputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [pendingInspectorFocusToken]);

  const activeTab = useFolioStore((s) => s.activeInspectorTab);
  const setTab = useFolioStore((s) => s.setInspectorTab);
  const docState = useFolioStore((s) => s.docsByPath[relPath]);
  const aiStatus = useFolioStore((s) => s.aiStatus);
  const activeScopes = useFolioStore((s) => s.activeScopes);
  const toggleScope = useFolioStore((s) => s.toggleScope);
  const ensureThread = useFolioStore((s) => s.ensureThread);
  const sendThreadMessage = useFolioStore((s) => s.sendThreadMessage);
  const cancelStream = useFolioStore((s) => s.cancelStream);
  const threadsById = useFolioStore((s) => s.threadsById);
  const activeThreadId = useFolioStore((s) => s.activeThreadByKey[`copilot:${relPath}:`]);
  const openViewTab = useFolioStore((s) => s.openViewTab);
  const openNoteTab = useFolioStore((s) => s.openNoteTab);
  const focusNoteBlock = useFolioStore((s) => s.focusNoteBlock);
  const refreshNoteContext = useFolioStore((s) => s.refreshNoteContext);
  const refreshTreeAndTags = useFolioStore((s) => s.refreshTreeAndTags);
  const streamsById = useFolioStore((s) => s.streamsById);
  const streamMetaById = useFolioStore((s) => s.streamMetaById);

  const [prompt, setPrompt] = useState('');
  const [lastCompEnd, setLastCompEnd] = useState(0);
  const [linkingKey, setLinkingKey] = useState<string | null>(null);

  useEffect(() => {
    if (activeTab === 'ai' && relPath && !activeThreadId) {
      void ensureThread('copilot', relPath);
    }
  }, [activeTab, relPath, activeThreadId, ensureThread]);

  const thread = activeThreadId ? threadsById[activeThreadId] : undefined;
  const activeStreamEntry = activeThreadId
    ? Object.entries(streamsById).find(([sid, st]) => st.active && streamMetaById[sid]?.threadId === activeThreadId)
    : undefined;

  const handleOpenCitation = async (title: string) => {
    const res = await getApi().index.resolveWikiLink({ fromRelPath: relPath, rawTarget: title });
    if (res.ok && res.data.exists && res.data.resolvedRelPath) {
      void openNoteTab(res.data.resolvedRelPath);
    }
  };

  const handleSend = async () => {
    const trimmed = prompt.trim();
    if (!trimmed || !aiStatus.chatConfigured) return;
    setPrompt('');
    const t = thread ?? (await ensureThread('copilot', relPath));
    await sendThreadMessage(t.threadId, trimmed, relPath);
  };

  const handleLinkUnlinkedMention = async (mention: UnlinkedMention) => {
    const targetTitle = docState?.doc.title ?? relPath.split('/').pop()?.replace(/\.md$/i, '') ?? '';
    const targetStem = relPath.split('/').pop()?.replace(/\.md$/i, '') ?? targetTitle;
    if (!targetTitle) return;

    const key = `${mention.sourcePathKey}-${mention.blockId}-${mention.matchFrom}`;
    setLinkingKey(key);
    try {
      const api = getApi();
      const openSource = useFolioStore.getState().docsByPath[mention.sourceRelPath];
      if (openSource?.isDirty) {
        const patched = patchUnlinkedMention(openSource.liveBodyMarkdown, targetTitle, targetStem);
        if (patched) {
          useFolioStore.getState().markDirty(mention.sourceRelPath, patched, openSource.liveWordCount);
          await useFolioStore.getState().flushSave(mention.sourceRelPath);
        }
      } else {
        const readRes = await api.vault.readNote({ relPath: mention.sourceRelPath });
        if (readRes.ok) {
          const patched = patchUnlinkedMention(readRes.data.bodyMarkdown, targetTitle, targetStem);
          if (patched) {
            await api.vault.writeNote({
              relPath: mention.sourceRelPath,
              bodyMarkdown: patched,
              expectedBaseHash: readRes.data.contentHash,
            });
            if (openSource) {
              await useFolioStore.getState().loadDocument(mention.sourceRelPath);
            }
          }
        }
      }
      await refreshNoteContext(relPath);
      await refreshTreeAndTags();
    } finally {
      setLinkingKey(null);
    }
  };

  const unlinkedMentions = docState?.context?.unlinkedMentions ?? [];

  return (
    <aside
      aria-label="Right inspector"
      className="w-[296px] h-full bg-surface-container-low border-l hairline p-gutter-md flex flex-col gap-gutter-md shrink-0 overflow-hidden"
    >
      <SegmentedTabs
        layoutId="inspector-pill-tabs"
        ariaLabel="Inspector tabs"
        value={activeTab}
        onChange={setTab}
        options={[
          { value: 'ai', label: 'AI', icon: <Sparkle size={12} strokeWidth={1.5} /> },
          { value: 'graph', label: 'Graph' },
          { value: 'links', label: 'Links' },
          { value: 'outline', label: 'Outline' },
        ]}
      />

      {/* AI Copilot Panel */}
      {activeTab === 'ai' && (
        <div className="flex-1 min-h-0 flex flex-col justify-between gap-gutter-md">
          <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar flex flex-col gap-gutter-md pr-0.5">
            <div className="flex flex-wrap items-center gap-1">
              {(['current', 'linked', 'vault'] as AIScopeKind[]).map((sc) => {
                const active = activeScopes.includes(sc);
                return (
                  <button
                    key={sc}
                    type="button"
                    onClick={() => toggleScope(sc)}
                    className={cn(
                      'px-2 py-0.5 rounded-full font-mono text-mono-sm state-transition focus-ring',
                      active
                        ? 'bg-sky-tint text-on-sky-tint'
                        : 'bg-surface-container text-on-surface-variant hover:text-on-surface',
                    )}
                  >
                    {SCOPE_LABELS[sc]}
                  </button>
                );
              })}
            </div>

            {!aiStatus.chatConfigured ? (
              <AISetupCard />
            ) : (
              <>
                <div className="flex items-center justify-between px-0.5">
                  <span className="inline-flex items-center gap-1.5 font-label text-label-sm text-primary">
                    <Sparkle size={13} strokeWidth={1.5} />
                    <span>Vault Copilot</span>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void openViewTab('spotlight', { targetPath: relPath, title: 'AI Sentence Spotlight' })
                    }
                    className="font-label text-label-sm text-primary hover:underline focus-ring rounded-sm"
                  >
                    Focus view
                  </button>
                </div>

                {(!thread || thread.messages.length === 0) && (
                  <div className="rounded-md bg-surface border hairline p-gutter-md shadow-ambient space-y-1.5">
                    <p className="font-body text-body-md text-on-surface-variant">
                      Ask about this note, cross-reference linked notes, or query the whole vault with verified citations.
                    </p>
                  </div>
                )}

                {thread?.messages.map((m) =>
                  m.role === 'user' ? (
                    <div
                      key={m.messageId}
                      className="rounded-md bg-surface-container border hairline p-3 font-body text-body-md text-on-surface"
                    >
                      {m.content}
                    </div>
                  ) : (
                    <AICard key={m.messageId} shimmer={m.status === 'streaming'} className="space-y-2 p-3">
                      <p className="font-body text-body-md text-on-surface whitespace-pre-wrap leading-relaxed">
                        {renderMarkdownWithCitations(m.content, (title) => void handleOpenCitation(title))}
                        {m.status === 'streaming' && <span className="stream-caret" />}
                      </p>
                      {m.status === 'error' && m.errorCode && (
                        <span className="inline-block font-mono text-[11px] text-on-error-container">
                          {m.errorCode}
                        </span>
                      )}
                    </AICard>
                  ),
                )}
              </>
            )}
          </div>

          {/* Chat Input */}
          <div className="rounded-md bg-surface border hairline p-2 flex items-center gap-2 shrink-0">
            <input
              ref={copilotInputRef}
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onCompositionEnd={() => setLastCompEnd(performance.now())}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isImeKeyEvent(e, lastCompEnd)) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              disabled={!aiStatus.chatConfigured}
              placeholder={aiStatus.chatConfigured ? 'Ask about this note or vault…' : 'Configure AI in Preferences'}
              aria-label="Ask AI Copilot"
              className="flex-1 min-w-0 border-0 bg-transparent p-0 font-body text-body-md text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-0 disabled:opacity-50"
            />
            {activeStreamEntry ? (
              <button
                type="button"
                aria-label="Stop generation"
                onClick={() => void cancelStream(activeStreamEntry[0])}
                className="w-7 h-7 rounded-sm bg-error-container text-on-error-container flex items-center justify-center shrink-0"
              >
                <Square size={12} strokeWidth={1.5} />
              </button>
            ) : (
              <button
                type="button"
                aria-label="Send prompt"
                disabled={!aiStatus.chatConfigured || !prompt.trim()}
                onClick={() => void handleSend()}
                className="w-7 h-7 rounded-sm bg-primary text-on-primary flex items-center justify-center shrink-0 disabled:opacity-40 state-transition hover:bg-on-sky-tint"
              >
                <Send size={13} strokeWidth={1.5} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Local Mini Graph Panel */}
      {activeTab === 'graph' && (
        <div className="flex flex-col gap-gutter-md">
          <div className="rounded-md bg-surface border hairline p-gutter-md shadow-ambient flex flex-col gap-gutter-sm">
            <div className="flex items-center justify-between">
              <span className="font-mono text-mono-sm text-on-surface-variant tabular">
                Depth 1 · {docState?.context?.localGraph.nodes.length ?? 0} nodes
              </span>
              <button
                type="button"
                onClick={() => void openViewTab('graph')}
                className="font-label text-label-sm text-primary hover:underline"
              >
                Expand
              </button>
            </div>
            <LocalMiniGraphSvg
              snapshot={docState?.context?.localGraph ?? { nodes: [], edges: [] }}
              centerPathKey={docState?.doc.pathKey ?? ''}
              onOpenNote={(rp) => void openNoteTab(rp)}
            />
          </div>
        </div>
      )}

      {/* Backlinks & Unlinked Mentions Panel */}
      {activeTab === 'links' && (
        <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar flex flex-col gap-3 pr-0.5">
          <div className="flex flex-col gap-2">
            <span className="font-mono text-mono-sm text-on-surface-variant tabular">
              {docState?.context?.backlinks.length ?? 0} Backlinks
            </span>
            {(docState?.context?.backlinks ?? []).length === 0 ? (
              <div className="rounded-md bg-surface border hairline p-gutter-md font-body text-body-md text-on-surface-variant">
                No incoming links yet.
              </div>
            ) : (
              docState?.context?.backlinks.map((bl, idx) => (
                <button
                  key={`${bl.sourcePathKey}-${idx}`}
                  type="button"
                  onClick={() => void openNoteTab(bl.sourceRelPath, { focusBlockId: bl.sourceBlockId ?? undefined })}
                  className="text-left rounded-md bg-surface border hairline p-gutter-md flex flex-col gap-1 hover:border-hairline-strong state-transition"
                >
                  <span className="font-title text-title-md text-on-surface">{bl.sourceTitle}</span>
                  <span className="font-body text-body-md text-on-surface-variant line-clamp-2">
                    {bl.contextSnippet}
                  </span>
                </button>
              ))
            )}
          </div>

          <div className="flex flex-col gap-2 pt-2 border-t hairline">
            <span className="font-mono text-mono-sm text-on-surface-variant tabular">
              {unlinkedMentions.length} Unlinked {unlinkedMentions.length === 1 ? 'Mention' : 'Mentions'}
            </span>
            {unlinkedMentions.length === 0 ? (
              <div className="rounded-md bg-surface border hairline p-gutter-md font-body text-body-md text-on-surface-variant">
                No unlinked mentions found.
              </div>
            ) : (
              unlinkedMentions.map((um, idx) => {
                const key = `${um.sourcePathKey}-${um.blockId}-${um.matchFrom}`;
                const busy = linkingKey === key;
                return (
                  <div
                    key={`${key}-${idx}`}
                    className="rounded-md bg-surface border hairline p-gutter-md flex flex-col gap-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => void openNoteTab(um.sourceRelPath, { focusBlockId: um.blockId })}
                        className="font-title text-title-md text-on-surface hover:text-primary text-left truncate"
                      >
                        {um.sourceTitle}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleLinkUnlinkedMention(um)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-sky-tint text-on-sky-tint hover:bg-primary-container font-label text-label-sm shrink-0 state-transition disabled:opacity-50"
                      >
                        <Link2 size={11} strokeWidth={1.5} />
                        <span>{busy ? 'Linking…' : 'Link'}</span>
                      </button>
                    </div>
                    <span className="font-body text-body-md text-on-surface-variant line-clamp-2">
                      {um.snippet}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Outline Panel */}
      {activeTab === 'outline' && (
        <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar rounded-md bg-surface border hairline p-gutter-md flex flex-col gap-1">
          <span className="font-label text-label-sm text-on-surface-variant pb-1">Document Outline</span>
          {(docState?.context?.headings ?? []).length === 0 ? (
            <span className="font-body text-body-md text-on-surface-variant">No headings yet.</span>
          ) : (
            docState?.context?.headings.map((h, i) => (
              <button
                key={`${h.blockId}-${i}`}
                type="button"
                onClick={() => focusNoteBlock(relPath, h.blockId)}
                style={{ paddingLeft: `${8 + (h.level - 1) * 10}px` }}
                className={cn(
                  'w-full text-left py-1 pr-2 rounded-sm font-body text-body-md truncate hover:bg-surface-container state-transition focus-ring',
                  h.level === 1 ? 'text-primary font-medium' : 'text-on-surface-variant hover:text-on-surface',
                )}
              >
                H{h.level} · {h.text}
              </button>
            ))
          )}
        </div>
      )}
    </aside>
  );
}

function LocalMiniGraphSvg({
  snapshot,
  centerPathKey,
  onOpenNote,
}: {
  snapshot: { nodes: Array<{ pathKey: string; relPath: string; title: string }>; edges: Array<{ source: string; target: string; kind: 'wiki' | 'semantic' }> };
  centerPathKey: string;
  onOpenNote: (relPath: string) => void;
}) {
  const w = 232;
  const h = 180;
  const cx = w / 2;
  const cy = h / 2;
  const others = snapshot.nodes.filter((n) => n.pathKey !== centerPathKey);
  const posMap = new Map<string, { x: number; y: number }>();
  posMap.set(centerPathKey, { x: cx, y: cy });
  others.forEach((n, idx) => {
    const angle = (idx / Math.max(1, others.length)) * Math.PI * 2 - Math.PI / 2;
    posMap.set(n.pathKey, {
      x: cx + Math.cos(angle) * 68,
      y: cy + Math.sin(angle) * 56,
    });
  });

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[180px]" role="img" aria-label="Local note graph">
      {snapshot.edges.map((e, idx) => {
        const a = posMap.get(e.source);
        const b = posMap.get(e.target);
        if (!a || !b) return null;
        return (
          <line
            key={idx}
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke={e.kind === 'semantic' ? 'rgba(79,70,229,0.45)' : '#E5E7EB'}
            strokeWidth={1.3}
            strokeDasharray={e.kind === 'semantic' ? '4 3' : undefined}
          />
        );
      })}
      {snapshot.nodes.map((n) => {
        const p = posMap.get(n.pathKey);
        if (!p) return null;
        const isCenter = n.pathKey === centerPathKey;
        return (
          <g key={n.pathKey} className="cursor-pointer" onClick={() => onOpenNote(n.relPath)}>
            {isCenter && <circle cx={p.x} cy={p.y} r={14} fill="rgba(79,70,229,0.12)" />}
            <circle cx={p.x} cy={p.y} r={isCenter ? 7 : 5} fill={isCenter ? '#4F46E5' : '#6B7280'} />
            <text
              x={p.x}
              y={p.y + (isCenter ? 21 : 16)}
              textAnchor="middle"
              fill={isCenter ? '#111827' : '#6B7280'}
              fontSize="10"
              fontFamily="Inter, sans-serif"
            >
              {n.title.length > 16 ? `${n.title.slice(0, 15)}…` : n.title}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
