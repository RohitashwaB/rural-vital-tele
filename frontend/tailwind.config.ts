import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: 'class',
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        primary: '#15803D',
        'primary-hover': '#166534',
        'primary-soft': '#DCFCE7',
        'primary-border': '#86EFAC',
        'on-primary': '#FFFFFF',
        'on-primary-soft': '#00210A',
        surface: {
          lowest: '#FFFFFF',
          subtle: '#F8FAFC',
          container: '#EFF5F0',
          variant: '#E2E8F0',
        },
        outline: '#CBD5E1',
        'outline-strong': '#94A3B8',
        news2: {
          red: {
            DEFAULT: '#DC2626',
            bg: '#FEE2E2',
            text: '#991B1B',
            border: '#FCA5A5',
          },
          yellow: {
            DEFAULT: '#D97706',
            bg: '#FEF3C7',
            text: '#92400E',
            border: '#FCD34D',
          },
          green: {
            DEFAULT: '#15803D',
            bg: '#DCFCE7',
            text: '#166534',
            border: '#86EFAC',
          },
        },
        slate: {
          900: '#0F172A',
          700: '#334155',
          600: '#475569',
          500: '#64748B',
          400: '#94A3B8',
          300: '#CBD5E1',
          200: '#E2E8F0',
          100: '#F1F5F9',
          50: '#F8FAFC',
        },
      },
      fontFamily: {
        display: ['var(--font-display)', 'Archivo', 'Inter', 'system-ui', 'sans-serif'],
        headline: ['var(--font-display)', 'Archivo', 'Inter', 'system-ui', 'sans-serif'],
        sans: ['var(--font-sans)', 'Commissioner', 'Inter', 'system-ui', 'sans-serif'],
        title: ['var(--font-sans)', 'Commissioner', 'Inter', 'system-ui', 'sans-serif'],
        body: ['var(--font-sans)', 'Commissioner', 'Inter', 'system-ui', 'sans-serif'],
        label: ['var(--font-sans)', 'Commissioner', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'Spline Sans Mono', 'JetBrains Mono', 'monospace'],
      },
      fontSize: {
        'display-lg': ['36px', { lineHeight: '44px', letterSpacing: '-0.5px', fontWeight: '700' }],
        'display-lg-mobile': ['28px', { lineHeight: '36px', letterSpacing: '-0.25px', fontWeight: '700' }],
        'headline-lg': ['28px', { lineHeight: '34px', letterSpacing: '-0.25px', fontWeight: '700' }],
        'headline-md': ['24px', { lineHeight: '30px', letterSpacing: '0px', fontWeight: '600' }],
        'title-lg': ['22px', { lineHeight: '28px', letterSpacing: '0px', fontWeight: '700' }],
        'title-md': ['18px', { lineHeight: '24px', letterSpacing: '0px', fontWeight: '600' }],
        'body-lg': ['18px', { lineHeight: '26px', letterSpacing: '0px', fontWeight: '400' }],
        'body-md': ['16px', { lineHeight: '24px', letterSpacing: '0px', fontWeight: '400' }],
        'label-lg': ['16px', { lineHeight: '20px', letterSpacing: '0px', fontWeight: '600' }],
        'label-md': ['14px', { lineHeight: '18px', letterSpacing: '0.25px', fontWeight: '600' }],
        'mono-lg': ['20px', { lineHeight: '24px', letterSpacing: '0px', fontWeight: '700' }],
        'mono-md': ['16px', { lineHeight: '20px', letterSpacing: '0px', fontWeight: '600' }],
        'mono-sm': ['14px', { lineHeight: '18px', letterSpacing: '0px', fontWeight: '500' }],
      },
      spacing: {
        'gutter-xs': '4px',
        'gutter-sm': '8px',
        'gutter-md': '16px',
        'gutter-card': '20px',
        'gutter-lg': '24px',
        'gutter-xl': '32px',
        'section': '40px',
        'page-margin': '32px',
      },
      borderRadius: {
        'sm': '4px',
        'DEFAULT': '8px',
        'md': '12px',
        'lg': '16px',
        'full': '9999px',
      },
      transitionDuration: {
        'state-change': '100ms',
        'surface-enter': '180ms',
        'surface-exit': '120ms',
      },
      transitionTimingFunction: {
        'state-change': 'ease-out',
        'surface-enter': 'cubic-bezier(0.2, 0, 0, 1)',
        'surface-exit': 'cubic-bezier(0.3, 0, 1, 1)',
      },
      animation: {
        'fade-in': 'fadeIn 200ms ease-out',
        'slide-up': 'slideUp 300ms ease-out',
        'slide-in': 'slideIn 300ms ease-out',
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        slideUp: {
          '0%': { opacity: '0', transform: 'translateY(10px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        slideIn: {
          '0%': { opacity: '0', transform: 'translateX(-10px)' },
          '100%': { opacity: '1', transform: 'translateX(0)' },
        },
      },
    },
  },
  plugins: [],
};

export default config;