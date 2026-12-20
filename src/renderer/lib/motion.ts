import type { Transition } from 'motion/react';

export const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

export const surfaceEnterTransition: Transition = {
  duration: 0.18,
  ease: EASE_OUT_EXPO,
};

export const panelCollapseTransition: Transition = {
  duration: 0.26,
  ease: EASE_OUT_EXPO,
};

export const tabIndicatorTransition: Transition = {
  type: 'spring',
  stiffness: 480,
  damping: 38,
  mass: 0.7,
};
