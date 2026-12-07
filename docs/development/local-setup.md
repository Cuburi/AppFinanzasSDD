# Local setup and developer operations

Detailed setup, database profiles, guarded resets, scripts and release policy for AppFinanzasSDD. For the project overview and the quick demo-data run, see the [README](../../README.md). Demo data: [demo-data.md](demo-data.md). Architecture: [overview](../architecture/overview.md).

## Requisitos

- Node.js 22
- pnpm 11.1.2 vía Corepack
- Docker Desktop para la base de datos local PostgreSQL

### Validación rápida del frontend

Con Node.js 22 activo, prepará pnpm y ejecutá el check completo:

```bash
corepack enable
pnpm --version
pnpm install --frozen-lockfile
pnpm check:client
```

El último comando ejecuta typecheck, tests y build de producción del frontend.

## Configuración local

1. Instalar dependencias:

   ```bash
   corepack enable
   pnpm install
   ```

2. Crear el archivo `.env` desde el ejemplo:

   ```bash
   cp .env.example .env
   ```

   En PowerShell también podés usar:

   ```powershell
   Copy-Item -LiteralPath ".env.example" -Destination ".env"
   ```

3. Activar el perfil dev y levantar PostgreSQL local con Docker:

   ```bash
   pnpm env:dev
   pnpm db:dev:up
   ```

   La base queda disponible para Prisma, la app y DataGrip en:

   ```txt
   Host: localhost
   Port: 5433
   Database: appfinanzas_dev
   User: postgres
   Password: postgres
   ```

   El puerto `5433` evita conflictos con instalaciones locales de PostgreSQL que ya usen `5432`.

4. Ejecutar Prisma sobre la base dev limpia:

   ```bash
   pnpm prisma:dev:generate
   pnpm prisma:dev:migrate
   ```

   > Para cargar un mes de ejemplo en dev (nunca en personal) usá `pnpm db:dev:seed`; ver [demo-data.md](demo-data.md).

   La base queda intencionalmente limpia. Para la base personal, pensada para tus datos reales de finanzas personales, no hay seed demo ni datos falsos: cargá meses, ingresos, gastos, bolsillos y deudas desde la app. Solo la base de dev acepta datos de ejemplo con `pnpm db:dev:seed`.

5. Levantar cliente y servidor juntos:

   ```bash
   pnpm dev
   ```

   O levantarlos en terminales separadas:

   ```bash
   pnpm --dir server dev
   pnpm --dir client dev
   ```

6. Smoke checks locales:

   ```bash
   curl http://localhost:3001/health
   curl http://localhost:5173/api/health
   curl http://localhost:3001/api/months/active
   curl http://localhost:3001/api/pockets
   curl http://localhost:3001/api/debts
   ```

   Los dos primeros validan API + conexión a base de datos. Con una base limpia, `/api/months/active` devuelve `{ "month": null }` hasta que abras un mes; `/api/pockets` y `/api/debts` devuelven listas vacías hasta que cargues tus datos reales.

### Guarded local resets

Use these commands only for an intentional local pre-production reset. They verify the selected Compose target and data volume before mutation, recreate only that target, apply migrations, do not seed demo data, and verify an empty usable database.

```bash
pnpm db:dev:reset
pnpm db:personal:reset --confirm RESET_APPFINANZAS_PERSONAL --profile appfinanzas_personal
```

The personal command accepts exactly that ordered confirmation; missing, reordered, duplicated, or additional arguments abort before Docker discovery. Root `.env` must select the same local profile, port, and database as the requested reset. The dev reset may recreate a missing disposable dev target or recover an unmarked dev target only after the Compose service, volume, labels, host port, database, and sole ownership match the dev policy. Personal reset stays stricter: it never bootstraps a missing target, but an existing unmarked personal target may reset only after exact confirmation and full local identity proof: Compose service, project label, host port, database, expected writable mount, expected volume metadata labels, and sole ownership. Mismatched markers, dev-vs-personal markers, wrong service, wrong volume, wrong port, wrong database, remote database URLs, ambiguous discovery, ambient `COMPOSE_*` overrides, or multi-consumer targets are rejected before mutation.

