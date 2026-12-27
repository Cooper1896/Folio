import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { AlertTriangle, Info, Lightbulb, Quote, ShieldAlert } from 'lucide-react';
import { cn } from '@renderer/lib/cn';

const CALLOUT_STYLE: Record<string, { icon: React.ReactNode; border: string; bg: string; label: string }> = {
  note: {
    icon: <Info size={14} strokeWidth={1.5} className="text-primary shrink-0" />,
    border: 'border-primary/25',
    bg: 'bg-sky-tint/50',
    label: 'text-on-sky-tint',
  },
  info: {
    icon: <Info size={14} strokeWidth={1.5} className="text-primary shrink-0" />,
    border: 'border-primary/25',
    bg: 'bg-sky-tint/50',
    label: 'text-on-sky-tint',
  },
  tip: {
    icon: <Lightbulb size={14} strokeWidth={1.5} className="text-secondary shrink-0" />,
    border: 'border-secondary/25',
    bg: 'bg-secondary-container/60',
    label: 'text-on-secondary-container',
  },
  warning: {
    icon: <AlertTriangle size={14} strokeWidth={1.5} className="text-tertiary shrink-0" />,
    border: 'border-tertiary/25',
    bg: 'bg-tertiary-container/70',
    label: 'text-on-tertiary-container',
  },
  danger: {
    icon: <ShieldAlert size={14} strokeWidth={1.5} className="text-error shrink-0" />,
    border: 'border-error/25',
    bg: 'bg-error-container/70',
    label: 'text-on-error-container',
  },
  quote: {
    icon: <Quote size={14} strokeWidth={1.5} className="text-primary shrink-0" />,
    border: 'border-primary/35',
    bg: 'bg-surface-container-low',
    label: 'text-on-surface',
  },
};

function CalloutNodeView({ node }: NodeViewProps) {
  const cType = String(node.attrs.calloutType ?? 'note').toLowerCase();
  const title = String(node.attrs.title ?? cType);
  const style = CALLOUT_STYLE[cType] ?? CALLOUT_STYLE.note;

  return (
    <NodeViewWrapper
      className={cn(
        'my-3 rounded-md border p-gutter-md flex flex-col gap-2',
        style.border,
        style.bg,
      )}
    >
      <div className={cn('flex items-center gap-2 font-label text-label-sm select-none', style.label)} contentEditable={false}>
        {style.icon}
        <span>{title}</span>
      </div>
      <NodeViewContent className="text-on-surface font-body text-body-md [&>p]:mb-1.5 [&>p:last-child]:mb-0" />
    </NodeViewWrapper>
  );
}

export const CalloutExtension = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      calloutType: { default: 'note' },
      title: { default: 'Note' },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-callout]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-callout': HTMLAttributes.calloutType }), 0];
  },

  addNodeView() {
    return ReactNodeViewRenderer(CalloutNodeView);
  },
});

export const HtmlBlockExtension = Node.create({
  name: 'htmlBlock',
  group: 'block',
  atom: true,

  addAttributes() {
    return {
      raw: { default: '' },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-html-block]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-html-block': 'true' }), HTMLAttributes.raw];
  },
});

/**
 * Inline raw HTML (e.g. `<span class="badge">…</span>`, `<br>`) — kept as an atomic
 * inline node so the Markdown serializer writes the original markup back verbatim
 * instead of escaping it into plain text (D-3).
 */
export const HtmlInlineExtension = Node.create({
  name: 'htmlInline',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      raw: { default: '' },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-html-inline]',
        getAttrs: (el) => ({ raw: (el as HTMLElement).textContent ?? '' }),
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    const raw = String(HTMLAttributes.raw ?? '');
    return [
      'span',
      { 'data-html-inline': 'true', contenteditable: 'false', title: 'Raw HTML' },
      raw,
    ];
  },
});
