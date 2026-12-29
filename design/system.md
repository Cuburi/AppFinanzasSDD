# Design system — AppFinanzasSDD

Source: `client/src/styles.css` (read-only; synced 2026-12-27). The file holds several `:root` blocks and later blocks override earlier ones; this document records the **effective (last-wins) values**, the "ww" teal/lime theme from the block at `client/src/styles.css:880`. The earlier blocks (default blue theme at line 1, green theme at line 78, lime/violet "Ledger" theme at line 617) are superseded and not used. `DESIGN.md` describes a lime/violet seed that the CSS no longer renders; the CSS wins here.

Theme: dark only (`color-scheme: dark`). Fonts declared: no web fonts.

## Colors

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `--ww-canvas` | `#101817` | App canvas | `client/src/styles.css:882` |
| `--ww-sidebar` | `#0b1212` | Navigation rail ground | `client/src/styles.css:883` |
| `--ww-surface` | `#172222` | Cards and working surfaces | `client/src/styles.css:884` |
| `--ww-surface-raised` | `#1d2b2a` | Raised surfaces, selected/hover rows, secondary buttons base | `client/src/styles.css:885` |
| `--ww-line` | `#2b3c3a` | Dividers and card borders | `client/src/styles.css:886` |
| `--ww-text` | `#f1f5ef` | Primary text and amounts | `client/src/styles.css:887` |
| `--ww-muted` | `#9baaa4` | Secondary text | `client/src/styles.css:888` |
| `--ww-teal` | `#6de1c3` | Primary action, active nav rule | `client/src/styles.css:889` |
| `--ww-lime` | `#d5f576` | Success and guidance accent | `client/src/styles.css:890` |
| `--ww-coral` | `#ff9d8b` | Danger accent | `client/src/styles.css:891` |
| `--color-bg` | `#101817` | Page background (= `--ww-canvas`) | `client/src/styles.css:893` |
| `--color-surface` | `#172222` | Card background (= `--ww-surface`) | `client/src/styles.css:894` |
| `--color-surface-raised` | `#1d2b2a` | Raised background (= `--ww-surface-raised`) | `client/src/styles.css:895` |
| `--color-surface-muted` | `#101918` | Recessed areas, progress tracks | `client/src/styles.css:896` |
| `--color-border` | `#2b3c3a` | Default border (= `--ww-line`) | `client/src/styles.css:897` |
| `--color-border-strong` | `rgba(109, 225, 195, .28)` | Strong border, input border | `client/src/styles.css:898` |
| `--color-text` | `#f1f5ef` | Text | `client/src/styles.css:899` |
| `--color-text-muted` | `#9baaa4` | Muted text | `client/src/styles.css:900` |
| `--color-text-subtle` | `#71837c` | Tertiary text (nav eyebrow); below body contrast, not for essential text | `client/src/styles.css:901` |
| `--color-primary` | `#6de1c3` | Primary button, progress fill | `client/src/styles.css:902` |
| `--color-primary-strong` | `#91ebd3` | Primary hover | `client/src/styles.css:903` |
| `--color-primary-contrast` | `#09231f` | Text on primary | `client/src/styles.css:904` |
| `--color-success` | `#d5f576` | Success text | `client/src/styles.css:905` |
| `--color-success-bg` | `rgba(213, 245, 118, .16)` | Success wash | `client/src/styles.css:906` |
| `--color-success-border` | `rgba(213, 245, 118, .34)` | Success border | `client/src/styles.css:907` |
| `--color-warning` | `#ffd17a` | Warning text | `client/src/styles.css:908` |
| `--color-warning-bg` | `rgba(255, 209, 122, .14)` | Warning wash | `client/src/styles.css:909` |
| `--color-warning-border` | `rgba(255, 209, 122, .32)` | Warning border | `client/src/styles.css:910` |
| `--color-danger` | `#ff9d8b` | Danger text | `client/src/styles.css:911` |
| `--color-danger-bg` | `rgba(255, 157, 139, .14)` | Danger wash | `client/src/styles.css:912` |
| `--color-danger-border` | `rgba(255, 157, 139, .34)` | Danger border | `client/src/styles.css:913` |
| `--color-neutral-bg` | `rgba(109, 225, 195, .08)` | Neutral pill and secondary button wash | `client/src/styles.css:914` |
| `--color-guidance` | `#d5f576` | Guidance accent | `client/src/styles.css:915` |
| `--field-bg` | `#141f1e` | Input background (literal in `.field input, .field select`) | `client/src/styles.css:1003` |
| `--field-text` | `#d5dfda` | Input text (literal) | `client/src/styles.css:1003` |
| `--scrim` | `rgba(0, 0, 0, 0.56)` | Dialog/drawer backdrop (literal on `.navigation-drawer::backdrop`) | `client/src/styles.css:776` |

