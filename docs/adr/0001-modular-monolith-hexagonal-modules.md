# ADR 0001: Modular monolith with hexagonal modules

## Status

Accepted.

## Context

The app is a personal finance tool for one user, but money rules (balances, closure, statements) are easy to break when HTTP, business logic and SQL are mixed. The domain has clear areas: monthly cycle, pockets, debts and credit cards. The backend needs to stay testable without a database for most rules, and Prisma should not leak into business code.

## Decision

Ship **one Express process** (`server/src/index.ts`) built from **four modules** under `server/src/modules/` (`monthly-cycle`, `pockets`, `debts`, `credit-cards`), each organized hexagonally:

- `http/` (or `routes.ts` + `dto/`): inbound adapter; parses input, maps errors, never imports Prisma.
- `application/use-cases/` and `application/ports/`: behavior and the contracts it needs.
- `domain/`: entities, errors and pure rules (pockets, debts, credit-cards).
- `infrastructure/prisma/`: adapters that implement the ports; the only place that touches the generated client.
- `<module>.module.ts`: composition root that builds adapters, use cases and the router; `app.ts` only mounts routers.

The rules are enforced by convention and review through `.opencode/skills/appfinanzas-architecture-guard/SKILL.md`. Tests inject fake services or repositories (for example `server/src/app.test.ts`, module `*.test.ts` files).

## Consequences

- Use cases and routes are unit-testable without PostgreSQL; only adapters and a few critical flows need integration tests.
- Adding a feature means touching a known set of files, which suits spec-driven work (`odd/tasks/*.md`).
- More files and indirection than a single-file Express app; some boilerplate per module.
- `monthly-cycle` is not fully clean: it also has `workflows/`, `shared/` and `balance-calculator.ts`, and some use cases delegate to workflows. The boundary rules hold (no Prisma in routes/use cases) but the module is large.
- Rules are not machine-enforced (no lint rule for imports); they rely on review.

## Alternatives considered

- **Single layered app (routes + services + Prisma calls)**: less code, but business rules would depend on Prisma and be harder to test.
- **Microservices**: unjustified for one user running locally; adds deployment and consistency cost.
- **Full DDD with rich aggregates everywhere**: too heavy for this size; domain folders are used only where there is real logic.
