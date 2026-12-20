import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { TaskItem } from '@tiptap/extension-list';
import { Checkbox } from '@renderer/components/primitives/Controls';
import { cn } from '@renderer/lib/cn';

function TaskItemNodeView({ node, updateAttributes }: NodeViewProps) {
  const checked = Boolean(node.attrs.checked);
  return (
    <NodeViewWrapper as="li" className="flex items-start gap-2.5 my-1.5 list-none">
      <div className="mt-1 shrink-0" contentEditable={false}>
        <Checkbox
          checked={checked}
          onToggle={() => updateAttributes({ checked: !checked })}
          label="Toggle task"
        />
      </div>
      <NodeViewContent
        className={cn(
          'flex-1 min-w-0 [&>p]:m-0',
          checked && 'line-through text-on-surface-variant',
        )}
      />
    </NodeViewWrapper>
  );
}

export const FolioTaskItem = TaskItem.extend({
  addNodeView() {
    return ReactNodeViewRenderer(TaskItemNodeView);
  },
});
