# ADR 0005: Guided monthly closure warns instead of blocking

## Status

Accepted (decided 2026-11-26; spec `odd/tasks/closure-warn-not-block.md`; product rule `docs/product/monthly-closure.md`).

## Context

The first closure blocked on overspent subcategories and negative available money, and offered "cover" actions that created extra movements. In real use this was wrong: a subcategory at -$10,000 with +$500,000 available is a planning deviation, not an error, and a shortfall may be covered with money the app does not track (for example an emergency fund in a bank account). The expense had already been recorded and deducted, so "covering" it did not raise available money.

## Decision

Principle: **the app records money, it does not control it.**

- Overspent subcategories and negative availability are **warnings**. The review exposes `requiresAcknowledgement`, `warningsKey` and `shortfallAmount` (`server/src/modules/monthly-cycle/application/use-cases/closure-use-cases.ts`).
- The server requires `acknowledgedWarningsKey` equal to the current `warningsKey` (sorted deficit ids and cents plus the shortfall cents). Missing: `409`. Stale because amounts changed: `409`, no mutation. The key is bound to the numbers, so a confirmation cannot be reused after data changes.
- Negative available: carry and excluded are 0, the shortfall is stored as `Month.closureShortfallAmount` ("covered outside the app") and stays visible in history and reports. The next month opens at `$0`.
- A positive surplus still needs an explicit destination (carry, leave out of tracking, or split) with exact cent equality: `carry + excluded - shortfall = available`.
- Both cover actions and `POST /api/months/:id/closure-actions` were removed; historical cover movements remain readable in the ledger.
- The client shows the warning and an "Entiendo, cerrar igual" confirmation (`client/src/features/monthly-cycle/month-closure/GuidedClosure.tsx`).

## Consequences

- Fits how the author actually manages money; no fake movements.
- The shortfall is not carried over, so the app does not track the gap created by overspending; this is a deliberate trade-off.
- Server-side acknowledgement means the rule holds even if the UI is bypassed.
- More contract surface to test (acknowledgement, stale key, legacy `null` shortfall); see `server/src/modules/monthly-cycle/guided-closure.postgres.integration.test.ts`.

## Alternatives considered

- **Keep blocking and force a cover**: rejected by the author; covering did not raise available money and implied tracking every funding source.
- **Warn in the UI only**: a stale or scripted request could close without review.
- **Carry the negative balance into the next month**: rejected by the author ("Arranca en $0").
