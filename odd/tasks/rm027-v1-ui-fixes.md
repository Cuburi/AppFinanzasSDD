# RM-027 v1.0 UI fixes

Branch: `feat/rm027-v1-ui-fixes` (from `dev`). v1.0 item 4 in `odd/tasks/personal-use-backlog.md`.
Targeted fixes from the 2026-11-27 screenshot diagnosis (`docs/product/rm027-ui-direction-audit.md`, section "Diagnóstico v1.0 (2026-11-27)"). No redesign, no navigation change, no global CSS refactor; credit cards are out of scope (own v1.0 item).

## Specs

- S1 — Mes activo mobile movements readable. User choice: "1. Movimientos legibles en el celular (M)" — "Mes activo: una disposición móvil clara para ícono, descripción, fecha e importe." Evidence: at 390 px "Libro finanzas" wraps letter by letter in a narrow column while the amount keeps the width (`active-month-mobile.png`; cause `client/src/styles.css:871–873`, `1430–1438`, `1603–1607`).
- S2 — Reports in Spanish with COP format. User choice: "2. Reportes en español y formato COP (M)" — "Traducir, usar $ 1.234.567, explicar bien el disponible y no pintar de rojo el gasto normal." Evidence: English labels, `ACTIVE`, `$1545100.01` from a local `toFixed(2)` formatter (`client/src/pages/ReportsPage.tsx:8`), "Money available after planning" (`:113`), red for ordinary spend (`:129–133`).
- S3 — Debts form and summary. User choice: "3. Deudas: formulario y resumen (M)" — "Formulario alineado, estado traducido, saldo pendiente destacado y pago plegado." Evidence: cramped desktop form cutting "Yo debo a alguien" (`client/src/pages/DebtsPage.tsx:114–140`), `Estado: OPEN`, payment fields always open (`:154–210`). Keep "Yo debo / Me deben" visible.
- S4 — Template mobile labels and headers. User choice: "4. Plantilla en celular: etiquetas y cabeceras (S/M)" — "Mostrar qué es cada campo en móvil y que el subtotal no compita con el nombre." Evidence: column headers hidden (`styles.css:1944`) and per-field labels `sr-only` (`TemplatePage.tsx`); summary stays horizontal flex (`styles.css:1909`, `1941–1942`).
- S5 — Save template reachable. User choice: "5. Guardar plantilla más accesible (M)" — "Botón de guardar arriba o barra fija; hoy está al final de 5.773 px en el celular."
- S6 — Folded movement filters and honest status chip. User choice: "6. Filtros plegados y cambiar 'Mes seguro' (M)" — "Filtros de movimientos plegados por defecto; 'Mes seguro' pasa a 'Disponible positivo'." Show an indicator when filters are applied. Chip logic: `client/src/pages/ActiveMonthPage.tsx:674–678` (positive availability only).
- S7 — Pockets list first. User choice: "7. Bolsillos: el listado primero (M)" — "Plegar crear/ingresar/retirar para ver los saldos sin bajar tres formularios." Evidence: forms precede the list (`client/src/pages/PocketsPage.tsx:292–390`); duplicated balance (`:421–425`) is in scope only if trivial.
- S8 — Reports deviations first. User choice: "8. Reportes: desvíos primero (M)" — "Mostrar arriba las subcategorías pasadas del presupuesto y plegar las listas largas." Order at `ReportsPage.tsx:138–145`; all data stays available.

Every fix keeps financial behavior and API contracts unchanged.

## Tasks