Run a reset only during an exclusive local Docker-daemon/Compose-project maintenance window. Docker has no atomic compare-and-delete operation for named volumes; the final recheck minimizes, but cannot eliminate, concurrent daemon-client races. Never use either command for production data.

### Manual PostgreSQL fallback

Docker es el camino recomendado. Si Docker no está disponible, instalá PostgreSQL manualmente y creá una base dev que coincida con `.env.example`:

```txt
postgresql://postgres:postgres@localhost:5433/appfinanzas_dev?schema=public
```

No crees `prisma/.env`: el `.env` raíz es la fuente de verdad local. Por seguridad, los comandos Prisma guardados esperan dev en `localhost:5433` y personal en `localhost:5434`; no prometen puertos custom por edición casual de `.env`. Una topología distinta requiere cambiar deliberadamente los guards/scripts de perfiles antes de correr comandos Prisma guardados.

## Scripts principales

| Comando | Descripción |
|---------|-------------|
| `pnpm dev` | Levanta frontend y backend en paralelo desde la raíz. |
| `pnpm env:dev` | Copia el perfil dev a `.env`; es el perfil por defecto para desarrollo. |
| `pnpm env:personal` | Copia el perfil personal a `.env`; usalo solo para uso diario intencional. |
| `pnpm db:dev:up` | Levanta PostgreSQL dev con Docker y espera a que esté listo. |
| `pnpm db:dev:down` | Detiene el contenedor PostgreSQL dev sin borrar datos. |
| `pnpm db:dev:reset` | Reinicia PostgreSQL dev borrando su volumen. **Destruye datos dev.** |
| `pnpm db:personal:up` | Levanta PostgreSQL personal explícitamente. |
| `pnpm db:personal:reset --confirm RESET_APPFINANZAS_PERSONAL --profile appfinanzas_personal` | Guarded personal reset with an exact destructive confirmation. **Destroys personal data.** |
| `pnpm local:setup` | Valida `.env.example`, levanta PostgreSQL, genera Prisma Client y ejecuta migraciones sobre una base limpia. |
| `pnpm db:dev:seed` | Carga un mes de datos de demo en la base dev vacía; se niega con cualquier otra base o si dev ya tiene datos ([demo-data.md](demo-data.md)). |
| `pnpm local:check-readme` | Valida que este documento mantenga el checklist local mínimo y que el README lo enlace. |
| `pnpm check:client` | Ejecuta typecheck, tests y build de producción del frontend. |
| `pnpm --dir client dev` | Levanta solo el frontend. |
| `pnpm --dir server dev` | Levanta solo el backend. |
| `pnpm --dir server test` | Ejecuta las pruebas del backend. |
| `pnpm prisma:dev:generate` | Genera Prisma Client forzando la base dev. |
| `pnpm prisma:dev:migrate` | Ejecuta migraciones Prisma contra dev usando `prisma/schema.prisma`. |
| `pnpm prisma:dev:reset` | Resetea la base dev vía Prisma y aplica migraciones. **Destruye datos dev.** |
| `pnpm prisma:dev:studio` | Abre Prisma Studio contra dev. |
| `pnpm prisma:personal:migrate` | Aplica migraciones desplegables contra personal de forma explícita. |
| `pnpm prisma:personal:studio` | Abre Prisma Studio contra personal de forma explícita. |

## Branch release policy

La estrategia actual: `master` simula producción estable y `dev` es la rama de integración/staging. Las ramas de trabajo entran por PR aprobado hacia `dev`; cuando `dev` tiene un avance estable, se promueve con un PR de promoción desde `dev` hacia `master`. No usamos release branches hasta que una necesidad real de estabilización lo justifique.

Checklist de rama y PR:

