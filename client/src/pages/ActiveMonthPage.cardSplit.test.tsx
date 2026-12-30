import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ActiveMonthPage } from "./ActiveMonthPage";
import { formatBusinessDate } from "../lib/businessDate";
import type { CreditCardView, ExpenseHistoryItem, Month, PendingCardPurchaseSplit, SavingsPocket } from "../types";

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
  balanceEffects: { availableMoney: -60000, cashBalance: 0, subcategoryAvailable: -60000, pocketBalance: 0 },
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
      subcategories: [
        { id: "sub-food", name: "Mercado", plannedAmount: 400_000, available: 300_000, defaultPocketId: null, templateSubcategoryId: "tpl-food", sortOrder: 0 },
        { id: "sub-fun", name: "Ocio", plannedAmount: 100_000, available: 90_000, defaultPocketId: null, templateSubcategoryId: "tpl-fun", sortOrder: 1 },
      ],
    },
  ],
};

const template = {
  categories: [
    {
      id: "tpl-cat-home",
      name: "Hogar",
      sortOrder: 0,
      subcategories: [
        { id: "tpl-food", name: "Mercado", plannedAmount: 400_000, defaultPocketId: null, active: true, sortOrder: 0 },
        { id: "tpl-fun", name: "Ocio", plannedAmount: 100_000, defaultPocketId: null, active: true, sortOrder: 1 },
        { id: "tpl-old", name: "Viejo", plannedAmount: 0, defaultPocketId: null, active: false, sortOrder: 2 },
      ],
    },
  ],
};

const cards: CreditCardView[] = [{ id: "card-1", ownerId: "o", issuer: "Visa", name: "Daily", limit: null, closingDay: 15, dueDay: 4, active: true }];
const pockets: SavingsPocket[] = [
  { id: "pocket-small", name: "Emergencias", goalAmount: null, active: true, balance: 25_000 },
  { id: "pocket-big", name: "Ahorro", goalAmount: null, active: true, balance: 90_000 },
];

const splitExpense = (status: "PENDING" | "APPLIED" | "POCKET" | "EXTERNAL" = "PENDING", nextSubcategory: { id: string; name: string } | null = { id: "tpl-fun", name: "Ocio" }): ExpenseHistoryItem => ({
  id: "expense-split",
  occurredAt: "2026-12-10",
  paymentMethod: "NON_CASH",
  amount: 100000,
  description: "Nevera",
  creditCardId: "card-1",
  category: { id: "cat-home", name: "Hogar" },
  subcategory: { id: "sub-food", name: "Mercado" },
  split: { id: "split-1", currentMonthAmount: 60000, nextMonthAmount: 40000, nextSubcategory, status },
});
const cardExpense: ExpenseHistoryItem = { id: "expense-card", occurredAt: "2026-12-11", paymentMethod: "NON_CASH", amount: 20000, description: "Cine", creditCardId: "card-1", category: { id: "cat-home", name: "Hogar" }, subcategory: { id: "sub-fun", name: "Ocio" } };

const pending = (overrides: Partial<PendingCardPurchaseSplit> = {}): PendingCardPurchaseSplit => ({
  id: "split-1",
  movementId: "mv-1",
  description: "Nevera",
  purchaseAmount: 100000,
  amount: 40000,
  purchaseDate: "2026-12-10",
  creditCardId: "card-1",
  creditCardName: "Visa Daily",
  subcategory: { id: "sub-fun", name: "Ocio" },
  ...overrides,
});
const monthWithPending = (splits: PendingCardPurchaseSplit[] = [pending()]): Month => ({
  ...month,
  year: 2027,
  month: 1,
  availableMoney: 460_000,
  pendingSplits: splits,
  pendingSplitsAmount: splits.reduce((sum, split) => sum + split.amount, 0),
});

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

