// Loads a realistic demo month into the LOCAL DEV database only (pnpm db:dev:seed).
// Every record is created through the application services of the server modules, never by raw inserts.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

export const DEMO_SEED_TARGET = Object.freeze({ hostname: "localhost", port: "5433", database: "appfinanzas_dev" });
export const DISPOSABLE_SCHEMA_PATTERN = /^demo_seed_t1_[a-z0-9_]+$/;
export const EXISTING_DATA_MESSAGE = "La base de dev ya tiene datos. Corré pnpm db:dev:reset y después pnpm db:dev:seed.";
const OWNER_ID = "single-user";

export class DemoSeedRefusal extends Error {
  constructor(message) {
    super(message);
    this.name = "DemoSeedRefusal";
  }
}

// ---------------------------------------------------------------- guards

/** Same DATABASE_URL reading rules as scripts/run-prisma-with-profile.mjs. */
export const readDatabaseUrl = (envContent) => {
  for (const rawLine of envContent.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^DATABASE_URL=(?<quote>["']?)(?<value>.+?)\k<quote>\s*$/);
    if (match?.groups?.value) return match.groups.value;
  }
  return undefined;
};

export const assertDemoSeedTarget = (databaseUrl) => {
  let url;
  try { url = new URL(databaseUrl ?? ""); } catch {
    throw new DemoSeedRefusal("Me niego a cargar datos de demo: falta DATABASE_URL o está mal formada. Corré pnpm env:dev primero.");
  }
  const { hostname, port, database } = DEMO_SEED_TARGET;
  const schema = url.searchParams.get("schema") ?? "public";
  const isDevTarget = url.hostname === hostname && url.port === port && url.pathname === `/${database}`;
  if (!isDevTarget || !(schema === "public" || DISPOSABLE_SCHEMA_PATTERN.test(schema))) {
    throw new DemoSeedRefusal(
      `Me niego a cargar datos de demo: el destino debe ser la base de dev local (${hostname}:${port}/${database}, esquema public). Corré pnpm env:dev primero.`,
    );
  }
  return url;
};

// ---------------------------------------------------------------- dates (America/Bogota business days)

const bogotaFormatter = new Intl.DateTimeFormat("en-US", { timeZone: "America/Bogota", year: "numeric", month: "2-digit", day: "2-digit" });
export const todayInBogota = (now = new Date()) => {
  const parts = bogotaFormatter.formatToParts(now);
  const part = (type) => parts.find((value) => value.type === type).value;
  return `${part("year")}-${part("month")}-${part("day")}`;
};
export const addDays = (day, days) => {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const toInstant = (day) => new Date(`${day}T00:00:00.000Z`);

// ---------------------------------------------------------------- deterministic plan

/** Fixed entities; only the dates move with "today". All amounts are whole pesos. */
export const buildDemoPlan = (today) => {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const todayDay = Number(today.slice(8, 10));
  const monthDay = (day) => `${today.slice(0, 8)}${String(day).padStart(2, "0")}`;
  // Spreads an event across the month elapsed so far (day 1 .. today).
  const dayFor = (fraction) => monthDay(1 + Math.round(fraction * (todayDay - 1)));
  const closingDay = Math.max(1, todayDay - 1);
  const dueDay = Math.min(28, closingDay + 10);
  const cardDay = (fraction) => monthDay(Math.min(1 + Math.round(fraction * (todayDay - 1)), closingDay));

  const pockets = [
    { key: "emergency", name: "Fondo de emergencia", goalAmount: 6_000_000 },
    { key: "trip", name: "Viaje a Cartagena", goalAmount: 2_400_000 },
    { key: "gifts", name: "Regalos y cumpleaños", goalAmount: null },
  ];
  const categories = [
    { name: "Hogar", subcategories: [{ name: "Arriendo", plannedAmount: 1_200_000 }, { name: "Servicios", plannedAmount: 350_000 }] },
    { name: "Comida", subcategories: [{ name: "Mercado", plannedAmount: 700_000 }, { name: "Restaurantes", plannedAmount: 250_000 }] },
    { name: "Transporte", subcategories: [{ name: "Pasajes y gasolina", plannedAmount: 180_000 }] },
    { name: "Ocio", subcategories: [{ name: "Entretenimiento", plannedAmount: 120_000 }] },
    { name: "Ahorro", subcategories: [{ name: "Ahorro mensual", plannedAmount: 400_000, defaultPocket: "emergency" }] },
  ];
  const incomes = [
    { sourceName: "Salario", amount: 4_200_000, receivedAt: monthDay(1), notes: "Salario mensual" },
    { sourceName: "Trabajo extra", amount: 600_000, receivedAt: dayFor(0.3), notes: "Proyecto freelance" },
  ];
  const cashWithdrawal = { amount: 300_000, occurredAt: dayFor(0.05), description: "Retiro en cajero" };
  const card = { issuer: "Bancolombia", name: "Visa Bancolombia", limit: 5_000_000, closingDay, dueDay };
  const e = (subcategory, amount, fraction, paymentMethod, description, onCard = false) => ({
    subcategory, amount, paymentMethod, description, onCard,
    occurredAt: onCard ? cardDay(fraction) : dayFor(fraction),
  });
  const expenses = [
    e("Arriendo", 1_200_000, 0, "NON_CASH", "Arriendo del mes"),
    e("Servicios", 148_000, 0.1, "NON_CASH", "Energía y agua"),
    e("Servicios", 89_900, 0.15, "NON_CASH", "Internet y celular"),
    e("Mercado", 236_500, 0.1, "NON_CASH", "Mercado en el Éxito", true),
    e("Mercado", 184_300, 0.5, "NON_CASH", "Mercado quincenal", true),
    e("Mercado", 95_000, 0.8, "CASH", "Plaza de mercado"),
    e("Mercado", 72_000, 0.95, "NON_CASH", "Tienda de barrio"),
    e("Restaurantes", 95_000, 0.2, "NON_CASH", "Almuerzo con amigos", true),
    e("Restaurantes", 78_000, 0.4, "CASH", "Corrientazo y domicilios"),
    e("Restaurantes", 120_000, 0.7, "NON_CASH", "Cena de cumpleaños"),
    e("Pasajes y gasolina", 45_000, 0.15, "CASH", "Pasajes de la semana"),
    e("Pasajes y gasolina", 110_000, 0.55, "NON_CASH", "Gasolina"),
    e("Entretenimiento", 58_000, 0.35, "NON_CASH", "Cine y crispetas", true),
    e("Entretenimiento", 36_000, 0.9, "NON_CASH", "Suscripciones de streaming"),
  ];
  const deposits = [
    { pocket: "emergency", sourceKind: "SUBCATEGORY", subcategory: "Ahorro mensual", amount: 300_000, occurredAt: dayFor(0.3), description: "Aporte mensual al fondo" },
    { pocket: "emergency", sourceKind: "EXTERNAL", externalSourceLabel: "Ahorro previo", amount: 800_000, occurredAt: dayFor(0.3), description: "Saldo ahorrado antes de la app" },
    { pocket: "trip", sourceKind: "MONTH_AVAILABLE", amount: 200_000, occurredAt: dayFor(0.6), description: "Ahorro para el viaje" },
    { pocket: "gifts", sourceKind: "MONTH_AVAILABLE", amount: 80_000, occurredAt: dayFor(0.6), description: "Regalos del año" },
  ];
  const debts = [
    {
      direction: "OWED_TO_ME", counterpartyName: "Camila Rojas", description: "Préstamo para la matrícula", totalAmount: 800_000,
      originDate: addDays(today, -20), payment: { amount: 300_000, paidAt: addDays(today, -5), notes: "Primera cuota" },
    },
    {
      direction: "I_OWE", counterpartyName: "Andrés Gómez", description: "Préstamo para la moto", totalAmount: 1_500_000,
      originDate: addDays(today, -30), payment: { amount: 250_000, paidAt: addDays(today, -3), notes: "Abono de la quincena" },
    },
  ];
  // Cash expenses were already counted by the withdrawal, and external deposits bring money from outside the month.
  const outflows = expenses.filter((x) => x.paymentMethod !== "CASH").reduce((sum, x) => sum + x.amount, 0)
    + cashWithdrawal.amount + deposits.filter((x) => x.sourceKind !== "EXTERNAL").reduce((sum, x) => sum + x.amount, 0);
  const incomeTotal = incomes.reduce((sum, x) => sum + x.amount, 0);

  return { today, year, month, todayDay, closingDay, pockets, categories, incomes, cashWithdrawal, card, expenses, deposits, debts, expectedAvailableMoney: incomeTotal - outflows };
};

// ---------------------------------------------------------------- seeding through application services

/** services: { monthlyCycle, pockets, debts, creditCards } as exposed by the server module composers. */
export const runDemoSeed = async ({ services, today }) => {
  const plan = buildDemoPlan(today);
  const { monthlyCycle, pockets, debts, creditCards } = services;

  const pocketIds = {};
  for (const pocket of plan.pockets) {
    pocketIds[pocket.key] = (await pockets.createPocket({ name: pocket.name, goalAmount: pocket.goalAmount })).id;
  }

  await monthlyCycle.updateTemplate({
    categories: plan.categories.map((category) => ({
      name: category.name,
      subcategories: category.subcategories.map((sub) => ({
        name: sub.name,
        plannedAmount: sub.plannedAmount,
        defaultPocketId: sub.defaultPocket ? pocketIds[sub.defaultPocket] : null,
      })),
    })),
  });
  const opened = await monthlyCycle.openMonth({ year: plan.year, month: plan.month });
  const monthId = opened.id;
  const subcategoryIds = Object.fromEntries(opened.categories.flatMap((category) => category.subcategories.map((sub) => [sub.name, sub.id])));

  for (const income of plan.incomes) await monthlyCycle.createMonthlyIncome({ monthId, ...income });
  await monthlyCycle.withdrawCash({ monthId, ...plan.cashWithdrawal });

  const card = await creditCards.createCreditCard(OWNER_ID, plan.card);
  for (const expense of plan.expenses) {
    await monthlyCycle.recordExpense({
      monthId,
      sourceSubcategoryId: subcategoryIds[expense.subcategory],
      amount: expense.amount,
      description: expense.description,
      occurredAt: expense.occurredAt,
      paymentMethod: expense.paymentMethod,
      creditCardId: expense.onCard ? card.id : null,
    });
  }

  for (const deposit of plan.deposits) {
    const common = { targetPocketId: pocketIds[deposit.pocket], amount: deposit.amount, occurredAt: deposit.occurredAt, description: deposit.description };
    if (deposit.sourceKind === "SUBCATEGORY") {
      await monthlyCycle.depositToPocket({ ...common, sourceKind: "SUBCATEGORY", monthId, sourceSubcategoryId: subcategoryIds[deposit.subcategory] });
    } else if (deposit.sourceKind === "MONTH_AVAILABLE") {
      await monthlyCycle.depositToPocket({ ...common, sourceKind: "MONTH_AVAILABLE", monthId });
    } else {
      await monthlyCycle.depositToPocket({ ...common, sourceKind: "EXTERNAL", externalSourceLabel: deposit.externalSourceLabel });
    }
  }

  for (const debt of plan.debts) {
    const created = await debts.createDebt({
      direction: debt.direction, counterpartyName: debt.counterpartyName, description: debt.description,
      totalAmount: debt.totalAmount, originDate: toInstant(debt.originDate),
    });
    await debts.registerPayment(created.id, { amount: debt.payment.amount, paidAt: toInstant(debt.payment.paidAt), notes: debt.payment.notes });
  }

  // Reading the summaries freezes the closed statement; the instant is the Bogotá business day at UTC midnight.
  const summaries = await creditCards.listCurrentStatementSummaries(OWNER_ID, toInstant(today));
  const closed = summaries.cards.find((summary) => summary.creditCardId === card.id).closedStatement;
  let statementPayment = 0;
  if (closed.amount >= 2_000) {
    statementPayment = Math.floor((closed.amount * 0.4) / 1_000) * 1_000;
    await creditCards.registerStatementPayment(OWNER_ID, closed.id, { amount: statementPayment, paidAt: today, notes: "Pago parcial del extracto" }, toInstant(today));
  }

  const month = await monthlyCycle.getMonth(monthId);
  const overspent = month.categories.flatMap((category) => category.subcategories.filter((sub) => sub.available < 0).map((sub) => `${category.name} / ${sub.name}`));
  return {
    plan, monthId, availableMoney: month.availableMoney, expectedAvailableMoney: plan.expectedAvailableMoney, overspent,
    counts: {
      categories: plan.categories.length,
      subcategories: plan.categories.reduce((sum, category) => sum + category.subcategories.length, 0),
      incomes: plan.incomes.length, expenses: plan.expenses.length, cashWithdrawals: 1, pockets: plan.pockets.length,
      pocketDeposits: plan.deposits.length, debts: plan.debts.length, debtPayments: plan.debts.length, creditCards: 1,
    },
    statement: { amount: closed.amount, paid: statementPayment, cutoffDate: closed.cutoffDate, dueDate: closed.dueDate },
  };
};

export const formatPesos = (amount) => `$ ${new Intl.NumberFormat("es-CO", { maximumFractionDigits: 0 }).format(amount)}`;

export const formatSummary = (result) => {
  const { plan, counts, statement } = result;
  const lines = [
    `Datos de demo cargados en la base de dev (${plan.today}, mes ${String(plan.month).padStart(2, "0")}/${plan.year}).`,
    `- Plantilla: ${counts.categories} categorías y ${counts.subcategories} subcategorías; mes actual abierto.`,
    `- Ingresos: ${counts.incomes} (salario y trabajo extra).`,
    `- Gastos: ${counts.expenses} (efectivo, otros medios y tarjeta) y ${counts.cashWithdrawals} retiro de efectivo.`,
    `- Bolsillos: ${counts.pockets} con ${counts.pocketDeposits} depósitos (incluye "Fondo de emergencia").`,
    `- Deudas: ${counts.debts} ("Me deben" y "Yo debo"), cada una con un pago parcial.`,
    `- Tarjeta: Visa Bancolombia, corte día ${plan.closingDay}; extracto cerrado de ${formatPesos(statement.amount)}, pago parcial de ${formatPesos(statement.paid)}.`,
    `- Subcategorías excedidas: ${result.overspent.join(", ") || "ninguna"}.`,
    `- Dinero disponible del mes: ${formatPesos(result.availableMoney)}.`,
  ];
  if (plan.todayDay <= 2) {
    lines.push("Nota: hoy es día 1 o 2, así que el extracto cerrado solo cubre los primeros días; el extracto completo aparecerá después del próximo corte.");
  }
  return lines.join("\n");
};

// ---------------------------------------------------------------- loading the server modules (TypeScript)

const serverRoot = new URL("../server/", import.meta.url);

export const loadServerModules = async (databaseUrl) => {
  // The module composers import a default Prisma client; make even that one point at the guarded target.
  process.env.DATABASE_URL = databaseUrl;
  const requireFromServer = createRequire(new URL("package.json", serverRoot));
  const { tsImport } = await import(pathToFileURL(requireFromServer.resolve("tsx/esm/api")).href);
  const load = (path) => tsImport(new URL(`src/${path}`, serverRoot).href, import.meta.url);
  const [{ PrismaClient }, { createMonthlyCycleModule }, { createPocketsModule }, { createDebtsModule }, { createCreditCardsModule }] = await Promise.all([
    load("lib/prisma-client.ts"),
    load("modules/monthly-cycle/monthly-cycle.module.ts"),
    load("modules/pockets/pockets.module.ts"),
    load("modules/debts/debts.module.ts"),
    load("modules/credit-cards/credit-cards.module.ts"),
  ]);
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  return {
    prisma,
    services: {
      monthlyCycle: createMonthlyCycleModule({ db: prisma }).service,
      pockets: createPocketsModule(prisma).service,
      debts: createDebtsModule(prisma).service,
      creditCards: createCreditCardsModule(prisma).service,
    },
  };
};

/**
 * Guards the target, refuses a database that already has any user data (months, template, pockets, debts or
 * cards — also left behind by a seed that failed halfway), then seeds through the services.
 * `modules` ({ prisma, services }) can be injected by tests; it is only used after the guard passes.
 */
export const seedDemoDatabase = async ({ databaseUrl, now = new Date(), modules } = {}) => {
  assertDemoSeedTarget(databaseUrl);
  const { prisma, services } = modules ?? await loadServerModules(databaseUrl);
  try {
    const existing = await Promise.all([prisma.month, prisma.templateCategory, prisma.savingsPocket, prisma.debt, prisma.creditCard].map((model) => model.count()));
    if (existing.some((count) => count > 0)) throw new DemoSeedRefusal(EXISTING_DATA_MESSAGE);
    return await runDemoSeed({ services, today: todayInBogota(now) });
  } finally {
    await prisma.$disconnect?.();
  }
};

const main = async () => {
  try {
    const envPath = process.env.APPFINANZAS_ENV_PATH ?? fileURLToPath(new URL("../.env", import.meta.url));
    let envContent;
    try { envContent = readFileSync(envPath, "utf8"); } catch {
      throw new DemoSeedRefusal("Me niego a cargar datos de demo: no encontré el .env activo. Corré pnpm env:dev primero.");
    }
    const result = await seedDemoDatabase({ databaseUrl: readDatabaseUrl(envContent) });
    console.log(formatSummary(result));
  } catch (error) {
    if (error instanceof DemoSeedRefusal) {
      console.error(error.message);
    } else {
      console.error(`El seed de demo falló: ${error?.message ?? error}`);
      console.error("Si quedaron datos a medias, corré pnpm db:dev:reset antes de reintentar.");
    }
    process.exitCode = 1;
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
