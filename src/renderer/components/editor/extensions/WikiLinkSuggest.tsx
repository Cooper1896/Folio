import { forwardRef, useImperativeHandle, useState } from 'react';
import { FileText, Hash } from 'lucide-react';
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import Suggestion, { type SuggestionProps } from '@tiptap/suggestion';
import { ReactRenderer } from '@tiptap/react';
import { useFolioStore } from '@renderer/store';
import { getApi } from '@renderer/lib/api';
import { cn } from '@renderer/lib/cn';
import { isImeKeyEvent } from '@renderer/lib/shortcuts';

interface TargetOption {
  relPath: string;
  title: string;
  folder: string;
  matchedAlias?: string;
  heading?: string;
  headingLevel?: number;
}

interface WikiSuggestHandle {
  onKeyDown: (event: KeyboardEvent) => boolean;
}

const WikiSuggestList = forwardRef<
  WikiSuggestHandle,
  { items: TargetOption[]; command: (item: TargetOption) => void }
>(function WikiSuggestList({ items, command }, ref) {
  const [selected, setSelected] = useState(0);
  const safeIdx = items.length > 0 ? Math.min(selected, items.length - 1) : 0;

  useImperativeHandle(
    ref,
    () => ({
      onKeyDown(event: KeyboardEvent) {
        if (event.key === 'ArrowUp') {
          if (items.length === 0) return false;
          event.preventDefault();
          setSelected((prev) => (prev - 1 + items.length) % items.length);
          return true;
        }
        if (event.key === 'ArrowDown') {
          if (items.length === 0) return false;
          event.preventDefault();
          setSelected((prev) => (prev + 1) % items.length);
          return true;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          const hit = items[safeIdx];
          if (!hit) return false;
          event.preventDefault();
          command(hit);
          return true;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          return true;
        }
        return false;
      },
    }),
    [items, safeIdx, command],
  );

  if (items.length === 0) {
    return (
      <div className="glass-popover rounded-md shadow-ambient p-2 w-64 font-label text-label-sm text-on-surface-variant">
        No matching notes
      </div>
    );
  }
  return (
    <div className="glass-popover rounded-md shadow-ambient p-1.5 w-72 space-y-0.5 animate-popover">
      <div className="px-2 py-1 font-mono text-mono-sm text-on-surface-variant">
        {items[0]?.heading ? 'Link Heading' : 'Link Note'}
      </div>
      {items.map((item, idx) => (
        <button
          key={`${item.relPath}#${item.heading ?? ''}`}
          type="button"
          onMouseEnter={() => setSelected(idx)}
          onClick={() => command(item)}
          className={cn(
            'w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-sm text-left state-transition',
            idx === safeIdx
              ? 'bg-sky-tint text-on-sky-tint'
              : 'text-on-surface hover:bg-surface-container',
          )}
        >
          <span className="flex items-center gap-2 min-w-0">
            {item.heading ? (
              <Hash size={13} strokeWidth={1.5} className="shrink-0 opacity-70" />
            ) : (
              <FileText size={13} strokeWidth={1.5} className="shrink-0 opacity-70" />
            )}
            <span className="font-label text-label-sm truncate">
              {item.heading ? `${item.title} › ${item.heading}` : item.title}
            </span>
          </span>
          <span className="font-mono text-[11px] text-on-surface-variant truncate max-w-[90px]">
            {item.heading ? `H${item.headingLevel ?? 2}` : item.folder || 'Root'}
          </span>
        </button>
      ))}
    </div>
  );
});

