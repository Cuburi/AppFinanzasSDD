# Freeze v1.0 for the portfolio

Branch: `feat/v1-freeze` (from `dev` bd7b3e4). v1.0 item 5 in `odd/tasks/personal-use-backlog.md` ("Freeze v1.0: README, seed/demo data (never personal data), screenshots or demo, architecture and decision docs.").
Goal (2026-11-26): a stable v1.0 the user can study, defend and include in a portfolio — "tengo que poder defender este proyecto a pezar de lo que hice con IA".

## Specs

- S1 — Demo data command. User choice: "Comando en la base de dev (recomendada)" — "pnpm db:dev:seed: carga un mes de ejemplo (gastos, bolsillos, deuda, tarjeta con extracto) en dev. Nunca toca tu base personal." The command refuses any target that is not the local dev database and refuses a dev database that already has data (the user resets it first with `pnpm db:dev:reset`).
- S2 — Screenshots of the app with demo data (desktop, plus mobile for the main screen) committed under `docs/assets/screenshots/` and used by the README.
- S3 — Portfolio README. User choice: "Inglés + resumen en español (recomendada)" — "Llega a más reclutadores; la app sigue en español y eso se explica." What the app does, screenshots, features, tech stack, architecture summary, how to run it locally with demo data, testing, and links to the detailed docs. Local-setup details that the README contract check requires stay available (README or a linked doc, with the checker updated accordingly).
- S4 — Architecture overview and decision records (ADRs) that explain the main technical choices and why, in English.
- S5 — No online demo. User choice: "No, local con datos de ejemplo (recomendada)" — "Publicar implica hosting, base y seguridad: mejor en v1.1."
- S6 — Release. User choice: "Sí: tag v1.0.0 + release (recomendada)" — "Al mergear a master, tag v1.0.0 y una release con el resumen y las capturas." Before using v1.0 daily, the personal database is backed up and migrated.

## Tasks

- [x] T1 — S1 — worker+parent — `pnpm db:dev:seed` with guards and tests; doc `docs/development/demo-data.md`. Commit: see git log (feat(dev): add a guarded demo data command for the dev database)
- [x] T2 — S4 — worker — `docs/architecture/overview.md` and `docs/adr/` records. Commit: see git log (docs(architecture): add architecture overview and decision records)
- [x] T3 — S2 — parent — reset + seed dev, capture screenshots. Commit: see git log (docs(assets): add v1.0 screenshots with demo data)
- [x] T4 — S3 — worker — portfolio README (English + Spanish summary), keep the README contract check green. Commit: see git log (docs(readme): rewrite the README as the v1.0 portfolio entry point)
- [ ] T5 — S6 — parent — PR dev → master (after user merge of this branch), personal DB backup + migrate, tag v1.0.0 and release (publishing steps need the user's go-ahead). Commit: —

## Log

- L1 — User: "Dale" (start v1.0 item 6/freeze after PR #233 merged).
- L2 — Exploration: README is 267 lines, Spanish, developer-ops focused; `scripts/check-readme-local-setup.mjs` requires README snippets; no seed/demo script; no architecture overview or ADRs (only `docs/frontend/architecture.md` and product docs); no tags.
- L3 — User decisions: README "Inglés + resumen en español"; online demo "No, local con datos de ejemplo"; demo data "Comando en la base de dev"; release "Sí: tag v1.0.0 + release".
- L4 — T2: worker wrote `docs/architecture/overview.md` (121 lines) and ADRs 0001–0007 + index; every cited path checked to exist (the doc-design skill path was blocked, written without it). Parent marked the three credit-card items in `docs/product/technical-debt.md` as resolved in v1.0 and aligned the overview line. Noted: CI has no Playwright step (e2e runs locally); monthly-cycle has no `domain/` folder (rules in `shared/` and `balance-calculator.ts`), stated honestly in the overview.
- L5 — T1: worker wrote `scripts/seed-demo-data.mjs` (creates everything through the module services, refuses any target other than localhost:5433/appfinanzas_dev and a non-empty database) and tests; no RED observed (script written first). Parent ran the PostgreSQL test in a disposable `demo_seed_t1_*` schema: first failed on a stale Prisma client (regenerated for this branch), then on expected availability — the test arithmetic subtracted the 800.000 EXTERNAL pocket deposit, which the app correctly does not count against the month. Fixed the plan and test arithmetic (not the app). Result 8/8; reset guard tests 33/33; README contract check valid.
- L6 — T3: user approved the dev reset ("Dale"). `pnpm env:dev`, `pnpm db:dev:reset` (completed), `pnpm db:dev:seed` (2026-12-07: month 12/2026, available $ 1.570.300, overspent Comida / Restaurantes, Visa Bancolombia closed statement $ 573.800 with $ 229.000 paid). Captured 7 desktop screenshots (1440×900) and Mes activo mobile (390×844 @2x) into `docs/assets/screenshots/` (~1.35 MB). Observations for the user: "Sin categoría (Uncategorized)" English leftover in the expense form; card due date is always the payment day of the month after the cutoff (cutoff 6 dic, pay day 16 → 16 ene), which may not match real cards (pre-existing rule).
- L7 — T4: first README worker stalled 30 min on an access prompt for a skill outside the repository (no changes); relaunched without external reads. README rewritten in English (103 lines) with "Resumen en español", screenshots, features, stack, architecture + 7 ADR links, run-locally-with-demo-data, testing, workflow, v1.1 roadmap. Developer-operations content moved verbatim to `docs/development/local-setup.md`; `scripts/check-readme-local-setup.mjs` now validates that file (same snippets) and requires the README link to it. Parent clarified the "no hay seed demo" sentence as personal-database only. `pnpm local:check-readme` and `pnpm local:check-env` valid; 26 relative links checked.
