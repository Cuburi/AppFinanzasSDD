import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CreditCardsPage } from "./CreditCardsPage";
import { formatBusinessDate } from "../lib/businessDate";
import type { CreditCardStatementSummaryListView, CreditCardStoredStatementView, CreditCardView, InstallmentPurchaseView, Month } from "../types";

const apiMock = vi.hoisted(() => ({
  getCreditCards: vi.fn(),
  getCurrentCreditCardStatements: vi.fn(),
  getCreditCardStatements: vi.fn(),
  registerCreditCardStatementPayment: vi.fn(),
  registerCreditCardItemPayment: vi.fn(),
  getInstallmentPurchases: vi.fn(),
  createInstallmentPurchase: vi.fn(),
  updateInstallmentPurchase: vi.fn(),
  deleteInstallmentPurchase: vi.fn(),
  payOffInstallmentPurchase: vi.fn(),
  getActiveMonth: vi.fn(),
  getPockets: vi.fn(),
  createCreditCard: vi.fn(),
  updateCreditCard: vi.fn(),
  activateCreditCard: vi.fn(),
  inactivateCreditCard: vi.fn(),
}));

vi.mock("../lib/api", () => ({ api: apiMock }));

const longDate = (value: string) => formatBusinessDate(value, { day: "numeric", month: "short", year: "numeric" });

const cards: CreditCardView[] = [{ id: "card-1", ownerId: "owner-1", issuer: "Bancolombia", name: "Principal", limit: 2_500_000, closingDay: 6, dueDay: 16, active: true }];

const closedStatement: CreditCardStoredStatementView = {
  id: "st-1",
  creditCardId: "card-1",
  periodStart: "2026-11-07",
  periodEnd: "2026-12-06",
  cutoffDate: "2026-12-06",
  dueDate: "2026-12-16",
  amount: 500_000,
  purchasesAmount: 200_000,
  purchasesPaidAmount: 80_000,
  installmentsAmount: 300_000,
  installmentsPaidAmount: 200_000,
  paidAmount: 280_000,
  remainingAmount: 220_000,
  status: "PARTIAL",
  payments: [],
  purchases: [
    { id: "mv-1", description: "Mercado", amount: 120_000, occurredAt: "2026-11-20", paid: false },
    { id: "mv-2", description: "Cine", amount: 80_000, occurredAt: "2026-11-22", paid: true },
  ],
  installments: [
    { id: "in-1", description: "Celular", number: 3, installmentCount: 12, amount: 100_000, paid: false },
    { id: "in-2", description: "Televisor", number: 1, installmentCount: 3, amount: 200_000, paid: true, paymentSource: "POCKET" },
  ],
};

const nevera = { id: "in-3", description: "Nevera", number: 2, installmentCount: 6, amount: 50_000, paid: false } as const;

const debtOf = { totalDebt: 1_350_000, remainingInstallments: 10, paidInFull: false };

const statements = (closed: CreditCardStoredStatementView = closedStatement, debt: typeof debtOf | undefined = debtOf, inProgressInstallments = false): CreditCardStatementSummaryListView => ({
  estimation: "APP_ESTIMATED",
  cards: [
    {
      creditCardId: "card-1",
      issuer: "Bancolombia",
      name: "Principal",
      limit: 2_500_000,
      closedStatement: closed,
      inProgressCycle: {
        periodStart: "2026-12-07",
        periodEnd: "2027-01-06",
        cutoffDate: "2027-01-06",
        amount: 100_000,
        ...(inProgressInstallments ? { installmentsAmount: 100_000, installments: [{ id: "ip-x", description: "Celular", number: 4, installmentCount: 12, amount: 100_000, paid: false }] } : {}),
      },
      debt,
    },
  ],
});

const purchase = (overrides: Partial<InstallmentPurchaseView> = {}): InstallmentPurchaseView => ({
  id: "ip-1",
  creditCardId: "card-1",
  description: "Celular",
  totalAmount: 1_200_000,
  installmentCount: 12,
  purchaseDate: "2026-09-20",
  installmentsPaidBefore: 3,
  paidCount: 3,
  remainingCount: 9,
  remainingAmount: 900_000,
  nextInstallment: { number: 4, amount: 100_000, cutoffDate: "2026-12-06" },
  installments: [
    { id: "in-a", number: 1, amount: 100_000, cutoffDate: "2026-10-06", paidBeforeTracking: true, paidAt: null },
    { id: "in-b", number: 2, amount: 100_000, cutoffDate: "2026-11-06", paidBeforeTracking: true, paidAt: null },
    { id: "in-c", number: 3, amount: 100_000, cutoffDate: "2026-11-06", paidBeforeTracking: false, paidAt: null },
  ],
  ...overrides,
});

const month = {
  id: "month-1",
  status: "ACTIVE",
  categories: [
    {
      id: "cat-1",
      name: "Hogar",
      sortOrder: 0,
      templateCategoryId: null,
      subcategories: [
        { id: "sub-1", name: "Cuotas", plannedAmount: 0, available: 500_000, defaultPocketId: null, templateSubcategoryId: null, sortOrder: 0 },
        { id: "sub-2", name: "Mercado", plannedAmount: 0, available: 60_000, defaultPocketId: null, templateSubcategoryId: null, sortOrder: 1 },
      ],
    },
  ],
} as unknown as Month;

const pockets = [
  { id: "pocket-1", name: "Vacaciones", goalAmount: null, active: true, balance: 800_000 },
  { id: "pocket-2", name: "Hogar", goalAmount: null, active: true, balance: 50_000 },
];

const stepButton = (dialog: HTMLElement, name: string) => within(dialog).getByRole("button", { name });
const payButton = () => screen.findByRole("button", { name: /^Pagar .+ · Principal$/ });
const sourceGroup = (dialog: HTMLElement, subject: string) => within(dialog).getByRole("group", { name: `Fuente de pago de ${subject}` });

type User = ReturnType<typeof userEvent.setup>;

