import type {
  ApplyCardPurchaseSplitInput,
  BusinessDate,
  CloseMonthInput,
  ClosureReview,
  BasicMonthlyReport,
  CashSummary,
  CreateDebtInput,
  CreateCreditCardInput,
  CreditCardListFilter,
  CreditCardStatementHistoryView,
  CreditCardStatementSummaryListView,
  CreditCardStoredStatementView,
  CreditCardView,
  InstallmentPurchaseInput,
  InstallmentPurchaseListView,
  InstallmentPurchaseView,
  PayCardPurchaseSplitFromPocketInput,
  PayOffInstallmentPurchaseInput,
  RegisterCreditCardItemPaymentInput,
  RegisterCreditCardStatementPaymentInput,
  CreateMonthCategoryInput,
  CreateMonthSubcategoryInput,
  CreateMonthlyIncomeInput,
  CreatePocketInput,
  DebtView,
  EditableTemplate,
  ExpenseHistoryFilters,
  ExpenseHistoryItem,
  Month,
  PocketListFilter,
  RegisterDebtPaymentInput,
  RecordExpenseInput,
  SavingsPocket,
  UpdateCreditCardInput,
  UpdateExpenseInput,
  UpdateMonthCategoryInput,
  UpdateMonthlyIncomeInput,
  UpdateMonthSubcategoryInput,
  Template,
  UpdatePocketInput,
  WithdrawCashInput,
  WithdrawFromPocketInput,
} from "../types";

export type IdempotencyOptions = {
  idempotencyKey?: string;
};

const createIdempotencyKey = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;

const jsonHeaders = (idempotency?: boolean | IdempotencyOptions) => ({
  "Content-Type": "application/json",
  ...(idempotency
    ? {
        "Idempotency-Key": typeof idempotency === "object" && idempotency.idempotencyKey ? idempotency.idempotencyKey : createIdempotencyKey(),
      }
    : {}),
});

const readJson = async <T>(response: Response): Promise<T> => {
  if (!response.ok) {
    const fallback = `La solicitud falló con el estado ${response.status}.`;

    try {
      const errorBody = (await response.json()) as { message?: unknown } | null;
      throw new Error(typeof errorBody?.message === "string" ? errorBody.message : fallback);
    } catch (error) {
      if (error instanceof Error && !(error instanceof SyntaxError) && error.message !== "Unexpected end of JSON input") {
        throw error;
      }

      throw new Error(fallback);
    }
  }

  return (await response.json()) as T;
};

type ActiveMonthPocketDepositInput = {
  monthId: string;
  targetPocketId: string;
  amount: number;
  occurredAt: BusinessDate;
} & (
  | { sourceKind: "SUBCATEGORY"; sourceSubcategoryId: string }
  | { sourceKind: "MONTH_AVAILABLE" }
);

type ExternalPocketDepositInput = {
  sourceKind: "EXTERNAL";
  targetPocketId: string;
  amount: number;
  occurredAt: BusinessDate;
  externalSourceLabel?: string;
};

const serializeActiveMonthPocketDeposit = (input: ActiveMonthPocketDepositInput) =>
  input.sourceKind === "SUBCATEGORY"
    ? { sourceKind: input.sourceKind, monthId: input.monthId, sourceSubcategoryId: input.sourceSubcategoryId, targetPocketId: input.targetPocketId, amount: input.amount, occurredAt: input.occurredAt }
    : { sourceKind: input.sourceKind, monthId: input.monthId, targetPocketId: input.targetPocketId, amount: input.amount, occurredAt: input.occurredAt };

