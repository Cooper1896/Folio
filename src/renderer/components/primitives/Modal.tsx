import { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { surfaceEnterTransition } from '@renderer/lib/motion';
import { cn } from '@renderer/lib/cn';

export function Modal({
  open,
  onClose,
  ariaLabel,
  alignTop = false,
  maxWidthClass = 'max-w-[900px]',
  children,
}: {
  open: boolean;
  onClose: () => void;
  ariaLabel: string;
  alignTop?: boolean;
  maxWidthClass?: string;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
          className={cn(
            'fixed inset-0 z-50 scrim flex justify-center px-gutter-md',
            alignTop ? 'items-start pt-section' : 'items-center py-gutter-lg',
          )}
        >
          <motion.section
            role="dialog"
            aria-modal="true"
            aria-label={ariaLabel}
            initial={{ opacity: 0, scale: 0.97, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 4 }}
            transition={surfaceEnterTransition}
            onClick={(e) => e.stopPropagation()}
            className={cn('w-full', maxWidthClass)}
          >
            {children}
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
