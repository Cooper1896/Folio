import { Sparkle } from 'lucide-react';
import { cn } from '@renderer/lib/cn';

export function SparkleIcon({ size = 14, className }: { size?: number; className?: string }) {
  return (
    <Sparkle
      size={size}
      strokeWidth={1.5}
      className={cn('shrink-0', className)}
      aria-hidden="true"
    />
  );
}

export function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        'inline-flex items-center px-1.5 py-0.5 rounded-sm bg-surface-container border hairline font-mono text-mono-sm text-on-surface-variant leading-none',
        className,
      )}
    >
      {children}
    </kbd>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('h-3 rounded-full skeleton-bar', className)} aria-hidden="true" />;
}
