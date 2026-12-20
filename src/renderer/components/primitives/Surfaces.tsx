import { motion } from 'motion/react';
import { cn } from '@renderer/lib/cn';
import { tabIndicatorTransition } from '@renderer/lib/motion';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
}

export function SegmentedTabs<T extends string>({
  options,
  value,
  onChange,
  layoutId,
  ariaLabel,
  className,
}: {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (next: T) => void;
  layoutId: string;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        'inline-flex items-center gap-0.5 rounded-full bg-surface-container p-1 border hairline',
        className,
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              'relative px-2.5 py-1 rounded-full font-label text-label-sm state-transition focus-ring flex-1 whitespace-nowrap',
              active ? 'text-primary' : 'text-on-surface-variant hover:text-on-surface',
            )}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={tabIndicatorTransition}
                className="absolute inset-0 rounded-full bg-surface shadow-ambient"
                aria-hidden="true"
              />
            )}
            <span className="relative z-10 inline-flex items-center justify-center gap-1">
              {opt.icon}
              <span>{opt.label}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function AICard({
  shimmer = false,
  className,
  children,
}: {
  shimmer?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'ai-border-card rounded-md shadow-ambient p-gutter-md',
        shimmer && 'ai-shimmer-active',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  actions,
}: {
  icon: React.ReactNode;
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="p-gutter-lg rounded-md bg-surface-container border hairline text-center flex flex-col items-center gap-gutter-sm">
      <div className="w-9 h-9 rounded-full bg-surface border hairline flex items-center justify-center text-on-surface-variant">
        {icon}
      </div>
      <div className="space-y-1 max-w-[320px]">
        <div className="font-title text-title-md text-on-surface">{title}</div>
        {description && <p className="font-body text-body-md text-on-surface-variant">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center justify-center gap-2 pt-1">{actions}</div>}
    </div>
  );
}
