import { forwardRef, useImperativeHandle, useState } from 'react';
import {
  Code2,
  Database,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListTodo,
  Quote,
  Sparkle,
  Table2,
} from 'lucide-react';
import { Extension } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import Suggestion, { type SuggestionProps } from '@tiptap/suggestion';
import { ReactRenderer } from '@tiptap/react';
import { useFolioStore } from '@renderer/store';
import { getApi } from '@renderer/lib/api';
import { cn } from '@renderer/lib/cn';
import { isImeKeyEvent } from '@renderer/lib/shortcuts';

interface SlashItem {
  id: string;
  title: string;
  hint: string;
  icon: React.ReactNode;
  run: (ctx: { editor: SuggestionProps<SlashItem>['editor']; range: SuggestionProps<SlashItem>['range'] }) => void;
}

const SLASH_ITEMS: SlashItem[] = [
  {
    id: 'ai_outline',
    title: 'AI Draft Outline',
    hint: 'AI',
    icon: <Sparkle size={14} strokeWidth={1.5} className="text-primary" />,
    run: ({ editor, range }) => {
      const st = useFolioStore.getState();
      editor.chain().focus().deleteRange(range).run();
      if (!st.aiStatus.chatConfigured) {
        st.openSettings('ai-engine');
        return;
      }
      const activeTab = st.tabs.find((t) => t.id === st.activeTabId);
      const relPath = activeTab?.targetPath;
      if (!relPath) return;
      const pos = editor.state.selection.from;
      const doc = editor.state.doc;
      const surrounding = doc.textBetween(
        Math.max(0, pos - 400),
        Math.min(doc.content.size, pos + 400),
        '\n',
        ' ',
      );
      void st.startInlineEdit({
        relPath,
        pmFrom: pos,
        pmTo: pos,
        action: 'expand',
        selectionMarkdown: 'Draft a concise structured outline for this section.',
        surroundingContext: surrounding,
      });
    },
  },
  {
    id: 'h1',
    title: 'Heading 1',
    hint: '#',
    icon: <Heading1 size={14} strokeWidth={1.5} />,
    run: ({ editor, range }) => editor.chain().focus().deleteRange(range).setNode('heading', { level: 1 }).run(),
  },
  {
    id: 'h2',
    title: 'Heading 2',
    hint: '##',
    icon: <Heading2 size={14} strokeWidth={1.5} />,
    run: ({ editor, range }) => editor.chain().focus().deleteRange(range).setNode('heading', { level: 2 }).run(),
  },
  {
    id: 'h3',
    title: 'Heading 3',
    hint: '###',
    icon: <Heading3 size={14} strokeWidth={1.5} />,
    run: ({ editor, range }) => editor.chain().focus().deleteRange(range).setNode('heading', { level: 3 }).run(),
  },
  {
    id: 'task',
    title: 'Task List',
    hint: '[ ]',
    icon: <ListTodo size={14} strokeWidth={1.5} />,
    run: ({ editor, range }) => editor.chain().focus().deleteRange(range).toggleTaskList().run(),
  },
  {
    id: 'bullet',
    title: 'Bullet List',
    hint: '-',
    icon: <List size={14} strokeWidth={1.5} />,
    run: ({ editor, range }) => editor.chain().focus().deleteRange(range).toggleBulletList().run(),
  },
  {
    id: 'callout',
    title: 'Callout Note',
    hint: '>',
    icon: <Quote size={14} strokeWidth={1.5} />,
    run: ({ editor, range }) =>
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent({
          type: 'callout',
          attrs: { calloutType: 'note', title: 'Note' },
          content: [{ type: 'paragraph' }],
        })
        .run(),
  },
  {
    id: 'code',
    title: 'Code Block',
    hint: '```',
    icon: <Code2 size={14} strokeWidth={1.5} />,
    run: ({ editor, range }) => editor.chain().focus().deleteRange(range).toggleCodeBlock().run(),
  },
  {
    id: 'table',
    title: 'Table',
    hint: '3x3',
    icon: <Table2 size={14} strokeWidth={1.5} />,
    run: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
  },
  {
    id: 'embed_database',
    title: 'Embed Database',
    hint: '![[]]',
    icon: <Database size={14} strokeWidth={1.5} />,
    run: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).run();
      void getApi()
        .db.list()
        .then((res) => {
          const target = res.ok && res.data.length > 0 ? res.data[0].relPath : '';
          if (target) {
            editor
              .chain()
              .focus()
              .insertContent({ type: 'databaseEmbed', attrs: { relPath: target } })
              .run();
          }
        });
    },
  },
];

interface SlashMenuHandle {
  onKeyDown: (event: KeyboardEvent) => boolean;
}

const SlashMenuList = forwardRef<
  SlashMenuHandle,
  { items: SlashItem[]; command: (item: SlashItem) => void }
>(function SlashMenuList({ items, command }, ref) {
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

  return (
    <div className="glass-popover rounded-md shadow-ambient p-1.5 w-60 space-y-0.5 animate-popover">
      <div className="px-2 py-1 font-mono text-mono-sm text-on-surface-variant">/ Slash Commands</div>
      {items.length === 0 ? (
        <div className="px-2 py-1.5 font-label text-label-sm text-on-surface-variant">No matching commands</div>
      ) : (
        items.map((item, idx) => (
          <button
            key={item.id}
            type="button"
            onMouseEnter={() => setSelected(idx)}
            onClick={() => command(item)}
            className={cn(
              'w-full flex items-center justify-between px-2 py-1.5 rounded-sm font-label text-label-sm state-transition',
              idx === safeIdx
                ? 'bg-sky-tint text-on-sky-tint'
                : 'text-on-surface hover:bg-surface-container',
            )}
          >
            <span className="flex items-center gap-2">
              {item.icon}
              <span>{item.title}</span>
            </span>
            <span className="font-mono text-mono-sm text-on-surface-variant">{item.hint}</span>
          </button>
        ))
      )}
    </div>
  );
});

export const SlashCommandExtension = Extension.create({
  name: 'folioSlashCommand',
  addProseMirrorPlugins() {
    const editorRef = this.editor;
    return [
      Suggestion<SlashItem>({
        pluginKey: new PluginKey('folioSlashCommand'),
        editor: this.editor,
        char: '/',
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
        items: ({ query }) =>
          SLASH_ITEMS.filter(
            (i) =>
              i.title.toLowerCase().includes(query.toLowerCase()) ||
              i.hint.toLowerCase().includes(query.toLowerCase()),
          ),
        command: ({ editor, range, props }) => {
          props.run({ editor, range });
        },
        render: () => {
          let component: ReactRenderer<SlashMenuHandle> | null = null;
          let popup: HTMLDivElement | null = null;

          const position = (rect: DOMRect | null | undefined) => {
            if (!popup || !rect) return;
            popup.style.left = `${Math.min(window.innerWidth - 260, rect.left)}px`;
            popup.style.top = `${Math.min(window.innerHeight - 340, rect.bottom + 6)}px`;
          };

          return {
            onStart(props) {
              popup = document.createElement('div');
              popup.setAttribute('data-folio-escape-layer', 'popup');
              popup.style.position = 'fixed';
              popup.style.zIndex = '60';
              document.body.appendChild(popup);
              component = new ReactRenderer(SlashMenuList, {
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
    ];
  },
});
