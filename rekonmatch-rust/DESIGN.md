# RekonMatch Design System (Impeccable — Operate Mode)

## Mode & Intent
- **Surface Mode:** `Operate` (desktop financial & tabular data reconciliation tool).
- **Guiding Principles:** Scanability, single-elevation clarity, tabular numeral alignment, zero decorative glassmorphism or gradient noise, and instant visibility of workspace state (primary/secondary row counts and link status).

## Surface Hierarchy & Palette
- **Ground (`--background`):** Subtle cool-neutral canvas in Light (`210 20% 98%`) and deep slate-obsidian in Dark (`222 18% 9%`).
- **Workspace Panels (`--card`):** Elevated flat surface with a single 1px border (`--border`) and subtle `shadow-sm` (`rounded-xl` / `12px`).
- **Brand Accent (`--primary`):** Olive-lime tailored for high contrast (`>= 4.5:1`) across Light and Dark themes, plus Pink theme preservation.
- **State Tints:**
  - Not found: `bg-destructive/10`
  - Duplicate criterion: `bg-amber-500/12` with high-contrast amber foreground.

## Typography & Browser Surfaces
- **Font Stack:** `"Inter", "Segoe UI", system-ui, -apple-system, sans-serif`.
- **Headings:** Tight `-0.02em` tracking with `text-wrap: balance`.
- **Numerals:** `font-variant-numeric: tabular-nums` enforced on all tables, row counters, and progress readouts.
- **Native Chrome Polish:** Custom themed `::selection`, `caret-color`, and slim scrollbars matched to active theme tokens.
