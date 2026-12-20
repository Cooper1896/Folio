import { useEffect, useState } from 'react';
import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { FileText, Sparkle } from 'lucide-react';
import type { DatabasePayload } from '@shared/types/db';
import type { NoteSummary } from '@shared/types/index';
import { useFolioStore } from '@renderer/store';
import { getApi } from '@renderer/lib/api';
import { StatusPill } from '@renderer/components/primitives/Chips';

function toneForStatus(val: string): 'success' | 'warning' | 'primary' | 'danger' | 'neutral' {
  const s = val.toLowerCase();
  if (s === 'done' || s === 'reviewed' || s === 'synced') return 'success';
  if (s === 'reading' || s === 'in progress') return 'warning';
  if (s === 'review') return 'primary';
  return 'neutral';
}

function DatabaseEmbedNodeView({ node }: NodeViewProps) {
  const relPath = String(node.attrs.relPath ?? '');
  const vaultVersion = useFolioStore((s) => s.vaultVersion);
  const openViewTab = useFolioStore((s) => s.openViewTab);
  const openNoteTab = useFolioStore((s) => s.openNoteTab);
  const [payload, setPayload] = useState<DatabasePayload | null>(null);

  useEffect(() => {
    let active = true;
    void getApi()
      .db.load({ relPath })
      .then((res) => {
        if (active && res.ok) setPayload(res.data);
      });
    return () => {
      active = false;
    };
  }, [relPath, vaultVersion]);

  return (
    <NodeViewWrapper contentEditable={false} className="my-4">
      <section className="rounded-md bg-surface border hairline shadow-ambient overflow-hidden">
        <div className="px-gutter-md py-gutter-sm bg-surface-container-low border-b hairline flex items-center justify-between">
          <span className="font-label text-label-lg text-on-surface">{payload?.name ?? relPath}</span>
          <button
            type="button"
            onClick={() => void openViewTab('database', { targetPath: relPath, title: payload?.name })}
            className="font-label text-label-sm text-primary hover:underline focus-ring rounded-sm px-1"
          >
            Open full view
          </button>
        </div>
        {!payload ? (
          <div className="p-gutter-md font-mono text-mono-sm text-on-surface-variant">
            Loading embedded database…
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse m-0 border-0">
              <thead>
                <tr className="border-b hairline text-on-surface-variant">
                  {payload.columns.slice(0, 4).map((col) => (
                    <th
                      key={col.id}
                      className="px-gutter-md py-gutter-sm font-mono text-mono-sm font-medium border-0 border-b hairline bg-transparent"
                    >
                      <span className="inline-flex items-center gap-1">
                        {col.type === 'ai_autofill' && (
                          <Sparkle size={13} strokeWidth={1.5} className="text-primary" />
                        )}
                        <span>{col.name}</span>
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {payload.rows.map((row) => (
                  <tr
                    key={row.notePathKey}
                    className="border-b last:border-b-0 hairline hover:bg-surface-container-low state-transition cursor-pointer"
                    onClick={() => void openNoteTab(row.noteRelPath)}
                  >
                    {payload.columns.slice(0, 4).map((col) => {
                      const val = col.type === 'title' ? row.title : row.cells[col.id];
                      return (
                        <td
                          key={col.id}
                          className="px-gutter-md py-gutter-sm border-0 font-body text-body-md text-on-surface"
                        >
                          {col.type === 'select' && val ? (
                            <StatusPill label={String(val)} tone={toneForStatus(String(val))} />
                          ) : col.type === 'ai_autofill' ? (
                            <span className="text-on-surface-variant">
                              {val ? String(val) : 'Pending AI summary'}
                            </span>
                          ) : (
                            <span>{val !== undefined && val !== null ? String(val) : '—'}</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </NodeViewWrapper>
  );
}

export const DatabaseEmbedExtension = Node.create({
  name: 'databaseEmbed',
  group: 'block',
  atom: true,

  addAttributes() {
    return { relPath: { default: '' } };
  },

  parseHTML() {
    return [{ tag: 'div[data-db-embed]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-db-embed': HTMLAttributes.relPath })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(DatabaseEmbedNodeView);
  },
});

function NoteEmbedNodeView({ node }: NodeViewProps) {
  const rawTarget = String(node.attrs.rawTarget ?? '');
  const vaultVersion = useFolioStore((s) => s.vaultVersion);
  const openNoteTab = useFolioStore((s) => s.openNoteTab);
  const activeTab = useFolioStore((s) => s.tabs.find((t) => t.id === s.activeTabId));
  const [summary, setSummary] = useState<NoteSummary | null>(null);

  useEffect(() => {
    let active = true;
    void getApi()
      .index.resolveWikiLink({ fromRelPath: activeTab?.targetPath ?? '', rawTarget })
      .then((res) => {
        if (active && res.ok) setSummary(res.data.summary);
      });
    return () => {
      active = false;
    };
  }, [rawTarget, activeTab?.targetPath, vaultVersion]);

  return (
    <NodeViewWrapper contentEditable={false} className="my-3">
      <button
        type="button"
        onClick={() => {
          if (summary) void openNoteTab(summary.relPath);
        }}
        className="w-full text-left rounded-md bg-surface-container-low border hairline p-gutter-md hover:border-hairline-strong state-transition flex flex-col gap-1"
      >
        <span className="inline-flex items-center gap-1.5 font-label text-label-sm text-primary">
          <FileText size={13} strokeWidth={1.5} />
          <span>{summary?.title ?? rawTarget}</span>
        </span>
        <span className="font-body text-body-md text-on-surface-variant line-clamp-2">
          {summary?.excerpt ?? 'Embedded note preview'}
        </span>
      </button>
    </NodeViewWrapper>
  );
}

export const NoteEmbedExtension = Node.create({
  name: 'noteEmbed',
  group: 'block',
  atom: true,

  addAttributes() {
    return { rawTarget: { default: '' } };
  },

  parseHTML() {
    return [{ tag: 'div[data-note-embed]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-note-embed': HTMLAttributes.rawTarget })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(NoteEmbedNodeView);
  },
});
