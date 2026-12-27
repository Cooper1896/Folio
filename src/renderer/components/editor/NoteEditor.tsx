import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, type Editor, type NodeViewProps } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TaskList } from '@tiptap/extension-list';
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table';
import Highlight from '@tiptap/extension-highlight';
import Image from '@tiptap/extension-image';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { common, createLowlight } from 'lowlight';
import { Placeholder } from '@tiptap/extensions';
import DragHandle from '@tiptap/extension-drag-handle-react';
import { autoUpdate, flip, offset, shift, useFloating } from '@floating-ui/react';
import { AlertTriangle, Bold, ChevronRight, GripVertical, Italic, Link2, Sparkle } from 'lucide-react';
import { parseMarkdownAst } from '@shared/markdown/parse';
import { mdastToPm, type PmNode } from '@shared/markdown/mdastToPm';
import { pmToMdast } from '@shared/markdown/pmToMdast';
import { stringifyMarkdownAst } from '@shared/markdown/serialize';
import { extractSentenceAtOffset } from '@shared/text/sentences';
import { countWords } from '@shared/text/cjk';
import { AUTOSAVE_DEBOUNCE_MS } from '@shared/constants';
import type { InlineEditAction } from '@shared/types/ai';
import { useFolioStore } from '@renderer/store';
import { getApi } from '@renderer/lib/api';
import { formatRelativeTime } from '@renderer/lib/format';
import { cn } from '@renderer/lib/cn';
import { PropertiesPanel } from './PropertiesPanel';
import { WikiLinkExtension } from './extensions/WikiLink';
import { CalloutExtension, HtmlBlockExtension, HtmlInlineExtension } from './extensions/Callout';
import { DatabaseEmbedExtension, NoteEmbedExtension } from './extensions/Embeds';
import { FolioTaskItem } from './extensions/FolioTaskItem';
import {
  BLOCK_INDEX_REBUILD_META,
  BlockIndexExtension,
  INLINE_DIFF_META,
  ImeGuardExtension,
  InlineDiffExtension,
  MarkdownClipboardExtension,
  SPOTLIGHT_META,
  SpotlightExtension,
  TagDecorationExtension,
  blockIndexKey,
  spotlightKey,
} from './extensions/Plugins';
import { SlashCommandExtension } from './extensions/SlashCommand';
import { WikiLinkSuggestExtension } from './extensions/WikiLinkSuggest';

const lowlight = createLowlight(common);

function parseBodyToEditorDoc(
  bodyMarkdown: string,
  title: string,
): { pmDoc: PmNode; strippedLeadingH1: string | null } {
  const parsed = mdastToPm(parseMarkdownAst(bodyMarkdown));
  const first = parsed.content?.[0];
  if (
    first &&
    first.type === 'heading' &&
    Number(first.attrs?.level) === 1 &&
    (first.content ?? []).map((n) => n.text ?? '').join('').trim().toLowerCase() === title.trim().toLowerCase()
  ) {
    const strippedLeadingH1 = (first.content ?? []).map((n) => n.text ?? '').join('').trim();
    const rest = (parsed.content ?? []).slice(1);
    return {
      pmDoc: { type: 'doc', content: rest.length > 0 ? rest : [{ type: 'paragraph' }] },
      strippedLeadingH1,
    };
  }
  return { pmDoc: parsed, strippedLeadingH1: null };
}

function markdownToInsertContent(md: string): PmNode | PmNode[] {
  const parsed = mdastToPm(parseMarkdownAst(md));
  const blocks = parsed.content ?? [];
  if (blocks.length === 1 && blocks[0].type === 'paragraph') {
    return blocks[0].content ?? [];
  }
  return blocks;
}

function resolveVaultAssetUrl(rawSrc: string, noteRelPath: string): string {
  if (/^(https?:|data:|blob:|folio-asset:)/i.test(rawSrc)) return rawSrc;
  let rel = rawSrc.replace(/\\/g, '/').trim();
  if (rel.startsWith('./')) {
    const folder = noteRelPath.includes('/') ? noteRelPath.slice(0, noteRelPath.lastIndexOf('/')) : '';
    rel = folder ? `${folder}/${rel.slice(2)}` : rel.slice(2);
  }
  rel = rel.replace(/^\/+/, '');
  const encoded = rel
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `folio-asset://vault/${encoded}`;
}

function ImageAssetNodeView({ node }: NodeViewProps) {
  const rawSrc = String(node.attrs.src ?? '');
  const alt = node.attrs.alt ? String(node.attrs.alt) : '';
  const title = node.attrs.title ? String(node.attrs.title) : undefined;
  const activeTab = useFolioStore((s) => s.tabs.find((t) => t.id === s.activeTabId));
  const resolvedSrc = resolveVaultAssetUrl(rawSrc, activeTab?.targetPath ?? '');

  return (
    <NodeViewWrapper className="my-4" contentEditable={false}>
      <figure className="rounded-md overflow-hidden border hairline bg-surface-container-low p-2 flex flex-col items-center gap-1.5">
        <img
          src={resolvedSrc}
          alt={alt}
          title={title}
          className="max-w-full max-h-[480px] object-contain rounded-sm"
        />
        {alt && <figcaption className="font-mono text-mono-sm text-on-surface-variant">{alt}</figcaption>}
      </figure>
    </NodeViewWrapper>
  );
}

const FolioImageExtension = Image.extend({
  addNodeView() {
    return ReactNodeViewRenderer(ImageAssetNodeView);
  },
});

