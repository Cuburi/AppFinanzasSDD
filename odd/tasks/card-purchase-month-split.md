# Split a card purchase between this month and the next

Branch: `feat/card-purchase-month-split` (from `docs/backlog-debts-and-card-follow-ups`, which is from `dev` 53a4c43).
Priority: next (user, 2026-12-29: "Sí, es lo próximo", before debts, recurring items and Excel export).
Status: specification complete (S1–S10); implementation next.

## Specs

- S1 — Split a single-installment card purchase across two months. User: "si mis fechas son 15 de corte y 4 de pago y a mi me pagan mensual, entonces por ejemplo hoy hago una compra de 100k y eso lo quiero pagar con 50 del actual de este mes y 50 del otro, como puedo expresar eso en la app". The user registers one card expense for the full amount and chooses how much reduces the current month and how much the next month.
- S2 — Only this month and the next. User: "Seria solo este y el proximo porque esto lo hago es para aprooechar las fechas de la tarjeta, pero ya varios meses pues no daria".
- S3 — The next month's subcategory is chosen when registering. User choice: "La elijo al registrar" — "Al repartir elegís la subcategoría de cada parte."
- S4 — The card statement is unchanged: the purchase counts once, for its full amount, in the statement of its period (the bank charges it together).
- S5 — The next month's part is proposed, not automatic, and the user confirms it. User: "Seria propuesto... pero claro debe de a ver una validación que obligue de cierta manera, porque claro volviendo al mismo ejemplo si lo proponemos que cree el otro gasto de 50k pero no lo hago, al momento de ir a pagar la tarjeta es como si estuviera pagando 100k que en realidad no estan, solo estan 50k".
- S6 — Enforcement. User choice: "Sí, esa regla" — "Pendiente visible al abrir el mes; Disponible ya descontado; no se puede cerrar el mes ni pagar ese extracto sin resolverlo (aplicar en el mes o desde un bolsillo)." In detail:
  - when the next month is open, the pending part is shown prominently with its purchase, amount and subcategory;
  - resolving it: "Aplicar" records the expense in that month (in the chosen subcategory, changeable at that moment), or "Pagar desde un bolsillo" withdraws it from a pocket;
  - while pending, that month's Disponible already shows it deducted ("incluye $X pendientes");
  - that month cannot be closed while a pending part is unresolved;
  - the card statement that contains the purchase cannot be paid while its pending part is unresolved.

- S7 — Corrections (Q1). User choice: "Libre mientras esté pendiente (recomendada)" — "Mientras la parte del mes siguiente siga pendiente, editás o borrás todo. Ya aplicada, monto, fecha y tarjeta quedan bloqueados; descripción y subcategorías se pueden cambiar."
- S8 — Paying the statement before the next month is open (Q2). User: "Resolver dede bolsillo o pago extra que no esta en la app". The statement payment offers to cover the pending part from a pocket or as external money (outside the app, no balance change); without either, it asks to open the next month first.
- S9 — Which purchases (Q3). User choice: "Solo con tarjeta y del mes activo (recomendada)" — "Solo gastos con tarjeta a 1 cuota, con fecha en el mes activo. Efectivo y compras de meses cerrados no."
- S10 — Amounts (Q5). User choice: "Escribo lo de este mes" — "Viene con la mitad por defecto y lo podés cambiar; el resto va solo al mes siguiente." Both parts must be greater than zero; the default half is rounded to the peso.

## Design notes (parent, 2026-12-29; the T1 worker confirms the monthly-cycle contracts before coding)

- The purchase stays one `EXPENSE` `Movement` for the full amount with `creditCardId` in its month, so statements keep counting it once (S4, no credit-card statement change).
- New table (additive migration), e.g. `CardPurchaseSplit`: expense movement (unique), next-month amount, next-month subcategory reference, status (`PENDING` | `APPLIED` | `POCKET` | `EXTERNAL`), resolution movement (nullable), resolved date. Month subcategories are created per month at opening, so the next-month subcategory is stored as a template subcategory reference (or the field the opening uses to map subcategories) and mapped to the next month's subcategory when it is applied, changeable at that moment (S3, S6).
- Purchase month: its balance counts only the current part. The balance calculator gives back the deferred amount to the month outflows and to the purchase subcategory. This touches shared balance code used by every month view and closure (high-risk item 3): pin existing behavior with tests and a differential check.
- Next month: pending splits whose purchase month is the previous month are listed; Disponible shows them deducted while pending (S6); closing that month is refused while any is pending (S6). Resolving: apply = `EXPENSE` without `creditCardId` in the chosen subcategory; pocket = pocket withdrawal; external only from the early statement payment (S8). Reuse the T3 funding service (`server/src/modules/monthly-cycle/workflows/funding-service.ts`) in one transaction.
- Statement payment (credit-cards): refused while a purchase of that statement has a pending split, unless the payment resolves it from a pocket or as external (S8). The credit-cards module reads pending splits through a port (no monthly-cycle import into credit-cards domain).
- Editing/deleting the purchase: free while pending (deleting removes the split); after resolution amount, date and card are locked (S7). Only card expenses at 1 installment dated in the active month (S9). Amounts: this-month part typed, default half rounded to the peso, both parts > 0 (S10).

