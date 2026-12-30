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
