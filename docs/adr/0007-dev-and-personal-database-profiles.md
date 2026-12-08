# ADR 0007: Separate dev and personal database profiles with guarded resets

## Status

Accepted (spec `odd/tasks/reset-ergonomics-and-safety.md`).

## Context

The same app is used for development and for the author's real finances. A migration or `migrate reset` aimed at the wrong database would destroy real data. A reset flow that is too strict is also unusable: a healthy dev container could fail discovery checks and push people toward ad-hoc, unsafe commands.

## Decision

- **Two PostgreSQL services** in `docker-compose.yml`: `postgres-dev` (port `5433`, `appfinanzas_dev`) and `postgres-personal` (port `5434`, `appfinanzas_personal`), each with its own volume.
- **Profiles** selected by copying an example into `.env`: `pnpm env:dev` or `pnpm env:personal` (`scripts/use-env-profile.mjs`). Dev is the default; personal must be chosen on purpose.
- **Prisma through a guard**: `scripts/run-prisma-with-profile.mjs` checks that `DATABASE_URL` points to a local host, the profile's port and database name before running Prisma. Dev has `prisma:dev:*` scripts; personal has only explicit `migrate deploy`, generate and Studio.
- **Resets**: `scripts/reset-local-database.mjs` defines one policy per profile (service, database, port, volume, marker). `pnpm db:dev:reset` may recreate or recover a disposable dev target. `pnpm db:personal:reset` needs the exact confirmation `--confirm RESET_APPFINANZAS_PERSONAL --profile appfinanzas_personal`, never bootstraps a missing target, and verifies service, volume labels, port, database and sole ownership. Mismatched markers, remote URLs, ambient `COMPOSE_*` overrides or ambiguous discovery abort before any change ([local setup](../development/local-setup.md)).
- **Checks**: contract scripts run in CI (`pnpm local:check-env`, `local:check-readme` in `.github/workflows/ci.yml`) and `scripts/reset-dev-database.test.mjs` covers the reset logic. Integration tests only run on disposable schemas of the dev database.

## Consequences

- Daily dev work cannot touch personal data by accident; destructive personal actions need a deliberate, typed confirmation.
- Complexity: many checks and a long section about resets in [local setup](../development/local-setup.md).
- Port numbers are hard-wired; a different topology requires changing the guards on purpose ([local setup](../development/local-setup.md)).
- Local Docker is assumed. Hosted databases are out of scope.

## Alternatives considered

- **One database with a flag or schema per environment**: one wrong command could affect real data.
- **Equally strict reset for dev**: caused the friction that motivated the spec.
- **Rely on backups only**: recovery is slower than prevention and still loses data since the last backup.
