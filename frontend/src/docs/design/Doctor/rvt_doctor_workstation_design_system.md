---
name: "RVT Doctor Workstation"
description: "High-contrast, spacious white and clinical green design system for mission-critical rural referral triage and zero-typing prescribing."
---

## Overview

The **RVT Doctor Workstation** design system is built for high-stakes, time-critical clinical triage at Upazila Health Complexes and District Hospitals. Under intense cognitive load, referral physicians need immediate visual clarity, unmistakable urgency hierarchy, and zero visual clutter.

The aesthetic is **Clinical Minimalism**: generous whitespace, pure white reading surfaces over a soft mint-white canvas, high-contrast ink typography, and a restrained clinical forest green primary action color. Urgency accents (Red, Amber, Green) are strictly scoped to NEWS2 triage tiers and never used decoratively.

## Colors

The palette preserves the exact clinical specification: `#FFFFFF` pure white cards on a `#F6FAF7` soft mint-white page background, anchored by `#15803D` Clinical Forest Green for primary actions and verified cryptographic states, `#DCFCE7` Light Sage Green for active row highlights, and `#0F172A` High-Contrast Ink for primary text.

- **Primary (`#15803D`):** Clinical Forest Green for primary CTAs (`Sign In`, `Proceed to Patient Treatment`, `Prescribe`), active navigation switches, and verified ECDSA badges.
- **Urgency Accents (Strictly Scoped to NEWS2 Tiers):** Red (`#DC2626`) for `RED` critical referrals, Amber (`#904D00` text / `#D97706` border) for `YELLOW` urgent referrals, and Green (`#15803D`) for `GREEN` standard referrals.

```yaml
colors:
  primary: "#15803D"
  on-primary: "#FFFFFF"
  primary-container: "#DCFCE7"
  on-primary-container: "#00210A"
  secondary: "#436648"
  on-secondary: "#FFFFFF"
  secondary-container: "#E8F4E5"
  on-secondary-container: "#14371D"
  surface: "#F6FAF7"
  on-surface: "#0F172A"
  surface-lowest: "#FFFFFF"
  on-surface-lowest: "#0F172A"
  surface-container: "#EFF5F0"
  on-surface-container: "#0F172A"
  surface-variant: "#E2E8F0"
  on-surface-variant: "#475569"
  outline: "#CBD5E1"
  outline-strong: "#94A3B8"
  danger: "#DC2626"
  on-danger: "#FFFFFF"
  danger-container: "#FFEDEA"
  on-danger-container: "#93000B"
  warning: "#904D00"
  on-warning: "#FFFFFF"
  warning-accent: "#D97706"
  warning-container: "#FFEDE3"
  on-warning-container: "#4D2600"
  success: "#15803D"
  on-success: "#FFFFFF"
  success-container: "#DCFCE7"
  on-success-container: "#00210A"
```

## Typography

A three-role typographic hierarchy pairs **Archivo** for crisp, authoritative clinical headings with **Commissioner** for high-legibility body and patient identity text, and **Spline Sans Mono** for tabular vitals, timestamps, NEWS2 scores, and prescription codes (`RX-####`). Minimum body text is `16px` (`1rem`), with `18px–22px` patient names and clinical values, and `24px–28px` section headings.

```yaml
typography:
  display-lg:
    fontFamily: "Archivo"
    fontSize: 36px
    fontWeight: 700
    lineHeight: 44px
    letterSpacing: -0.5px
  display-lg-mobile:
    fontFamily: "Archivo"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 36px
    letterSpacing: -0.25px
  headline-lg:
    fontFamily: "Archivo"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 34px
    letterSpacing: -0.25px
  headline-md:
    fontFamily: "Archivo"
    fontSize: 24px
    fontWeight: 600
    lineHeight: 30px
    letterSpacing: 0px
  title-lg:
    fontFamily: "Commissioner"
    fontSize: 22px
    fontWeight: 700
    lineHeight: 28px
    letterSpacing: 0px
  title-md:
    fontFamily: "Commissioner"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: 0px
  body-lg:
    fontFamily: "Commissioner"
    fontSize: 18px
    fontWeight: 400
    lineHeight: 26px
    letterSpacing: 0px
  body-md:
    fontFamily: "Commissioner"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 24px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Commissioner"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0px
  label-md:
    fontFamily: "Commissioner"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 18px
    letterSpacing: 0.25px
  mono-lg:
    fontFamily: "Spline Sans Mono"
    fontSize: 20px
    fontWeight: 700
    lineHeight: 24px
    letterSpacing: 0px
  mono-md:
    fontFamily: "Spline Sans Mono"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0px
  mono-sm:
    fontFamily: "Spline Sans Mono"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0px
```

## Layout & Spacing

The workstation uses a **Spacious Fixed-Max-Width Grid** (`max-width: 1200px` centered on desktop `1280px+`) on an `8px` base grid. Cards use generous `24px–32px` internal padding with `20px–24px` vertical gaps between patient cards and a maximum of 2 reading columns so referral physicians never squint at cramped data tables. All primary interactive controls (buttons, dropdowns, navigation switches) maintain a minimum `48px` (`48px–54px`) touch/click target height.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 16px
  gutter-card: 20px
  gutter-lg: 24px
  gutter-xl: 32px
  section: 40px
  page-margin: 32px
```

## Elevation & Depth

Hierarchy is conveyed through **clean surface contrast and crisp 1px borders** rather than heavy drop shadows. Pure white (`#FFFFFF`) cards sit directly on the soft mint-white (`#F6FAF7`) canvas, bounded by `1px solid #CBD5E1` borders. Modals and live WebSocket alert banners use a subtle, crisp elevation step and clear border definition without backdrop blur.

## Shapes

Corners are functional and calm: `8px` for inputs, dropdowns, and buttons; `12px` for patient cards and clinical panels; `9999px` (pill) strictly for status and NEWS2 tier badges.

```yaml
rounded:
  sm: 4px
  DEFAULT: 8px
  md: 12px
  lg: 16px
  full: 9999px
```

## Motion & Micro-interaction

Interactions are immediate and deterministic—no decorative loops or slow transitions. State changes on buttons and cards complete in `100ms`, while modals and live WebSocket `TRIAGE_ALERT` banners enter in `180ms` with a crisp deceleration curve.

```yaml
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 180ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 120ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

- **Tone:** Direct, clinical, and unambiguous. Every label communicates patient identity, clinical urgency, or the exact action to take.
- **Capitalisation:** Title Case for primary navigation and action CTAs (`Patient Roll`, `Scan Walk-In QR / NFC Card`, `Proceed to Patient Treatment`, `Prescribe`); Sentence case for clinical notes and alerts.
- **Terminology:** Always use `Patient Roll`, `Personal`, `NEWS2`, `Walk-In QR / NFC Card`, `ECDSA P-256 Verified`, `Prescribe`. Never use generic SaaS copy or marketing filler.
- **Numbers & Timestamps:** All vital signs, NEWS2 scores, wait durations (`Waiting 12 mins`), timestamps, and `RX-####` codes use `tabular-nums` in `Spline Sans Mono` for instant vertical scanning.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Select** → `@components/select.html` — `select-native`, `select-custom`
