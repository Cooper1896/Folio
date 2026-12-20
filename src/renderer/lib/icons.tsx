import type { LucideIcon, LucideProps } from 'lucide-react';

export function Icon({
  as: IconComp,
  size = 15,
  strokeWidth = 1.5,
  className,
  ...rest
}: LucideProps & { as: LucideIcon }) {
  return <IconComp size={size} strokeWidth={strokeWidth} className={className} aria-hidden="true" {...rest} />;
}
