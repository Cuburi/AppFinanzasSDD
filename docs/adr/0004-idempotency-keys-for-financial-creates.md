# ADR 0004: Idempotency keys for financial creates

## Status

Accepted (spec: `odd/tasks/rm012-idempotent-financial-creates.md`).

## Context

A retried request (double click, network timeout, reload) must not create two expenses or two payments. In a finance app a duplicate record silently changes balances. Retrying after an unknown outcome is normal behavior for a browser client, so the server must make replays safe.

## Decision

Financial `POST` endpoints accept an optional `Idempotency-Key` header, handled by `runIdempotentCreate` in `server/src/lib/idempotency.ts`:

- The server reserves `(key, scope)` and stores a fingerprint of method, path and a stable-stringified body (SHA-256).
- Same key and same fingerprint: the original status and body are replayed. Same key with a different fingerprint: `409`. Same key still running: `409`.
- A failed execution releases the reservation (`abandon`) so a retry runs again; a failed save marks the record `500` (`failCompletion`).
- Records live in the `IdempotencyRecord` table (`createPrismaIdempotencyStore`); tests use `createMemoryIdempotencyStore`.
- Without a key the request runs normally.

Covered scopes: expenses, cash withdrawals, incomes, pocket deposits and withdrawals (`server/src/modules/monthly-cycle/routes.ts`), debt payments (`server/src/modules/debts/http/debts.routes.ts`) and credit card statement payments (`server/src/modules/credit-cards/http/credit-cards.routes.ts`).

The statement payment route stores only definitive answers: it parses input before the wrapper, stores success and domain errors (404/409), and rethrows unexpected errors so the reservation is released and the client can retry with the same key (`odd/tasks/credit-card-statement-payments.md`, L11). The client sends a key on financial creates and keeps one key per intended payment, reused on retry (`client/src/lib/api.ts`, same spec L10).

## Consequences

- Safe retries without needing a business-level uniqueness rule.
- Extra table and one extra round trip on keyed requests.
- Keys are optional, so safety depends on the client sending them.
- Records are never purged; there is no TTL.
- The monthly-cycle routes store validation errors (400) too, while the card payment route does not; the behavior is not yet unified.

## Alternatives considered

- **Natural unique constraints**: expenses and payments have no natural unique key.
- **Disable the button only (UI guard)**: does not cover retries after timeouts or reloads.
- **Mandatory key (reject without it)**: stricter, but would break callers and tests without a clear need for a single-user app.
