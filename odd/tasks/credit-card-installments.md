# Credit-card installment purchases (v1.1)

Branch: `feat/credit-card-installments` (from `dev`, not created yet). v1.1 priority in `odd/tasks/personal-use-backlog.md`.
Status: specification for user review — no code until the user approves it ("Solo el documento primero"). Open questions Q1–Q6 resolved 2026-12-27 (S9–S15).

## Specs

- S1 — Installment purchases. User: "poder registrar gastos a x cuotas". A card purchase can be registered with N installments. Interest: "Sin intereses por ahora (recomendada)" — "Solo capital: total / cuotas. Más simple; los intereses quedan para después."
- S2 — Single-installment purchases keep the v1.0 behavior. User choice: "Igual que hoy (recomendada)" — "Restan completas del mes de compra, como en v1.0; el modelo nuevo es solo para 2+ cuotas."
- S3 — A purchase with 2 or more installments does not reduce the budget when registered; each installment payment does. User: "Que pueda elegir, puede que el pago de la cuota provenga del mes actual, de un bolsillo o de un pago exterior que no este en la app".
- S4 — The funding source is chosen on every payment. User choice: "Al pagar cada mes (recomendada)" — "Cada vez que registrás el pago elegís la fuente; un mes del mes, otro de un bolsillo." Sources:
  - current month: reduces the active month's Disponible in a subcategory chosen on that payment — user choice: "La elijo en cada pago" — "Al registrar el pago escogés la subcategoría.";
  - pocket: reduces that pocket's balance;
  - external: marks the installment paid without changing any balance in the app.
- S5 — Installments paid and remaining. User: "poder saber cuantas cuotas he pagado". Each installment purchase shows installments paid, remaining, and the amount still owed.
- S6 — Purchases already in progress. User choice: "Sí, con cuotas ya pagadas" — "Registrar la compra original indicando cuántas cuotas ya pagaste, sin tocar meses cerrados." The installments already paid count as paid and change no month or balance.
- S7 — Amount due this month. User: "cunto pago ese mes". A statement's amount due is the single-installment purchases of its period plus the installments that fall in that statement.
- S8 — Paid-in-full status. User: "saber que ya page el mes y estoy a paz". User choice: "Ambos, separados (recomendada)" — "Extracto del mes pagado completo + aparte la deuda total pendiente (cuotas por venir)."

- S9 — One statement payment, source only for installments. User choice: "Un pago, fuente solo para cuotas (recomendada)" — "Pagás el extracto; el formulario te pide fuente (mes+subcategoría, bolsillo, externo) solo para los $300.000 de cuotas." Partial payments mark items. User: "Pero la app deberia de saber que compras son a 1 cuota es decir un gasto normal y cual es una cuota"; choice: "Marcás los ítems que pagás (recomendada)" — "El pago lista compras a 1 cuota y cuotas del extracto con casillas; marcás cuáles cubre y solo las cuotas piden fuente."
- S10 — Rounding. User choice: "Iguales al peso, ajuste en la última (recomendada)" — "$333.333 + $333.333 + $333.334."
- S11 — First installment. User choice: "El corte que incluye la compra (recomendada)" — "Corte 6 feb (período 7 ene–6 feb); cuota 2 en el corte 6 mar, etc. Como cobra el banco normalmente."
- S12 — Pay off a purchase. User choice: "Sí, saldar la compra entera" — "Un botón para pagar todo lo restante de la compra." Source: "Igual que una cuota (recomendada)" — "Elegís fuente: mes+subcategoría, bolsillo o externo, para todo lo restante."
- S13 — Corrections. User choice: "Solo borrar sin pagos (recomendada)" — "Editar/borrar libre mientras no tenga pagos registrados en la app; con pagos queda bloqueada."
- S14 — Frozen statements. User choice: "No, quedan como están (recomendada)" — "Las cuotas entran solo en extractos que se cierren después; compras viejas se cargan como 'en curso' (S6)."
- S15 — Registering from the active month. User: "ahora no se si cuando registremos un gasto coin tarjeta haya se pregunte si es a cuotas y si el primer pago deberia salir del mes actual o trambien se puede preguntar"; choice: "Solo cuántas cuotas (recomendada)" — "Campo 'Cuotas' (1 por defecto). Con 2+ no resta del mes; la fuente se elige al pagar cada cuota, incluida la primera."

## Design notes (for T1)

- v1.0 statement payments are amount-based (`CreditCardStatementPayment.amount`, partial allowed). S9 moves to item-based payments; existing v1.0 payments on frozen statements stay valid as they are (S14). How amount-based history and item-based payments coexist is decided in T1's design.
- T1 design (parent, 2026-12-27):
  - New tables `CreditCardInstallmentPurchase` (owner, card, description, total, installment count, purchase date, installments paid before tracking) and `CreditCardInstallment` (purchase, number 1..N, amount, statement cutoff date, paid date, paid-before-tracking flag). Not a `Movement`: registering does not touch the month (S3). Additive migration. T3 adds the payment-source fields.
  - Installment k falls on the k-th cutoff on or after the purchase date (S11), using the card closing day clamped to the month like statements do.
  - Amounts: floor(total / N) to the peso, the last installment takes the difference (S10).
  - Validation: total > 0; N integer 2–120; installments paid before 0..N-1; purchase date not after today (Bogotá); card active.
  - Installments 1..X of an in-progress purchase are marked paid before tracking, with no balance effect (S6).
  - HTTP: `POST /credit-cards/:id/installment-purchases` (Idempotency-Key), `GET /credit-cards/:id/installment-purchases` (paid, remaining, owed per purchase), `PATCH` and `DELETE /credit-cards/installment-purchases/:purchaseId` refused with 409 once an installment was paid in the app (S13).