`--field-bg`, `--field-text` and `--scrim` are names given here to literals the CSS uses without a custom property.

## Typography

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `--font-family` | `system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI Variable", "Segoe UI", sans-serif` | Root font stack (name given here) | `client/src/styles.css:3` |
| `--font-size-body` | `15px` | Body size, line-height `1.45` | `client/src/styles.css:926` |
| `--font-size-kpi` | `clamp(1.6rem, 4vw, 2.4rem)` | KPI/headline amounts | `client/src/styles.css:29` |
| `--font-size-label` | `12px` | Small labels and captions (most used literal) | `client/src/styles.css:957` |
| `--font-size-pill` | `13px` | Pill text, weight 750 | `client/src/styles.css:957` |
| `--font-size-brand` | `18px` | Brand name and section heads (weight 760, letter-spacing `-.03em`) | `client/src/styles.css:935` |
| `--font-size-card-amount` | `1.6rem` | Summary figure (weight 800, tabular numerals) | `client/src/styles.css:2104` |
| `--font-size-figure` | `1.2rem` | Secondary figure (weight 800, tabular numerals) | `client/src/styles.css:2114` |
| `--font-weight-button` | `850` | Buttons | `client/src/styles.css:944` |
| `--font-weight-field-label` | `700` | Small uppercase labels, letter-spacing `0.04em` | `client/src/styles.css:2103` |

Amounts use `font-variant-numeric: tabular-nums`.

## Spacing

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `--space-1` | `0.35rem` | Tight gaps | `client/src/styles.css:30` |
| `--space-2` | `0.75rem` | Compact gaps | `client/src/styles.css:31` |
| `--space-3` | `1rem` | Default padding | `client/src/styles.css:32` |
| `--space-4` | `1.5rem` | Section gaps | `client/src/styles.css:33` |
| `--space-5` | `2rem` | Large separation | `client/src/styles.css:34` |
| `--page-pad` | `clamp(22px, 4vw, 64px)` | Main horizontal padding (`.app-main`) | `client/src/styles.css:931` |
| `--sidebar-width` | `252px` | Navigation rail width | `client/src/styles.css:930` |
| `--card-pad` | `22px` | `.card` padding | `client/src/styles.css:943` |

`--page-pad`, `--sidebar-width` and `--card-pad` are names given here to literals the CSS uses without a custom property.

## Radius

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `--radius-sm` | `9px` | Fields, nav links | `client/src/styles.css:916` |
| `--radius-md` | `14px` | Panels, banners | `client/src/styles.css:917` |
| `--radius-lg` | `22px` | Hero surfaces | `client/src/styles.css:918` |
| `--radius-pill` | `999px` | Status pills | `client/src/styles.css:38` |
| `--radius-button` | `10px` | Buttons (literal) | `client/src/styles.css:944` |
| `--radius-card` | `17px` | `.card` (literal) | `client/src/styles.css:943` |