describe("ActiveMonthPage card purchase split", () => {
  afterEach(() => cleanup());

  beforeEach(() => {
    vi.resetAllMocks();
    apiMock.getActiveMonth.mockResolvedValue(month);
    apiMock.getBasicReport.mockResolvedValue({});
    apiMock.getClosureReview.mockResolvedValue({});
    apiMock.getPockets.mockResolvedValue(pockets);
    apiMock.getCreditCards.mockResolvedValue(cards);
    apiMock.getTemplate.mockResolvedValue(template);
    apiMock.recordExpense.mockResolvedValue(month);
    apiMock.updateExpense.mockResolvedValue(month);
    apiMock.getExpenseHistory.mockResolvedValue([splitExpense(), cardExpense]);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ monthId: "month-1", status: "ACTIVE", entries: [ledgerEntry("expense-split", "Nevera"), ledgerEntry("expense-card", "Cine")] }),
    }));
  });

  describe("registering a split purchase", () => {
    it("offers 'Repartir entre meses' only for a card purchase in one installment", async () => {
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      const form = await expenseForm();

      expect(within(form).queryByLabelText("Repartir entre meses")).not.toBeInTheDocument();
      await user.selectOptions(within(form).getByLabelText("Método de pago"), "CASH");
      expect(within(form).queryByLabelText("Repartir entre meses")).not.toBeInTheDocument();

      await user.selectOptions(within(form).getByLabelText("Método de pago"), "NON_CASH");
      await user.selectOptions(within(form).getByLabelText("Tarjeta de crédito (opcional)"), "card-1");
      expect(within(form).getByLabelText("Repartir entre meses")).not.toBeChecked();

      await user.clear(within(form).getByLabelText("Cuotas"));
      await user.type(within(form).getByLabelText("Cuotas"), "3");
      expect(within(form).queryByLabelText("Repartir entre meses")).not.toBeInTheDocument();
    });

    it("prefills this month with half of the amount rounded to the peso until the user edits it", async () => {
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      const form = await expenseForm();
      await fillCardExpense(user, form, "100000");
      await user.click(within(form).getByLabelText("Repartir entre meses"));

      const thisMonth = within(form).getByLabelText("Este mes");
      const nextMonth = within(form).getByLabelText("Mes siguiente");
      expect(thisMonth).toHaveValue("$ 50.000");
      expect(nextMonth).toHaveValue("$ 50.000");
      expect(nextMonth).toHaveAttribute("readonly");

      const amount = within(form).getByLabelText("Monto", { selector: "input" });
      await user.clear(amount);
      await user.type(amount, "80001");
      expect(thisMonth).toHaveValue("$ 40.001");
      expect(nextMonth).toHaveValue("$ 40.000");

      await user.clear(thisMonth);
      await user.type(thisMonth, "30000");
      expect(nextMonth).toHaveValue("$ 50.001");
      await user.clear(amount);
      await user.type(amount, "90000");
      expect(thisMonth).toHaveValue("$ 30.000");
      expect(nextMonth).toHaveValue("$ 60.000");
    });

    it("loads the Template subcategories for the next month and sends the split with the Template id", async () => {
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      const form = await expenseForm();
      await fillCardExpense(user, form, "100000");
      expect(apiMock.getTemplate).not.toHaveBeenCalled();
      await user.click(within(form).getByLabelText("Repartir entre meses"));

      const select = await within(form).findByLabelText("Subcategoría del mes siguiente");
      await waitFor(() => expect(within(select).getAllByRole("option").map((option) => option.textContent)).toEqual(["Sin categoría", "Hogar / Mercado", "Hogar / Ocio"]));
      await user.selectOptions(select, "tpl-fun");
      await user.clear(within(form).getByLabelText("Este mes"));
      await user.type(within(form).getByLabelText("Este mes"), "70000");
      await user.click(within(form).getByRole("button", { name: "Registrar gasto" }));

      await waitFor(() => expect(apiMock.recordExpense).toHaveBeenCalledTimes(1));
      expect(apiMock.recordExpense).toHaveBeenCalledWith(expect.objectContaining({
        monthId: "month-1",
        amount: 100000,
        paymentMethod: "NON_CASH",
        creditCardId: "card-1",
        split: { nextMonthAmount: 30000, nextSubcategoryId: "tpl-fun" },
      }));
      expect(await screen.findByText(/\$70\.000 COP este mes · \$30\.000 COP en enero/)).toBeInTheDocument();
    });

    it("explains Spanish validation errors and sends nothing", async () => {
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      const form = await expenseForm();
      await fillCardExpense(user, form, "100000");
      await user.click(within(form).getByLabelText("Repartir entre meses"));
      await within(form).findByRole("option", { name: "Hogar / Ocio" });

      await user.selectOptions(within(form).getByLabelText("Subcategoría del mes siguiente"), "tpl-fun");
      await user.clear(within(form).getByLabelText("Este mes"));
      await user.type(within(form).getByLabelText("Este mes"), "100000");
      await user.click(within(form).getByRole("button", { name: "Registrar gasto" }));
      expect(await screen.findByText("La parte del mes siguiente debe ser mayor que cero: lo de este mes debe ser menor que el total de la compra.")).toBeInTheDocument();

      await user.clear(within(form).getByLabelText("Este mes"));
      await user.click(within(form).getByRole("button", { name: "Registrar gasto" }));
      expect(await screen.findByText("La parte de este mes debe ser mayor que cero.")).toBeInTheDocument();
      expect(apiMock.recordExpense).not.toHaveBeenCalled();
    });

    it("registers a split without next-month subcategory by default: no validation error, the request omits nextSubcategoryId (S3, L19)", async () => {
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      const form = await expenseForm();
      await fillCardExpense(user, form, "100000");
      await user.click(within(form).getByLabelText("Repartir entre meses"));
      const select = await within(form).findByLabelText("Subcategoría del mes siguiente");
      await within(form).findByRole("option", { name: "Hogar / Ocio" });
      expect(select).toHaveValue("");
      expect(within(select).getAllByRole("option")[0]).toHaveTextContent("Sin categoría");
      await user.click(within(form).getByRole("button", { name: "Registrar gasto" }));

      await waitFor(() => expect(apiMock.recordExpense).toHaveBeenCalledTimes(1));
      const sent = apiMock.recordExpense.mock.calls[0]![0] as { split: Record<string, unknown> };
      expect(sent.split).toEqual({ nextMonthAmount: 50000 });
      expect("nextSubcategoryId" in sent.split).toBe(false);
      expect(screen.queryByText("Elegí la subcategoría del mes siguiente.")).not.toBeInTheDocument();
    });

    it("tells the user when the Template could not be loaded", async () => {
      apiMock.getTemplate.mockRejectedValue(new Error("boom"));
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      const form = await expenseForm();
      await fillCardExpense(user, form, "100000");
      await user.click(within(form).getByLabelText("Repartir entre meses"));

      expect(await within(form).findByText("No se pudo cargar la plantilla para elegir la subcategoría del mes siguiente.")).toBeInTheDocument();
    });

    it("keeps registering a normal card expense without a split key", async () => {
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      const form = await expenseForm();
      await fillCardExpense(user, form, "100000");
      await user.click(within(form).getByRole("button", { name: "Registrar gasto" }));

      await waitFor(() => expect(apiMock.recordExpense).toHaveBeenCalledTimes(1));
      expect(apiMock.recordExpense.mock.calls[0]![0]).not.toHaveProperty("split");
      expect(await screen.findByText("Gasto registrado y saldos recalculados.")).toBeInTheDocument();
    });
  });

  describe("history of split purchases", () => {
    it("shows the amounts per month, the next subcategory and the status on the row", async () => {
      apiMock.getExpenseHistory.mockResolvedValue([splitExpense("PENDING"), { ...cardExpense, id: "expense-card" }]);
      render(<ActiveMonthPage />);
      const ledger = await screen.findByRole("region", { name: "Movimientos del mes" });

      const row = (await within(ledger).findByText("$60.000 COP este mes · $40.000 COP en enero (Ocio)")).closest("article")!;
      expect(within(row).getByText("Pendiente")).toBeInTheDocument();
      const plain = within(ledger).getByText("Cine").closest("article")!;
      expect(plain).not.toHaveTextContent("este mes");
    });

    it.each([
      ["APPLIED", "Aplicada"],
      ["POCKET", "Desde bolsillo"],
      ["EXTERNAL", "Externo"],
    ] as const)("labels the %s status as %s", async (status, label) => {
      apiMock.getExpenseHistory.mockResolvedValue([splitExpense(status, null), cardExpense]);
      render(<ActiveMonthPage />);
      const ledger = await screen.findByRole("region", { name: "Movimientos del mes" });

      const row = (await within(ledger).findByText("$60.000 COP este mes · $40.000 COP en enero (Sin categoría)")).closest("article")!;
      expect(within(row).getByText(label)).toBeInTheDocument();
    });

    it("labels a next part without subcategory as (Sin categoría)", async () => {
      apiMock.getExpenseHistory.mockResolvedValue([splitExpense("PENDING", null), cardExpense]);
      render(<ActiveMonthPage />);
      const ledger = await screen.findByRole("region", { name: "Movimientos del mes" });

      expect(await within(ledger).findByText("$60.000 COP este mes · $40.000 COP en enero (Sin categoría)")).toBeInTheDocument();
    });
  });

  describe("correcting a split purchase (S7)", () => {
    const startEditing = async (user: User) => {
      render(<ActiveMonthPage />);
      await user.click(await screen.findByRole("button", { name: "Editar gasto Nevera" }));
      return expenseForm();
    };

    it("shows the pending split prefilled", async () => {
      const user = userEvent.setup();
      const form = await startEditing(user);

      expect(within(form).getByLabelText("Repartir entre meses")).toBeChecked();
      expect(within(form).getByLabelText("Este mes")).toHaveValue("$ 60.000");
      expect(within(form).getByLabelText("Mes siguiente")).toHaveValue("$ 40.000");
      await waitFor(() => expect(within(form).getByLabelText("Subcategoría del mes siguiente")).toHaveValue("tpl-fun"));
    });

    it("omits the split when only the description changes (it is kept)", async () => {
      const user = userEvent.setup();
      const form = await startEditing(user);
      await waitFor(() => expect(within(form).getByLabelText("Subcategoría del mes siguiente")).toHaveValue("tpl-fun"));
      await user.type(within(form).getByLabelText("Descripción (opcional)"), " grande");
      await user.click(within(form).getByRole("button", { name: "Guardar corrección" }));

      await waitFor(() => expect(apiMock.updateExpense).toHaveBeenCalledTimes(1));
      const sent = apiMock.updateExpense.mock.calls[0]![0];
      expect(sent).toMatchObject({ expenseId: "expense-split", description: "Nevera grande", amount: 100000 });
      expect(sent).not.toHaveProperty("split");
    });

    it("sends null when the user removes the split", async () => {
      const user = userEvent.setup();
      const form = await startEditing(user);
      await user.click(within(form).getByLabelText("Mes actual"));
      await user.click(within(form).getByRole("button", { name: "Guardar corrección" }));

      await waitFor(() => expect(apiMock.updateExpense).toHaveBeenCalledTimes(1));
      expect(apiMock.updateExpense.mock.calls[0]![0]).toHaveProperty("split", null);
    });

    it("sends the new split when the user changes it", async () => {
      const user = userEvent.setup();
      const form = await startEditing(user);
      await waitFor(() => expect(within(form).getByLabelText("Subcategoría del mes siguiente")).toHaveValue("tpl-fun"));
      await user.clear(within(form).getByLabelText("Este mes"));
      await user.type(within(form).getByLabelText("Este mes"), "70000");
      await user.selectOptions(within(form).getByLabelText("Subcategoría del mes siguiente"), "tpl-food");
      await user.click(within(form).getByRole("button", { name: "Guardar corrección" }));

      await waitFor(() => expect(apiMock.updateExpense).toHaveBeenCalledTimes(1));
      expect(apiMock.updateExpense.mock.calls[0]![0]).toHaveProperty("split", { nextMonthAmount: 30000, nextSubcategoryId: "tpl-food" });
    });

    it("can add a split to an existing card expense", async () => {
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      await user.click(await screen.findByRole("button", { name: "Editar gasto Cine" }));
      const form = await expenseForm();
      expect(within(form).getByLabelText("Repartir entre meses")).not.toBeChecked();
      await user.click(within(form).getByLabelText("Repartir entre meses"));
      await user.selectOptions(await within(form).findByLabelText("Subcategoría del mes siguiente"), "tpl-food");
      await user.click(within(form).getByRole("button", { name: "Guardar corrección" }));

      await waitFor(() => expect(apiMock.updateExpense).toHaveBeenCalledTimes(1));
      expect(apiMock.updateExpense.mock.calls[0]![0]).toHaveProperty("split", { nextMonthAmount: 10000, nextSubcategoryId: "tpl-food" });
    });

    it("hides the split and locks amount, date and card once it is resolved", async () => {
      apiMock.getExpenseHistory.mockResolvedValue([splitExpense("APPLIED"), cardExpense]);
      const user = userEvent.setup();
      const form = await startEditing(user);

      expect(within(form).queryByLabelText("Repartir entre meses")).not.toBeInTheDocument();
      expect(within(form).getByText("La parte del mes siguiente ya se resolvió: el monto, la fecha y la tarjeta quedan bloqueados.")).toBeInTheDocument();
      expect(within(form).getByLabelText("Monto", { selector: "input" })).toBeDisabled();
      expect(within(form).getByLabelText("Fecha del gasto")).toBeDisabled();
      expect(within(form).getByLabelText("Tarjeta de crédito (opcional)")).toBeDisabled();
      await user.type(within(form).getByLabelText("Descripción (opcional)"), "!");
      await user.click(within(form).getByRole("button", { name: "Guardar corrección" }));

      await waitFor(() => expect(apiMock.updateExpense).toHaveBeenCalledTimes(1));
      expect(apiMock.updateExpense.mock.calls[0]![0]).not.toHaveProperty("split");
    });
  });

  describe("pending parts of the previous month (S5, S6)", () => {
    beforeEach(() => {
      apiMock.getActiveMonth.mockResolvedValue(monthWithPending());
    });

    it("shows a prominent banner before the financial summary with the total and one row per part", async () => {
      apiMock.getActiveMonth.mockResolvedValue(monthWithPending([pending(), pending({ id: "split-2", description: "Lavadora", amount: 25000, creditCardName: "Mastercard Travel", purchaseDate: "2026-12-12", subcategory: null })]));
      render(<ActiveMonthPage />);

      const banner = await screen.findByRole("region", { name: "Partes pendientes del mes anterior" });
      expect(within(banner).getByRole("heading", { name: "Tenés $65.000 COP pendientes de compras del mes anterior" })).toBeInTheDocument();
      const first = within(banner).getByRole("group", { name: "Parte pendiente de Nevera" });
      expect(first).toHaveTextContent("Visa Daily");
      expect(first).toHaveTextContent("$40.000 COP");
      expect(first).toHaveTextContent("Ocio");
      expect(first).toHaveTextContent(formatBusinessDate("2026-12-10", { day: "numeric", month: "short", year: "numeric" }));
      expect(within(banner).getByRole("group", { name: "Parte pendiente de Lavadora" })).toHaveTextContent("Sin categoría");
      const summary = screen.getByRole("region", { name: "Resumen financiero" });
      expect(banner.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("shows the available money including the pending amount", async () => {
      render(<ActiveMonthPage />);
      const summary = await screen.findByRole("region", { name: "Resumen financiero" });

      expect(within(summary).getByText("$460.000 COP")).toBeInTheDocument();
      expect(within(summary).getByText("incluye $40.000 COP pendientes")).toBeInTheDocument();
    });

    it("shows neither banner nor note without pending parts", async () => {
      apiMock.getActiveMonth.mockResolvedValue(month);
      render(<ActiveMonthPage />);
      const summary = await screen.findByRole("region", { name: "Resumen financiero" });

      expect(screen.queryByRole("region", { name: "Partes pendientes del mes anterior" })).not.toBeInTheDocument();
      expect(within(summary).queryByText(/incluye/)).not.toBeInTheDocument();
    });

    it("applies a part with the preselected subcategory, then refreshes the month", async () => {
      apiMock.applyCardPurchaseSplit.mockResolvedValue({ ...month, year: 2027, month: 1, availableMoney: 460_000 });
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      const row = await screen.findByRole("group", { name: "Parte pendiente de Nevera" });
      await user.click(within(row).getByRole("button", { name: "Aplicar" }));

      expect(within(row).getByLabelText("Subcategoría de este mes")).toHaveValue("sub-fun");
      await user.click(within(row).getByRole("button", { name: "Confirmar" }));

      await waitFor(() => expect(apiMock.applyCardPurchaseSplit).toHaveBeenCalledTimes(1));
      expect(apiMock.applyCardPurchaseSplit).toHaveBeenCalledWith("month-1", "split-1", { subcategoryId: "sub-fun" }, { idempotencyKey: expect.any(String) });
      expect(await screen.findByText("Parte de Nevera aplicada en Ocio.")).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByRole("region", { name: "Partes pendientes del mes anterior" })).not.toBeInTheDocument());
    });

    it("proposes Sin categoría when none matches, never requires a subcategory, and the user can still pick one (S3, L19)", async () => {
      apiMock.getActiveMonth.mockResolvedValue(monthWithPending([pending({ subcategory: null })]));
      apiMock.applyCardPurchaseSplit.mockResolvedValue(month);
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      const row = await screen.findByRole("group", { name: "Parte pendiente de Nevera" });
      await user.click(within(row).getByRole("button", { name: "Aplicar" }));

      const select = within(row).getByLabelText("Subcategoría de este mes");
      expect(select).toHaveValue("");
      expect(within(select).getAllByRole("option")[0]).toHaveTextContent("Sin categoría");
      await user.click(within(row).getByRole("button", { name: "Confirmar" }));
      await waitFor(() => expect(apiMock.applyCardPurchaseSplit).toHaveBeenCalledWith("month-1", "split-1", { subcategoryId: null }, expect.anything()));
      expect(screen.queryByText("Elegí la subcategoría de este mes donde aplicar la parte.")).not.toBeInTheDocument();
      expect(await screen.findByText("Parte de Nevera aplicada sin categoría.")).toBeInTheDocument();
    });

    it("lets the user switch the mapped subcategory to Sin categoría or to another one", async () => {
      apiMock.applyCardPurchaseSplit.mockResolvedValue(month);
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      const row = await screen.findByRole("group", { name: "Parte pendiente de Nevera" });
      await user.click(within(row).getByRole("button", { name: "Aplicar" }));
      await user.selectOptions(within(row).getByLabelText("Subcategoría de este mes"), "sub-food");
      await user.click(within(row).getByRole("button", { name: "Confirmar" }));
      await waitFor(() => expect(apiMock.applyCardPurchaseSplit).toHaveBeenCalledWith("month-1", "split-1", { subcategoryId: "sub-food" }, expect.anything()));
    });

    it("reuses the Idempotency-Key when retrying the same operation and uses a new one after success", async () => {
      apiMock.applyCardPurchaseSplit.mockRejectedValueOnce(new Error("Sin conexión.")).mockResolvedValueOnce(monthWithPending([pending(), pending({ id: "split-2", description: "Lavadora" })]));
      apiMock.applyCardPurchaseSplit.mockResolvedValue(month);
      const user = userEvent.setup();
      apiMock.getActiveMonth.mockResolvedValue(monthWithPending([pending(), pending({ id: "split-2", description: "Lavadora" })]));
      render(<ActiveMonthPage />);
      const row = await screen.findByRole("group", { name: "Parte pendiente de Nevera" });
      await user.click(within(row).getByRole("button", { name: "Aplicar" }));
      await user.click(within(row).getByRole("button", { name: "Confirmar" }));
      expect(await within(row).findByRole("alert")).toHaveTextContent("Sin conexión.");
      await user.click(within(row).getByRole("button", { name: "Confirmar" }));
      await waitFor(() => expect(apiMock.applyCardPurchaseSplit).toHaveBeenCalledTimes(2));

      const [first, second] = apiMock.applyCardPurchaseSplit.mock.calls;
      expect(first![3].idempotencyKey).toBe(second![3].idempotencyKey);

      const other = await screen.findByRole("group", { name: "Parte pendiente de Lavadora" });
      await user.click(within(other).getByRole("button", { name: "Aplicar" }));
      await user.click(within(other).getByRole("button", { name: "Confirmar" }));
      await waitFor(() => expect(apiMock.applyCardPurchaseSplit).toHaveBeenCalledTimes(3));
      expect(apiMock.applyCardPurchaseSplit.mock.calls[2]![3].idempotencyKey).not.toBe(first![3].idempotencyKey);
    });

    it("pays a part from a pocket and blocks a pocket without enough funds", async () => {
      apiMock.payCardPurchaseSplitFromPocket.mockResolvedValue(month);
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      const row = await screen.findByRole("group", { name: "Parte pendiente de Nevera" });
      await user.click(within(row).getByRole("button", { name: "Desde un bolsillo" }));

      const select = within(row).getByLabelText("Bolsillo");
      expect(within(select).getByRole("option", { name: "Ahorro · saldo $90.000 COP" })).toBeInTheDocument();
      await user.selectOptions(select, "pocket-small");
      expect(within(row).getByText("El bolsillo Emergencias no alcanza: tiene $25.000 COP y la parte necesita $40.000 COP.")).toBeInTheDocument();
      expect(within(row).getByRole("button", { name: "Confirmar" })).toBeDisabled();

      await user.selectOptions(select, "pocket-big");
      await user.click(within(row).getByRole("button", { name: "Confirmar" }));
      await waitFor(() => expect(apiMock.payCardPurchaseSplitFromPocket).toHaveBeenCalledTimes(1));
      expect(apiMock.payCardPurchaseSplitFromPocket).toHaveBeenCalledWith("month-1", "split-1", { pocketId: "pocket-big" }, { idempotencyKey: expect.any(String) });
      expect(await screen.findByText("Parte de Nevera pagada desde el bolsillo Ahorro.")).toBeInTheDocument();
    });

    it("shows the server message when resolving fails and keeps the part pending", async () => {
      apiMock.payCardPurchaseSplitFromPocket.mockRejectedValue(new Error("Fondos insuficientes para este retiro del bolsillo."));
      const user = userEvent.setup();
      render(<ActiveMonthPage />);
      const row = await screen.findByRole("group", { name: "Parte pendiente de Nevera" });
      await user.click(within(row).getByRole("button", { name: "Desde un bolsillo" }));
      await user.selectOptions(within(row).getByLabelText("Bolsillo"), "pocket-big");
      await user.click(within(row).getByRole("button", { name: "Confirmar" }));

      expect(await within(row).findByRole("alert")).toHaveTextContent("Fondos insuficientes para este retiro del bolsillo.");
      expect(screen.getByRole("region", { name: "Partes pendientes del mes anterior" })).toBeInTheDocument();
    });
  });
});