- Pocket and current-month sources must reuse the existing pocket withdrawal and expense rules (mutable active month, sufficient pocket funds, idempotency).

## Tasks

- [x] T1 — S1, S2, S5, S6, S10, S11, S13 — parent + worker (context backstop); Risk: item 1 (new tables and migration) — data model and registration of installment purchases (including in-progress ones), installments paid/remaining/owed; migration, server tests, product doc. Commits: 07458e1, 3dfde76, and the verify follow-up commit (see git log)
- [ ] T2 — S7, S8, S14 — route TBD — statements include the installments of their cycle; total card debt; paid-in-full status. Commit: —
- [ ] T3 — S3, S4, S9, S12 — route TBD — pay statement items (single purchases and installments, item-based) and pay off a purchase, choosing the source for installments (current month + subcategory, pocket, external) with the matching balance effect; idempotent. Commit: —
- [ ] T4 — S1, S4, S5, S8, S9, S12, S15 — route TBD — "Cuotas" field in the active-month expense form; credit-cards screen: register installment purchase, progress per purchase, payment form with source, paid-in-full view; client tests and e2e. Commit: —

## Log

- L1 — User (2026-12-27): "Bueno de la 1.1 hay algo prioritario y es tarjeta de credito, hoy es muy basico y necesito mejorar, por ejemplo poder registrar gastos a x cuotas y poder saber cuantas cuotas he pagado, saber que ya page el mes y estoy a paz, cunto pago ese mes y demás"
- L2 — Exploration (v1.0.0 code): no installment concept. A card purchase is an `EXPENSE` `Movement` with `creditCardId`, fully deducted from the purchase month (`server/src/modules/monthly-cycle/.../balance-calculator.ts`); statements (`CreditCardStatement`) sum card expenses in the cycle window and freeze on first closed read; payments (`CreditCardStatementPayment`) are records, not movements, and do not touch Disponible. Installments and interest were explicitly out of scope in `odd/tasks/credit-card-statement-payments.md` L3. Pending from that feature: `paidAt` accepts future or pre-period dates; a failed snapshot write breaks the whole read.
- L3 — User decisions: interest "Sin intereses por ahora"; paid-in-full "Ambos, separados"; in-progress purchases "Sí, con cuotas ya pagadas"; budget impact "Que pueda elegir…" (S3); source chosen "Al pagar cada mes"; current-month subcategory "La elijo en cada pago"; single installment "Igual que hoy".
- L4 — User chose "Solo el documento primero": write this spec for review before any code.
- L5 — User resolved Q1–Q6 and two follow-ups (2026-12-27): see S9–S15. Q1 follow-up on partial payments: the user noted the app must know which items are single purchases and which are installments, and asked whether the active-month expense form should ask for installments and the first payment source; resolved as item-based payments (S9) and a "Cuotas" field only (S15).
- L6 — User: "Arranca". T1 started on `feat/credit-card-installments` (from the docs branch). Parent wrote the domain plan (RED: module missing; GREEN 9/9), `cutoffDatesFrom`, schema, migration, port and Prisma repository. Context backstop reached: worker wrote use cases, HTTP, wiring, tests and docs (RED use cases 1/1 failing, routes 8/8 failing; GREEN credit-card tests 67/67). The root env file was on the personal profile: client generated with `npx prisma generate` (no DB access); user switched to dev ("Hecho") and gave the dev URL.
- L7 — T1 DB evidence (disposable schemas `credit_card_installments_t1_*`, `credit_card_statements_t1_*`, dropped afterwards): all migrations applied; installments and statements PostgreSQL tests 1/1 each; migrate diff migrated schema vs `schema.prisma` differs only by pre-existing `MonthlyLedgerBackfillControl/Row` (migration 20260729190000, not T1). Server suite 416/420 (4 = PostgreSQL isolation guards on schema public); tsc 0.
- L8 — Commits 07458e1 (persistence, Risk item 1) and 3dfde76 (use cases, HTTP, docs). Slice boundary: T1 = these two commits (~1,260 lines with tests). Native review `review-9fa45a5d6f9d1ca4` (risk, resilience, reliability; escalated item 1) approved and acknowledged. Advisory follow-ups: R3 the injected-instant path of `businessToday` uses the UTC date and its test does not discriminate (production uses `todayInBogota()`); R4 the idempotent POST swallows unexpected errors without logging (same as the statement-payment route).
- L9 — Independent verify (Risk item 1): PASS for S1, S2, S3 (registration side), S5, S6, S10, S11, S13; no blocking defects; credit-card tests 67/67, brute-force rounding sweep N=2..120 clean. Applied: its two regression tests (S10 cents/sum, S11 cutoff-day edges), integer-safe division for the regular installment, `PATCH` doc lists the inactive-card 400. Credit-card tests 69/69, tsc 0. Open follow-ups: years below 100 map to 19xx in `Date.UTC` (same as existing `clampedUtcDate`); a stored idempotent 400 replays after reactivating the card (same as statement payments); past purchases may declare fewer paid-before installments than elapsed cutoffs (allowed by the spec).