function unionCoordsRect(editor: Editor, from: number, to: number): DOMRect {
  const safeFrom = Math.max(0, Math.min(from, editor.state.doc.content.size));
  const safeTo = Math.max(safeFrom, Math.min(to, editor.state.doc.content.size));
  const a = editor.view.coordsAtPos(safeFrom);
  const b = editor.view.coordsAtPos(safeTo);
  const left = Math.min(a.left, b.left);
  const right = Math.max(a.right, b.right, left + 24);
  const top = Math.min(a.top, b.top);
  const bottom = Math.max(a.bottom, b.bottom);
  return new DOMRect(left, top, right - left, bottom - top);
}

function SpotlightFloatingToolbar({
  editor,
  pmFrom,
  pmTo,
  suggestedReplacement,
  rationale,
  onPreviewDiff,
  onApply,
  onSaveNote,
  onDismiss,
}: {
  editor: Editor;
  pmFrom: number;
  pmTo: number;
  suggestedReplacement?: string;
  rationale?: string;
  onPreviewDiff: (enabled: boolean) => void;
  onApply: () => void;
  onSaveNote: (text: string) => void;
  onDismiss: () => void;
}) {
  const [addingNote, setAddingNote] = useState(false);
  const [inlineNoteText, setInlineNoteText] = useState('');
  const [floatingEl, setFloatingEl] = useState<HTMLDivElement | null>(null);

  const { refs, floatingStyles } = useFloating({
    open: true,
    placement: 'top-start',
    middleware: [offset(10), flip(), shift({ padding: 12 })],
    whileElementsMounted: (reference, floating, update) =>
      autoUpdate(reference, floating, update, { ancestorScroll: true, elementResize: true }),
  });

  useEffect(() => {
    refs.setFloating(floatingEl);
  }, [refs, floatingEl]);

  useEffect(() => {
    refs.setReference({
      getBoundingClientRect: () => {
        try {
          return unionCoordsRect(editor, pmFrom, pmTo);
        } catch {
          return new DOMRect(0, 0, 0, 0);
        }
      },
    });
  }, [refs, editor, pmFrom, pmTo]);

  useEffect(() => {
    if (!addingNote) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setAddingNote(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [addingNote]);

  return createPortal(
    <div
      ref={setFloatingEl}
      style={floatingStyles}
      className="z-40 flex flex-col items-start gap-2"
      data-folio-escape-layer={addingNote ? 'popup' : undefined}
    >
      <div className="animate-popover inline-flex items-center gap-1 px-2 py-1 rounded-full glass-popover shadow-ambient">
        {suggestedReplacement && (
          <button
            type="button"
            onMouseEnter={() => onPreviewDiff(true)}
            onMouseLeave={() => onPreviewDiff(false)}
            onFocus={() => onPreviewDiff(true)}
            onBlur={() => onPreviewDiff(false)}
            onClick={onApply}
            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-primary text-on-primary font-label text-label-sm state-transition hover:bg-on-sky-tint"
          >
            <Sparkle size={12} strokeWidth={1.5} />
            <span>Apply Suggestion</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setInlineNoteText(rationale ?? '');
            setAddingNote(true);
          }}
          className="px-2.5 py-0.5 rounded-full text-on-surface-variant hover:bg-surface-container font-label text-label-sm state-transition"
        >
          Add Inline Note
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="px-2.5 py-0.5 rounded-full text-on-surface-variant hover:bg-surface-container font-label text-label-sm state-transition"
        >
          Dismiss
        </button>
      </div>

      {addingNote && (
        <div className="w-80 glass-popover rounded-md shadow-ambient p-gutter-sm flex flex-col gap-2 animate-popover">
          <textarea
            autoFocus
            rows={2}
            value={inlineNoteText}
            onChange={(e) => setInlineNoteText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                onSaveNote(inlineNoteText);
                setAddingNote(false);
                setInlineNoteText('');
              }
            }}
            placeholder="Write an inline margin note…"
            className="w-full rounded-sm bg-surface border hairline p-2 font-body text-body-md text-on-surface outline-none focus:border-primary"
          />
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setAddingNote(false)}
              className="px-2 py-1 rounded-sm font-label text-label-sm text-on-surface-variant hover:bg-surface-container"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onSaveNote(inlineNoteText);
                setAddingNote(false);
                setInlineNoteText('');
              }}
              className="px-2.5 py-1 rounded-sm bg-primary text-on-primary font-label text-label-sm"
            >
              Save Note
            </button>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}

