import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@renderer/lib/cn';

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  loading?: boolean;
  size?: 'sm' | 'md';
  tone?: 'default' | 'primary';
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ active, loading, size = 'md', tone = 'default', className, disabled, children, ...props }, ref) => {
    return (
      <button
        ref={ref}
        type="button"
        disabled={disabled || loading}
        className={cn(
          'inline-flex items-center justify-center rounded-sm state-transition focus-ring shrink-0',
          size === 'md' ? 'w-7 h-7' : 'w-6 h-6',
          tone === 'primary'
            ? 'text-primary hover:bg-sky-tint'
            : active
              ? 'bg-sky-tint text-primary'
              : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface active:bg-sky-tint active:text-primary',
          'disabled:text-outline disabled:opacity-50 disabled:cursor-not-allowed',
          className,
        )}
        {...props}
      >
        {loading ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : children}
      </button>
    );
  },
);
IconButton.displayName = 'IconButton';