## Shadows

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `--shadow-card` | `0 18px 48px rgba(0, 0, 0, .24)` | Elevated surface (= `--ww-shadow`) | `client/src/styles.css:892` |
| `--shadow-card-resting` | `0 8px 30px rgba(0, 0, 0, .10)` | `.card` resting (literal) | `client/src/styles.css:943` |
| `--focus-ring` | `0 0 0 3px rgba(109, 225, 195, .36)` | Keyboard focus, applied as `box-shadow` on `:focus-visible` | `client/src/styles.css:920` |

## Motion

| Token | Value | Usage | Source |
| --- | --- | --- | --- |
| `--motion-color` | `120ms ease` | Button background, border and color transitions | `client/src/styles.css:944` |
| `--motion-press` | `100ms cubic-bezier(0.23, 1, 0.32, 1)` | Button `transform: scale(0.98)` on `:active` | `client/src/styles.css:664` |
| `--motion-drawer` | `220ms cubic-bezier(0.23, 1, 0.32, 1)` | Drawer transform; opacity `180ms ease` | `client/src/styles.css:773` |
| `--motion-easing` | `cubic-bezier(0.23, 1, 0.32, 1)` | Strong ease-out for movement | `client/src/styles.css:571` |

Stagger: none defined. Reduced motion (`@media (prefers-reduced-motion: reduce)`, `client/src/styles.css:825`): button transitions go to `0ms` and `transform: none`; transitions on the dashboard blocks go to `0ms`.

## Components

Rules read from `client/src/styles.css`; amounts always tabular numerals.

- **Button** (`.button`, line 944): `min-height: 44px`, `min-inline-size: 44px`, radius `--radius-button`, weight `850`. `primary` = `--color-primary` fill with `--color-primary-contrast` text, hover `--color-primary-strong`. `secondary` = `rgba(109, 225, 195, .08)` fill, border `rgba(109, 225, 195, .35)`, text `--ww-teal`. `tertiary` = transparent, border `rgba(109, 225, 195, .24)`, text `--color-text-muted`. Press scales to `0.98`.
- **Pill** (`.pill`, lines 263 and 957): radius `--radius-pill`, `13px`, weight `750`, `7px 10px` padding, 1px border. Tones `success`, `warning`, `danger`, `neutral` use the matching `--color-*`, `--color-*-bg` and `--color-*-border` tokens. Short, non-interactive state labels only; the leading dot is part of the pill (line 982).
- **Card** (`.card`, line 943): `--ww-surface` fill, 1px `--ww-line` border, `--radius-card`, `--card-pad` padding, `--shadow-card-resting`.
- **Field** (`.field`, lines 165 and 1003): label above the control, gap `--space-1`; input/select `min-height: 44px`, fill `--field-bg`, 1px `--ww-line` border, radius `10px`, padding `11px 12px`, text `--field-text`.
- **Navigation** (`.nav a`, line 934): radius `9px`, muted text, a teal bullet; active/hover `--ww-surface-raised` fill plus an inset 3px `--ww-teal` rule on the left; routes: Mes activo, Plantilla, Bolsillos, Deudas, Tarjetas de crédito, Cierre, Reportes.
- **Drawer** (`.navigation-drawer`, line 762): `min(24rem, 88vw)` wide, `--ww-surface` fill, strong border, backdrop `--scrim`, opens with opacity `180ms` and `translateX(1rem)` to `0` in `220ms`.
- **Feedback banner** (`.feedback-banner`, line 2074): neutral wash, 1px border, radius `--radius-md`, padding `14px 14px 14px 16px`, auto/1fr/auto grid.
- **Credit-card screen primitives** (lines 2101–2129): summary items and statements are bordered `--radius-md` panels; figures use uppercase 0.8rem labels and tabular numerals; the pending figure uses the warning wash and border.
- **Layout**: app shell is a grid of `--sidebar-width` rail plus `minmax(0, 1fr)` content; breakpoints in the source: `1119px`, `767px`, `390px`, `320px`.
