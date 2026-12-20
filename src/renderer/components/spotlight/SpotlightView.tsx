import { useEffect, useState } from 'react';
import { Check, Copy, Send, Sparkle, Square } from 'lucide-react';
import type { AIScopeKind } from '@shared/types/ai';
import { useFolioStore } from '@renderer/store';
import { cn } from '@renderer/lib/cn';
import { getApi } from '@renderer/lib/api';
import { isImeKeyEvent } from '@renderer/lib/shortcuts';
import { NoteEditor } from '@renderer/components/editor/NoteEditor';
import { AICard } from '@renderer/components/primitives/Surfaces';
import { WikiChip } from '@renderer/components/primitives/Chips';
import { AISetupCard } from '@renderer/components/inspector/AISetupCard';

function renderAnalysisWithCitations(text: string, onOpenTitle: (title: string) => void) {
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

export function SpotlightView({ relPath }: { relPath: string }) {
  const spotlight = useFolioStore((s) => s.spotlight);
  const aiStatus = useFolioStore((s) => s.aiStatus);
  const activeScopes = useFolioStore((s) => s.activeScopes);
  const toggleScope = useFolioStore((s) => s.toggleScope);
  const loadDocument = useFolioStore((s) => s.loadDocument);
  const ensureThread = useFolioStore((s) => s.ensureThread);
  const hydrateSpotlightFromThread = useFolioStore((s) => s.hydrateSpotlightFromThread);
  const sendThreadMessage = useFolioStore((s) => s.sendThreadMessage);
  const cancelStream = useFolioStore((s) => s.cancelStream);
  const threadsById = useFolioStore((s) => s.threadsById);
  const activeThreadId = useFolioStore((s) => s.activeThreadByKey[`spotlight:${relPath}:`]);
  const streamsById = useFolioStore((s) => s.streamsById);
  const streamMetaById = useFolioStore((s) => s.streamMetaById);
  const openNoteTab = useFolioStore((s) => s.openNoteTab);
  const setSpotlightPreviewDiff = useFolioStore((s) => s.setSpotlightPreviewDiff);
  const requestApplySpotlightReplacement = useFolioStore((s) => s.requestApplySpotlightReplacement);

  const [followUp, setFollowUp] = useState('');
  const [lastCompEnd, setLastCompEnd] = useState(0);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void loadDocument(relPath);
    void ensureThread('spotlight', relPath).then((thread) => {
      if (active) hydrateSpotlightFromThread(relPath, thread);
    });
    return () => {
      active = false;
    };
  }, [relPath, loadDocument, ensureThread, hydrateSpotlightFromThread]);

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
    const q = followUp.trim();
    if (!q || !aiStatus.chatConfigured) return;
    setFollowUp('');
    const t = thread ?? (await ensureThread('spotlight', relPath));
    await sendThreadMessage(t.threadId, q, relPath, undefined, spotlight.anchor ?? undefined);
  };

  const handleCopy = (msgId: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedMsgId(msgId);
    window.setTimeout(() => {
      setCopiedMsgId((cur) => (cur === msgId ? null : cur));
    }, 1500);
  };

  return (
    <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[1fr_360px] overflow-hidden">
      {/* Left Pure-White Reading Canvas with Non-Destructive DecorationSet */}
      <NoteEditor relPath={relPath} variant="spotlight" isActive />

      {/* Right Synchronized AI Copilot Discussion Panel (Screen J lines 106-156) */}
      <aside
        aria-label="AI Copilot Discussion"
        className="bg-surface-container-low border-l hairline p-gutter-md flex flex-col justify-between gap-gutter-md overflow-hidden"
      >
        <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar flex flex-col gap-gutter-md pr-0.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-on-surface">
              <Sparkle size={14} strokeWidth={1.5} className="text-primary" />
              <span className="font-title text-title-md">AI Copilot Discussion</span>
            </span>
            {spotlight.paragraphBadge && (
              <span className="px-2 py-0.5 rounded-full bg-sky-tint text-on-sky-tint font-mono text-mono-sm shrink-0">
                {spotlight.paragraphBadge}
              </span>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(['current', 'linked', 'vault'] as AIScopeKind[]).map((sc) => {
              const active = activeScopes.includes(sc);
              return (
                <button
                  key={sc}
                  type="button"
                  onClick={() => toggleScope(sc)}
                  className={cn(
                    'px-2 py-0.5 rounded-full font-mono text-mono-sm state-transition',
                    active ? 'bg-sky-tint text-on-sky-tint' : 'bg-surface-container text-on-surface-variant',
                  )}
                >
                  {sc === 'current' ? '@Current Note' : sc === 'linked' ? '@Linked Notes' : '@Whole Vault'}
                </button>
              );
            })}
          </div>

          {spotlight.resolutionStatus === 'stale' && (
            <div className="rounded-sm bg-tertiary-container border hairline px-3 py-2 font-mono text-mono-sm text-on-tertiary-container">
              Anchored sentence was edited. Place your caret and press Ctrl/⌘+J to re-anchor.
            </div>
          )}

          {!aiStatus.chatConfigured ? (
            <AISetupCard />
          ) : (
            <>
              {thread?.messages.map((m) =>
                m.role === 'user' ? (
                  <div
                    key={m.messageId}
                    className="rounded-md bg-surface-container border hairline p-gutter-md flex flex-col gap-1"
                  >
                    <span className="font-label text-label-sm text-on-surface-variant">You</span>
                    <p className="font-body text-body-md text-on-surface">{m.content}</p>
                  </div>
                ) : (
                  <AICard
                    key={m.messageId}
                    shimmer={m.status === 'streaming'}
                    className="flex flex-col gap-gutter-sm"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-label text-label-sm text-primary">
                        <Sparkle size={13} strokeWidth={1.5} />
                        <span>Synchronized Analysis</span>
                      </span>
                      {m.citations[0] && (
                        <WikiChip
                          label={m.citations[0].noteTitle}
                          onClick={() => void openNoteTab(m.citations[0].noteRelPath)}
                          className="text-[11px]"
                        />
                      )}
                    </div>
                    <p className="font-body text-body-md text-on-surface whitespace-pre-wrap leading-relaxed">
                      {renderAnalysisWithCitations(m.content, (title) => void handleOpenCitation(title))}
                      {m.status === 'streaming' && <span className="stream-caret" />}
                    </p>
                    {(m.spotlight?.suggestedReplacement || spotlight.anchor?.suggestedReplacement) && (() => {
                      const replacement =
                        m.spotlight?.suggestedReplacement ?? spotlight.anchor?.suggestedReplacement ?? '';
                      const isCopied = copiedMsgId === m.messageId;
                      return (
                        <div className="rounded-sm bg-surface-container-low border hairline p-gutter-sm flex flex-col gap-1.5">
                          <span className="font-label text-label-sm text-on-surface-variant">
                            Suggested Refinement
                          </span>
                          <p className="font-body text-body-md text-on-surface">{replacement}</p>
                          <div className="flex items-center gap-1.5 pt-1">
                            <button
                              type="button"
                              onMouseEnter={() => setSpotlightPreviewDiff(true)}
                              onMouseLeave={() => setSpotlightPreviewDiff(false)}
                              onFocus={() => setSpotlightPreviewDiff(true)}
                              onBlur={() => setSpotlightPreviewDiff(false)}
                              onClick={() => {
                                setSpotlightPreviewDiff(false);
                                requestApplySpotlightReplacement(relPath, replacement);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-sm bg-primary text-on-primary font-label text-label-sm hover:bg-on-sky-tint state-transition"
                            >
                              <Sparkle size={11} strokeWidth={1.5} />
                              <span>Apply to Sentence</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopy(m.messageId, replacement)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-sm bg-surface border hairline text-on-surface font-label text-label-sm hover:bg-surface-container state-transition"
                            >
                              {isCopied ? <Check size={11} strokeWidth={1.5} /> : <Copy size={11} strokeWidth={1.5} />}
                              <span>{isCopied ? 'Copied' : 'Copy'}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })()}
                  </AICard>
                ),
              )}
              {(!thread || thread.messages.length === 0) && (
                <div className="rounded-md bg-surface border hairline p-gutter-md font-body text-body-md text-on-surface-variant">
                  Ask a question about any sentence in this note. The discussed sentence highlights in place without mutating Markdown.
                </div>
              )}
            </>
          )}
        </div>

        {/* Follow-up Input */}
        <div className="rounded-md bg-surface border hairline p-2 flex items-center gap-2 shrink-0">
          <input
            type="text"
            value={followUp}
            onChange={(e) => setFollowUp(e.target.value)}
            onCompositionEnd={() => setLastCompEnd(performance.now())}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isImeKeyEvent(e, lastCompEnd)) {
                e.preventDefault();
                void handleSend();
              }
            }}
            disabled={!aiStatus.chatConfigured}
            placeholder="Ask follow-up on highlighted sentence…"
            aria-label="Ask follow-up"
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
              aria-label="Send follow-up"
              disabled={!aiStatus.chatConfigured || !followUp.trim()}
              onClick={() => void handleSend()}
              className="w-7 h-7 rounded-sm bg-primary text-on-primary flex items-center justify-center shrink-0 disabled:opacity-40"
            >
              <Send size={13} strokeWidth={1.5} />
            </button>
          )}
        </div>
      </aside>
    </div>
  );
}
