import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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

const cards: CreditCardView[] = [{ id: "card-1", ownerId: "owner-1", issuer: "Visa", name: "Principal", limit: 2_500_000, closingDay: 6, dueDay: 16, active: true }];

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

const statements = (closed: CreditCardStoredStatementView = closedStatement, debt = { totalDebt: 1_350_000, remainingInstallments: 10, paidInFull: false }): CreditCardStatementSummaryListView => ({
  estimation: "APP_ESTIMATED",
  cards: [
    {
      creditCardId: "card-1",
      issuer: "Visa",
      name: "Principal",
      limit: 2_500_000,
      closedStatement: closed,
      inProgressCycle: { periodStart: "2026-12-07", periodEnd: "2027-01-06", cutoffDate: "2027-01-06", amount: 100_000 },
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
  categories: [{ id: "cat-1", name: "Hogar", sortOrder: 0, templateCategoryId: null, subcategories: [{ id: "sub-1", name: "Cuotas", plannedAmount: 0, available: 500_000, defaultPocketId: null, templateSubcategoryId: null, sortOrder: 0 }] }],
} as unknown as Month;

const pockets = [{ id: "pocket-1", name: "Vacaciones", goalAmount: null, active: true, balance: 800_000 }];

const statementArticle = () => screen.findByRole("article", { name: "Extracto de Principal" });
const openPaymentForm = async (user: ReturnType<typeof userEvent.setup>) => {
  const article = await statementArticle();
  await user.click(within(article).getByText("Registrar pago"));
  return within(article).getByRole("form", { name: `Pagar ítems del extracto de ${closedStatement.cutoffDate}` });
};

describe("CreditCardsPage installments", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.clearAllMocks();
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

  describe("debt block (S8)", () => {
    it("shows the total debt and whether the statement is settled, separately", async () => {
      render(<CreditCardsPage />);
      const article = await statementArticle();

      expect(within(within(article).getByRole("group", { name: "Deuda total" })).getByText("$1.350.000 COP")).toBeInTheDocument();
      expect(within(article).getByText("10 cuotas por pagar")).toBeInTheDocument();
      expect(within(within(article).getByRole("group", { name: "A paz y salvo con el extracto" })).getByText("No")).toBeInTheDocument();
    });

    it("says yes when the statement is paid in full even with future installments owed", async () => {
      apiMock.getCurrentCreditCardStatements.mockResolvedValue(statements({ ...closedStatement, status: "PAID", remainingAmount: 0, paidAmount: 500_000 }, { totalDebt: 900_000, remainingInstallments: 9, paidInFull: true }));
      render(<CreditCardsPage />);
      const article = await statementArticle();

      expect(within(within(article).getByRole("group", { name: "A paz y salvo con el extracto" })).getByText("Sí")).toBeInTheDocument();
      expect(within(within(article).getByRole("group", { name: "Deuda total" })).getByText("$900.000 COP")).toBeInTheDocument();
    });
  });

  describe("closed statement items (S9)", () => {
    it("lists purchases and installments separately with totals and paid marks", async () => {
      render(<CreditCardsPage />);
      const article = await statementArticle();

      const purchases = within(article).getByRole("list", { name: "Compras a una cuota del extracto" });
      expect(within(purchases).getAllByRole("listitem")).toHaveLength(2);
      expect(within(purchases).getAllByRole("listitem")[0]).toHaveTextContent("Mercado$120.000 COPPendiente");
      expect(within(purchases).getAllByRole("listitem")[1]).toHaveTextContent("Cine$80.000 COPPagada");
      expect(within(article).getByText("Total de compras: $200.000 COP")).toBeInTheDocument();

      const installments = within(article).getByRole("list", { name: "Cuotas del extracto" });
      expect(within(installments).getAllByRole("listitem")[0]).toHaveTextContent("Celular · cuota 3 de 12$100.000 COPPendiente");
      expect(within(installments).getAllByRole("listitem")[1]).toHaveTextContent("Televisor · cuota 1 de 3$200.000 COPPagada · Bolsillo");
      expect(within(article).getByText("Total de cuotas: $300.000 COP")).toBeInTheDocument();
    });

    it("replaces the amount form with checkboxes for unpaid items only and totals the selection", async () => {
      const user = userEvent.setup();
      render(<CreditCardsPage />);
      const form = await openPaymentForm(user);

      expect(screen.queryByLabelText("Monto del pago")).not.toBeInTheDocument();
      expect(within(form).getAllByRole("checkbox")).toHaveLength(2);
      expect(within(form).getByRole("checkbox", { name: "Mercado · $120.000 COP" })).not.toBeChecked();
      expect(within(form).getByRole("checkbox", { name: "Celular · cuota 3 de 12 · $100.000 COP" })).not.toBeChecked();
      expect(within(within(form).getByRole("group", { name: "Total seleccionado" })).getByText("$0 COP")).toBeInTheDocument();

      await user.click(within(form).getByRole("checkbox", { name: "Mercado · $120.000 COP" }));
      await user.click(within(form).getByRole("checkbox", { name: "Celular · cuota 3 de 12 · $100.000 COP" }));
      expect(within(within(form).getByRole("group", { name: "Total seleccionado" })).getByText("$220.000 COP")).toBeInTheDocument();
    });

    it("pays selected purchases without asking for a source", async () => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-20T15:00:00Z") });
      const user = userEvent.setup({ advanceTimers: () => undefined });
      render(<CreditCardsPage />);
      const form = await openPaymentForm(user);

      expect(within(form).getByLabelText("Fecha del pago")).toHaveValue("2026-12-20");
      await user.click(within(form).getByRole("checkbox", { name: "Mercado · $120.000 COP" }));
      expect(within(form).queryByRole("group", { name: /Fuente de/ })).not.toBeInTheDocument();
      await user.click(within(form).getByRole("button", { name: "Pagar selección" }));

      expect(apiMock.registerCreditCardItemPayment).toHaveBeenCalledWith("st-1", { paidAt: "2026-12-20", purchaseMovementIds: ["mv-1"], installments: [] }, { idempotencyKey: expect.any(String) });
      expect(await screen.findByText("Pago registrado. Las compras a una cuota no cambian tu disponible del mes (ya se descontaron al comprar); cada cuota descontó de la fuente que elegiste.")).toBeInTheDocument();
      expect(apiMock.getCurrentCreditCardStatements).toHaveBeenCalledTimes(2);
    });

    it("asks the source of each checked installment: current month + subcategory", async () => {
      const user = userEvent.setup();
      render(<CreditCardsPage />);
      const form = await openPaymentForm(user);

      await user.click(within(form).getByRole("checkbox", { name: "Celular · cuota 3 de 12 · $100.000 COP" }));
      const source = within(form).getByRole("group", { name: "Fuente de Celular · cuota 3 de 12" });
      await user.selectOptions(within(source).getByLabelText("Fuente"), "CURRENT_MONTH");
      await user.selectOptions(await within(source).findByLabelText("Subcategoría del mes"), "sub-1");
      fireEvent.change(within(form).getByLabelText("Fecha del pago"), { target: { value: "2026-12-18" } });
      await user.click(within(form).getByRole("button", { name: "Pagar selección" }));

      expect(apiMock.registerCreditCardItemPayment).toHaveBeenCalledWith(
        "st-1",
        { paidAt: "2026-12-18", purchaseMovementIds: [], installments: [{ installmentId: "in-1", source: { type: "CURRENT_MONTH", subcategoryId: "sub-1" } }] },
        { idempotencyKey: expect.any(String) },
      );
    });

    it("supports pocket and external sources and offers the pockets and subcategory with their balances", async () => {
      const user = userEvent.setup();
      apiMock.getCurrentCreditCardStatements.mockResolvedValue(
        statements({ ...closedStatement, installments: [...closedStatement.installments!, { id: "in-3", description: "Nevera", number: 2, installmentCount: 6, amount: 50_000, paid: false }] }),
      );
      render(<CreditCardsPage />);
      const form = await openPaymentForm(user);

      await user.click(within(form).getByRole("checkbox", { name: "Celular · cuota 3 de 12 · $100.000 COP" }));
      await user.click(within(form).getByRole("checkbox", { name: "Nevera · cuota 2 de 6 · $50.000 COP" }));
      const phone = within(form).getByRole("group", { name: "Fuente de Celular · cuota 3 de 12" });
      await user.selectOptions(within(phone).getByLabelText("Fuente"), "POCKET");
      expect(await within(phone).findByRole("option", { name: "Vacaciones ($800.000 COP)" })).toBeInTheDocument();
      await user.selectOptions(within(phone).getByLabelText("Bolsillo"), "pocket-1");
      const fridge = within(form).getByRole("group", { name: "Fuente de Nevera · cuota 2 de 6" });
      await user.selectOptions(within(fridge).getByLabelText("Fuente"), "EXTERNAL");
      await user.click(within(form).getByRole("button", { name: "Pagar selección" }));

      expect(apiMock.registerCreditCardItemPayment.mock.calls[0][1].installments).toEqual([
        { installmentId: "in-1", source: { type: "POCKET", pocketId: "pocket-1" } },
        { installmentId: "in-3", source: { type: "EXTERNAL" } },
      ]);
    });

    it("validates selection, source and date before calling the API", async () => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-20T15:00:00Z") });
      const user = userEvent.setup({ advanceTimers: () => undefined });
      render(<CreditCardsPage />);
      const form = await openPaymentForm(user);

      await user.click(within(form).getByRole("button", { name: "Pagar selección" }));
      expect(await screen.findByText("Selecciona al menos una compra o una cuota para pagar.")).toBeInTheDocument();

      await user.click(within(form).getByRole("checkbox", { name: "Celular · cuota 3 de 12 · $100.000 COP" }));
      await user.click(within(form).getByRole("button", { name: "Pagar selección" }));
      expect(await screen.findByText("Elegí la fuente del pago de Celular · cuota 3 de 12.")).toBeInTheDocument();

      await user.selectOptions(within(form).getByLabelText("Fuente"), "CURRENT_MONTH");
      await user.click(within(form).getByRole("button", { name: "Pagar selección" }));
      expect(await screen.findByText("Elegí la subcategoría del mes para Celular · cuota 3 de 12.")).toBeInTheDocument();

      await user.selectOptions(within(form).getByLabelText("Fuente"), "EXTERNAL");
      fireEvent.change(within(form).getByLabelText("Fecha del pago"), { target: { value: "2026-12-21" } });
      await user.click(within(form).getByRole("button", { name: "Pagar selección" }));
      expect(await screen.findByText("La fecha del pago no puede ser futura.")).toBeInTheDocument();
      expect(apiMock.registerCreditCardItemPayment).not.toHaveBeenCalled();
    });

    it("shows the server error, keeps the form and retries with the same Idempotency-Key until the selection changes", async () => {
      const user = userEvent.setup();
      apiMock.registerCreditCardItemPayment.mockRejectedValueOnce(new Error("Fondos insuficientes para este retiro del bolsillo.")).mockRejectedValueOnce(new Error("Otra vez sin conexión."));
      render(<CreditCardsPage />);
      const form = await openPaymentForm(user);

      await user.click(within(form).getByRole("checkbox", { name: "Celular · cuota 3 de 12 · $100.000 COP" }));
      await user.selectOptions(within(form).getByLabelText("Fuente"), "POCKET");
      await user.selectOptions(await within(form).findByLabelText("Bolsillo"), "pocket-1");
      await user.click(within(form).getByRole("button", { name: "Pagar selección" }));
      expect(await screen.findByText("Fondos insuficientes para este retiro del bolsillo.")).toBeInTheDocument();
      await user.click(within(form).getByRole("button", { name: "Pagar selección" }));
      expect(await screen.findByText("Otra vez sin conexión.")).toBeInTheDocument();
      expect(screen.queryByText(/Pago registrado/)).not.toBeInTheDocument();

      await user.click(within(form).getByRole("checkbox", { name: "Mercado · $120.000 COP" }));
      await user.click(within(form).getByRole("button", { name: "Pagar selección" }));
      const [first, retry, changed] = apiMock.registerCreditCardItemPayment.mock.calls;
      expect(retry[2].idempotencyKey).toBe(first[2].idempotencyKey);
      expect(changed[2].idempotencyKey).not.toBe(first[2].idempotencyKey);
    });

    it("keeps v1.0 statements payable: purchases checkboxes when purchases[] comes without installments", async () => {
      const user = userEvent.setup();
      const v1 = { ...closedStatement, installments: [], installmentsAmount: 0, installmentsPaidAmount: 0, amount: 200_000, paidAmount: 80_000, remainingAmount: 120_000 };
      apiMock.getCurrentCreditCardStatements.mockResolvedValue(statements(v1));
      render(<CreditCardsPage />);
      const form = await openPaymentForm(user);

      expect(within(form).getAllByRole("checkbox")).toHaveLength(1);
      expect(screen.queryByRole("list", { name: "Cuotas del extracto" })).not.toBeInTheDocument();
    });

    it("keeps the amount form capped at the purchases remaining when the server sends no purchases[]", async () => {
      const user = userEvent.setup();
      const { purchases: _purchases, ...withoutPurchases } = closedStatement;
      apiMock.getCurrentCreditCardStatements.mockResolvedValue(statements({ ...withoutPurchases, purchasesAmount: 300_000, purchasesPaidAmount: 100_000, installmentsAmount: 200_000, installmentsPaidAmount: 0, amount: 500_000, paidAmount: 100_000, remainingAmount: 400_000 }));
      apiMock.registerCreditCardStatementPayment.mockResolvedValue(closedStatement);
      render(<CreditCardsPage />);
      const article = await statementArticle();

      await user.click(within(article).getByText("Registrar pago"));
      await user.type(within(article).getByLabelText("Monto del pago"), "200001");
      await user.click(within(article).getByRole("button", { name: "Guardar pago" }));
      expect(await within(article).findByText("El pago debe ser mayor que cero y no puede superar el saldo pendiente ($200.000 COP).")).toBeInTheDocument();
      expect(apiMock.registerCreditCardStatementPayment).not.toHaveBeenCalled();
    });

    it("offers no payment form once everything is paid", async () => {
      apiMock.getCurrentCreditCardStatements.mockResolvedValue(statements({ ...closedStatement, status: "PAID", remainingAmount: 0 }));
      render(<CreditCardsPage />);
      const article = await statementArticle();

      expect(within(article).queryByText("Registrar pago")).not.toBeInTheDocument();
    });
  });

  describe("installment purchases section (S1, S5, S6, S12, S13)", () => {
    const section = async () => screen.findByRole("article", { name: "Compras a cuotas de Principal" });

    it("shows progress, remaining amount and next installment with its statement cutoff", async () => {
      render(<CreditCardsPage />);
      const item = within(await section()).getByRole("article", { name: "Compra a cuotas Celular" });

      expect(within(item).getByText("3 de 12 pagadas")).toBeInTheDocument();
      expect(within(item).getByText("Falta pagar: $900.000 COP")).toBeInTheDocument();
      expect(within(item).getByText(`Próxima cuota: cuota 4 de 12 · $100.000 COP · corte ${longDate("2026-12-06")}`)).toBeInTheDocument();
      expect(apiMock.getInstallmentPurchases).toHaveBeenCalledWith("card-1");
    });

    it("explains an empty list and a settled purchase", async () => {
      apiMock.getInstallmentPurchases.mockResolvedValue({ creditCardId: "card-1", purchases: [] });
      render(<CreditCardsPage />);
      expect(await within(await section()).findByText("Todavía no registraste compras a cuotas con esta tarjeta.")).toBeInTheDocument();
      cleanup();

      apiMock.getInstallmentPurchases.mockResolvedValue({ creditCardId: "card-1", purchases: [purchase({ paidCount: 12, remainingCount: 0, remainingAmount: 0, nextInstallment: null })] });
      render(<CreditCardsPage />);
      const item = within(await section()).getByRole("article", { name: "Compra a cuotas Celular" });
      expect(within(item).getByText("12 de 12 pagadas")).toBeInTheDocument();
      expect(within(item).getByText("Compra saldada.")).toBeInTheDocument();
      expect(within(item).queryByText("Saldar compra")).not.toBeInTheDocument();
    });

    it("lists each installment with how it was paid", async () => {
      const user = userEvent.setup();
      apiMock.getInstallmentPurchases.mockResolvedValue({
        creditCardId: "card-1",
        purchases: [purchase({ installments: [...purchase().installments.slice(0, 2), { id: "in-c", number: 3, amount: 100_000, cutoffDate: "2026-11-06", paidBeforeTracking: false, paidAt: "2026-11-10", paymentSource: "CURRENT_MONTH" }, { id: "in-d", number: 4, amount: 100_000, cutoffDate: "2026-12-06", paidBeforeTracking: false, paidAt: null }] })],
      });
      render(<CreditCardsPage />);
      const item = within(await section()).getByRole("article", { name: "Compra a cuotas Celular" });

      await user.click(within(item).getByText("Ver cuotas"));
      const rows = within(within(item).getByRole("list", { name: "Cuotas de Celular" })).getAllByRole("listitem");
      expect(rows[0]).toHaveTextContent("Cuota 1 de 12$100.000 COPPagada antes de usar la app");
      expect(rows[2]).toHaveTextContent(`Cuota 3 de 12$100.000 COPPagada el ${longDate("2026-11-10")} · Mes actual`);
      expect(rows[3]).toHaveTextContent("Cuota 4 de 12$100.000 COPPendiente");
    });

    it("registers a purchase in progress with its already-paid installments", async () => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-20T15:00:00Z") });
      const user = userEvent.setup({ advanceTimers: () => undefined });
      render(<CreditCardsPage />);
      const article = await section();

      await user.click(within(article).getByText("Registrar compra a cuotas"));
      const form = within(article).getByRole("form", { name: "Registrar compra a cuotas de Principal" });
      expect(within(form).getByLabelText("Fecha de compra")).toHaveValue("2026-12-20");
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
      const user = userEvent.setup();
      render(<CreditCardsPage />);
      const article = await section();

      await user.click(within(article).getByText("Registrar compra a cuotas"));
      const form = within(article).getByRole("form", { name: "Registrar compra a cuotas de Principal" });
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
      const user = userEvent.setup();
      apiMock.createInstallmentPurchase.mockRejectedValueOnce(new Error("La tarjeta está inactiva."));
      render(<CreditCardsPage />);
      const article = await section();

      await user.click(within(article).getByText("Registrar compra a cuotas"));
      const form = within(article).getByRole("form", { name: "Registrar compra a cuotas de Principal" });
      await user.type(within(form).getByLabelText("Descripción"), "Lavadora");
      await user.type(within(form).getByLabelText("Total de la compra"), "1200000");
      await user.type(within(form).getByLabelText("Cuotas"), "12");
      await user.click(within(form).getByRole("button", { name: "Registrar compra" }));

      expect(await screen.findByText("La tarjeta está inactiva.")).toBeInTheDocument();
      expect(apiMock.createInstallmentPurchase.mock.calls[0][1].installmentsPaidBefore).toBe(0);
    });

    it("edits a purchase with the full replacement body", async () => {
      const user = userEvent.setup();
      render(<CreditCardsPage />);
      const item = within(await section()).getByRole("article", { name: "Compra a cuotas Celular" });

      await user.click(within(item).getByText("Editar compra"));
      const form = within(item).getByRole("form", { name: "Editar compra Celular" });
      expect(within(form).getByLabelText("Cuotas")).toHaveValue(12);
      await user.clear(within(form).getByLabelText("Descripción"));
      await user.type(within(form).getByLabelText("Descripción"), "Celular nuevo");
      await user.click(within(form).getByRole("button", { name: "Guardar cambios" }));

      expect(apiMock.updateInstallmentPurchase).toHaveBeenCalledWith("ip-1", { description: "Celular nuevo", totalAmount: 1_200_000, installmentCount: 12, purchaseDate: "2026-09-20", installmentsPaidBefore: 3 });
      expect(await screen.findByText("Compra a cuotas actualizada.")).toBeInTheDocument();
    });

    it("deletes a purchase and surfaces the server message when it is locked", async () => {
      const user = userEvent.setup();
      apiMock.deleteInstallmentPurchase.mockRejectedValueOnce(new Error("La compra ya tiene cuotas pagadas en la app; no se puede editar ni borrar."));
      render(<CreditCardsPage />);
      const item = within(await section()).getByRole("article", { name: "Compra a cuotas Celular" });

      await user.click(within(item).getByRole("button", { name: "Borrar compra" }));
      expect(apiMock.deleteInstallmentPurchase).toHaveBeenCalledWith("ip-1");
      expect(await screen.findByText("La compra ya tiene cuotas pagadas en la app; no se puede editar ni borrar.")).toBeInTheDocument();
      expect(apiMock.getInstallmentPurchases).toHaveBeenCalledTimes(1);

      await user.click(within(item).getByRole("button", { name: "Borrar compra" }));
      expect(await screen.findByText("Compra a cuotas borrada.")).toBeInTheDocument();
      expect(apiMock.getInstallmentPurchases).toHaveBeenCalledTimes(2);
    });

    it("hides edit and delete once an installment was paid in the app", async () => {
      apiMock.getInstallmentPurchases.mockResolvedValue({
        creditCardId: "card-1",
        purchases: [purchase({ installments: [{ id: "in-c", number: 3, amount: 100_000, cutoffDate: "2026-11-06", paidBeforeTracking: false, paidAt: "2026-11-10", paymentSource: "EXTERNAL" }] })],
      });
      render(<CreditCardsPage />);
      const item = within(await section()).getByRole("article", { name: "Compra a cuotas Celular" });

      expect(within(item).queryByText("Editar compra")).not.toBeInTheDocument();
      expect(within(item).queryByRole("button", { name: "Borrar compra" })).not.toBeInTheDocument();
      expect(within(item).getByText("Tiene pagos registrados en la app: no se puede editar ni borrar.")).toBeInTheDocument();
    });

    it("pays off a purchase choosing the source for everything that is left", async () => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-20T15:00:00Z") });
      const user = userEvent.setup({ advanceTimers: () => undefined });
      render(<CreditCardsPage />);
      const item = within(await section()).getByRole("article", { name: "Compra a cuotas Celular" });

      await user.click(within(item).getByText("Saldar compra"));
      const form = within(item).getByRole("form", { name: "Saldar compra Celular" });
      expect(within(form).getByText("Se pagará todo lo que falta: $900.000 COP.")).toBeInTheDocument();
      await user.click(within(form).getByRole("button", { name: "Pagar lo que falta" }));
      expect(await screen.findByText("Elegí la fuente del pago de Celular.")).toBeInTheDocument();
      expect(apiMock.payOffInstallmentPurchase).not.toHaveBeenCalled();

      await user.selectOptions(within(form).getByLabelText("Fuente"), "CURRENT_MONTH");
      await user.selectOptions(await within(form).findByLabelText("Subcategoría del mes"), "sub-1");
      await user.click(within(form).getByRole("button", { name: "Pagar lo que falta" }));

      expect(apiMock.payOffInstallmentPurchase).toHaveBeenCalledWith("ip-1", { paidAt: "2026-12-20", source: { type: "CURRENT_MONTH", subcategoryId: "sub-1" } }, { idempotencyKey: expect.any(String) });
      expect(await screen.findByText("Compra saldada. Las cuotas pendientes quedaron pagadas con la fuente que elegiste.")).toBeInTheDocument();
    });

    it("shows the server error when the pay-off is rejected", async () => {
      const user = userEvent.setup();
      apiMock.payOffInstallmentPurchase.mockRejectedValueOnce(new Error("No hay un mes activo para registrar el pago de la cuota."));
      render(<CreditCardsPage />);
      const item = within(await section()).getByRole("article", { name: "Compra a cuotas Celular" });

      await user.click(within(item).getByText("Saldar compra"));
      const form = within(item).getByRole("form", { name: "Saldar compra Celular" });
      await user.selectOptions(within(form).getByLabelText("Fuente"), "EXTERNAL");
      await user.click(within(form).getByRole("button", { name: "Pagar lo que falta" }));

      expect(await screen.findByText("No hay un mes activo para registrar el pago de la cuota.")).toBeInTheDocument();
      expect(screen.queryByText(/Compra saldada/)).not.toBeInTheDocument();
    });
  });
});
