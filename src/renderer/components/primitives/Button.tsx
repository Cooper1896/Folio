import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@renderer/lib/cn';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'tint';
  size?: 'sm' | 'md';
  loading?: boolean;
  loadingLabel?: string;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = 'secondary', size = 'md', loading, loadingLabel, className, disabled, children, ...props }, ref) => {
    const isDisabled = disabled || loading;
    return (
      <button
        ref={ref}
        type="button"
        disabled={isDisabled}
        className={cn(
          'inline-flex items-center justify-center gap-1.5 rounded-sm font-label state-transition focus-ring select-none whitespace-nowrap',
          size === 'md' ? 'h-8 px-3 text-label-lg' : 'h-7 px-2.5 text-label-sm',
          variant === 'primary' &&
            'bg-primary text-on-primary hover:bg-on-sky-tint active:bg-on-primary-container active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed',
          variant === 'secondary' &&
            'bg-surface border hairline text-on-surface hover:bg-surface-container hover:border-hairline-strong active:bg-surface-container-high active:scale-[0.98] disabled:text-outline disabled:cursor-not-allowed',
          variant === 'ghost' &&
            'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface active:bg-sky-tint active:text-primary disabled:text-outline disabled:opacity-50 disabled:cursor-not-allowed',
          variant === 'tint' &&
            'bg-sky-tint text-on-sky-tint hover:bg-primary-container hover:text-on-primary-container active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed',
          loading && 'opacity-90 cursor-wait',
          className,
        )}
        {...props}
      >
        {loading && <Loader2 size={14} strokeWidth={1.5} className="animate-spin shrink-0" />}
        <span>{loading && loadingLabel ? loadingLabel : children}</span>
      </button>
    );
  },
);
Button.displayName = 'Button';