- [x] T1 — S1, S6 — worker — Mes activo (mobile movements, folded filters, status chip). Commit: see git log (fix(ui): make active-month movements readable on mobile)
- [x] T2 — S2, S8 — worker+parent — Reportes (Spanish, COP, availability copy, neutral spend color, deviations first). Commit: see git log (fix(ui): show reports in Spanish with COP amounts and deviations first)
- [x] T3 — S3 — worker — Deudas. Commit: see git log (fix(ui): align the debt form and highlight remaining balances)
- [x] T4 — S4, S5 — worker — Plantilla mobile labels/headers and reachable save. Commit: see git log (fix(ui): label template fields on mobile and add a top save action)
- [x] T5 — S7 — worker — Bolsillos list first. Commit: see git log (fix(ui): show pocket balances before the pocket forms)
- [x] T6 — S1–S8 — parent — screenshot comparison 1440/390, full client suite, e2e, typecheck, build. Commit: see git log (test(e2e): open folded ledger filters before using them)

Workers run one at a time: all units touch `client/src/styles.css`.

## Log

- L1 — User: "Okay ahora vamos con lo de la ui, verdad?" (v1.0 item 4: RM-027 diagnosis, then targeted fixes).
- L2 — Diagnosis: 14 full-page screenshots (1440 and 390) of the running app against the dev database; explorer review plus parent spot check of S1 (confirmed letter-by-letter wrapping). Earlier audit: availability hero, template purpose and closure steps resolved; flat navigation and generic rows still valid; "Prototype D only documentation" and "deficits block closure" obsolete.
- L3 — User selected all eight fixes (S1–S8) for v1.0. Left for later: full redesign, navigation taxonomy, global CSS/primitive refactor, new charts, closure cosmetic tweaks; credit cards handled by their own v1.0 item.
- L4 — T1: RED 4 failed/293 passed; GREEN client 297/297, typecheck 0, visual-system contract 21/21. At 390 px movements readable (page 4199→3100 px); desktop rows unchanged. Parent spot-checked the after screenshot.
- L5 — T2: first worker run aborted mid-task; second worker stalled 30 min on a permission prompt (screenshots outside the worktree). Parent verified the partial edits: RED 7/8 failing against HEAD ReportsPage.tsx, GREEN 8/8; client 299/299, typecheck 0. Screenshot: Spanish copy, `$1.545.100 COP`, "Desvíos del presupuesto" first, long lists folded; desktop page 4170→1674 px. Later workers skip screenshots; the parent captures them.
- L6 — T3: RED 4 failed/295 passed; GREEN client 299/299, typecheck 0. Status mapping OPEN→"Pendiente", PAID→"Pagada". Parent visual check found status/balance pills stretched full width; fixed with `justify-items: start` on `.debt-card` (payment disclosure kept full width); rechecked at 1440/390. Note: StatusPill aria-labels still start with English "Danger/Warning/Success" (pre-existing, follow-up).
- L7 — T4: S5 option = top save action sharing submit, saving state and feedback (no overlay). RED 2 failed/299 passed; GREEN client 302/302, typecheck 0. Parent visual check at 390: top "Guardar plantilla", visible field labels, subtotal on its own line; mobile page 5773→7241 px (visible labels), desktop 2743→2809 px. Dev server restarted after a session restart.
- L8 — T5: forms folded behind "Crear bolsillo", "Registrar ingreso externo", "Registrar retiro o gasto" (aria-expanded); duplicate "Balance" pill removed (same `pocket.balance` as "Saldo disponible"). RED 16 failed/287 passed; GREEN client 303/303, typecheck 0. Parent visual check at 390: first balance visible on load; mobile page 3555→1937 px, desktop 2132→1395 px.
- L9 — T6: client 303/303, typecheck 0, build 0. E2E first run 6/9: three specs expected "Filtrar por categoría" visible on load, which S6 folded by default (intended change, not a regression); specs now open "Filtrar gastos" first as a user would → 9/9. Per-page visual checks recorded in L4–L8. Feature closed.
- L10 — User validation in dev: "si ya acabe todo y lo veo bien". One adjustment requested on Bolsillos: a single open form left dead space beside it → `.pockets-action-grid` now `repeat(auto-fit, minmax(min(100%, 24rem), 1fr))` (one open form spans full width, two sit side by side, mobile one column); visual contract updated; commit b8abd2e. Final: client 303/303, typecheck 0, build 0, e2e 9/9.