function SelectionBubbleMenu({
  editor,
  from,
  to,
  onAskAi,
  onClose,
}: {
  editor: Editor;
  from: number;
  to: number;
  onAskAi: () => void;
  onClose: () => void;
}) {
  const [floatingEl, setFloatingEl] = useState<HTMLDivElement | null>(null);
  const { refs, floatingStyles } = useFloating({
    open: true,
    placement: 'top',
    middleware: [offset(8), flip(), shift({ padding: 12 })],
    whileElementsMounted: (reference, floating, update) =>
      autoUpdate(reference, floating, update, { ancestorScroll: true, elementResize: true }),
  });

  useEffect(() => {
    refs.setFloating(floatingEl);
  }, [refs, floatingEl]);

  useEffect(() => {
    refs.setReference({
      getBoundingClientRect: () => {
        try {
          return unionCoordsRect(editor, from, to);
        } catch {
          return new DOMRect(0, 0, 0, 0);
        }
      },
    });
  }, [refs, editor, from, to]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        editor.commands.setTextSelection(to);
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [editor, to, onClose]);

  const convertToWikiLink = () => {
    const text = editor.state.doc.textBetween(from, to, ' ', ' ').trim();
    if (!text) return;
    editor
      .chain()
      .focus()
      .insertContentAt({ from, to }, { type: 'wikiLink', attrs: { rawTarget: text, alias: null } })
      .run();
    onClose();
  };

  return createPortal(
    <div
      ref={setFloatingEl}
      style={floatingStyles}
      data-folio-escape-layer="popup"
      className="z-40 animate-popover inline-flex items-center gap-0.5 px-1.5 py-1 rounded-full glass-popover shadow-ambient"
      onMouseDown={(e) => e.preventDefault()}
    >
      <button
        type="button"
        onClick={onAskAi}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-tint text-on-sky-tint hover:bg-primary-container font-label text-label-sm state-transition"
      >
        <Sparkle size={12} strokeWidth={1.5} className="text-primary" />
        <span>Ask AI</span>
      </button>
      <span className="w-px h-3.5 bg-outline-variant mx-0.5" />
      <button
        type="button"
        aria-label="Bold"
        onClick={() => editor.chain().focus().toggleBold().run()}
        className={cn(
          'w-6 h-6 rounded-full flex items-center justify-center state-transition',
          editor.isActive('bold')
            ? 'bg-sky-tint text-primary'
            : 'text-on-surface-variant hover:bg-surface-container',
        )}
      >
        <Bold size={13} strokeWidth={1.75} />
      </button>
      <button
        type="button"
        aria-label="Italic"
        onClick={() => editor.chain().focus().toggleItalic().run()}
        className={cn(
          'w-6 h-6 rounded-full flex items-center justify-center state-transition',
          editor.isActive('italic')
            ? 'bg-sky-tint text-primary'
            : 'text-on-surface-variant hover:bg-surface-container',
        )}
      >
        <Italic size={13} strokeWidth={1.75} />
      </button>
      <button
        type="button"
        aria-label="Convert to Wiki-Link"
        onClick={convertToWikiLink}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-on-surface-variant hover:bg-surface-container hover:text-on-surface font-mono text-[11px] state-transition"
      >
        <Link2 size={12} strokeWidth={1.5} />
        <span>[[Link]]</span>
      </button>
    </div>,
    document.body,
  );
}

