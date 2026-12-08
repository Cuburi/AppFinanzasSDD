import { readFileSync } from 'node:fs';

const readme = readFileSync(new URL('../docs/development/local-setup.md', import.meta.url), 'utf8');
const portfolioReadme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');

const requiredSnippets = [
  'pnpm env:dev',
  'pnpm db:dev:up',
  'pnpm prisma:dev:generate',
  'pnpm prisma:dev:migrate',
  'pnpm --dir server dev',
  'pnpm --dir client dev',
  'curl http://localhost:3001/health',
  'curl http://localhost:5173/api/health',
  'curl http://localhost:3001/api/months/active',
  'curl http://localhost:3001/api/pockets',
  'curl http://localhost:3001/api/debts',
  'pnpm prisma:dev:reset',
  'pnpm db:dev:reset',
  'pnpm db:personal:reset',
  'pnpm db:personal:reset --confirm RESET_APPFINANZAS_PERSONAL --profile appfinanzas_personal',
  'The dev reset may recreate a missing disposable dev target or recover an unmarked dev target only after the Compose service, volume, labels, host port, database, and sole ownership match the dev policy.',
  'Personal reset stays stricter: it never bootstraps a missing target, but an existing unmarked personal target may reset only after exact confirmation and full local identity proof: Compose service, project label, host port, database, expected writable mount, expected volume metadata labels, and sole ownership.',
  'Mismatched markers, dev-vs-personal markers, wrong service, wrong volume, wrong port, wrong database, remote database URLs, ambiguous discovery, ambient `COMPOSE_*` overrides, or multi-consumer targets are rejected before mutation.',
  'Root `.env` must select the same local profile, port, and database as the requested reset.',
  'exclusive local Docker-daemon/Compose-project maintenance window',
  'Manual PostgreSQL fallback',
  'los comandos Prisma guardados esperan dev en `localhost:5433` y personal en `localhost:5434`',
  'Una topología distinta requiere cambiar deliberadamente los guards/scripts de perfiles',
  'La base queda intencionalmente limpia.',
  'no hay seed demo ni datos falsos',
  'cargá meses, ingresos, gastos, bolsillos y deudas desde la app.',
  '/api/months/active` devuelve `{ "month": null }`',
  '/api/pockets` y `/api/debts` devuelven listas vacías',
  '## Branch release policy',
  '`master` simula producción estable',
  '`dev` es la rama de integración/staging',
  'feat|fix|docs|chore|refactor|test|build|ci|perf|style|revert/<slug>',
  'exactamente un label `type:*`',
  'PR aprobado hacia `dev`',
  'PR de promoción desde `dev` hacia `master`',
  'bloquear pushes directos a `dev` y `master`',
  'personal-YYYY.MM.DD',
  '## Personal promotion checklist',
  'La promoción personal ocurre después del PR `dev` -> `master`',
  'Validar primero en dev',
  'Confirmar CI verde en `dev` y en el PR de promoción hacia `master`',
  'Activar personal explícitamente con `pnpm env:personal`',
  '## Docker isolation verification',
  'docker compose up --wait postgres-dev postgres-personal',
  'docker compose exec postgres-personal psql',
  'pnpm db:dev:reset',
  'El volumen personal debe seguir intacto',
];

const forbiddenSnippets = [
  'pnpm db:up',
  'pnpm prisma:generate',
  'pnpm prisma:migrate',
  'pnpm prisma:reset',
  'pnpm db:reset',
  'Si usás otro host, puerto, usuario o contraseña',
  'CONFIRM_PERSONAL_RESET=RESET_APPFINANZAS_PERSONAL',
];

const readmeLink = 'docs/development/local-setup.md';
const missing = requiredSnippets.filter((snippet) => !readme.includes(snippet));
const forbidden = forbiddenSnippets.filter((snippet) => readme.includes(snippet));

const linkMissing = !portfolioReadme.includes(readmeLink);

if (missing.length > 0 || forbidden.length > 0 || linkMissing) {
  console.error('docs/development/local-setup.md checklist is missing required entries:');
  for (const snippet of missing) {
    console.error(`- ${snippet}`);
  }
  for (const snippet of forbidden) {
    console.error(`- remove ambiguous command reference: ${snippet}`);
  }
  if (linkMissing) {
    console.error(`- README.md must link to ${readmeLink}`);
  }
  process.exit(1);
}

console.log('Local setup (docs/development/local-setup.md) checklist contract is valid.');
