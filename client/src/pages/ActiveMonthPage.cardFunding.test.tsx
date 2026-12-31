import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ActiveMonthPage } from "./ActiveMonthPage";
import type { CreditCardView, ExpenseHistoryItem, Month, SavingsPocket } from "../types";

const apiMock = vi.hoisted(() => ({
  getActiveMonth: vi.fn(),
  getBasicReport: vi.fn(),
  getClosureReview: vi.fn(),
  getPockets: vi.fn(),
  getCreditCards: vi.fn(),
  getTemplate: vi.fn(),
  recordExpense: vi.fn(),
  updateExpense: vi.fn(),
  deleteExpense: vi.fn(),
  getExpenseHistory: vi.fn(),
  createInstallmentPurchase: vi.fn(),
  applyCardPurchaseSplit: vi.fn(),
  payCardPurchaseSplitFromPocket: vi.fn(),
}));
vi.mock("../lib/api", () => ({ api: apiMock }));

const ledgerEntry = (entryKey: string, description: string) => ({
  entryKey,
  occurredAt: "2026-12-10",
  eventType: "NON_CASH_EXPENSE",
  direction: "OUTFLOW",
  source: { kind: "MONTH", id: "month-1" },
  destination: { kind: "EXPENSE", id: entryKey },
  amount: 100000,
  balanceEffects: { availableMoney: 0, cashBalance: 0, subcategoryAvailable: 0, pocketBalance: 0 },
  metadata: { description, paymentMethod: "NON_CASH", isSystemEvent: false },
});

const month: Month = {
  id: "month-1",
  year: 2026,
  month: 12,
  status: "ACTIVE",
  openedAt: "2026-12-01T00:00:00.000Z",
  closedAt: null,
  incomes: [],
  monthlyIncomeTotal: 1_000_000,
  availableMoney: 500_000,
  cashBalance: 0,
  categories: [
    {
      id: "cat-home",
      name: "Hogar",
      sortOrder: 0,
      templateCategoryId: "tpl-cat-home",
      subcategories: [{ id: "sub-food", name: "Mercado", plannedAmount: 400_000, available: 300_000, defaultPocketId: null, templateSubcategoryId: "tpl-food", sortOrder: 0 }],
    },
  ],
};

const cards: CreditCardView[] = [{ id: "card-1", ownerId: "o", issuer: "Visa", name: "Daily", limit: null, closingDay: 15, dueDay: 4, active: true }];
const pockets: SavingsPocket[] = [
  { id: "pocket-small", name: "Emergencias", goalAmount: null, active: true, balance: 25_000 },
  { id: "pocket-big", name: "Ahorro", goalAmount: null, active: true, balance: 90_000 },
];

const base = { occurredAt: "2026-12-10", paymentMethod: "NON_CASH" as const, amount: 100000, creditCardId: "card-1", category: { id: "cat-home", name: "Hogar" }, subcategory: { id: "sub-food", name: "Mercado" } };
const pocketFunded: ExpenseHistoryItem = { ...base, id: "expense-pocket", description: "Celular", split: { id: "s-1", currentMonthAmount: 0, nextMonthAmount: 100000, nextSubcategory: null, status: "POCKET", funding: { type: "POCKET", pocketId: "pocket-big", pocketName: "Ahorro" } } };
const externalFunded: ExpenseHistoryItem = { ...base, id: "expense-external", description: "Audífonos", split: { id: "s-2", currentMonthAmount: 0, nextMonthAmount: 100000, nextSubcategory: null, status: "EXTERNAL", funding: { type: "EXTERNAL" } } };
const plainCard: ExpenseHistoryItem = { ...base, id: "expense-card", description: "Cine", amount: 20000 };

type User = ReturnType<typeof userEvent.setup>;
const expenseForm = async () => {
  const form = (await screen.findByRole("button", { name: /^(Registrar gasto|Guardar corrección)$/ })).closest("form");
  if (!form) throw new Error("Missing expense form.");
  return form;
};
const fillCardExpense = async (user: User, form: HTMLElement, amount: string) => {
  await user.selectOptions(within(form).getByLabelText("Categoría del gasto"), "cat-home");
  await user.selectOptions(within(form).getByLabelText("Subcategoría del gasto"), "sub-food");
  await user.type(within(form).getByLabelText("Monto", { selector: "input" }), amount);
  await user.selectOptions(within(form).getByLabelText("Tarjeta de crédito (opcional)"), "card-1");
};
const waitForPockets = async (form: HTMLElement, user: User) => {
  await user.click(within(form).getByLabelText("Bolsillo"));
  await within(form).findByRole("option", { name: /Ahorro/ });
};