export function NoteEditor({
  relPath,
  variant = 'workspace',
  readOnly = false,
  isActive = true,
  hidden = false,
  scrollContainerRef,
  onContainerScroll,
}: {
  relPath: string;
  variant?: 'workspace' | 'spotlight' | 'split';
  readOnly?: boolean;
  isActive?: boolean;
  hidden?: boolean;
  scrollContainerRef?: React.RefObject<HTMLElement | null>;
  onContainerScroll?: (el: HTMLElement) => void;
}) {
  const docState = useFolioStore((s) => s.docsByPath[relPath]);
  const focusBlockToken = useFolioStore((s) => s.focusBlockToken);
  const markDirty = useFolioStore((s) => s.markDirty);
  const setDocScrollTop = useFolioStore((s) => s.setDocScrollTop);
  const flushSave = useFolioStore((s) => s.flushSave);
  const patchProperty = useFolioStore((s) => s.patchProperty);
  const resolveNoteConflict = useFolioStore((s) => s.resolveNoteConflict);
  const spotlight = useFolioStore((s) => s.spotlight);
  const dismissSpotlight = useFolioStore((s) => s.dismissSpotlight);
  const setSpotlightPreviewDiff = useFolioStore((s) => s.setSpotlightPreviewDiff);
  const setSpotlightResolution = useFolioStore((s) => s.setSpotlightResolution);
  const pendingSpotlightApply = useFolioStore((s) => s.pendingSpotlightApply);
  const clearPendingSpotlightApply = useFolioStore((s) => s.clearPendingSpotlightApply);
  const inlineEdit = useFolioStore((s) => s.inlineEdit);
  const startInlineEdit = useFolioStore((s) => s.startInlineEdit);
  const clearInlineEdit = useFolioStore((s) => s.clearInlineEdit);
  const inlineStream = useFolioStore((s) =>
    s.inlineEdit.streamId ? s.streamsById[s.inlineEdit.streamId] : undefined,
  );
  const aiConfigured = useFolioStore((s) => s.aiStatus.chatConfigured);
  const openSettings = useFolioStore((s) => s.openSettings);
  const pendingInlineAiTrigger = useFolioStore((s) => s.pendingInlineAiTrigger);
  const consumedInlineAiTrigger = useFolioStore((s) => s.consumedInlineAiTrigger);
  const consumeInlineAiTrigger = useFolioStore((s) => s.consumeInlineAiTrigger);
  const activateSpotlightFromCaret = useFolioStore((s) => s.activateSpotlightFromCaret);

  const containerRef = useRef<HTMLElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const lastLoadedHashRef = useRef<string>('');
  const lastSyncedBodyRef = useRef<string>('');
  const leadingH1Ref = useRef<string | null>(null);
  const scrollTopRef = useRef<number>(0);
  const wasActiveRef = useRef<boolean>(isActive);

  const [mountedWithHash] = useState<string>(() => docState?.doc.contentHash ?? '');
  const [titleDraft, setTitleDraft] = useState(docState?.doc.title ?? '');
  const [showInlineBar, setShowInlineBar] = useState(false);
  const [selectionRange, setSelectionRange] = useState<{ from: number; to: number } | null>(null);
  const [spotlightRange, setSpotlightRange] = useState<{ pmFrom: number; pmTo: number } | null>(null);

  const initialParsed = useMemo(() => {
    if (!docState) {
      return {
        pmDoc: { type: 'doc', content: [{ type: 'paragraph' }] } as PmNode,
        strippedLeadingH1: null,
      };
    }
    return parseBodyToEditorDoc(docState.doc.bodyMarkdown, docState.doc.title);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [relPath]);

  const setMainRef = useCallback(
    (el: HTMLElement | null) => {
      containerRef.current = el;
      if (scrollContainerRef) {
        scrollContainerRef.current = el;
      }
    },
    [scrollContainerRef],
  );

  const insertImageFile = useCallback(
    async (editorInstance: Editor, file: File, pos?: number) => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const res = await getApi().vault.saveAsset({
        filename: file.name || 'image.png',
        bytes,
        forNoteRelPath: relPath,
      });
      if (!res.ok) return;
      const node = {
        type: 'image',
        attrs: { src: res.data.assetRelPath, alt: file.name || '' },
      };
      if (typeof pos === 'number') {
        editorInstance.chain().focus().insertContentAt(pos, node).run();
      } else {
        editorInstance.chain().focus().insertContent(node).run();
      }
    },
    [relPath],
  );

  // §6.3.4: the autosave timer must be paused during an IME composition and restarted
  // on compositionend, so a half-committed candidate is never written to disk.
  const buildMarkdown = (ed: Editor): string => {
    const rawMd = stringifyMarkdownAst(pmToMdast(ed.getJSON() as PmNode));
    return leadingH1Ref.current ? `# ${leadingH1Ref.current}\n\n${rawMd}` : rawMd;
  };

  const editor = useEditor({
    editable: !readOnly,
    extensions: [
      StarterKit.configure({
        codeBlock: false,
      }),
      CodeBlockLowlight.configure({ lowlight }),
      TaskList,
      FolioTaskItem.configure({ nested: true }),
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
      Highlight.configure({ multicolor: false }),
      FolioImageExtension.configure({ inline: false }),
      Placeholder.configure({ placeholder: "Type '/' for commands, '[[' to link notes…" }),
      WikiLinkExtension,
      WikiLinkSuggestExtension,
      CalloutExtension,
      HtmlBlockExtension,
      HtmlInlineExtension,
      DatabaseEmbedExtension,
      NoteEmbedExtension,
      SlashCommandExtension,
      BlockIndexExtension,
      SpotlightExtension,
      InlineDiffExtension,
      TagDecorationExtension,
      ImeGuardExtension,
      MarkdownClipboardExtension,
    ],
    content: initialParsed.pmDoc,
    editorProps: {
      attributes: {
        class: 'folio-prose',
      },
      handleClick(_view, _pos, event) {
        const target = event.target as HTMLElement | null;
        const tagEl = target?.closest('.pm-tag-chip') as HTMLElement | null;
        if (tagEl) {
          const tag = tagEl.getAttribute('data-tag');
          if (tag) {
            event.preventDefault();
            useFolioStore.getState().setActiveTagFilter(tag);
            return true;
          }
        }
        return false;
      },
      handlePaste(_view, event) {
        if (readOnly) return false;
        const files = Array.from(event.clipboardData?.files ?? []);
        const imageFile = files.find((f) => f.type.startsWith('image/'));
        if (!imageFile) return false;
        event.preventDefault();
        const curEditor = editorRef.current;
        if (curEditor) void insertImageFile(curEditor, imageFile);
        return true;
      },
      handleDrop(view, event) {
        if (readOnly) return false;
        const files = Array.from(event.dataTransfer?.files ?? []);
        const imageFile = files.find((f) => f.type.startsWith('image/'));
        if (!imageFile) return false;
        event.preventDefault();
        const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
        const curEditor = editorRef.current;
        if (curEditor) void insertImageFile(curEditor, imageFile, coords?.pos);
        return true;
      },
    },
    onUpdate: ({ editor: ed, transaction }) => {
      if (readOnly || !transaction.docChanged) return;
      const composing = (ed.storage as unknown as { folioImeGuard?: { composing: boolean } }).folioImeGuard?.composing;
      if (composing) {
        // Pause the pending autosave while the IME candidate is still open.
        if (saveTimerRef.current) {
          window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        return;
      }
      const md = buildMarkdown(ed);
      lastSyncedBodyRef.current = md;
      const initialBody = useFolioStore.getState().docsByPath[relPath]?.doc.bodyMarkdown ?? '';
      if (md.trim() === initialBody.trim()) return;
      markDirty(relPath, md, countWords(md));
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void flushSave(relPath);
      }, AUTOSAVE_DEBOUNCE_MS);
    },
  });

  const editorRef = useRef<Editor | null>(editor);
  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  // Track selection for floating BubbleMenu
  useEffect(() => {
    if (!editor || readOnly) return;
    const syncSelection = () => {
      if (!isActive) {
        setSelectionRange(null);
        return;
      }
      const { from, to, empty } = editor.state.selection;
      if (empty || to <= from || editor.isActive('codeBlock')) {
        setSelectionRange(null);
      } else {
        setSelectionRange({ from, to });
      }
    };
    const clearSel = () => setSelectionRange(null);
    editor.on('selectionUpdate', syncSelection);
    editor.on('blur', clearSel);
    return () => {
      editor.off('selectionUpdate', syncSelection);
      editor.off('blur', clearSel);
    };
  }, [editor, readOnly, isActive]);

  // Flush pending autosave on unmount (§3.6.4 / R-03)
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        void useFolioStore.getState().flushSave(relPath);
      }
    };
  }, [relPath]);

  // Hydrate initial document on async load AND re-sync on external edit / merge / conflict resolution (R-01)
  useEffect(() => {
    if (!editor || !docState) return;
    setTitleDraft(docState.doc.title);

    const isInitialUnloaded = lastLoadedHashRef.current === '';
    const hashChanged = lastLoadedHashRef.current !== docState.doc.contentHash;

    if (isInitialUnloaded) {
      if (mountedWithHash === docState.doc.contentHash) {
        leadingH1Ref.current = initialParsed.strippedLeadingH1;
        editor.view.dispatch(
          editor.state.tr
            .setMeta('addToHistory', false)
            .setMeta(BLOCK_INDEX_REBUILD_META, initialParsed.strippedLeadingH1),
        );
        lastSyncedBodyRef.current = docState.doc.bodyMarkdown;
        lastLoadedHashRef.current = docState.doc.contentHash;
        return;
      }
      const { pmDoc, strippedLeadingH1 } = parseBodyToEditorDoc(docState.doc.bodyMarkdown, docState.doc.title);
      leadingH1Ref.current = strippedLeadingH1;
      editor
        .chain()
        .setMeta('addToHistory', false)
        .setMeta(BLOCK_INDEX_REBUILD_META, strippedLeadingH1)
        .setContent(pmDoc, { emitUpdate: false })
        .run();
      lastSyncedBodyRef.current = docState.doc.bodyMarkdown;
      lastLoadedHashRef.current = docState.doc.contentHash;
      return;
    }

    if (hashChanged && (!docState.isDirty || docState.saveState === 'merged')) {
      if (docState.saveState !== 'merged' && docState.doc.bodyMarkdown === lastSyncedBodyRef.current) {
        lastLoadedHashRef.current = docState.doc.contentHash;
        return;
      }
      const { pmDoc, strippedLeadingH1 } = parseBodyToEditorDoc(docState.doc.bodyMarkdown, docState.doc.title);
      leadingH1Ref.current = strippedLeadingH1;
      editor
        .chain()
        .setMeta('addToHistory', false)
        .setMeta(BLOCK_INDEX_REBUILD_META, strippedLeadingH1)
        .setContent(pmDoc, { emitUpdate: false })
        .run();
      lastSyncedBodyRef.current = docState.doc.bodyMarkdown;
      lastLoadedHashRef.current = docState.doc.contentHash;
    }
  }, [editor, docState, mountedWithHash, initialParsed]);

  // Save scrollTop when deactivating; restore scrollTop when activating (R-03)
  useEffect(() => {
    if (wasActiveRef.current && !isActive) {
      setDocScrollTop(relPath, scrollTopRef.current);
      setShowInlineBar(false);
      setSelectionRange(null);
    } else if (!wasActiveRef.current && isActive && !hidden && docState) {
      const targetScroll = docState.scrollTop;
      requestAnimationFrame(() => {
        if (containerRef.current && targetScroll > 0) {
          containerRef.current.scrollTop = targetScroll;
        }
      });
    }
    wasActiveRef.current = isActive;
  }, [isActive, hidden, relPath, docState, setDocScrollTop]);

  // Scroll to focusBlockId when requested via Outline click or WikiLink navigation
  useEffect(() => {
    if (!editor || !isActive || hidden || !docState?.focusBlockId) return;
    const targetBlockId = docState.focusBlockId;
    const blocks = blockIndexKey.getState(editor.state) ?? [];
    const hit = blocks.find((b) => b.blockId === targetBlockId);
    requestAnimationFrame(() => {
      if (hit) {
        try {
          const coords = editor.view.coordsAtPos(hit.blockFrom + 1);
          const container = containerRef.current;
          if (container) {
            const cRect = container.getBoundingClientRect();
            const relY = coords.top - cRect.top;
            container.scrollTo({
              top: container.scrollTop + relY - cRect.height * 0.25,
              behavior: 'smooth',
            });
          }
          editor.commands.setTextSelection(hit.blockFrom + 1);
        } catch {
          // ignore
        }
      } else if (containerRef.current) {
        containerRef.current.scrollTo({ top: 0, behavior: 'smooth' });
      }
      useFolioStore.setState((s) => {
        if (s.docsByPath[relPath]) s.docsByPath[relPath].focusBlockId = undefined;
      });
    });
  }, [editor, isActive, hidden, docState?.focusBlockId, focusBlockToken, relPath]);

  // Apply non-destructive Spotlight DecorationSet when anchor changes for this note (gated on isActive)
  useEffect(() => {
    if (!editor || !isActive) return;
    const isTargetNote = spotlight.noteRelPath === relPath && spotlight.anchor !== null;
    if (!isTargetNote) {
      const prev = spotlightKey.getState(editor.state);
      if (prev?.anchorId) {
        editor.view.dispatch(editor.state.tr.setMeta(SPOTLIGHT_META, null));
      }
      setSpotlightRange(null);
      return;
    }

    const tr = editor.state.tr.setMeta(SPOTLIGHT_META, {
      anchorId: spotlight.anchorId ?? 'active',
      spotlight: spotlight.anchor!,
      paragraphLabel: 'Active Focus',
    });
    editor.view.dispatch(tr);

    const st = spotlightKey.getState(editor.state);
    if (!st || st.status === 'stale') {
      setSpotlightResolution('stale');
      setSpotlightRange(null);
      return;
    }
    setSpotlightResolution(st.status);
    setSpotlightRange({ pmFrom: st.pmFrom, pmTo: st.pmTo });

    requestAnimationFrame(() => {
      try {
        const coords = editor.view.coordsAtPos(st.pmFrom);
        const container = containerRef.current;
        if (container) {
          const cRect = container.getBoundingClientRect();
          const relY = coords.top - cRect.top;
          if (relY < cRect.height * 0.25 || relY > cRect.height * 0.7) {
            container.scrollTo({
              top: container.scrollTop + relY - cRect.height * 0.35,
              behavior: 'smooth',
            });
          }
        }
      } catch {
        // ignore out of range
      }
    });
  }, [editor, isActive, relPath, spotlight.anchor, spotlight.anchorId, spotlight.noteRelPath, setSpotlightResolution]);

  // Apply non-destructive Inline Diff preview on hover or streaming inline edit (gated on isActive)
  useEffect(() => {
    if (!editor || !isActive) return;
    const st = spotlightKey.getState(editor.state);
    if (
      spotlight.noteRelPath === relPath &&
      spotlight.previewDiff &&
      spotlight.anchor?.suggestedReplacement &&
      st &&
      st.pmTo > st.pmFrom
    ) {
      editor.view.dispatch(
        editor.state.tr.setMeta(INLINE_DIFF_META, {
          from: st.pmFrom,
          to: st.pmTo,
          replacement: spotlight.anchor.suggestedReplacement,
        }),
      );
      return;
    }
    if (inlineEdit.active && inlineEdit.noteRelPath === relPath && inlineStream?.text) {
      editor.view.dispatch(
        editor.state.tr.setMeta(INLINE_DIFF_META, {
          from: inlineEdit.pmFrom,
          to: inlineEdit.pmTo,
          replacement: inlineStream.text,
        }),
      );
      return;
    }
    editor.view.dispatch(editor.state.tr.setMeta(INLINE_DIFF_META, null));
  }, [editor, isActive, relPath, spotlight.previewDiff, spotlight.anchor, spotlight.noteRelPath, inlineEdit, inlineStream?.text]);

  // Handle Apply to Sentence triggered from SpotlightView right panel
  useEffect(() => {
    if (!editor || !isActive || !pendingSpotlightApply || pendingSpotlightApply.noteRelPath !== relPath) return;
    const st = spotlightKey.getState(editor.state);
    if (st && st.pmTo > st.pmFrom) {
      const content = markdownToInsertContent(pendingSpotlightApply.replacement);
      editor
        .chain()
        .focus()
        .insertContentAt({ from: st.pmFrom, to: st.pmTo }, content)
        .run();
      editor.view.dispatch(editor.state.tr.setMeta(INLINE_DIFF_META, null));
      void dismissSpotlight('applied');
    }
    clearPendingSpotlightApply();
  }, [editor, isActive, relPath, pendingSpotlightApply, clearPendingSpotlightApply, dismissSpotlight]);

  // Restart the paused autosave once the IME candidate has been committed.
  useEffect(() => {
    if (!editor) return;
    const dom = editor.view.dom;
    const onCompositionEnd = () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const ed = editorRef.current;
      if (!ed || readOnly) return;
      const md = buildMarkdown(ed);
      lastSyncedBodyRef.current = md;
      const initialBody = useFolioStore.getState().docsByPath[relPath]?.doc.bodyMarkdown ?? '';
      if (md.trim() === initialBody.trim()) return;
      markDirty(relPath, md, countWords(md));
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void flushSave(relPath);
      }, AUTOSAVE_DEBOUNCE_MS);
    };
    dom.addEventListener('compositionend', onCompositionEnd);
    return () => dom.removeEventListener('compositionend', onCompositionEnd);
  }, [editor, readOnly, relPath, flushSave, markDirty]);

  // Handle Cmd/Ctrl+J contextual trigger from global shortcut listener (gated on isActive!)
  useEffect(() => {
    // A background editor must never swallow the trigger; the first *active* editor consumes it.
    if (pendingInlineAiTrigger <= consumedInlineAiTrigger) return;
    if (!editor || !isActive || readOnly) return;
    consumeInlineAiTrigger();

    const { from, to, empty } = editor.state.selection;
    if (!empty && to > from) {
      setShowInlineBar(true);
    } else {
      const blocks = blockIndexKey.getState(editor.state) ?? [];
      const active = blocks.find((b) => from >= b.blockFrom && from <= b.blockTo);
      if (active && active.flatText.trim()) {
        const approxOffset = Math.max(0, from - active.blockFrom - 1);
        const extracted = extractSentenceAtOffset(active.flatText, approxOffset, active.blockId);
        if (extracted) {
          void activateSpotlightFromCaret(relPath, extracted, active.ordinal + 1);
        }
      }
    }
  }, [
    pendingInlineAiTrigger,
    consumedInlineAiTrigger,
    editor,
    isActive,
    relPath,
    readOnly,
    activateSpotlightFromCaret,
    consumeInlineAiTrigger,
  ]);

  if (!docState) {
    return (
      <div
        hidden={hidden}
        className={cn(
          'flex-1 bg-surface flex items-center justify-center font-mono text-mono-sm text-on-surface-variant',
          hidden && 'hidden',
        )}
      >
        Loading note…
      </div>
    );
  }

  const folderBreadcrumb = docState.doc.relPath.includes('/')
    ? docState.doc.relPath.slice(0, docState.doc.relPath.lastIndexOf('/'))
    : 'Root';

  const triggerInlineAction = (action: InlineEditAction) => {
    if (!editor) return;
    if (!aiConfigured) {
      openSettings('ai-engine');
      return;
    }
    const { from, to } = editor.state.selection;
    if (to <= from) return;
    const selectionMarkdown = editor.state.doc.textBetween(from, to, '\n', ' ');
    const surrounding = editor.state.doc.textBetween(
      Math.max(0, from - 300),
      Math.min(editor.state.doc.content.size, to + 300),
      '\n',
      ' ',
    );
    void startInlineEdit({
      relPath,
      pmFrom: from,
      pmTo: to,
      action,
      selectionMarkdown,
      surroundingContext: surrounding,
    });
    setShowInlineBar(false);
  };

  const applySpotlightSuggestion = () => {
    if (!editor || !spotlight.anchor?.suggestedReplacement) return;
    const st = spotlightKey.getState(editor.state);
    if (!st || st.pmTo <= st.pmFrom) return;
    const content = markdownToInsertContent(spotlight.anchor.suggestedReplacement);
    editor
      .chain()
      .focus()
      .insertContentAt({ from: st.pmFrom, to: st.pmTo }, content)
      .run();
    editor.view.dispatch(editor.state.tr.setMeta(INLINE_DIFF_META, null));
    void dismissSpotlight('applied');
  };

  const saveInlineCalloutNote = (noteText: string) => {
    if (!editor || !noteText.trim()) return;
    const st = spotlightKey.getState(editor.state);
    const insertPos = st?.blockTo ?? editor.state.selection.to;
    editor
      .chain()
      .focus()
      .insertContentAt(insertPos, {
        type: 'callout',
        attrs: { calloutType: 'note', title: 'Inline AI Note' },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: noteText.trim() }] }],
      })
      .run();
    void dismissSpotlight('noted');
  };

  const maxWidthStyle =
    variant === 'spotlight'
      ? { maxWidth: '680px' }
      : variant === 'split'
        ? { maxWidth: '540px' }
        : { maxWidth: 'var(--editor-max-width, 720px)' };

  return (
    <main
      ref={setMainRef}
      hidden={hidden}
      onScroll={(e) => {
        scrollTopRef.current = e.currentTarget.scrollTop;
        onContainerScroll?.(e.currentTarget);
      }}
      className={cn(
        'flex-1 h-full overflow-y-auto thin-scrollbar px-gutter-xl py-gutter-lg relative',
        readOnly ? 'bg-surface-container-low/60' : 'bg-surface',
        hidden && 'hidden',
      )}
    >
      <div style={maxWidthStyle} className="mx-auto flex flex-col gap-gutter-lg pb-24">
        {/* Conflict Banner */}
        {docState.saveState === 'conflict' && (
          <div className="rounded-md bg-error-container border border-error/25 p-gutter-md flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-on-error-container font-label text-label-sm">
              <AlertTriangle size={14} strokeWidth={1.5} />
              <span>File changed on disk while you had unsaved edits.</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void resolveNoteConflict(relPath, 'accept_disk')}
                className="px-2.5 py-1 rounded-sm bg-surface border hairline font-label text-label-sm text-on-surface"
              >
                Accept Disk
              </button>
              <button
                type="button"
                onClick={() => void resolveNoteConflict(relPath, 'save_both')}
                className="px-2.5 py-1 rounded-sm bg-surface border hairline font-label text-label-sm text-on-surface"
              >
                Save Copy
              </button>
              <button
                type="button"
                onClick={() => void resolveNoteConflict(relPath, 'keep_editor')}
                className="px-2.5 py-1 rounded-sm bg-primary text-on-primary font-label text-label-sm"
              >
                Keep Mine
              </button>
            </div>
          </div>
        )}

        {/* Breadcrumb */}
        <div className="flex items-center justify-between text-on-surface-variant">
          <div className="flex items-center gap-1 min-w-0">
            {readOnly ? (
              <span className="px-2 py-0.5 rounded-sm bg-surface-container font-mono text-mono-sm">
                Reference · Read-Only
              </span>
            ) : (
              <>
                <span className="font-label text-label-sm truncate">{folderBreadcrumb}</span>
                <ChevronRight size={13} strokeWidth={1.5} className="text-outline shrink-0" />
                <span className="font-label text-label-sm text-on-surface truncate">
                  {docState.doc.title}
                </span>
              </>
            )}
          </div>
          <span className="font-mono text-mono-sm text-on-surface-variant tabular shrink-0">
            {variant === 'spotlight'
              ? `${docState.liveWordCount} words`
              : formatRelativeTime(
                  typeof docState.doc.frontmatter.updated === 'string'
                    ? docState.doc.frontmatter.updated
                    : new Date(docState.doc.mtimeMs).toISOString(),
                )}
          </span>
        </div>

        {/* Title & Properties */}
        <header className="flex flex-col gap-gutter-md">
          {readOnly ? (
            <h1 className="font-display text-display-lg text-on-surface">{docState.doc.title}</h1>
          ) : (
            <input
              type="text"
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => {
                const nextTitle = titleDraft.trim();
                if (nextTitle && nextTitle !== docState.doc.title) {
                  void (async () => {
                    await patchProperty(relPath, 'title', nextTitle);
                    if (editor && leadingH1Ref.current !== null) {
                      leadingH1Ref.current = nextTitle;
                      editor.view.dispatch(
                        editor.state.tr
                          .setMeta('addToHistory', false)
                          .setMeta(BLOCK_INDEX_REBUILD_META, nextTitle),
                      );
                      const rawMd = stringifyMarkdownAst(pmToMdast(editor.getJSON() as PmNode));
                      const fullMd = `# ${nextTitle}\n\n${rawMd}`;
                      lastSyncedBodyRef.current = fullMd;
                      markDirty(relPath, fullMd, countWords(fullMd));
                      await flushSave(relPath);
                    }
                  })();
                }
              }}
              aria-label="Note title"
              className="w-full bg-transparent border-0 p-0 font-display text-display-lg text-on-surface focus:outline-none focus:ring-0"
            />
          )}
          {variant === 'workspace' && !readOnly && <PropertiesPanel doc={docState.doc} />}
        </header>

        {/* Inline AI Action Bar */}
        {showInlineBar && (
          <div className="animate-popover ai-border-card ai-shimmer-active rounded-md glass-popover shadow-ambient px-gutter-md py-gutter-sm flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkle size={14} strokeWidth={1.5} className="text-primary" />
              <span className="font-label text-label-sm text-on-surface">AI Inline Edit</span>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {(['rewrite', 'condense', 'expand', 'extract_tasks'] as const).map((act) => (
                <button
                  key={act}
                  type="button"
                  onClick={() => triggerInlineAction(act)}
                  className="px-2 py-1 rounded-sm bg-sky-tint text-on-sky-tint hover:bg-primary-container font-label text-label-sm state-transition"
                >
                  {act === 'extract_tasks' ? 'Extract Tasks' : act.charAt(0).toUpperCase() + act.slice(1)}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setShowInlineBar(false)}
                className="px-2 py-1 rounded-sm text-on-surface-variant hover:bg-surface-container font-label text-label-sm"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Inline AI Diff Acceptance Bar */}
        {inlineEdit.active && inlineEdit.noteRelPath === relPath && (
          <div className="ai-border-card rounded-md p-gutter-sm flex items-center justify-between gap-2 shadow-ambient">
            <span className="font-label text-label-sm text-primary inline-flex items-center gap-1.5">
              <Sparkle size={13} strokeWidth={1.5} />
              <span>{inlineStream?.active ? 'Generating inline edit…' : 'Inline AI Diff Preview'}</span>
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => clearInlineEdit()}
                className="px-2.5 py-1 rounded-sm bg-surface border hairline font-label text-label-sm text-on-surface-variant"
              >
                Discard
              </button>
              <button
                type="button"
                disabled={inlineStream?.active}
                onClick={() => {
                  if (editor && inlineStream?.text) {
                    const content = markdownToInsertContent(inlineStream.text);
                    editor
                      .chain()
                      .focus()
                      .insertContentAt({ from: inlineEdit.pmFrom, to: inlineEdit.pmTo }, content)
                      .run();
                  }
                  clearInlineEdit();
                }}
                className="px-2.5 py-1 rounded-sm bg-primary text-on-primary font-label text-label-sm disabled:opacity-40"
              >
                Accept
              </button>
            </div>
          </div>
        )}

        {/* ProseMirror Block Canvas with 6-Dot Drag Handle */}
        <div className="relative pl-6 -ml-6">
          {editor && !readOnly && (
            <DragHandle editor={editor}>
              <div className="folio-drag-handle" title="Drag block">
                <GripVertical size={14} strokeWidth={1.5} />
              </div>
            </DragHandle>
          )}
          <EditorContent editor={editor} />
        </div>
      </div>

      {/* Floating Selection BubbleMenu (§6.2 #20) */}
      {editor &&
        isActive &&
        !hidden &&
        !readOnly &&
        selectionRange &&
        !showInlineBar &&
        !inlineEdit.active &&
        spotlight.noteRelPath !== relPath && (
          <SelectionBubbleMenu
            editor={editor}
            from={selectionRange.from}
            to={selectionRange.to}
            onAskAi={() => setShowInlineBar(true)}
            onClose={() => setSelectionRange(null)}
          />
        )}

      {/* Floating Sentence Spotlight Micro-Toolbar via @floating-ui/react Portal (§5.5) */}
      {editor &&
        isActive &&
        !hidden &&
        spotlight.noteRelPath === relPath &&
        spotlight.anchor &&
        spotlightRange &&
        spotlightRange.pmTo > spotlightRange.pmFrom && (
          <SpotlightFloatingToolbar
            editor={editor}
            pmFrom={spotlightRange.pmFrom}
            pmTo={spotlightRange.pmTo}
            suggestedReplacement={spotlight.anchor.suggestedReplacement}
            rationale={spotlight.anchor.rationale}
            onPreviewDiff={setSpotlightPreviewDiff}
            onApply={applySpotlightSuggestion}
            onSaveNote={saveInlineCalloutNote}
            onDismiss={() => void dismissSpotlight('dismissed')}
          />
        )}
    </main>
  );
}
