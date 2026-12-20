import { useEffect, useRef, useState } from 'react';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { Node, mergeAttributes } from '@tiptap/core';
import { useFolioStore } from '@renderer/store';
import { getApi } from '@renderer/lib/api';
import { isMac } from '@renderer/lib/platform';
import type { NoteSummary } from '@shared/types/index';
import { cn } from '@renderer/lib/cn';

function WikiLinkNodeView({ node }: NodeViewProps) {
  const rawTarget = String(node.attrs.rawTarget ?? '');
  const alias = node.attrs.alias ? String(node.attrs.alias) : null;
  const openNoteTab = useFolioStore((s) => s.openNoteTab);
  const openViewTab = useFolioStore((s) => s.openViewTab);
  const activeTab = useFolioStore((s) => s.tabs.find((t) => t.id === s.activeTabId));
  const tree = useFolioStore((s) => s.tree);
  const vaultVersion = useFolioStore((s) => s.vaultVersion);
  const createAndOpenNote = useFolioStore((s) => s.createAndOpenNote);

  const [resolvedExists, setResolvedExists] = useState<boolean | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{ exists: boolean; summary: NoteSummary | null } | null>(null);
  const [showCard, setShowCard] = useState(false);
  const timerRef = useRef<number | null>(null);

  const fromPath = activeTab?.targetPath ?? '';
  const stemLabel = rawTarget.split('#')[0].split('/').pop() || rawTarget;
  const display = alias ?? stemLabel;

  useEffect(() => {
    let active = true;
    void getApi()
      .index.resolveWikiLink({ fromRelPath: fromPath, rawTarget })
      .then((res) => {
        if (!active || !res.ok) return;
        setResolvedExists(res.data.exists);
        setHoverInfo({ exists: res.data.exists, summary: res.data.summary });
      });
    return () => {
      active = false;
    };
  }, [fromPath, rawTarget, tree, vaultVersion]);

  const handleEnter = () => {
    timerRef.current = window.setTimeout(async () => {
      const res = await getApi().index.resolveWikiLink({ fromRelPath: fromPath, rawTarget });
      if (res.ok) {
        setResolvedExists(res.data.exists);
        setHoverInfo({ exists: res.data.exists, summary: res.data.summary });
        setShowCard(true);
      }
    }, 260);
  };

  const handleLeave = () => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setShowCard(false);
  };

  const handleClick = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const res = await getApi().index.resolveWikiLink({ fromRelPath: fromPath, rawTarget });
    if (res.ok && res.data.exists && res.data.resolvedRelPath) {
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (mod && e.altKey && fromPath) {
        void openViewTab('split', {
          targetPath: fromPath,
          secondaryPath: res.data.resolvedRelPath,
          title: 'Split Focus Mode',
        });
      } else {
        void openNoteTab(res.data.resolvedRelPath, {
          inNewTab: mod,
          focusBlockId: res.data.targetBlockId,
        });
      }
    } else {
      const folder = fromPath.includes('/') ? fromPath.slice(0, fromPath.lastIndexOf('/')) : '';
      void createAndOpenNote(folder, stemLabel);
    }
  };

  const isUnresolved = resolvedExists === false;

  return (
    <NodeViewWrapper as="span" className="relative inline-block align-baseline">
      <span
        role="link"
        tabIndex={0}
        onClick={(e) => void handleClick(e)}
        onMouseEnter={handleEnter}
        onMouseLeave={handleLeave}
        className={cn(
          'inline-flex items-center px-1.5 py-0.5 rounded-sm font-mono text-mono-sm state-transition cursor-pointer select-none leading-snug',
          isUnresolved
            ? 'bg-surface-container text-on-surface-variant border border-dashed hairline-strong'
            : 'bg-sky-tint text-on-sky-tint hover:bg-primary-container hover:text-on-primary-container hover:underline',
        )}
      >
        [[{display}]]
      </span>
      {showCard && hoverInfo && (
        <span className="popover-animate animate-popover flex flex-col gap-1.5 absolute left-0 top-full mt-1 w-64 p-3 rounded-md glass-popover shadow-ambient z-40 pointer-events-none text-left">
          <span className="font-label text-label-sm text-primary">
            {hoverInfo.exists ? 'Linked Note Preview' : 'Unresolved Link'}
          </span>
          <span className="font-title text-title-md text-on-surface leading-snug">
            {hoverInfo.summary?.title ?? stemLabel}
          </span>
          <span className="font-body text-body-md text-on-surface-variant line-clamp-3">
            {hoverInfo.exists
              ? hoverInfo.summary?.excerpt || 'Empty note.'
              : 'Click to create this note in the active folder.'}
          </span>
        </span>
      )}
    </NodeViewWrapper>
  );
}

export const WikiLinkExtension = Node.create({
  name: 'wikiLink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      rawTarget: { default: '' },
      alias: { default: null },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-wiki-link]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'span',
      mergeAttributes({ 'data-wiki-link': HTMLAttributes.rawTarget }),
      `[[${HTMLAttributes.alias ?? HTMLAttributes.rawTarget}]]`,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(WikiLinkNodeView);
  },
});