- Nombrar ramas como `feat|fix|docs|chore|refactor|test|build|ci|perf|style|revert/<slug>`.
- Vincular un issue aprobado, una tarea ODD documentada o un cambio SDD explícitamente seleccionado antes de pedir review.
- Aplicar exactamente un label `type:*` por PR.
- Mantener CI verde antes de mergear una rama de trabajo a `dev`.
- Si el cambio supera el presupuesto de review de 400 líneas, partirlo en PRs encadenados con tests/docs por unidad.
- Promover solo avances estables con PR de promoción desde `dev` hacia `master`.
- Configurar protecciones para bloquear pushes directos a `dev` y `master`; `master` debe tener reglas más estrictas porque representa el estado estable/personal-promovible.

La promoción personal ocurre después del PR `dev` -> `master`, no después de cada PR de feature. Requiere validación dev y una decisión explícita. Hasta cerrar el formato final de tags, usá el placeholder `personal-YYYY.MM.DD` para marcar el punto de promoción personal.

## Personal promotion checklist

Antes de usar un cambio con datos personales diarios:

- [ ] Confirmar que el PR de feature fue aprobado y mergeado a `dev`.
- [ ] Confirmar que el PR de promoción `dev` -> `master` fue aprobado y mergeado.
- [ ] Confirmar CI verde en `dev` y en el PR de promoción hacia `master`, incluyendo branch release readiness.
- [ ] Validar primero en dev con `pnpm env:dev`, `pnpm db:dev:up`, migraciones y smoke checks.
- [ ] Crear o anotar el tag/checklist de promoción `personal-YYYY.MM.DD`.
- [ ] Activar personal explícitamente con `pnpm env:personal`.
- [ ] Aplicar solo comandos personales explícitos, como `pnpm prisma:personal:migrate` o `pnpm prisma:personal:studio`.
- [ ] Do not run a personal reset unless you intentionally enter `pnpm db:personal:reset --confirm RESET_APPFINANZAS_PERSONAL --profile appfinanzas_personal`.

## Docker isolation verification

Verificación manual esperada para confirmar que dev y personal están aislados:

```bash
pnpm env:dev
docker compose up --wait postgres-dev postgres-personal
docker compose exec postgres-personal psql -U postgres -d appfinanzas_personal -c "CREATE TABLE IF NOT EXISTS isolation_marker (id int primary key); INSERT INTO isolation_marker (id) VALUES (1) ON CONFLICT DO NOTHING;"
pnpm db:dev:reset
docker compose exec postgres-personal psql -U postgres -d appfinanzas_personal -c "SELECT id FROM isolation_marker WHERE id = 1;"
```

El volumen personal debe seguir intacto: el último comando tiene que devolver la fila `1`. Si Docker no está disponible, no reemplaces esta prueba con un reset manual sobre personal; dejá documentada la limitación y corré la verificación cuando Docker esté disponible.

## Dominio funcional

La app busca resolver un problema concreto: saber cuánto dinero queda disponible durante el mes en cada subcategoría de gasto, y diferenciar gasto real de dinero reservado para objetivos futuros.

Ejemplos del dominio:

- Categorías grandes como `Gastos hogar` o `Necesidades básicas`.
- Subcategorías con presupuesto mensual como `Transporte público` o `Celular`.
- Registro de gastos que descuentan disponibilidad del mes.
- Ahorros con propósito, como ropa o aseo, donde el saldo se deriva de movimientos.
- Reportes futuros para detectar sobrantes, desfases y patrones de gasto.

## Ciclo mensual: gastos, historial y efectivo

El mes activo expone saldos calculados por backend: ingresos del mes, dinero disponible y efectivo físico. El efectivo no se guarda como saldo mutable; se deriva de movimientos de retiro, arrastre y gastos pagados en efectivo.

Las fechas de negocio (gastos, ingresos, retiros, depósitos, deudas y pagos de deudas) son días de calendario: se envían y se devuelven como `AAAA-MM-DD`, sin hora ni zona horaria, y se guardan como `DATE`. Una fecha con hora o desfase horario se rechaza con 400. El mes vinculado se valida comparando el año y el mes de ese día, así que el último día del mes es válido a cualquier hora. El historial muestra solo el día; los movimientos del mismo día se ordenan por orden de registro. El arrastre de efectivo al abrir un mes lleva el día 1 y los movimientos del cierre guiado la fecha del día en Colombia (`America/Bogota`). Los períodos de las tarjetas incluyen completos su día de inicio y su día de corte.