describe("ActiveMonthPage card purchase funding source (S11, S12)", () => {
  afterEach(() => cleanup());

  beforeEach(() => {
    vi.resetAllMocks();
    apiMock.getActiveMonth.mockResolvedValue(month);
    apiMock.getBasicReport.mockResolvedValue({});
    apiMock.getClosureReview.mockResolvedValue({});
    apiMock.getPockets.mockResolvedValue(pockets);
    apiMock.getCreditCards.mockResolvedValue(cards);
    apiMock.getTemplate.mockResolvedValue({ categories: [] });
    apiMock.recordExpense.mockResolvedValue(month);
    apiMock.updateExpense.mockResolvedValue(month);
    apiMock.deleteExpense.mockResolvedValue(month);
    apiMock.getExpenseHistory.mockResolvedValue([pocketFunded, externalFunded, plainCard]);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ monthId: "month-1", status: "ACTIVE", entries: [ledgerEntry("expense-pocket", "Celular"), ledgerEntry("expense-external", "Audífonos"), ledgerEntry("expense-card", "Cine")] }),
    }));
  });

  describe("registering", () => {
    it("asks where the money comes from only for a card purchase in one installment, defaulting to the current month", async () => {
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      const form = await expenseForm();

      expect(within(form).queryByRole("group", { name: "¿De dónde sale la plata?" })).not.toBeInTheDocument();
      await user.selectOptions(within(form).getByLabelText("Tarjeta de crédito (opcional)"), "card-1");
      const group = within(form).getByRole("group", { name: "¿De dónde sale la plata?" });
      expect(within(group).getAllByRole("radio").map((radio) => (radio as HTMLInputElement).labels?.[0]?.textContent)).toEqual(["Mes actual", "Repartir entre meses", "Bolsillo", "Externo"]);
      expect(within(group).getByLabelText("Mes actual")).toBeChecked();

      await user.clear(within(form).getByLabelText("Cuotas"));
      await user.type(within(form).getByLabelText("Cuotas"), "3");
      expect(within(form).queryByRole("group", { name: "¿De dónde sale la plata?" })).not.toBeInTheDocument();
    });

    it("shows the pockets with their balance and warns when the chosen one does not cover the purchase", async () => {
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      const form = await expenseForm();
      await fillCardExpense(user, form, "100000");
      await waitForPockets(form, user);

      const select = within(form).getByLabelText("Bolsillo de origen");
      expect(within(select).getAllByRole("option").map((option) => option.textContent)).toEqual(["Elegí el bolsillo", "Emergencias ($25.000 COP)", "Ahorro ($90.000 COP)"]);
      await user.selectOptions(select, "pocket-big");
      expect(within(form).getByRole("alert")).toHaveTextContent("Fondos insuficientes: Ahorro tiene $90.000 COP y la compra es de $100.000 COP.");

      await user.click(within(form).getByRole("button", { name: "Registrar gasto" }));
      expect(await within(form).findAllByText("Fondos insuficientes: Ahorro tiene $90.000 COP y la compra es de $100.000 COP.")).not.toHaveLength(0);
      expect(apiMock.recordExpense).not.toHaveBeenCalled();
    });

    it("requires choosing the pocket and sends nothing without it", async () => {
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      const form = await expenseForm();
      await fillCardExpense(user, form, "50000");
      await waitForPockets(form, user);
      await user.click(within(form).getByRole("button", { name: "Registrar gasto" }));

      expect(await screen.findByText("Elegí el bolsillo del que sale la plata.")).toBeInTheDocument();
      expect(apiMock.recordExpense).not.toHaveBeenCalled();
    });

    it("sends the pocket as funding source and says it does not subtract from this month", async () => {
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      const form = await expenseForm();
      await fillCardExpense(user, form, "80000");
      await waitForPockets(form, user);
      await user.selectOptions(within(form).getByLabelText("Bolsillo de origen"), "pocket-big");
      expect(within(form).queryByRole("alert")).not.toBeInTheDocument();
      await user.click(within(form).getByRole("button", { name: "Registrar gasto" }));

      await waitFor(() => expect(apiMock.recordExpense).toHaveBeenCalledTimes(1));
      const input = apiMock.recordExpense.mock.calls[0]![0];
      expect(input).toMatchObject({ monthId: "month-1", amount: 80000, paymentMethod: "NON_CASH", creditCardId: "card-1", fundingSource: { type: "POCKET", pocketId: "pocket-big" } });
      expect(input).not.toHaveProperty("split");
      expect(await screen.findByText(/No resta de este mes: sale del bolsillo Ahorro/)).toBeInTheDocument();
      await waitFor(() => expect(apiMock.getPockets.mock.calls.length).toBeGreaterThan(1));
    });

    it("sends external money as funding source and says so", async () => {
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      const form = await expenseForm();
      await fillCardExpense(user, form, "80000");
      await user.click(within(form).getByLabelText("Externo"));
      await user.click(within(form).getByRole("button", { name: "Registrar gasto" }));

      await waitFor(() => expect(apiMock.recordExpense).toHaveBeenCalledTimes(1));
      const input = apiMock.recordExpense.mock.calls[0]![0];
      expect(input.fundingSource).toEqual({ type: "EXTERNAL" });
      expect(input).not.toHaveProperty("split");
      expect(await screen.findByText(/No resta de este mes: plata externa/)).toBeInTheDocument();
    });

    it("keeps the current month as default and the split as it was", async () => {
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      const form = await expenseForm();
      await fillCardExpense(user, form, "80000");
      await user.click(within(form).getByRole("button", { name: "Registrar gasto" }));

      await waitFor(() => expect(apiMock.recordExpense).toHaveBeenCalledTimes(1));
      expect(apiMock.recordExpense.mock.calls[0]![0]).not.toHaveProperty("fundingSource");
      expect(apiMock.recordExpense.mock.calls[0]![0]).not.toHaveProperty("split");
    });

    it("switching back from a funding source to the split or the month drops the funding source", async () => {
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      const form = await expenseForm();
      await fillCardExpense(user, form, "80000");
      await user.click(within(form).getByLabelText("Externo"));
      await user.click(within(form).getByLabelText("Mes actual"));
      await user.click(within(form).getByRole("button", { name: "Registrar gasto" }));

      await waitFor(() => expect(apiMock.recordExpense).toHaveBeenCalledTimes(1));
      expect(apiMock.recordExpense.mock.calls[0]![0]).not.toHaveProperty("fundingSource");
    });
  });

  describe("history and corrections", () => {
    it("labels each funded purchase with where its money came from", async () => {
      render(<ActiveMonthPage />);

      expect(await screen.findByText("Pagada desde Ahorro")).toBeInTheDocument();
      expect(screen.getByText("Pagada con plata externa")).toBeInTheDocument();
    });

    it("shows the source read-only with a hint, locks amount, date and card, and never sends the source on edit", async () => {
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      await user.click(await screen.findByRole("button", { name: "Editar gasto Celular" }));
      const form = await expenseForm();

      expect(within(form).queryByRole("group", { name: "¿De dónde sale la plata?" })).not.toBeInTheDocument();
      expect(within(form).getByText("Pagada desde Ahorro")).toBeInTheDocument();
      expect(within(form).getByText(/Para cambiar el origen del dinero, borrá la compra y registrala de nuevo\./)).toBeInTheDocument();
      expect(within(form).getByLabelText("Monto", { selector: "input" })).toBeDisabled();
      expect(within(form).getByLabelText("Fecha del gasto")).toBeDisabled();
      expect(within(form).getByLabelText("Tarjeta de crédito (opcional)")).toBeDisabled();
      await user.type(within(form).getByLabelText("Descripción (opcional)"), "!");
      await user.click(within(form).getByRole("button", { name: "Guardar corrección" }));

      await waitFor(() => expect(apiMock.updateExpense).toHaveBeenCalledTimes(1));
      const input = apiMock.updateExpense.mock.calls[0]![0];
      expect(input).not.toHaveProperty("split");
      expect(input).not.toHaveProperty("fundingSource");
    });

    it("shows the external source read-only too", async () => {
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      await user.click(await screen.findByRole("button", { name: "Editar gasto Audífonos" }));
      const form = await expenseForm();

      expect(within(form).getByText("Pagada con plata externa")).toBeInTheDocument();
    });

    it("does not offer pocket or external money when editing an ordinary card purchase", async () => {
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      await user.click(await screen.findByRole("button", { name: "Editar gasto Cine" }));
      const form = await expenseForm();

      const group = within(form).getByRole("group", { name: "¿De dónde sale la plata?" });
      expect(within(group).getAllByRole("radio").map((radio) => (radio as HTMLInputElement).labels?.[0]?.textContent)).toEqual(["Mes actual", "Repartir entre meses"]);
    });

    it("deletes a funded purchase from the ledger", async () => {
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      await user.click(await screen.findByRole("button", { name: "Eliminar gasto Celular" }));

      await waitFor(() => expect(apiMock.deleteExpense).toHaveBeenCalledWith("month-1", "expense-pocket"));
    });
  });
});
