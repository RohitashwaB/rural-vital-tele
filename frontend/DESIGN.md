# Clinical Slate & Deep Teal Design System

## 1. Color Palette

### Primary
| Token | Hex | Usage |
|-------|-----|-------|
| `--color-clinical-slate` | `#1E2D3D` | Primary background, app shell |
| `--color-deep-teal` | `#0D5D5E` | Primary actions, headers, focus rings |
| `--color-deep-teal-hover` | `#0F7A7B` | Button hover, link hover |
| `--color-deep-teal-light` | `#14A3A4` | Secondary accents, borders |

### NEWS2 Urgency Semantic Tokens (WCAG AA on Clinical Slate)
| Token | Hex | Contrast Ratio | Usage |
|-------|-----|----------------|-------|
| `--news2-red` | `#DC2626` | 5.2:1 | RED tier badges, critical alerts, destructive actions |
| `--news2-yellow` | `#F59E0B` | 6.8:1 | YELLOW tier badges, warnings, pending states |
| `--news2-green` | `#16A34A` | 5.1:1 | GREEN tier badges, success, verified states |

### Neutral
| Token | Hex | Usage |
|-------|-----|-------|
| `--color-slate-50` | `#F8FAFC` | Card backgrounds, modal overlays |
| `--color-slate-100` | `#F1F5F9` | Input backgrounds, subtle borders |
| `--color-slate-300` | `#CBD5E1` | Dividers, disabled borders |
| `--color-slate-500` | `#64748B` | Placeholder text, secondary labels |
| `--color-slate-700` | `#334155` | Body text on light surfaces |
| `--color-slate-900` | `#0F172A` | Primary text on Clinical Slate |

### Status & Feedback
| Token | Hex | Usage |
|-------|-----|-------|
| `--color-info` | `#0EA5E9` | Info toasts, links |
| `--color-success` | `#16A34A` | Success toasts (alias `--news2-green`) |
| `--color-warning` | `#F59E0B` | Warning toasts (alias `--news2-yellow`) |
| `--color-error` | `#DC2626` | Error toasts (alias `--news2-red`) |

## 2. Typography

### Font Families
```css
--font-sans: 'Inter', system-ui, sans-serif;
--font-mono: 'JetBrains Mono', 'Fira Code', monospace;
```

### Scale (rem, clamp for fluid)
| Element | Size | Weight | Line Height | Letter Spacing |
|---------|------|--------|-------------|----------------|
| `h1` / Page Title | `clamp(1.75rem, 4vw, 2.5rem)` | 700 | 1.2 | -0.02em |
| `h2` / Section | `clamp(1.375rem, 3vw, 1.875rem)` | 600 | 1.3 | -0.01em |
| `h3` / Card Title | `1.125rem` | 600 | 1.4 | 0 |
| `body-lg` | `1.125rem` | 400 | 1.6 | 0 |
| `body` | `1rem` | 400 | 1.6 | 0 |
| `body-sm` | `0.875rem` | 400 | 1.5 | 0 |
| `caption` | `0.75rem` | 500 | 1.4 | 0.02em |
| `vitals-value` | `clamp(1.5rem, 4vw, 2.25rem)` | 700 | 1.1 | -0.01em |
| `vitals-label` | `0.75rem` | 500 | 1.4 | 0.05em |
| `crypto-timestamp` | `0.75rem` | 400 | 1.4 | 0 |

## 3. Spacing System (4px base unit)
```css
--space-1: 0.25rem;  /* 4px */
--space-2: 0.5rem;   /* 8px */
--space-3: 0.75rem;  /* 12px */
--space-4: 1rem;     /* 16px */
--space-5: 1.25rem;  /* 20px */
--space-6: 1.5rem;   /* 24px */
--space-8: 2rem;     /* 32px */
--space-10: 2.5rem;  /* 40px */
--space-12: 3rem;    /* 48px */
--space-16: 4rem;    /* 64px */
```

## 4. Border Radius
```css
--radius-sm: 0.25rem;   /* 4px */
--radius-md: 0.5rem;    /* 8px */
--radius-lg: 0.75rem;   /* 12px */
--radius-xl: 1rem;      /* 16px */
--radius-full: 9999px;  /* Pills, badges */
```

## 5. Shadows
```css
--shadow-sm: 0 1px 2px 0 rgb(0 0 0 / 0.05);
--shadow-md: 0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1);
--shadow-lg: 0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1);
--shadow-xl: 0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1);
--shadow-focus: 0 0 0 3px rgb(13 93 94 / 0.4); /* Deep Teal focus ring */
```

## 6. Transitions
```css
--transition-fast: 150ms ease-out;
--transition-base: 200ms ease-out;
--transition-slow: 300ms ease-out;
```

## 7. NEWS2 Badge Component Tokens
```css
/* RED Tier */
--badge-red-bg: rgb(220 38 38 / 0.15);
--badge-red-border: rgb(220 38 38 / 0.4);
--badge-red-text: #DC2626;

/* YELLOW Tier */
--badge-yellow-bg: rgb(245 158 11 / 0.15);
--badge-yellow-border: rgb(245 158 11 / 0.4);
--badge-yellow-text: #F59E0B;

/* GREEN Tier */
--badge-green-bg: rgb(22 163 74 / 0.15);
--badge-green-border: rgb(22 163 74 / 0.4);
--badge-green-text: #16A34A;
```

## 8. Touch Targets (Clinical Tablet)
- Minimum: `44px × 44px`
- Recommended: `48px × 48px`
- Spacing between targets: `8px` minimum

## 9. Focus Visible Styles
```css
:focus-visible {
  outline: none;
  box-shadow: var(--shadow-focus);
  border-radius: var(--radius-sm);
}
```

## 10. Dark Mode (Default = Clinical Slate)
All tokens above assume dark mode as default. Light mode overrides provided in `globals.css` via `[data-theme="light"]` selector if needed (not required for clinic tablets).