### Filtros del historial en Mes activo

En **Movimientos del mes**, los filtros de gastos se pueden combinar por rango de fechas (`Desde` / `Hasta`, ambos inclusive), categoría, subcategoría y medio de pago (efectivo o no efectivo). La opción **Sin categoría** permite encontrar gastos no clasificados; al cambiar de categoría se limpia la subcategoría seleccionada.

Sin filtros se mantiene el historial completo, incluidos ingresos y otros movimientos. Con algún filtro activo se muestran todos los gastos coincidentes, sin el límite de la vista reciente. **Limpiar filtros** restaura el historial completo. Cada movimiento muestra fecha y hora de ocurrencia en la zona horaria del dispositivo, la misma usada para agrupar y filtrar por día. Los filtros son locales: no modifican gastos, saldos ni presupuestos. Se habilitan cuando termina de cargar el historial de gastos y se reinician al cambiar de mes.

### Endpoints principales

| Endpoint | Semántica |
|----------|-----------|
| `POST /api/months/:id/expenses` | Registra un gasto con `sourceSubcategoryId`, `amount`, `occurredAt`, `paymentMethod` (`CASH` o `NON_CASH`) y `description` opcional. Los gastos en efectivo también reducen el efectivo físico. |
| `GET /api/months/:id/expenses?from&to&paymentMethod&subcategoryId` | Lista el historial de gastos del mes con fecha, método de pago, categoría, subcategoría, monto y descripción. Los filtros son opcionales. |
| `POST /api/months/:id/cash-withdrawals` | Registra un retiro de efectivo con `amount`, `occurredAt` y `description` opcional. Reduce el dinero disponible del mes y aumenta el efectivo físico. |
| `GET /api/months/:id/cash` | Devuelve `cashBalance` y eventos de efectivo del mes. |

Reglas clave:

- `CASH_WITHDRAWAL` baja el dinero disponible y sube el efectivo físico.
- `EXPENSE` con `paymentMethod: "CASH"` baja la subcategoría y el efectivo físico, pero no vuelve a bajar el dinero disponible.
- `EXPENSE` con `paymentMethod: "NON_CASH"` baja la subcategoría y el dinero disponible.
- Al abrir un mes nuevo, el efectivo positivo remanente del último mes cerrado se arrastra como efectivo inicial.

## Cierre mensual guiado

En **Cierre**, seguí **Revisar → Destino → Confirmar**. La revisión separa saldo inicial, ingresos y salidas netas reales del presupuesto planeado. El detalle de efectivo, bolsillos y presupuesto se colapsa automáticamente al avanzar; volver conserva el destino y los montos elegidos.

Podés pasar todo el sobrante al siguiente mes, dejarlo fuera del seguimiento o dividirlo. Solo la división muestra campos: montos COP no negativos con hasta dos decimales (punto decimal, sin separadores de miles), cuya suma debe coincidir exactamente con el disponible. El traspaso es saldo inicial, no ingreso nuevo; lo excluido queda en el historial del cierre, no como gasto. El efectivo físico se arrastra por separado y no se suma otra vez al disponible.

Los sobregastos de subcategorías y el disponible negativo no bloquean el cierre: se muestran como avisos y hay que marcar «Entiendo, cerrar igual» ([ADR 0005](../adr/0005-closure-warns-instead-of-blocking.md)); un disponible cero sin avisos permite confirmar sin distribución. **Confirmar cierre** deja el mes de solo lectura. El resultado se recupera al recargar mediante `closedMonthId` en la URL, y desde allí podés abrir el mes siguiente. Si una operación falla, revisá el error y refrescá antes de continuar con datos desactualizados. [Reglas y contrato HTTP](../product/monthly-closure.md).

## Nota de aprendizaje

Este repositorio está pensado como proyecto de aprendizaje técnico. Las decisiones se documentan de forma incremental para entender no solo qué se implementa, sino por qué se implementa de esa manera.