export const api = {
  async getDebts(): Promise<DebtView[]> {
    const response = await fetch("/api/debts");
    const payload = await readJson<{ debts: DebtView[] }>(response);

    return payload.debts;
  },
  async createDebt(input: CreateDebtInput): Promise<DebtView> {
    const response = await fetch("/api/debts", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    });

    return readJson<DebtView>(response);
  },
  async registerDebtPayment(id: string, input: RegisterDebtPaymentInput, options: IdempotencyOptions = {}): Promise<DebtView> {
    const response = await fetch(`/api/debts/${id}/payments`, {
      method: "POST",
      headers: jsonHeaders(options),
      body: JSON.stringify(input),
    });

    return readJson<DebtView>(response);
  },
  async getPockets(filter: PocketListFilter = "active"): Promise<SavingsPocket[]> {
    const activeQuery = filter === "all" ? "all" : String(filter === "active");
    const response = await fetch(`/api/pockets?active=${activeQuery}`);
    const payload = await readJson<{ pockets: SavingsPocket[] }>(response);

    return payload.pockets;
  },
  async getCreditCards(filter: CreditCardListFilter = "active"): Promise<CreditCardView[]> {
    const activeQuery = filter === "all" ? "all" : String(filter === "active");
    const response = await fetch(`/api/credit-cards?active=${activeQuery}`);
    const payload = await readJson<{ cards: CreditCardView[] }>(response);

    return payload.cards;
  },
  async getCurrentCreditCardStatements(): Promise<CreditCardStatementSummaryListView> {
    const response = await fetch("/api/credit-cards/statements/current");
    return readJson<CreditCardStatementSummaryListView>(response);
  },
  async getCreditCardStatements(creditCardId: string): Promise<CreditCardStatementHistoryView> {
    const response = await fetch(`/api/credit-cards/${creditCardId}/statements`);
    return readJson<CreditCardStatementHistoryView>(response);
  },
  async registerCreditCardStatementPayment(
    statementId: string,
    input: RegisterCreditCardStatementPaymentInput,
    options: IdempotencyOptions = {},
  ): Promise<CreditCardStoredStatementView> {
    const response = await fetch(`/api/credit-cards/statements/${statementId}/payments`, {
      method: "POST",
      headers: jsonHeaders(options),
      body: JSON.stringify(input),
    });
    return readJson<CreditCardStoredStatementView>(response);
  },
  async registerCreditCardItemPayment(
    statementId: string,
    input: RegisterCreditCardItemPaymentInput,
    options: IdempotencyOptions = {},
  ): Promise<CreditCardStoredStatementView> {
    const response = await fetch(`/api/credit-cards/statements/${statementId}/item-payments`, {
      method: "POST",
      headers: jsonHeaders(options),
      body: JSON.stringify(input),
    });
    return readJson<CreditCardStoredStatementView>(response);
  },
  async getInstallmentPurchases(creditCardId: string): Promise<InstallmentPurchaseListView> {
    const response = await fetch(`/api/credit-cards/${creditCardId}/installment-purchases`);
    return readJson<InstallmentPurchaseListView>(response);
  },
  async createInstallmentPurchase(creditCardId: string, input: InstallmentPurchaseInput, options: IdempotencyOptions = {}): Promise<InstallmentPurchaseView> {
    const response = await fetch(`/api/credit-cards/${creditCardId}/installment-purchases`, {
      method: "POST",
      headers: jsonHeaders(options),
      body: JSON.stringify(input),
    });
    return readJson<InstallmentPurchaseView>(response);
  },
  async updateInstallmentPurchase(purchaseId: string, input: InstallmentPurchaseInput): Promise<InstallmentPurchaseView> {
    const response = await fetch(`/api/credit-cards/installment-purchases/${purchaseId}`, {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify(input),
    });
    return readJson<InstallmentPurchaseView>(response);
  },
  async deleteInstallmentPurchase(purchaseId: string): Promise<void> {
    const response = await fetch(`/api/credit-cards/installment-purchases/${purchaseId}`, { method: "DELETE" });
    if (!response.ok) await readJson<unknown>(response);
  },
  async payOffInstallmentPurchase(purchaseId: string, input: PayOffInstallmentPurchaseInput, options: IdempotencyOptions = {}): Promise<InstallmentPurchaseView> {
    const response = await fetch(`/api/credit-cards/installment-purchases/${purchaseId}/payoff`, {
      method: "POST",
      headers: jsonHeaders(options),
      body: JSON.stringify(input),
    });
    return readJson<InstallmentPurchaseView>(response);
  },
  async createCreditCard(input: CreateCreditCardInput): Promise<CreditCardView> {
    const response = await fetch("/api/credit-cards", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });

    return readJson<CreditCardView>(response);
  },
  async updateCreditCard(id: string, input: UpdateCreditCardInput): Promise<CreditCardView> {
    const response = await fetch(`/api/credit-cards/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });

    return readJson<CreditCardView>(response);
  },
  async activateCreditCard(id: string): Promise<CreditCardView> {
    const response = await fetch(`/api/credit-cards/${id}/activate`, { method: "PATCH" });
    return readJson<CreditCardView>(response);
  },
  async inactivateCreditCard(id: string): Promise<CreditCardView> {
    const response = await fetch(`/api/credit-cards/${id}/inactivate`, { method: "PATCH" });
    return readJson<CreditCardView>(response);
  },
  async getPocket(id: string): Promise<SavingsPocket> {
    const response = await fetch(`/api/pockets/${id}`);
    return readJson<SavingsPocket>(response);
  },
  async createPocket(input: CreatePocketInput): Promise<SavingsPocket> {
    const response = await fetch("/api/pockets", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    });

    return readJson<SavingsPocket>(response);
  },
  async updatePocket(id: string, input: UpdatePocketInput): Promise<SavingsPocket> {
    const response = await fetch(`/api/pockets/${id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    });

    return readJson<SavingsPocket>(response);
  },
  async deactivatePocket(id: string): Promise<SavingsPocket> {
    const response = await fetch(`/api/pockets/${id}`, {
      method: "DELETE",
    });

    return readJson<SavingsPocket>(response);
  },
  async getTemplate(): Promise<Template> {
    const response = await fetch("/api/template");
    return readJson<Template>(response);
  },
  async updateTemplate(template: EditableTemplate): Promise<Template> {
    const response = await fetch("/api/template", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(template),
    });

    return readJson<Template>(response);
  },
  async openMonth(input: { year: number; month: number }): Promise<Month> {
    const response = await fetch("/api/months/open", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    });

    return readJson<Month>(response);
  },
  async getActiveMonth(): Promise<Month | null> {
    const response = await fetch("/api/months/active");
    const payload = await readJson<{ month: Month | null }>(response);
    return payload.month;
  },
  async getMonth(monthId: string): Promise<Month> {
    return readJson<Month>(await fetch(`/api/months/${encodeURIComponent(monthId)}`));
  },
  async getLatestClosedMonth(): Promise<Month | null> {
    const payload = await readJson<{ month: Month | null }>(await fetch("/api/months/latest-closed"));
    return payload.month;
  },
  async recordExpense(input: RecordExpenseInput, options: IdempotencyOptions = {}): Promise<Month> {
    const response = await fetch(`/api/months/${input.monthId}/expenses`, {
      method: "POST",
      headers: jsonHeaders(options),
      body: JSON.stringify({
        sourceSubcategoryId: input.sourceSubcategoryId,
        amount: input.amount,
        description: input.description,
        occurredAt: input.occurredAt,
        paymentMethod: input.paymentMethod,
        creditCardId: input.creditCardId,
        split: input.split,
        fundingSource: input.fundingSource,
      }),
    });

    return readJson<Month>(response);
  },
  async updateExpense(input: UpdateExpenseInput): Promise<Month> {
    const response = await fetch(`/api/months/${input.monthId}/expenses/${input.expenseId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        sourceSubcategoryId: input.sourceSubcategoryId,
        amount: input.amount,
        description: input.description,
        occurredAt: input.occurredAt,
        paymentMethod: input.paymentMethod,
        creditCardId: input.creditCardId,
        // undefined is dropped by JSON.stringify (keep the split); null removes it.
        split: input.split,
      }),
    });

    return readJson<Month>(response);
  },
  async applyCardPurchaseSplit(monthId: string, splitId: string, input: ApplyCardPurchaseSplitInput, options: IdempotencyOptions = {}): Promise<Month> {
    const response = await fetch(`/api/months/${encodeURIComponent(monthId)}/card-purchase-splits/${encodeURIComponent(splitId)}/apply`, {
      method: "POST",
      headers: jsonHeaders(options),
      body: JSON.stringify(input),
    });

    return readJson<Month>(response);
  },
  async payCardPurchaseSplitFromPocket(monthId: string, splitId: string, input: PayCardPurchaseSplitFromPocketInput, options: IdempotencyOptions = {}): Promise<Month> {
    const response = await fetch(`/api/months/${encodeURIComponent(monthId)}/card-purchase-splits/${encodeURIComponent(splitId)}/pocket`, {
      method: "POST",
      headers: jsonHeaders(options),
      body: JSON.stringify(input),
    });

    return readJson<Month>(response);
  },
  async deleteExpense(monthId: string, expenseId: string): Promise<Month> {
    const response = await fetch(`/api/months/${monthId}/expenses/${expenseId}`, {
      method: "DELETE",
    });

    return readJson<Month>(response);
  },
  async getExpenseHistory(monthId: string, filters: ExpenseHistoryFilters = {}): Promise<ExpenseHistoryItem[]> {
    const params = new URLSearchParams();
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
    if (filters.paymentMethod) params.set("paymentMethod", filters.paymentMethod);
    if (filters.subcategoryId) params.set("subcategoryId", filters.subcategoryId);
    if (filters.creditCardId) params.set("creditCardId", filters.creditCardId);
    if (filters.classification) params.set("classification", filters.classification);

    const query = params.toString();
    const response = await fetch(`/api/months/${monthId}/expenses${query ? `?${query}` : ""}`);
    const payload = await readJson<{ expenses: ExpenseHistoryItem[] }>(response);

    return payload.expenses;
  },
  async updateMonthCategory(input: UpdateMonthCategoryInput): Promise<Month> {
    const response = await fetch(`/api/months/${input.monthId}/categories/${input.categoryId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ name: input.name, updateTemplate: input.updateTemplate }),
    });

    return readJson<Month>(response);
  },
  async createMonthCategory(input: CreateMonthCategoryInput): Promise<Month> {
    const response = await fetch(`/api/months/${input.monthId}/categories`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: input.name,
        addToTemplate: input.addToTemplate,
      }),
    });

    return readJson<Month>(response);
  },
  async deleteMonthCategory(monthId: string, categoryId: string): Promise<Month> {
    const response = await fetch(`/api/months/${monthId}/categories/${categoryId}`, {
      method: "DELETE",
    });

    return readJson<Month>(response);
  },
  async updateMonthSubcategory(input: UpdateMonthSubcategoryInput): Promise<Month> {
    const response = await fetch(`/api/months/${input.monthId}/subcategories/${input.subcategoryId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: input.name,
        plannedAmount: input.plannedAmount,
        defaultPocketId: input.defaultPocketId,
        updateTemplate: input.updateTemplate,
      }),
    });

    return readJson<Month>(response);
  },
  async createMonthSubcategory(input: CreateMonthSubcategoryInput): Promise<Month> {
    const response = await fetch(`/api/months/${input.monthId}/categories/${input.categoryId}/subcategories`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: input.name,
        plannedAmount: input.plannedAmount,
        defaultPocketId: input.defaultPocketId,
        addToTemplate: input.addToTemplate,
      }),
    });

    return readJson<Month>(response);
  },
  async deleteMonthSubcategory(monthId: string, subcategoryId: string): Promise<Month> {
    const response = await fetch(`/api/months/${monthId}/subcategories/${subcategoryId}`, {
      method: "DELETE",
    });

    return readJson<Month>(response);
  },
  async withdrawCash(input: WithdrawCashInput, options: IdempotencyOptions = {}): Promise<Month> {
    const response = await fetch(`/api/months/${input.monthId}/cash-withdrawals`, {
      method: "POST",
      headers: jsonHeaders(options),
      body: JSON.stringify({
        amount: input.amount,
        occurredAt: input.occurredAt,
        description: input.description,
      }),
    });
    const payload = await readJson<{ month: Month }>(response);

    return payload.month;
  },
  async getCashSummary(monthId: string): Promise<CashSummary> {
    const response = await fetch(`/api/months/${monthId}/cash`);
    return readJson<CashSummary>(response);
  },
  async getBasicReport(monthId: string): Promise<BasicMonthlyReport> {
    const response = await fetch(`/api/months/${monthId}/reports/basic`);
    return readJson<BasicMonthlyReport>(response);
  },
  async createMonthlyIncome(input: CreateMonthlyIncomeInput, options: IdempotencyOptions = {}): Promise<Month> {
    const response = await fetch(`/api/months/${input.monthId}/incomes`, {
      method: "POST",
      headers: jsonHeaders(options),
      body: JSON.stringify({
        sourceName: input.sourceName,
        amount: input.amount,
        receivedAt: input.receivedAt,
        notes: input.notes,
      }),
    });

    return readJson<Month>(response);
  },
  async updateMonthlyIncome(input: UpdateMonthlyIncomeInput): Promise<Month> {
    const response = await fetch(`/api/months/${input.monthId}/incomes/${input.incomeId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        sourceName: input.sourceName,
        amount: input.amount,
        receivedAt: input.receivedAt,
        notes: input.notes,
      }),
    });

    return readJson<Month>(response);
  },
  async deleteMonthlyIncome(monthId: string, incomeId: string): Promise<Month> {
    const response = await fetch(`/api/months/${monthId}/incomes/${incomeId}`, {
      method: "DELETE",
    });

    return readJson<Month>(response);
  },
  async depositToPocket(input: ActiveMonthPocketDepositInput, options: IdempotencyOptions = {}): Promise<Month> {
    const response = await fetch("/api/pockets/deposits", {
      method: "POST",
      headers: jsonHeaders(options),
      body: JSON.stringify(serializeActiveMonthPocketDeposit(input)),
    });
    const payload = await readJson<{ month: Month }>(response);

    return payload.month;
  },
  async depositExternalToPocket(input: ExternalPocketDepositInput, options: IdempotencyOptions = {}): Promise<null> {
    const response = await fetch("/api/pockets/deposits", {
      method: "POST",
      headers: jsonHeaders(options),
      body: JSON.stringify(input),
    });
    const payload = await readJson<{ month: null }>(response);

    return payload.month;
  },
  async withdrawFromPocket(input: WithdrawFromPocketInput, options: IdempotencyOptions = {}): Promise<null> {
    const response = await fetch("/api/pockets/withdrawals", {
      method: "POST",
      headers: jsonHeaders(options),
      body: JSON.stringify(input),
    });
    const payload = await readJson<{ month: null }>(response);

    return payload.month;
  },
  async getClosureReview(monthId: string): Promise<ClosureReview> {
    const response = await fetch(`/api/months/${monthId}/closure-review`);
    return readJson<ClosureReview>(response);
  },
  async closeMonth(monthId: string, input?: CloseMonthInput): Promise<Month> {
    const response = await fetch(`/api/months/${monthId}/close`, {
      method: "POST",
      ...(input === undefined ? {} : { headers: jsonHeaders(), body: JSON.stringify(input) }),
    });

    return readJson<Month>(response);
  },
};
