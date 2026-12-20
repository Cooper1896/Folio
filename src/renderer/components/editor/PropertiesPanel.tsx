import { useState } from 'react';
import { Plus } from 'lucide-react';
import type { NoteDocument } from '@shared/types/vault';
import { useFolioStore } from '@renderer/store';
import { formatShortDateLabel } from '@renderer/lib/format';
import { getApi } from '@renderer/lib/api';
import { StatusPill, WikiChip } from '@renderer/components/primitives/Chips';

const STATUS_OPTIONS = ['Backlog', 'In Progress', 'Review', 'Done', 'Reading', 'Reviewed'] as const;

function statusTone(val: string): 'neutral' | 'warning' | 'primary' | 'success' {
  const s = val.toLowerCase();
  if (s === 'done' || s === 'reviewed') return 'success';
  if (s === 'in progress' || s === 'reading') return 'warning';
  if (s === 'review') return 'primary';
  return 'neutral';
}

export function PropertiesPanel({ doc }: { doc: NoteDocument }) {
  const patchProperty = useFolioStore((s) => s.patchProperty);
  const openNoteTab = useFolioStore((s) => s.openNoteTab);
  const [editingStatus, setEditingStatus] = useState(false);
  const [addingLink, setAddingLink] = useState(false);
  const [newLinkVal, setNewLinkVal] = useState('');

  const statusVal = typeof doc.frontmatter.status === 'string' ? doc.frontmatter.status : 'In Progress';
  const updatedVal = typeof doc.frontmatter.updated === 'string' ? doc.frontmatter.updated : undefined;
  const relations = Array.isArray(doc.frontmatter.relations)
    ? doc.frontmatter.relations.map((r) => String(r).replace(/^\[\[|\]\]$/g, ''))
    : [];

  const handleOpenRelation = async (raw: string) => {
    const res = await getApi().index.resolveWikiLink({ fromRelPath: doc.relPath, rawTarget: raw });
    if (res.ok && res.data.exists && res.data.resolvedRelPath) {
      void openNoteTab(res.data.resolvedRelPath);
    }
  };

  const handleAddRelation = async () => {
    const trimmed = newLinkVal.trim().replace(/^\[\[|\]\]$/g, '');
    if (!trimmed) {
      setAddingLink(false);
      return;
    }
    const next = [...relations.map((r) => `[[${r}]]`), `[[${trimmed}]]`];
    await patchProperty(doc.relPath, 'relations', next);
    setNewLinkVal('');
    setAddingLink(false);
  };

  return (
    <div className="rounded-md bg-surface-container-low/80 border hairline p-gutter-md grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
      {/* Status */}
      <div className="flex items-center gap-gutter-md relative">
        <span className="w-20 font-mono text-mono-sm text-on-surface-variant shrink-0">Status</span>
        <button
          type="button"
          onClick={() => setEditingStatus((v) => !v)}
          className="focus-ring rounded-full"
        >
          <StatusPill label={statusVal} tone={statusTone(statusVal)} showDot />
        </button>
        {editingStatus && (
          <div
            data-folio-escape-layer="popup"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setEditingStatus(false);
              }
            }}
            className="absolute left-20 top-full mt-1 z-30 glass-popover rounded-md shadow-ambient p-1 w-36 animate-popover"
          >
            {STATUS_OPTIONS.map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => {
                  setEditingStatus(false);
                  void patchProperty(doc.relPath, 'status', opt);
                }}
                className="w-full text-left px-2 py-1 rounded-sm hover:bg-surface-container flex items-center"
              >
                <StatusPill label={opt} tone={statusTone(opt)} showDot />
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Updated */}
      <div className="flex items-center gap-gutter-md">
        <span className="w-20 font-mono text-mono-sm text-on-surface-variant shrink-0">Updated</span>
        <span className="font-mono text-mono-sm text-on-surface tabular">
          {formatShortDateLabel(updatedVal) || 'Just now'}
        </span>
      </div>

      {/* Relations */}
      <div className="flex items-start gap-gutter-md sm:col-span-2">
        <span className="w-20 font-mono text-mono-sm text-on-surface-variant shrink-0 pt-0.5">
          Relations
        </span>
        <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-0">
          {relations.map((rel) => (
            <WikiChip key={rel} label={rel} onClick={() => void handleOpenRelation(rel)} />
          ))}
          {addingLink ? (
            <input
              type="text"
              autoFocus
              value={newLinkVal}
              onChange={(e) => setNewLinkVal(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleAddRelation();
                if (e.key === 'Escape') setAddingLink(false);
              }}
              onBlur={() => void handleAddRelation()}
              placeholder="Note title…"
              className="h-6 px-2 rounded-sm bg-surface border border-primary font-mono text-mono-sm text-on-surface outline-none w-40"
            />
          ) : (
            <button
              type="button"
              onClick={() => setAddingLink(true)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm border border-dashed hairline-strong text-on-surface-variant hover:text-primary hover:border-primary/40 font-mono text-mono-sm state-transition focus-ring"
            >
              <Plus size={12} strokeWidth={1.5} className="text-primary" />
              <span>Add link</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