## Tasks

- [ ] T1 — S1–S4, S7, S9, S10 — route TBD — data model and registration of a split card purchase (current part deducted, next part stored as pending with its subcategory), month view showing the commitment; migration, tests, docs. Commit: —
- [ ] T2 — S5, S6, S8 — route TBD — pending part in the next month: shown, deducted from Disponible, resolve by applying in the month or from a pocket; month closure and statement payment blocked while pending. Commit: —
- [ ] T3 — S1, S3, S5, S6, S8, S10 — route TBD — UI: "Repartir entre meses" in the card expense form, commitment in the current month, pending banner and resolve flow in the next month, blocked closure/payment messages. Commit: —

## Log

- L1 — User (2026-12-29): "Una cosa que creo que nos falto y es algo urgente y es por ejemplo si mis fechas son 15 de corte y 4 de pago y a mi me pagan mensual, entonces por ejemplo hoy hago una compra de 100k y eso lo quiero pagar con 50 del actual de este mes y 50 del otro, como puedo expresar eso en la app"
- L2 — Current behavior (v1.0 rule, unchanged by installments): a single-installment card purchase reduces the whole amount from its purchase month; statement payments for purchases do not touch any month. Workaround today: two card expenses of half each, the second dated in the next month within the same statement period. Registering it in 2 installments is wrong: the app would put half in each of two statements while the bank charges it once.
- L3 — User on the options: "Es que realemnte no funciona ninguna porque el ejemplo que te di, registro 100,000 un gasto con tarjeta, pero me va a descontar todo del mes actual y yo quiero haacer es 50 este mes y 50 el otro, pero claro no se como lo podriamos hacer, si valga la pena". Clarified as "Repartir entre meses" on one card expense; the user wanted it validated as automatic vs. proposed: "Si seria validar si quiero que sea automatico o puede serr mas como informativo o proponer que se haga o no se si automatico sea mejor".
- L4 — Decisions: two months only (S2), next subcategory chosen when registering (S3), proposed with enforcement (S5, S6), priority next.
- L5 — Open questions: Q1 "Libre mientras esté pendiente" (S7); Q2 "Resolver dede bolsillo o pago extra que no esta en la app" (S8); Q3 "Solo con tarjeta y del mes activo" (S9, also settles Q4: only card expenses); Q5 not understood ("Ahm no entendi muy bien la primera"), asked again.
- L6 — Q5 re-explained with an example; user chose "Escribo lo de este mes" (S10). Spec complete.
- L7 — T1 (worker): `CardPurchaseSplit` (migration 20261230000000, 1:1 with the purchase movement, next part stored with a template subcategory id because month subcategories map through `MonthSubcategory.templateSubcategoryId`), split on record/update expense (S9, S10), balance and reports count only the current part, history exposes the split. RED: balance 2, DTO 2, use cases 6. Differential vs 560ae4b: balances, month view, basic report, expense history and cash summary byte-identical on 5 no-split fixtures. Statement sum unchanged (postgres test with the real credit-card adapter). Parent checks: server tsc 0, suite 483/495 in a disposable migrated schema (12 = schema-prefix guards; each file passed in its own schema per the worker: split 1/1, guided closure 2/2, statements 1/1, installments 2/2, installment payments 6/6), client 369/369; no disposable schema left. Gap for T2: a split can still change after the statement that contains the purchase was paid.
- L8 — T1 commit ce14520. Native review `review-d5384e46f8c8133d` (risk, reliability; escalated item 3) approved with one advisory from both lenses: an update that omits `split` silently removed a pending split (the existing expense-edit form does not send it). Independent verify: S1, S2, S3, S4 (code), S7, S9, S10 met; differential with 7 no-split fixtures byte-identical (balances, month view, report, history, cash, ledger, closure review); migration matches `schema.prisma`; blocker — the monthly ledger still deducted the full amount of a split purchase. Parent fixes (RED 3 failing, then GREEN): ledger effects use the current part; an update without `split` keeps a pending split (re-validated against the edited purchase), only `split: null` removes it; docs updated; the postgres test now pins kept vs removed. Monthly-cycle/credit-card/shared unit tests 321 pass (the 3 failing files are PostgreSQL guards refusing the personal profile on port 5434 before any write; personal DB checked untouched), postgres split test 1/1 in a disposable schema, tsc 0.