const openDrawer = async (user: User) => {
  await user.click(await payButton());
  return screen.findByRole("dialog", { name: "Pagar extracto · Principal" });
};
const toSources = async (user: User, dialog: HTMLElement) => {
  await user.click(stepButton(dialog, "Siguiente: de dónde sale"));
  await within(dialog).findByRole("heading", { name: "De dónde sale la plata" });
};
const toConfirm = async (user: User, dialog: HTMLElement) => {
  await user.click(stepButton(dialog, "Revisar pago"));
  await within(dialog).findByRole("heading", { name: "Confirmá el pago" });
};
const chooseSource = async (user: User, dialog: HTMLElement, subject: string, type: "Mes actual" | "Bolsillo" | "Externo", detail?: { select: string; value: string }) => {
  const group = sourceGroup(dialog, subject);
  await user.click(within(group).getByRole("radio", { name: type }));
  if (detail) await user.selectOptions(await within(group).findByLabelText(detail.select), detail.value);
};

describe("CreditCardsPage installments", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-10T15:00:00Z") });
    apiMock.getCreditCards.mockResolvedValue(cards);
    apiMock.getCurrentCreditCardStatements.mockResolvedValue(statements());
    apiMock.getCreditCardStatements.mockResolvedValue({ creditCardId: "card-1", statements: [] });
    apiMock.getInstallmentPurchases.mockResolvedValue({ creditCardId: "card-1", purchases: [purchase()] });
    apiMock.getActiveMonth.mockResolvedValue(month);
    apiMock.getPockets.mockResolvedValue(pockets);
    apiMock.registerCreditCardItemPayment.mockResolvedValue({ ...closedStatement });
    apiMock.createInstallmentPurchase.mockResolvedValue(purchase());
    apiMock.updateInstallmentPurchase.mockResolvedValue(purchase());
    apiMock.deleteInstallmentPurchase.mockResolvedValue(undefined);
    apiMock.payOffInstallmentPurchase.mockResolvedValue(purchase());
  });

  const setup = () => userEvent.setup({ advanceTimers: () => undefined });

  describe("card overview: what I owe and by when (S7, S8)", () => {
    it("answers how much, until when, compras · cuotas, total debt and offers one primary Pagar", async () => {
      render(<CreditCardsPage />);
      const article = await screen.findByRole("article", { name: "Extracto de Principal" });

      expect(within(article).getByRole("heading", { name: "Principal" })).toBeInTheDocument();
      expect(within(article).getByRole("status", { name: "Estado del extracto: Pago parcial" })).toBeInTheDocument();
      expect(within(article).getByRole("group", { name: "Cuánto debés y para cuándo" })).toHaveTextContent(`Debés $220.000 COP antes del ${longDate("2026-12-16")} · faltan 6 días`);
      expect(within(article).getByRole("group", { name: "Compras y cuotas" })).toHaveTextContent("Compras $120.000 COP · Cuotas $100.000 COP");
      const debt = within(article).getByRole("group", { name: "Deuda total" });
      expect(debt).toHaveTextContent("$1.350.000 COP");
      expect(debt).toHaveTextContent("10 cuotas por pagar");
      expect(within(article).getAllByRole("button", { name: /^Pagar / })).toHaveLength(1);
    });

    it("says it is overdue instead of counting days", async () => {
      apiMock.getCurrentCreditCardStatements.mockResolvedValue(statements({ ...closedStatement, status: "OVERDUE" }));
      vi.setSystemTime(new Date("2026-12-20T15:00:00Z"));
      render(<CreditCardsPage />);
      const article = await screen.findByRole("article", { name: "Extracto de Principal" });

      expect(within(article).getByRole("status", { name: "Estado del extracto: Vencido" })).toBeInTheDocument();
      expect(within(article).getByRole("group", { name: "Cuánto debés y para cuándo" })).toHaveTextContent(`Debés $220.000 COP · venció el ${longDate("2026-12-16")} (hace 4 días)`);
      expect(within(article).getByRole("button", { name: /^Pagar .+ · Principal$/ })).toBeInTheDocument();
    });

    it("says A paz y salvo when paid in full, shows the debt separately and what comes next, and offers no payment", async () => {
      apiMock.getCurrentCreditCardStatements.mockResolvedValue(
        statements({ ...closedStatement, status: "PAID", remainingAmount: 0, paidAmount: 500_000, installments: closedStatement.installments!.map((item) => ({ ...item, paid: true })), purchases: closedStatement.purchases!.map((item) => ({ ...item, paid: true })) }, { totalDebt: 900_000, remainingInstallments: 9, paidInFull: true }, true),
      );
      render(<CreditCardsPage />);
      const article = await screen.findByRole("article", { name: "Extracto de Principal" });

      expect(within(article).getByRole("status", { name: "Estado del extracto: A paz y salvo" })).toBeInTheDocument();
      expect(within(article).getByRole("group", { name: "Cuánto debés y para cuándo" })).toHaveTextContent("A paz y salvo Pagaste el extracto de diciembre.");
      expect(within(article).getByRole("group", { name: "Deuda total" })).toHaveTextContent("$900.000 COP");
      expect(within(article).getByText(`Próximo corte ${longDate("2027-01-06")} · cuotas $100.000 COP`)).toBeInTheDocument();
      expect(within(within(article).getByRole("list", { name: "Cuotas del próximo corte" })).getByRole("listitem")).toHaveTextContent("Celular · cuota 4 de 12$100.000 COP");
      expect(within(article).queryByRole("button", { name: /^Pagar / })).not.toBeInTheDocument();
    });

    it("lists the closed statement items separately with totals and paid marks in the detail", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const article = await screen.findByRole("article", { name: "Extracto de Principal" });

      await user.click(within(article).getByText("Ver detalle del extracto"));
      const purchases = within(article).getByRole("list", { name: "Compras a una cuota del extracto" });
      expect(within(purchases).getAllByRole("listitem")[0]).toHaveTextContent("Mercado$120.000 COPPendiente");
      expect(within(purchases).getAllByRole("listitem")[1]).toHaveTextContent("Cine$80.000 COPPagada");
      expect(within(article).getByText("Total de compras: $200.000 COP")).toBeInTheDocument();
      const installments = within(article).getByRole("list", { name: "Cuotas del extracto" });
      expect(within(installments).getAllByRole("listitem")[0]).toHaveTextContent("Celular · cuota 3 de 12$100.000 COPPendiente");
      expect(within(installments).getAllByRole("listitem")[1]).toHaveTextContent("Televisor · cuota 1 de 3$200.000 COPPagada · Bolsillo");
      expect(within(article).getByText("Total de cuotas: $300.000 COP")).toBeInTheDocument();
    });

    it("on a phone puts the single Pagar of the first pending card in a sticky bottom bar", async () => {
      vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("767"), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), onchange: null, dispatchEvent: vi.fn() }));
      try {
        render(<CreditCardsPage />);
        await screen.findByRole("article", { name: "Extracto de Principal" });

        const buttons = screen.getAllByRole("button", { name: /^Pagar .+ · Principal$/ });
        expect(buttons).toHaveLength(1);
        expect(buttons[0].closest(".credit-card-sticky")).not.toBeNull();
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  describe("payment drawer: Qué pagás (S9, installments are mandatory)", () => {
    it("opens as a dialog with the stepper and moves focus to the step heading", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);

      expect(dialog).toHaveAttribute("aria-modal", "true");
      const steps = within(dialog).getByRole("list", { name: "Pasos del pago" });
      expect(within(steps).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["1. Qué pagás", "2. De dónde sale la plata", "3. Confirmá", "4. Listo"]);
      expect(within(steps).getByText("1. Qué pagás")).toHaveAttribute("aria-current", "step");
      expect(within(dialog).getByRole("heading", { name: "Qué pagás" })).toHaveFocus();
    });

    it("shows the cutoff installments checked and locked with the reason, and the purchases selected", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);

      const installment = within(dialog).getByRole("checkbox", { name: "Celular · cuota 3 de 12 · $100.000 COP" });
      expect(installment).toBeChecked();
      expect(installment).toBeDisabled();
      expect(installment).toHaveAccessibleDescription("Se cobran sí o sí en este corte");
      const purchaseBox = within(dialog).getByRole("checkbox", { name: "Mercado · $120.000 COP" });
      expect(purchaseBox).toBeChecked();
      expect(purchaseBox).toBeDisabled();
      expect(within(dialog).queryByRole("checkbox", { name: /Cine|Televisor/ })).not.toBeInTheDocument();
      expect(within(within(dialog).getByRole("group", { name: "Total a pagar" })).getByText("$220.000 COP")).toBeInTheDocument();
      expect(within(dialog).getByText("Cubre todo el extracto de diciembre.")).toBeInTheDocument();
    });

    it("Pagar solo una parte only unlocks the purchases: the installments stay included", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);

      await user.click(within(dialog).getByRole("checkbox", { name: "Pagar solo una parte" }));
      const purchaseBox = within(dialog).getByRole("checkbox", { name: "Mercado · $120.000 COP" });
      expect(purchaseBox).toBeEnabled();
      expect(within(dialog).getByRole("checkbox", { name: "Celular · cuota 3 de 12 · $100.000 COP" })).toBeDisabled();
      await user.click(purchaseBox);

      expect(within(dialog).getByRole("checkbox", { name: "Celular · cuota 3 de 12 · $100.000 COP" })).toBeChecked();
      expect(within(within(dialog).getByRole("group", { name: "Total a pagar" })).getByText("$100.000 COP")).toBeInTheDocument();
      expect(within(dialog).getByText("Quedan $120.000 COP sin pagar en el extracto.")).toBeInTheDocument();

      await user.click(within(dialog).getByRole("checkbox", { name: "Pagar solo una parte" }));
      expect(within(dialog).getByRole("checkbox", { name: "Mercado · $120.000 COP" })).toBeChecked();
      expect(within(within(dialog).getByRole("group", { name: "Total a pagar" })).getByText("$220.000 COP")).toBeInTheDocument();
    });

    it("has no partial option when every purchase is paid already", async () => {
      const user = setup();
      apiMock.getCurrentCreditCardStatements.mockResolvedValue(statements({ ...closedStatement, purchases: closedStatement.purchases!.map((item) => ({ ...item, paid: true })), remainingAmount: 100_000 }));
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);

      expect(within(dialog).queryByRole("checkbox", { name: "Pagar solo una parte" })).not.toBeInTheDocument();
      expect(within(dialog).getByRole("checkbox", { name: "Celular · cuota 3 de 12 · $100.000 COP" })).toBeChecked();
    });

    it("cancel closes the drawer without calling the API and returns focus to Pagar", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const trigger = await payButton();
      const dialog = await openDrawer(user);

      await user.click(stepButton(dialog, "Cancelar"));

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
      expect(apiMock.registerCreditCardItemPayment).not.toHaveBeenCalled();
    });
  });

  describe("payment drawer: De dónde sale la plata (S4)", () => {
    it("asks a source for each installment and explains what is missing; the purchases ask for none", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);
      await toSources(user, dialog);

      expect(within(dialog).getByText("Ya descontadas de tu mes cuando compraste. No piden fuente.")).toBeInTheDocument();
      expect(within(dialog).getByText("Elegí la fuente del pago de Celular · cuota 3 de 12.")).toBeInTheDocument();
      expect(within(dialog).getByText("Falta elegir la fuente de 1 cuota")).toBeInTheDocument();
      expect(stepButton(dialog, "Revisar pago")).toBeDisabled();

      await chooseSource(user, dialog, "Celular · cuota 3 de 12", "Mes actual");
      expect(within(dialog).getByText("Elegí la subcategoría del mes para Celular · cuota 3 de 12.")).toBeInTheDocument();
      expect(stepButton(dialog, "Revisar pago")).toBeDisabled();

      await chooseSource(user, dialog, "Celular · cuota 3 de 12", "Bolsillo");
      expect(within(dialog).getByText("Elegí el bolsillo para Celular · cuota 3 de 12.")).toBeInTheDocument();

      await chooseSource(user, dialog, "Celular · cuota 3 de 12", "Externo");
      expect(within(dialog).getByText("Todas las cuotas tienen fuente")).toBeInTheDocument();
      expect(stepButton(dialog, "Revisar pago")).toBeEnabled();
    });

    it("current month shows the Disponible before and after of the chosen subcategory", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);
      await toSources(user, dialog);

      await chooseSource(user, dialog, "Celular · cuota 3 de 12", "Mes actual", { select: "Subcategoría del mes", value: "sub-1" });

      expect(within(sourceGroup(dialog, "Celular · cuota 3 de 12")).getByText("Disponible de Cuotas: $500.000 COP → $400.000 COP")).toBeInTheDocument();
    });

    it("warns, without blocking, when the subcategory would end up negative", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);
      await toSources(user, dialog);

      await chooseSource(user, dialog, "Celular · cuota 3 de 12", "Mes actual", { select: "Subcategoría del mes", value: "sub-2" });

      expect(within(dialog).getByText(/Mercado quedaría en \$-40\.000 COP: te pasás por \$40\.000 COP/)).toBeInTheDocument();
      expect(stepButton(dialog, "Revisar pago")).toBeEnabled();
    });

    it("pocket shows the balance before and after", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);
      await toSources(user, dialog);

      await chooseSource(user, dialog, "Celular · cuota 3 de 12", "Bolsillo", { select: "Bolsillo de origen", value: "pocket-1" });

      expect(within(sourceGroup(dialog, "Celular · cuota 3 de 12")).getByText("Saldo de Vacaciones: $800.000 COP → $700.000 COP")).toBeInTheDocument();
    });

    it("blocks an insufficient pocket and offers the fixes", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);
      await toSources(user, dialog);

      await chooseSource(user, dialog, "Celular · cuota 3 de 12", "Bolsillo", { select: "Bolsillo de origen", value: "pocket-2" });

      const alert = within(dialog).getByRole("alert");
      expect(alert).toHaveTextContent("El bolsillo Hogar no alcanza. Tiene $50.000 COP y esta cuota necesita $100.000 COP: faltan $50.000 COP. No se registró nada.");
      expect(within(alert).getByRole("button", { name: "Pagarla con el mes actual" })).toBeInTheDocument();
      expect(within(alert).getByRole("button", { name: "Usar Vacaciones (saldo $800.000 COP)" })).toBeInTheDocument();
      expect(within(alert).getByText("O sumale plata al bolsillo desde Bolsillos y volvé.")).toBeInTheDocument();
      expect(within(dialog).getByText("Corregí el bolsillo para seguir")).toBeInTheDocument();
      expect(stepButton(dialog, "Revisar pago")).toBeDisabled();

      await user.click(within(alert).getByRole("button", { name: "Marcarla como Externo" }));
      expect(within(sourceGroup(dialog, "Celular · cuota 3 de 12")).getByRole("radio", { name: "Externo" })).toBeChecked();
      expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
      expect(stepButton(dialog, "Revisar pago")).toBeEnabled();
    });

    it("moves to another pocket with its balance from the fix", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);
      await toSources(user, dialog);

      await chooseSource(user, dialog, "Celular · cuota 3 de 12", "Bolsillo", { select: "Bolsillo de origen", value: "pocket-2" });
      await user.click(within(within(dialog).getByRole("alert")).getByRole("button", { name: "Usar Vacaciones (saldo $800.000 COP)" }));

      expect(within(sourceGroup(dialog, "Celular · cuota 3 de 12")).getByLabelText("Bolsillo de origen")).toHaveValue("pocket-1");
      expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    });

    it("counts several installments against the same pocket", async () => {
      const user = setup();
      apiMock.getCurrentCreditCardStatements.mockResolvedValue(statements({ ...closedStatement, installments: [...closedStatement.installments!, { ...nevera }], remainingAmount: 270_000 }));
      apiMock.getPockets.mockResolvedValue([{ id: "pocket-2", name: "Hogar", goalAmount: null, active: true, balance: 120_000 }]);
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);
      await toSources(user, dialog);

      await chooseSource(user, dialog, "Celular · cuota 3 de 12", "Bolsillo", { select: "Bolsillo de origen", value: "pocket-2" });
      await chooseSource(user, dialog, "Nevera · cuota 2 de 6", "Bolsillo", { select: "Bolsillo de origen", value: "pocket-2" });

      expect(within(dialog).getByRole("alert")).toHaveTextContent("El bolsillo Hogar no alcanza. Tiene $20.000 COP y esta cuota necesita $50.000 COP: faltan $30.000 COP.");
    });

    it("applies the same source to all installments", async () => {
      const user = setup();
      apiMock.getCurrentCreditCardStatements.mockResolvedValue(statements({ ...closedStatement, installments: [...closedStatement.installments!, { ...nevera }], remainingAmount: 270_000 }));
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);
      await toSources(user, dialog);

      await user.click(within(within(dialog).getByRole("group", { name: "Usar la misma fuente para todas" })).getByRole("button", { name: "Externo" }));

      expect(within(sourceGroup(dialog, "Celular · cuota 3 de 12")).getByRole("radio", { name: "Externo" })).toBeChecked();
      expect(within(sourceGroup(dialog, "Nevera · cuota 2 de 6")).getByRole("radio", { name: "Externo" })).toBeChecked();
      expect(stepButton(dialog, "Revisar pago")).toBeEnabled();
    });

    it("offers no shortcut with a single installment and disables Mes actual without an active month", async () => {
      const user = setup();
      apiMock.getActiveMonth.mockResolvedValue(null);
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);
      await toSources(user, dialog);

      expect(within(dialog).queryByRole("group", { name: "Usar la misma fuente para todas" })).not.toBeInTheDocument();
      await waitFor(() => expect(within(sourceGroup(dialog, "Celular · cuota 3 de 12")).getByRole("radio", { name: "Mes actual" })).toBeDisabled());
      expect(within(dialog).getByText("No hay un mes activo: elegí un bolsillo o un pago externo.")).toBeInTheDocument();
    });

    it("shows the sources load error", async () => {
      const user = setup();
      apiMock.getPockets.mockRejectedValue(new Error("Bolsillos no disponibles."));
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);
      await toSources(user, dialog);

      expect(await within(dialog).findByText("Bolsillos no disponibles.")).toBeInTheDocument();
    });
  });

  describe("payment drawer: Confirmá y Listo (S4, S9)", () => {
    const toConfirmWith = async (user: User, dialog: HTMLElement) => {
      await toSources(user, dialog);
      await chooseSource(user, dialog, "Celular · cuota 3 de 12", "Mes actual", { select: "Subcategoría del mes", value: "sub-1" });
      await toConfirm(user, dialog);
    };

    it("summarises the payment by source with the effects and defaults the date to today", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);
      await toConfirmWith(user, dialog);

      const summary = within(dialog).getByRole("list", { name: "Resumen del pago" });
      expect(summary).toHaveTextContent("Compras del extracto");
      expect(summary).toHaveTextContent("$120.000 COP");
      expect(summary).toHaveTextContent("Mes actual · Hogar / Cuotas");
      expect(summary).toHaveTextContent("Celular · cuota 3 de 12");
      expect(summary).toHaveTextContent("Disponible de Cuotas: $500.000 COP → $400.000 COP");
      expect(summary).toHaveTextContent("Total$220.000 COP");
      expect(within(dialog).getByLabelText("Fecha del pago")).toHaveValue("2026-12-10");
      expect(within(dialog).getByText(/Con este pago Principal queda a paz y salvo con el extracto de diciembre/)).toBeInTheDocument();
      expect(stepButton(dialog, "Pagar $220.000 COP")).toBeEnabled();
    });

    it("says what stays unpaid after a partial payment", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);
      await user.click(within(dialog).getByRole("checkbox", { name: "Pagar solo una parte" }));
      await user.click(within(dialog).getByRole("checkbox", { name: "Mercado · $120.000 COP" }));
      await toConfirmWith(user, dialog);

      expect(within(dialog).getByText(`Después de este pago quedan $120.000 COP sin pagar en este extracto (vence el ${longDate("2026-12-16")}).`)).toBeInTheDocument();
    });

    it("does not accept a future payment date", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);
      await toConfirmWith(user, dialog);

      expect(within(dialog).getByLabelText("Fecha del pago")).toHaveAttribute("max", "2026-12-10");
      fireEvent.change(within(dialog).getByLabelText("Fecha del pago"), { target: { value: "2026-12-11" } });

      expect(within(dialog).getByText("La fecha del pago no puede ser futura.")).toBeInTheDocument();
      expect(stepButton(dialog, "Pagar $220.000 COP")).toBeDisabled();
      expect(apiMock.registerCreditCardItemPayment).not.toHaveBeenCalled();
    });

    it("pays with the full request: every unpaid installment with its source, the selected purchases and the date", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);
      await toConfirmWith(user, dialog);
      fireEvent.change(within(dialog).getByLabelText("Fecha del pago"), { target: { value: "2026-12-08" } });
      await user.click(stepButton(dialog, "Pagar $220.000 COP"));

      expect(apiMock.registerCreditCardItemPayment).toHaveBeenCalledTimes(1);
      expect(apiMock.registerCreditCardItemPayment).toHaveBeenCalledWith(
        "st-1",
        { paidAt: "2026-12-08", purchaseMovementIds: ["mv-1"], installments: [{ installmentId: "in-1", source: { type: "CURRENT_MONTH", subcategoryId: "sub-1" } }] },
        { idempotencyKey: expect.any(String) },
      );
    });

    it("shows the success state with the movements created, the progress and the paz y salvo, then refreshes the page behind", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);
      await toConfirmWith(user, dialog);
      await user.click(stepButton(dialog, "Pagar $220.000 COP"));

      expect(await within(dialog).findByRole("heading", { name: "Listo" })).toBeInTheDocument();
      expect(within(dialog).getByRole("status", { name: "Pago registrado" })).toHaveTextContent(`Pagaste el extracto de diciembre: $220.000 COP el ${longDate("2026-12-10")}. Principal quedó a paz y salvo.`);
      const moves = within(dialog).getByRole("list", { name: "Movimientos creados" });
      expect(moves).toHaveTextContent("Compras del extracto $120.000 COP marcadas como pagadas · no cambian tu mes (ya estaban descontadas)");
      expect(moves).toHaveTextContent("Gasto en Cuotas $100.000 COP · Cuota 3/12 Celular");
      expect(within(within(dialog).getByRole("list", { name: "Avance de cuotas" })).getByRole("listitem")).toHaveTextContent("Celular · 2 de 12 → 3 de 12 pagadas");
      expect(within(dialog).getByText("Disponible de Cuotas: $500.000 COP → $400.000 COP")).toBeInTheDocument();
      expect(within(dialog).getByRole("list", { name: "Pasos del pago" })).toHaveTextContent("4. Listo");
      expect(apiMock.getCurrentCreditCardStatements).toHaveBeenCalledTimes(2);
      expect(apiMock.getInstallmentPurchases).toHaveBeenCalledTimes(2);
    });

    it("closes from the success state and returns focus to the card when Pagar is gone", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);
      await toConfirmWith(user, dialog);
      apiMock.getCurrentCreditCardStatements.mockResolvedValue(statements({ ...closedStatement, status: "PAID", remainingAmount: 0, paidAmount: 500_000 }, { totalDebt: 800_000, remainingInstallments: 8, paidInFull: true }));
      await user.click(stepButton(dialog, "Pagar $220.000 COP"));
      await within(dialog).findByRole("heading", { name: "Listo" });
      await user.click(stepButton(dialog, "Cerrar"));

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole("heading", { name: "Principal" })).toHaveFocus());
      expect(screen.queryByRole("button", { name: /^Pagar .+ · Principal$/ })).not.toBeInTheDocument();
    });

    it("always sends every unpaid installment even when the payment is partial and each has its own source", async () => {
      const user = setup();
      apiMock.getCurrentCreditCardStatements.mockResolvedValue(statements({ ...closedStatement, installments: [...closedStatement.installments!, { ...nevera }], remainingAmount: 270_000 }));
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);
      await user.click(within(dialog).getByRole("checkbox", { name: "Pagar solo una parte" }));
      await user.click(within(dialog).getByRole("checkbox", { name: "Mercado · $120.000 COP" }));
      await toSources(user, dialog);
      await chooseSource(user, dialog, "Celular · cuota 3 de 12", "Bolsillo", { select: "Bolsillo de origen", value: "pocket-1" });
      await chooseSource(user, dialog, "Nevera · cuota 2 de 6", "Externo");
      await toConfirm(user, dialog);
      await user.click(stepButton(dialog, "Pagar $150.000 COP"));

      expect(apiMock.registerCreditCardItemPayment).toHaveBeenCalledWith(
        "st-1",
        {
          paidAt: "2026-12-10",
          purchaseMovementIds: [],
          installments: [
            { installmentId: "in-1", source: { type: "POCKET", pocketId: "pocket-1" } },
            { installmentId: "in-3", source: { type: "EXTERNAL" } },
          ],
        },
        { idempotencyKey: expect.any(String) },
      );
      expect(await within(dialog).findByRole("list", { name: "Movimientos creados" })).toHaveTextContent("Retiro de bolsillo Vacaciones $100.000 COP · Cuota 3/12 Celular");
      expect(within(dialog).getByRole("list", { name: "Movimientos creados" })).toHaveTextContent("Sin movimiento · Cuota 2/6 Nevera marcada como pagada fuera de la app ($50.000 COP)");
      expect(within(dialog).getByText("Pagaste el extracto de diciembre: $150.000 COP", { exact: false })).toBeInTheDocument();
    });

    it("shows the server rejection inside the drawer, keeps the plan and retries with the same Idempotency-Key until something changes", async () => {
      const user = setup();
      apiMock.registerCreditCardItemPayment.mockRejectedValueOnce(new Error("Fondos insuficientes para este retiro del bolsillo.")).mockRejectedValueOnce(new Error("Otra vez sin conexión."));
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);
      await toSources(user, dialog);
      await chooseSource(user, dialog, "Celular · cuota 3 de 12", "Bolsillo", { select: "Bolsillo de origen", value: "pocket-1" });
      await toConfirm(user, dialog);

      await user.click(stepButton(dialog, "Pagar $220.000 COP"));
      expect(await within(dialog).findByText("Fondos insuficientes para este retiro del bolsillo.")).toBeInTheDocument();
      expect(within(dialog).queryByRole("heading", { name: "Listo" })).not.toBeInTheDocument();
      await user.click(stepButton(dialog, "Pagar $220.000 COP"));
      expect(await within(dialog).findByText("Otra vez sin conexión.")).toBeInTheDocument();

      fireEvent.change(within(dialog).getByLabelText("Fecha del pago"), { target: { value: "2026-12-09" } });
      await user.click(stepButton(dialog, "Pagar $220.000 COP"));
      const [first, retry, changed] = apiMock.registerCreditCardItemPayment.mock.calls;
      expect(retry[2].idempotencyKey).toBe(first[2].idempotencyKey);
      expect(changed[2].idempotencyKey).not.toBe(first[2].idempotencyKey);
      expect(await within(dialog).findByRole("heading", { name: "Listo" })).toBeInTheDocument();
    });

    it("lets the user go back to fix the source after a server rejection", async () => {
      const user = setup();
      apiMock.registerCreditCardItemPayment.mockRejectedValueOnce(new Error("Fondos insuficientes para este retiro del bolsillo."));
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);
      await toSources(user, dialog);
      await chooseSource(user, dialog, "Celular · cuota 3 de 12", "Bolsillo", { select: "Bolsillo de origen", value: "pocket-1" });
      await toConfirm(user, dialog);
      await user.click(stepButton(dialog, "Pagar $220.000 COP"));
      await within(dialog).findByText("Fondos insuficientes para este retiro del bolsillo.");

      await user.click(stepButton(dialog, "Atrás"));
      expect(await within(dialog).findByRole("heading", { name: "De dónde sale la plata" })).toBeInTheDocument();
      expect(within(sourceGroup(dialog, "Celular · cuota 3 de 12")).getByRole("radio", { name: "Bolsillo" })).toBeChecked();
    });

    it("skips the source step when the payment has no installments", async () => {
      const user = setup();
      apiMock.getCurrentCreditCardStatements.mockResolvedValue(
        statements({ ...closedStatement, installments: [], installmentsAmount: 0, installmentsPaidAmount: 0, amount: 200_000, paidAmount: 80_000, remainingAmount: 120_000 }, undefined),
      );
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);

      expect(within(dialog).getByRole("list", { name: "Pasos del pago" })).toHaveTextContent("1. Qué pagás2. Confirmá3. Listo");
      await user.click(stepButton(dialog, "Siguiente: confirmar"));
      await user.click(stepButton(dialog, "Pagar $120.000 COP"));

      expect(apiMock.registerCreditCardItemPayment).toHaveBeenCalledWith("st-1", { paidAt: "2026-12-10", purchaseMovementIds: ["mv-1"], installments: [] }, { idempotencyKey: expect.any(String) });
    });

    it("keeps the paid-only-installments case: nothing selectable, purchases untouched", async () => {
      const user = setup();
      apiMock.getCurrentCreditCardStatements.mockResolvedValue(statements({ ...closedStatement, purchases: [], purchasesAmount: 0, purchasesPaidAmount: 0, amount: 300_000, paidAmount: 200_000, remainingAmount: 100_000 }));
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);

      expect(within(dialog).queryByRole("checkbox", { name: "Pagar solo una parte" })).not.toBeInTheDocument();
      await toSources(user, dialog);
      await chooseSource(user, dialog, "Celular · cuota 3 de 12", "Externo");
      await toConfirm(user, dialog);
      await user.click(stepButton(dialog, "Pagar $100.000 COP"));
      expect(apiMock.registerCreditCardItemPayment.mock.calls[0][1]).toEqual({ paidAt: "2026-12-10", purchaseMovementIds: [], installments: [{ installmentId: "in-1", source: { type: "EXTERNAL" } }] });
    });
  });

  describe("keyboard and focus", () => {
    it("closes with Escape and returns focus to the Pagar button", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const trigger = await payButton();
      await openDrawer(user);

      await user.keyboard("{Escape}");

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });

    it("keeps Tab inside the dialog in both directions", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);

      stepButton(dialog, "Siguiente: de dónde sale").focus();
      await user.tab();
      expect(stepButton(dialog, "Cerrar sin pagar")).toHaveFocus();
      await user.tab({ shift: true });
      expect(stepButton(dialog, "Siguiente: de dónde sale")).toHaveFocus();
    });

    it("moves focus to the new step heading on every step", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);

      await toSources(user, dialog);
      expect(within(dialog).getByRole("heading", { name: "De dónde sale la plata" })).toHaveFocus();
    });
  });

  describe("installment purchases section (S1, S5, S6, S12, S13)", () => {
    const section = async () => screen.findByRole("region", { name: "Compras a cuotas" });
    const item = async () => within(await section()).findByRole("article", { name: "Compra a cuotas Celular" });

    it("shows progress, remaining amount and next installment with its statement cutoff", async () => {
      render(<CreditCardsPage />);
      const row = await item();

      expect(within(row).getByText("3 de 12 pagadas")).toBeInTheDocument();
      expect(within(row).getByRole("img", { name: "3 de 12 cuotas pagadas" })).toBeInTheDocument();
      expect(within(row).getByText("$900.000 COP · 9 cuotas")).toBeInTheDocument();
      expect(within(row).getByText(`Cuota 4 de 12 · $100.000 COP · corte ${longDate("2026-12-06")}`)).toBeInTheDocument();
      expect(apiMock.getInstallmentPurchases).toHaveBeenCalledWith("card-1");
    });

    it("explains an empty list and a settled purchase", async () => {
      apiMock.getInstallmentPurchases.mockResolvedValue({ creditCardId: "card-1", purchases: [] });
      render(<CreditCardsPage />);
      expect(await within(await section()).findByText("Todavía no registraste compras a cuotas con esta tarjeta.")).toBeInTheDocument();
      cleanup();

      apiMock.getInstallmentPurchases.mockResolvedValue({ creditCardId: "card-1", purchases: [purchase({ paidCount: 12, remainingCount: 0, remainingAmount: 0, nextInstallment: null })] });
      render(<CreditCardsPage />);
      const row = await item();
      expect(within(row).getByText("12 de 12 pagadas")).toBeInTheDocument();
      expect(within(row).getByText("Compra saldada")).toBeInTheDocument();
      expect(within(row).queryByRole("button", { name: "Saldar la compra Celular" })).not.toBeInTheDocument();
    });

    it("lists each installment with how it was paid", async () => {
      const user = setup();
      apiMock.getInstallmentPurchases.mockResolvedValue({
        creditCardId: "card-1",
        purchases: [purchase({ installments: [...purchase().installments.slice(0, 2), { id: "in-c", number: 3, amount: 100_000, cutoffDate: "2026-11-06", paidBeforeTracking: false, paidAt: "2026-11-10", paymentSource: "CURRENT_MONTH" }, { id: "in-d", number: 4, amount: 100_000, cutoffDate: "2026-12-06", paidBeforeTracking: false, paidAt: null }] })],
      });
      render(<CreditCardsPage />);
      const row = await item();

      await user.click(within(row).getByText("Ver cuotas"));
      const rows = within(within(row).getByRole("list", { name: "Cuotas de Celular" })).getAllByRole("listitem");
      expect(rows[0]).toHaveTextContent("Cuota 1 de 12$100.000 COPPagada antes de usar la app");
      expect(rows[2]).toHaveTextContent(`Cuota 3 de 12$100.000 COPPagada el ${longDate("2026-11-10")} · Mes actual`);
      expect(rows[3]).toHaveTextContent("Cuota 4 de 12$100.000 COPPendiente");
    });

    it("registers a purchase in progress with its already-paid installments", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const region = await section();

      await user.click(within(region).getByText("Registrar compra a cuotas"));
      const form = within(region).getByRole("form", { name: "Registrar compra a cuotas de Principal" });
      expect(within(form).getByLabelText("Fecha de compra")).toHaveValue("2026-12-10");
      await user.type(within(form).getByLabelText("Descripción"), "Lavadora");
      await user.type(within(form).getByLabelText("Total de la compra"), "1200000");
      await user.type(within(form).getByLabelText("Cuotas"), "12");
      await user.type(within(form).getByLabelText("Cuotas ya pagadas (opcional)"), "3");
      fireEvent.change(within(form).getByLabelText("Fecha de compra"), { target: { value: "2026-09-20" } });
      await user.click(within(form).getByRole("button", { name: "Registrar compra" }));

      expect(apiMock.createInstallmentPurchase).toHaveBeenCalledWith(
        "card-1",
        { description: "Lavadora", totalAmount: 1_200_000, installmentCount: 12, purchaseDate: "2026-09-20", installmentsPaidBefore: 3 },
        { idempotencyKey: expect.any(String) },
      );
      expect(await screen.findByText("Compra a cuotas registrada. No cambia el Disponible del mes: cada cuota se paga desde el extracto o con «Saldar compra».")).toBeInTheDocument();
      expect(apiMock.getInstallmentPurchases).toHaveBeenCalledTimes(2);
    });

    it("validates the purchase form in Spanish before calling the API", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const region = await section();

      await user.click(within(region).getByText("Registrar compra a cuotas"));
      const form = within(region).getByRole("form", { name: "Registrar compra a cuotas de Principal" });
      await user.click(within(form).getByRole("button", { name: "Registrar compra" }));
      expect(await screen.findByText("Ingresá la descripción, un total mayor que cero y entre 2 y 120 cuotas.")).toBeInTheDocument();

      await user.type(within(form).getByLabelText("Descripción"), "Lavadora");
      await user.type(within(form).getByLabelText("Total de la compra"), "1200000");
      await user.type(within(form).getByLabelText("Cuotas"), "12");
      await user.type(within(form).getByLabelText("Cuotas ya pagadas (opcional)"), "12");
      await user.click(within(form).getByRole("button", { name: "Registrar compra" }));
      expect(await screen.findByText("Las cuotas ya pagadas deben ser menos que el total de cuotas.")).toBeInTheDocument();
      expect(apiMock.createInstallmentPurchase).not.toHaveBeenCalled();
    });

    it("shows the server error when registering fails", async () => {
      const user = setup();
      apiMock.createInstallmentPurchase.mockRejectedValueOnce(new Error("La tarjeta está inactiva."));
      render(<CreditCardsPage />);
      const region = await section();

      await user.click(within(region).getByText("Registrar compra a cuotas"));
      const form = within(region).getByRole("form", { name: "Registrar compra a cuotas de Principal" });
      await user.type(within(form).getByLabelText("Descripción"), "Lavadora");
      await user.type(within(form).getByLabelText("Total de la compra"), "1200000");
      await user.type(within(form).getByLabelText("Cuotas"), "12");
      await user.click(within(form).getByRole("button", { name: "Registrar compra" }));

      expect(await screen.findByText("La tarjeta está inactiva.")).toBeInTheDocument();
      expect(apiMock.createInstallmentPurchase.mock.calls[0][1].installmentsPaidBefore).toBe(0);
    });

    it("edits a purchase with the full replacement body", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const row = await item();

      await user.click(within(row).getByText("Editar compra"));
      const form = within(row).getByRole("form", { name: "Editar compra Celular" });
      expect(within(form).getByLabelText("Cuotas")).toHaveValue(12);
      await user.clear(within(form).getByLabelText("Descripción"));
      await user.type(within(form).getByLabelText("Descripción"), "Celular nuevo");
      await user.click(within(form).getByRole("button", { name: "Guardar cambios" }));

      expect(apiMock.updateInstallmentPurchase).toHaveBeenCalledWith("ip-1", { description: "Celular nuevo", totalAmount: 1_200_000, installmentCount: 12, purchaseDate: "2026-09-20", installmentsPaidBefore: 3 });
      expect(await screen.findByText("Compra a cuotas actualizada.")).toBeInTheDocument();
    });

    it("deletes a purchase and surfaces the server message when it is locked", async () => {
      const user = setup();
      apiMock.deleteInstallmentPurchase.mockRejectedValueOnce(new Error("La compra ya tiene cuotas pagadas en la app; no se puede editar ni borrar."));
      render(<CreditCardsPage />);
      const row = await item();

      await user.click(within(row).getByText("Editar compra"));
      await user.click(within(row).getByRole("button", { name: "Borrar compra" }));
      expect(apiMock.deleteInstallmentPurchase).toHaveBeenCalledWith("ip-1");
      expect(await screen.findByText("La compra ya tiene cuotas pagadas en la app; no se puede editar ni borrar.")).toBeInTheDocument();
      expect(apiMock.getInstallmentPurchases).toHaveBeenCalledTimes(1);

      await user.click(within(row).getByRole("button", { name: "Borrar compra" }));
      expect(await screen.findByText("Compra a cuotas borrada.")).toBeInTheDocument();
      expect(apiMock.getInstallmentPurchases).toHaveBeenCalledTimes(2);
    });

    it("hides edit and delete once an installment was paid in the app", async () => {
      apiMock.getInstallmentPurchases.mockResolvedValue({
        creditCardId: "card-1",
        purchases: [purchase({ installments: [{ id: "in-c", number: 3, amount: 100_000, cutoffDate: "2026-11-06", paidBeforeTracking: false, paidAt: "2026-11-10", paymentSource: "EXTERNAL" }] })],
      });
      render(<CreditCardsPage />);
      const row = await item();

      expect(within(row).queryByText("Editar compra")).not.toBeInTheDocument();
      expect(within(row).queryByRole("button", { name: "Borrar compra" })).not.toBeInTheDocument();
      expect(within(row).getByText("Tiene pagos registrados en la app: no se puede editar ni borrar.")).toBeInTheDocument();
    });

    it("pays off a purchase reusing the drawer: source for everything that is left", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const row = await item();

      await user.click(within(row).getByRole("button", { name: "Saldar la compra Celular" }));
      const dialog = await screen.findByRole("dialog", { name: "Saldar compra · Celular" });
      expect(within(dialog).getByRole("heading", { name: "Qué saldás" })).toHaveFocus();
      expect(within(dialog).getByText("Cuotas 4 a 12 de 12 (9 cuotas)")).toBeInTheDocument();
      expect(within(within(dialog).getByRole("group", { name: "Total a pagar" })).getByText("$900.000 COP")).toBeInTheDocument();
      await user.click(stepButton(dialog, "Siguiente: de dónde sale"));
      expect(stepButton(dialog, "Revisar pago")).toBeDisabled();
      expect(within(dialog).getByText("Elegí la fuente del pago de Celular.")).toBeInTheDocument();

      await chooseSource(user, dialog, "Celular", "Mes actual", { select: "Subcategoría del mes", value: "sub-1" });
      expect(within(dialog).getByText("Disponible de Cuotas: $500.000 COP → $-400.000 COP")).toBeInTheDocument();
      await toConfirm(user, dialog);
      await user.click(stepButton(dialog, "Pagar $900.000 COP"));

      expect(apiMock.payOffInstallmentPurchase).toHaveBeenCalledWith("ip-1", { paidAt: "2026-12-10", source: { type: "CURRENT_MONTH", subcategoryId: "sub-1" } }, { idempotencyKey: expect.any(String) });
      expect(await within(dialog).findByRole("status", { name: "Pago registrado" })).toHaveTextContent(`Saldaste Celular: $900.000 COP el ${longDate("2026-12-10")}.`);
      expect(within(within(dialog).getByRole("list", { name: "Avance de cuotas" })).getByRole("listitem")).toHaveTextContent("Celular · 3 de 12 → 12 de 12 pagadas · compra saldada");
      expect(apiMock.getCurrentCreditCardStatements).toHaveBeenCalledTimes(2);

      await user.click(stepButton(dialog, "Cerrar"));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("blocks a pay-off from a pocket that does not cover the remaining amount", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const row = await item();

      await user.click(within(row).getByRole("button", { name: "Saldar la compra Celular" }));
      const dialog = await screen.findByRole("dialog", { name: "Saldar compra · Celular" });
      await user.click(stepButton(dialog, "Siguiente: de dónde sale"));
      await chooseSource(user, dialog, "Celular", "Bolsillo", { select: "Bolsillo de origen", value: "pocket-2" });

      expect(within(dialog).getByRole("alert")).toHaveTextContent("El bolsillo Hogar no alcanza. Tiene $50.000 COP y el saldo de la compra necesita $900.000 COP: faltan $850.000 COP.");
      expect(stepButton(dialog, "Revisar pago")).toBeDisabled();
    });

    it("shows the server error when the pay-off is rejected and keeps the drawer open", async () => {
      const user = setup();
      apiMock.payOffInstallmentPurchase.mockRejectedValueOnce(new Error("No hay un mes activo para registrar el pago de la cuota."));
      render(<CreditCardsPage />);
      const row = await item();

      await user.click(within(row).getByRole("button", { name: "Saldar la compra Celular" }));
      const dialog = await screen.findByRole("dialog", { name: "Saldar compra · Celular" });
      await user.click(stepButton(dialog, "Siguiente: de dónde sale"));
      await chooseSource(user, dialog, "Celular", "Externo");
      await toConfirm(user, dialog);
      await user.click(stepButton(dialog, "Pagar $900.000 COP"));

      expect(await within(dialog).findByText("No hay un mes activo para registrar el pago de la cuota.")).toBeInTheDocument();
      expect(within(dialog).queryByRole("heading", { name: "Listo" })).not.toBeInTheDocument();
    });

    it("returns focus to Saldar compra when the pay-off drawer is closed with Escape", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const row = await item();
      const trigger = within(row).getByRole("button", { name: "Saldar la compra Celular" });

      await user.click(trigger);
      await screen.findByRole("dialog", { name: "Saldar compra · Celular" });
      await user.keyboard("{Escape}");

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });
  });
});