export const WikiLinkSuggestExtension = Extension.create({
  name: 'folioWikiLinkSuggest',
  addProseMirrorPlugins() {
    const editorRef = this.editor;
    return [
      Suggestion<TargetOption>({
        pluginKey: new PluginKey('folioWikiLinkSuggest'),
        editor: this.editor,
        char: '[[',
        allowSpaces: true,
        allow: ({ editor }) => {
          const guard = (editor.storage as unknown as {
            folioImeGuard?: { composing: boolean; lastCompositionEndAt: number };
          }).folioImeGuard;
          if (guard?.composing) return false;
          if (guard?.lastCompositionEndAt && performance.now() - guard.lastCompositionEndAt < 30) {
            return false;
          }
          return true;
        },
        items: async ({ query }) => {
          const st = useFolioStore.getState();
          const activeTab = st.tabs.find((t) => t.id === st.activeTabId);
          const fromRelPath = activeTab?.targetPath ?? '';
          const api = getApi();

          const hashIdx = query.indexOf('#');
          if (hashIdx >= 0) {
            const notePart = query.slice(0, hashIdx).trim();
            const headingPart = query.slice(hashIdx + 1).trim().toLowerCase();
            let targetRelPath = fromRelPath;
            let targetTitle = fromRelPath.split('/').pop()?.replace(/\.md$/i, '') ?? '';

            if (notePart) {
              const resolved = await api.index.resolveWikiLink({ fromRelPath, rawTarget: notePart });
              if (resolved.ok && resolved.data.exists && resolved.data.resolvedRelPath) {
                targetRelPath = resolved.data.resolvedRelPath;
                targetTitle = resolved.data.summary?.title ?? notePart;
              } else {
                const sugg = await api.index.suggestWikiTargets({
                  query: notePart,
                  fromRelPath,
                  limit: 1,
                });
                if (sugg.ok && sugg.data[0]) {
                  targetRelPath = sugg.data[0].relPath;
                  targetTitle = sugg.data[0].title;
                }
              }
            }

            if (!targetRelPath) return [];
            const ctx = await api.index.getNoteContext({ relPath: targetRelPath });
            if (!ctx.ok) return [];
            targetTitle = ctx.data.summary?.title ?? targetTitle;
            return ctx.data.headings
              .filter((h) => !headingPart || h.text.toLowerCase().includes(headingPart))
              .slice(0, 8)
              .map((h) => ({
                relPath: targetRelPath,
                title: targetTitle,
                folder: ctx.data.summary?.folder ?? '',
                heading: h.text,
                headingLevel: h.level,
              }));
          }

          const res = await api.index.suggestWikiTargets({
            query,
            fromRelPath,
            limit: 8,
          });
          return res.ok ? res.data : [];
        },
        command: ({ editor, range, props }) => {
          const rawTarget = props.heading ? `${props.title}#${props.heading}` : props.title;
          editor
            .chain()
            .focus()
            .deleteRange(range)
            .insertContent({
              type: 'wikiLink',
              attrs: { rawTarget, alias: null },
            })
            .insertContent(' ')
            .run();
        },
        render: () => {
          let component: ReactRenderer<WikiSuggestHandle> | null = null;
          let popup: HTMLDivElement | null = null;

          const position = (rect: DOMRect | null | undefined) => {
            if (!popup || !rect) return;
            popup.style.left = `${Math.min(window.innerWidth - 300, rect.left)}px`;
            popup.style.top = `${Math.min(window.innerHeight - 280, rect.bottom + 6)}px`;
          };

          return {
            onStart(props: SuggestionProps<TargetOption>) {
              popup = document.createElement('div');
              popup.setAttribute('data-folio-escape-layer', 'popup');
              popup.style.position = 'fixed';
              popup.style.zIndex = '60';
              document.body.appendChild(popup);
              component = new ReactRenderer(WikiSuggestList, {
                props: { items: props.items, command: props.command },
                editor: props.editor,
              });
              popup.appendChild(component.element);
              position(props.clientRect?.());
            },
            onUpdate(props) {
              component?.updateProps({ items: props.items, command: props.command });
              position(props.clientRect?.());
            },
            onKeyDown({ event }) {
              const guard = (editorRef.storage as unknown as {
                folioImeGuard?: { lastCompositionEndAt: number };
              }).folioImeGuard;
              if (isImeKeyEvent(event, guard?.lastCompositionEndAt ?? 0)) {
                return false;
              }
              return component?.ref?.onKeyDown(event) ?? false;
            },
            onExit() {
              popup?.remove();
              component?.destroy();
              popup = null;
              component = null;
            },
          };
        },
      }),
      // Full-width CJK bracket normalization: 【【 -> [[ outside code blocks when !composing (§6.3)
      new Plugin({
        appendTransaction(transactions, _oldState, newState) {
          if (!transactions.some((tr) => tr.docChanged)) return null;
          const guard = (editorRef.storage as unknown as {
            folioImeGuard?: { composing: boolean };
          }).folioImeGuard;
          if (guard?.composing) return null;

          let foundPos: number | null = null;
          newState.doc.descendants((node, pos) => {
            if (foundPos !== null) return false;
            if (node.type.name === 'codeBlock') return false;
            if (node.isText && node.text) {
              if (node.marks.some((m) => m.type.name === 'code')) return true;
              const idx = node.text.indexOf('【【');
              if (idx !== -1) {
                foundPos = pos + idx;
                return false;
              }
            }
            return true;
          });

          if (foundPos === null) return null;
          return newState.tr.insertText('[[', foundPos, foundPos + 2);
        },
      }),
    ];
  },
});
