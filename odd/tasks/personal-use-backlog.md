# Personal-use backlog

Use this file to capture real-use frictions and follow-up ideas before they become scoped issues/PRs.

## Agreed order

Goal (2026-11-26): reach a stable, frozen v1.0 to study, defend and include in a portfolio. User: "tengo que poder defender este proyecto a pezar de lo que hice con IA".

### v1.0 (frozen scope)

1. [x] Small daily-use fixes, together: translate server error messages, currency format while typing, collapsible pocket movements (PR #228).
2. [x] Decide the monthly-closure rule for overspent subcategories with positive general availability (`docs/product/monthly-closure.md`, "Decidido (2026-11-26)"): warn and confirm instead of blocking; negative availability also closes with confirmation, optional pocket cover, next month starts at $0; remove cover from another subcategory.
2b. [x] Implement the decided monthly-closure rule (PR #231).
3. [x] RM-027 UI diagnosis (2026-11-27, `docs/product/rm027-ui-direction-audit.md`).
3b. [x] RM-027 targeted fixes S1–S8 (`odd/tasks/rm027-v1-ui-fixes.md`).
4. [x] Credit cards: screen improvements and statement payments as one bounded piece of work (`odd/tasks/credit-card-statement-payments.md`; decided 2026-12-03: payment is a record only, A + B scope, history from now on).
5. [x] Freeze v1.0: README, seed/demo data (never personal data), screenshots or demo, architecture and decision docs (`odd/tasks/v1-freeze.md`).

### v1.1 (public roadmap, after v1.0)

- [x] Priority (2026-12-27): credit cards beyond the v1.0 basics. User: "de la 1.1 hay algo prioritario y es tarjeta de credito, hoy es muy basico y necesito mejorar, por ejemplo poder registrar gastos a x cuotas y poder saber cuantas cuotas he pagado, saber que ya page el mes y estoy a paz, cunto pago ese mes y demás".
- Recurring expenses and recurring incomes together.
- Excel export last, so it includes the data added by the previous items.
- Priorities among the items below are still to be decided by the user (2026-12-28: "tambien anotalo y ya luego decidimos prioridades").

## Inbox

- [ ] Recurring expenses.
- [x] Translate server error messages shown to the user (some arrive in English, e.g. "Insufficient funds for this pocket deposit.").
- [x] Format money inputs as currency while typing (thousands separators as the user types, keeping the stored value exact). User report: "que lo campos de dinero, me gustaria que tenga formato de moneda a medida que se vaya copiando".
- [x] Pockets screen: let each pocket collapse/expand its movements instead of always showing them, so the page stays short as movements accumulate. User report: "que en la pantalla de bolsillos pueda hacer wrap a cada bolsillo y no siempre esten los movimientos porque cuando ya llevo varios empieza a hacer largo esa pantalla".
- [x] (PR #236: installments, item payments, redesigned screen) Improve the credit-card screen and logic after reviewing its current capabilities and defining the desired changes.
- [ ] Recurring incomes.
- [ ] Export data to Excel.
- [x] (v1.0 PR #233; installments in PR #236) Credit-card statement payments: keep the original statement amount and track paid amount, remaining balance, payment status and payment date through non-expense financial movements (deferred decision; pairs with the credit-card improvement above).
- [x] (done 2026-11-27) RM-027 UI direction audit (issue #195): read-only, screen-by-screen UI diagnosis from a usage perspective (findings per screen plus a prioritized direction for later redesign work), done before any redesign. Checklist and scope live in `odd/tasks/rm027-ui-direction-audit.md`.
- [ ] Debts that move money. Today debts are a record only (no Movement, no effect on Disponible, subcategories or pockets). Idea: paying a debt I owe chooses the source like card installments (current month + subcategory, pocket, external); a payment I receive chooses where it goes (month income, pocket, external). Also missing: edit/delete debts and payments, payment dates in the list, totals "debo / me deben", optional due date, reject future payment dates. Define the rules with the user before code. User (2026-12-28): "Si, tambien anotalo y ya luego decidimos prioridades".
- [ ] Credit-card look customization (low priority). User (2026-12-28): "me gustaria que la tarjeta se pudiera personalizar con el color y que tales pero bueno eso luego no es tan importante".
- [ ] Credit-card technical follow-ups from PR #236 reviews: N+1 queries in statement history, sequential installment updates on pay-off (up to 120), a card-expense delete racing an uncommitted payment can still hit the foreign key, years below 100 in `Date.UTC`.
- [ ] Production smoke test of a statement payment with installments once the first real installment purchase reaches a cutoff (recorded in PR #237).

### User reports — monthly-use review

Additional report: "Me falto algo, el hacer un deposito a un bolsillo el campo de monto es mas pequeño que los demas, mejorar eso tambien"

1. "Mejorar las alertas de exito y error, solo son un texto verde"
2. "Intente guardar gastos el 31 de Oct y me decia que deberia de estar linkeado al mes activo que wefectivamente era octubre pero el 30 si me dejo, sospecho que son los meses que tienen 31 dias"
   - Resolved by storing business dates as calendar days (`odd/tasks/date-only-business-dates.md`, branch `feat/date-only-business-dates`). Root cause: month validation used the UTC instant, so any month's last day from 19:00 in Colombia (UTC-5) fell into the next month.
3. "Mejorar ui y logica del apartado del credit card (recurdame que permite hacer ahora mismo en este aspecto)"
4. "Mejorar pantalla de cierre de mes y lógica porque no se si siempre convenga que el mes quede en 0, me refiero si me sobro plata pero que no ira a ningun bolsillo"

## Recently resolved / no longer pending

- [x] Success and error feedback: one shared inline `FeedbackBanner` (icon, title, tinted background, close button; success auto-dismisses after 6s, errors persist) across all pages, message texts unchanged. Approved artboard `design/feedback-messages/01-inline-banner.html`. Issue #225. Client 276/276, TypeScript, build and Chromium 1440/320 passed.

- [x] Pocket deposit form: amount field at full field width (withdrawal amount too) and a “Usar máximo disponible” shortcut that fills the selected subcategory or month available amount without saving. Issue #223, PR #224. Client 267/267, TypeScript, build, Playwright 8/8 and Chromium 1440/320 passed; CI green.

- [x] Implement guided monthly closure with carry-all, exclude-all or exact split of surplus, persisted closure history and one-time opening balance distinct from income; preserve physical cash separately. Approved artboard: `design/monthly-closure/02-guided.html`; implementation/evidence: `odd/tasks/guided-monthly-closure.md`. Full server 353/353, full client suite, TypeScript/build and Chromium 1440/320 passed. Independent verification PASS: 50 focused tests, 15 PostgreSQL/HTTP probe groups and 19 baseline response comparisons; no blockers. Canvas handoff implemented. Delivered on `feat/guided-monthly-closure` in four commits; native review approved the three code commits with exact acknowledgement, and the evidence-only commit was approved but its acknowledgement was blocked by a review-tool defect (accepted by user disposition). No personal database migration.

- [x] Fix month-end expense-date rejection caused by local/UTC mismatch after 19:00 in Colombia, not by 31-day months. Expense-only explicit-offset submission and calendar-month validation preserve the real instant and boundary edit round trips. RED observed; focused server 24/24, full client 249/249, TypeScript, write-free production build, and isolated Chromium submission passed. Full server suite passed 342/342 with zero failures/skips using child-only dev PostgreSQL configuration (`postgres-dev`, port 5433, database `appfinanzas_dev`), resolving the six previous profile-dependent failures. Root `.env` and personal profile/data remained unchanged. Native assessment was unavailable due to undeclared untracked files; no review started.

- [x] Prevent the expense registration form layout from breaking when expenses are expanded. The expense form keeps its intrinsic height and draft values through ledger expansion, entry details, and collapse. Verified with Chromium at 320px and 1280px, existing expense filters, 21 visual contracts, TypeScript, and production build. Full client suite was not rerun after its earlier timeout. Native read-only assessment subsequently passed with explicit intended-untracked scope: medium risk, 10 paths / 320 changed lines, review not due (under budget).

- [x] Add filters for the expense list and clearly show the date each expense occurred, not just the time. Verified with 66 focused tests, TypeScript, production build, and a Chromium browser test at 320px and 1280px. Full client suite timed out. Native read-only assessment subsequently passed with explicit intended-untracked scope: medium risk, 10 paths / 320 changed lines, review not due (under budget).

- [x] Active Month layout regression.
- [x] Basic COP amount normalization and formatting.
- [x] Pocket external deposits and withdrawals/spending.
- [x] Pockets UI polish.
- [x] Collapsible Template categories.
- [x] Category/subcategory selection clarity.
- [x] Main card spacing, padding, and border polish.
- [x] Movement date/time daily-use polish.
- [x] Responsive menu trigger and drawer polish.
- [x] Active Month category editor and explicit Template propagation.

## Notes

- Keep new entries short and concrete.
- Promote an item to a GitHub issue only when we choose to implement it.
- Group related small frictions into one issue/PR only when they share the same user workflow.
