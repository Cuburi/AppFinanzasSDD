# Credit card statement payments and Spanish card screen

Branch: `feat/credit-card-statement-payments` (from `dev` 640fd29). v1.0 item 4 in `odd/tasks/personal-use-backlog.md` ("Credit cards: screen improvements and statement payments as one bounded piece of work").
Current capability (2026-12-03): cards can be created, edited, inactivated and reactivated; expenses link to a card (`Movement.creditCardId`); the last closed statement and the in-progress cycle are computed on every request from `closingDay`/`dueDay` (`server/src/modules/credit-cards/domain/statement-cycle.ts`) and never stored; no payments, no status, no history; the screen is in English.

## Specs

- S1 — Spanish card screen. Backlog: "Improve the credit-card screen and logic after reviewing its current capabilities and defining the desired changes." UI diagnosis: "Tarjetas: pantalla en inglés y estado vacío orientado a la API". All visible copy in Spanish (same tone as the app), amounts with the shared COP formatter, dates as calendar days, and an empty state that explains how to start ("Todavía no tenés tarjetas…") with card creation prioritized.
- S2 — Statement shows its payment situation. User choice "A + B (recomendada)": "Pantalla en español y útil, más pagos del extracto con parciales, estados y monto congelado." Per card: closed statement amount, cutoff date, due date, paid amount, remaining balance and status; plus the in-progress cycle amount.
- S3 — Register statement payments, partial allowed. Backlog: "Credit-card statement payments: keep the original statement amount and track paid amount, remaining balance, payment status and payment date through non-expense financial movements". A payment has amount and date (and optional note); several partial payments may be registered until the statement is fully paid; a payment above the remaining balance is rejected.
- S4 — Paying does not change available money. User choice "Solo registro (recomendada)": "No toca el disponible: el gasto ya se descontó al comprar con la tarjeta. Evita contar dos veces." Evidence: non-cash card expenses already count as month outflows when registered (`server/src/modules/monthly-cycle/balance-calculator.ts:42–45`).
- S5 — Frozen statement amount. Backlog: "keep the original statement amount". The closed statement amount is stored when the statement is first seen closed; later edits to old expenses do not change a stored statement.
- S6 — Status values: Pendiente (nothing paid, not overdue), Pago parcial, Pagado (paid ≥ amount), Vencido (today after the due date and not fully paid). A statement with amount 0 shows as "Sin consumos" and accepts no payments.
- S7 — History from now on. User choice "Desde que exista la función (recomendada)": "Se guardan los extractos que cierren de ahora en adelante; los anteriores no se reconstruyen." Stored statements per card are listed newest first with their payments.

## Contract (agent technical decisions)

- New tables (additive migration, no existing data rewritten): `CreditCardStatement` (id, creditCardId, periodStart, periodEnd, cutoffDate, dueDate as `@db.Date`, amount Decimal(12,2) ≥ 0, createdAt; unique `creditCardId + cutoffDate`) and `CreditCardStatementPayment` (id, statementId, amount Decimal(12,2) > 0, paidAt `@db.Date`, notes?, createdAt).
- Snapshot: when the current-statements read finds a closed period with no stored row, it inserts it with the computed amount (upsert on the unique key, so concurrent reads create one row). Documented trade-off: a read that persists a snapshot, because there is no scheduler.
- `GET /api/credit-cards/statements/current` keeps its existing fields and adds, on each card's closed statement, `id`, `paidAmount`, `remainingAmount`, `status` (`PENDING | PARTIAL | PAID | OVERDUE | NO_CHARGES`) and `payments`.
- `POST /api/credit-cards/statements/:id/payments` `{ amount, paidAt, notes? }` → 201 with the updated statement; uses the existing `Idempotency-Key` wrapper like other financial creates; 400 for invalid amount/date, 404 unknown statement, 409 when the amount exceeds the remaining balance or the statement has no charges. Spanish messages.
- `GET /api/credit-cards/:id/statements` → stored statements newest first with payments and status.
- No change to the monthly cycle, balances or reports (S4).

## Tasks

- [x] T1 — S3–S7 — inline (subagents unavailable) — server: migration, snapshot, status, payment endpoint, history endpoint; tests; docs. Commit: see git log (feat(credit-cards): freeze closed statements and register statement payments)
- [x] T2 — S1, S2, S3, S6, S7 — inline — client: Spanish screen, empty state, statement status/paid/remaining, "Registrar pago" form, history; tests. Commit: see git log (feat(credit-cards): show statements and payments in a Spanish card screen)
- [ ] T3 — S1–S7 — parent/verify — independent verification (Risk item 1: new stored data), full suites, e2e, screenshots, user validation in dev. Commit: —

## Log

- L1 — User: "okay vamos con el 5, que haremos ahí?" then "Lsito ya quedo, borra en local y arrancamos" (after merging PR #232).
- L2 — User decisions: payment effect "Solo registro (recomendada)"; scope "A + B (recomendada)"; history "Desde que exista la función (recomendada)".
- L3 — Out of scope: paying from a pocket, reconstructing past statements, card limits/available credit, interest, installments.
- L4 — T1 inline: explorer and worker subagents reported "unavailable" (not retried). RED: statement-status test (module missing), use-case tests (missing exports), routes 5/11 failing; GREEN credit-cards unit 30/30. Statement periods/status now use the Bogotá business day (`todayInBogota`) instead of the server's UTC date. Payments lock the statement row (`SELECT … FOR UPDATE`) and the use-case guard checks the remaining balance under that lock; snapshot creation tolerates a concurrent first read (unique key + P2002 fallback). Migration `20261203000000_credit_card_statements` applied to dev only; `migrate diff` vs dev shows only the pre-existing backfill-table drift. New PostgreSQL test `credit-card-statements.postgres.integration.test.ts` passes 1/1 in a disposable `credit_card_statements_t1_*` schema (concurrent reads → one row, frozen amount, concurrent 200k+200k payments on 300k → one accepted, movements and monthly availability unchanged, other owner → 404); it was written after the implementation, so no separate RED. Server build 0; suite 385/388 — the 3 failures are the isolation guards (2 guided-closure + the new test), each passing isolated. Product doc `docs/product/credit-cards.md`.
- L5 — Native review of the server commit (lineage `review-dce7a2c741d1fd62`) could not run: "Codex error: The 'gpt-6-astra' model is not supported when using Codex with a ChatGPT account." No reviewer ran; not retried. Independent verifier subagent also unavailable this session.
- L6 — T2 inline: page test rewritten in Spanish, RED 10/10 failing, GREEN 10/10; api test for payment Idempotency-Key and history. Client 306/306, typecheck 0, build 0, e2e 9/9. Dev check against the running app (dev DB): empty state; card "Visa Principal" + two October card expenses → closed statement $277.000 (21 oct–20 nov, due 28 dic); payment 100.000 sent twice with the same Idempotency-Key → one stored payment, status PARTIAL, pending $177.000; overpayment 177.001 → 409. Screenshots at 1440/390 reviewed; tightened paragraph spacing inside statement cards.
