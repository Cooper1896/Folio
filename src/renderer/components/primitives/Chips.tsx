import { cn } from '@renderer/lib/cn';

export type PillTone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger';

const TONE_CLASSES: Record<PillTone, { bg: string; dot: string }> = {
  neutral: { bg: 'bg-surface-container text-on-surface-variant', dot: 'bg-outline' },
  primary: { bg: 'bg-sky-tint text-on-sky-tint', dot: 'bg-primary' },
  success: { bg: 'bg-secondary-container text-on-secondary-container', dot: 'bg-secondary' },
  warning: { bg: 'bg-tertiary-container text-on-tertiary-container', dot: 'bg-tertiary' },
  danger: { bg: 'bg-error-container text-on-error-container', dot: 'bg-error' },
};

export function StatusPill({
  label,
  tone = 'neutral',
  showDot = false,
  className,
}: {
  label: string;
  tone?: PillTone;
  showDot?: boolean;
  className?: string;
}) {
  const style = TONE_CLASSES[tone];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full font-label text-label-sm whitespace-nowrap',
        style.bg,
        className,
      )}
    >
      {showDot && <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', style.dot)} />}
      <span>{label}</span>
    </span>
  );
}

export function WikiChip({
  label,
  resolved = true,
  onClick,
  onMouseEnter,
  onMouseLeave,
  className,
}: {
  label: string;
  resolved?: boolean;
  onClick?: (e: React.MouseEvent) => void;
  onMouseEnter?: (e: React.MouseEvent) => void;
  onMouseLeave?: (e: React.MouseEvent) => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className={cn(
        'inline-flex items-center px-1.5 py-0.5 rounded-sm font-mono text-mono-sm state-transition focus-ring align-baseline',
        resolved
          ? 'bg-sky-tint text-on-sky-tint hover:bg-primary-container hover:text-on-primary-container hover:underline'
          : 'bg-surface-container text-on-surface-variant border border-dashed hairline-strong hover:border-primary/40 hover:text-primary',
        className,
      )}
    >
      [[{label}]]
    </button>
  );
}

export function TagChip({
  tag,
  active,
  count,
  onClick,
  className,
}: {
  tag: string;
  active?: boolean;
  count?: number;
  onClick?: () => void;
  className?: string;
}) {
  const clean = tag.replace(/^#/, '');
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-mono-sm state-transition focus-ring',
        active
          ? 'bg-sky-tint text-on-sky-tint'
          : 'bg-surface-container text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface',
        className,
      )}
    >
      <span>#{clean}</span>
      {count !== undefined && <span className="text-[11px] opacity-70 tabular">{count}</span>}
    </button>
  );
}
