import type { Config } from 'tailwindcss';

const role = (n: string) => `rgb(var(--c-${n}) / <alpha-value>)`;

const roles = [
  'sky-tint', 'on-sky-tint', 'primary', 'on-primary', 'primary-container', 'on-primary-container',
  'secondary', 'on-secondary', 'secondary-container', 'on-secondary-container',
  'tertiary', 'on-tertiary', 'tertiary-container', 'on-tertiary-container',
  'error', 'on-error', 'error-container', 'on-error-container',
  'background', 'on-background', 'surface', 'surface-dim', 'surface-bright',
  'surface-container-lowest', 'surface-container-low', 'surface-container',
  'surface-container-high', 'surface-container-highest', 'on-surface', 'surface-variant',
  'on-surface-variant', 'outline', 'outline-variant', 'inverse-surface',
  'inverse-on-surface', 'inverse-primary',
] as const;

export default {
  content: ['./src/renderer/index.html', './src/renderer/**/*.{ts,tsx}'],
  darkMode: ['class', '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: Object.fromEntries(roles.map((r) => [r, role(r)])),
      borderColor: {
        hairline: 'var(--border-hairline)',
        'hairline-strong': 'var(--border-hairline-strong)',
        glass: 'var(--border-glass)',
      },
      borderRadius: {
        sm: '6px',
        DEFAULT: '8px',
        md: '12px',
        lg: '16px',
        full: '9999px',
      },
      spacing: {
        'gutter-xs': '4px',
        'gutter-sm': '8px',
        'gutter-md': '16px',
        'gutter-lg': '24px',
        'gutter-xl': '32px',
        section: '48px',
        'page-margin': '24px',
      },
      fontFamily: {
        display: ['var(--font-sans)'],
        headline: ['var(--font-sans)'],
        title: ['var(--font-sans)'],
        body: ['var(--font-sans)'],
        label: ['var(--font-sans)'],
        sans: ['var(--font-sans)'],
        mono: ['var(--font-mono)'],
      },
      fontSize: {
        'display-lg': ['34px', { lineHeight: '42px', letterSpacing: '-1.0px', fontWeight: '600' }],
        'headline-lg': ['22px', { lineHeight: '28px', letterSpacing: '-0.4px', fontWeight: '600' }],
        'headline-md': ['18px', { lineHeight: '25px', letterSpacing: '-0.2px', fontWeight: '600' }],
        'title-md': ['15px', { lineHeight: '22px', letterSpacing: '-0.1px', fontWeight: '600' }],
        'body-lg': ['15px', { lineHeight: '26px', letterSpacing: '0px', fontWeight: '400' }],
        'body-md': ['14px', { lineHeight: '22px', letterSpacing: '0px', fontWeight: '400' }],
        'label-lg': ['13px', { lineHeight: '18px', letterSpacing: '0px', fontWeight: '500' }],
        'label-sm': ['12px', { lineHeight: '16px', letterSpacing: '0.1px', fontWeight: '500' }],
        'mono-sm': ['12px', { lineHeight: '18px', letterSpacing: '0px', fontWeight: '500' }],
      },
      boxShadow: {
        ambient: 'var(--shadow-ambient)',
        lift: 'var(--shadow-lift)',
        palette: 'var(--shadow-palette)',
        modal: 'var(--shadow-modal)',
        focus: 'var(--focus-ring)',
      },
      transitionDuration: {
        'state-change': '140ms',
        'surface-enter': '180ms',
        'panel-collapse': '260ms',
      },
      transitionTimingFunction: {
        'state-change': 'ease-out',
        'surface-enter': 'cubic-bezier(0.16, 1, 0.3, 1)',
        'panel-collapse': 'cubic-bezier(0.16, 1, 0.3, 1)',
        'out-expo': 'cubic-bezier(0.16, 1, 0.3, 1)',
      },
      width: {
        sidebar: 'var(--sidebar-w)',
        inspector: 'var(--inspector-w)',
      },
      maxWidth: {
        reading: 'var(--reading-w)',
        palette: 'var(--palette-w)',
        settings: 'var(--settings-w)',
        db: 'var(--db-max-w)',
      },
      keyframes: {
        'popover-enter': {
          from: { opacity: '0', transform: 'scale(0.97) translateY(4px)' },
          to: { opacity: '1', transform: 'scale(1) translateY(0)' },
        },
        'skeleton-shimmer': {
          '0%': { backgroundPosition: '200% 0' },
          '100%': { backgroundPosition: '-200% 0' },
        },
      },
      animation: {
        popover: 'popover-enter 180ms cubic-bezier(0.16, 1, 0.3, 1) forwards',
        skeleton: 'skeleton-shimmer 1.8s ease-in-out infinite',
      },
    },
  },
  plugins: [],
} satisfies Config;
