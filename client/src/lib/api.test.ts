import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "./api";
import { monthlyLedgerApi } from "../features/monthly-cycle/active-month-dashboard/api/monthlyLedgerApi";

describe("Spanish transport fallback", () => {
  beforeEach(() => { vi.stubGlobal("fetch", vi.fn()); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it.each(["", "not JSON", "{}", "null"])("uses a Spanish status message for body %s", async (body) => {
    for (const read of [() => api.getPockets(), () => monthlyLedgerApi.get("month-1")]) {
      vi.mocked(fetch).mockResolvedValueOnce(new Response(body, { status: 503 }));
      await expect(read()).rejects.toThrow(/^La solicitud falló con el estado 503\.$/);
    }
  });

  it("preserves a server-provided message in both transports", async () => {
    for (const read of [() => api.getPockets(), () => monthlyLedgerApi.get("month-1")]) {
      vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ message: "Servicio no disponible." }), { status: 503 }));
      await expect(read()).rejects.toThrow(/^Servicio no disponible\.$/);
    }
  });
});

describe("guided closure API", () => {
  beforeEach(() => { vi.stubGlobal("fetch", vi.fn()); });
  afterEach(() => { vi.unstubAllGlobals(); });
  it("reads persisted and latest closed months through their exact envelopes", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ id: "closed" }))).mockResolvedValueOnce(new Response(JSON.stringify({ month: null })));
    await expect(api.getMonth("closed")).resolves.toEqual({ id: "closed" });
    await expect(api.getLatestClosedMonth()).resolves.toBeNull();
    expect(fetch).toHaveBeenNthCalledWith(1, "/api/months/closed");
    expect(fetch).toHaveBeenNthCalledWith(2, "/api/months/latest-closed");
  });
  it("adds explicit disposition without changing bodyless close", async () => {
    vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify({ id: "closed" })));
    await api.closeMonth("m1");
    await api.closeMonth("m1", { carryAmount: 100000.01, excludedAmount: 199999.99 });
    expect(fetch).toHaveBeenNthCalledWith(1, "/api/months/m1/close", { method: "POST" });
    expect(fetch).toHaveBeenNthCalledWith(2, "/api/months/m1/close", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ carryAmount: 100000.01, excludedAmount: 199999.99 }) });
  });
});

describe("month edit template propagation", () => {
  beforeEach(() => { vi.stubGlobal("fetch", vi.fn()); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it.each([undefined, false, true])("serializes the optional flag %s without accepting template identities", async (updateTemplate) => {
    vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify({ id: "month-1" }), { status: 200 }));
    const category = { monthId: "month-1", categoryId: "cat-1", name: "Food", updateTemplate, templateCategoryId: "injected" };
    const subcategory = { monthId: "month-1", subcategoryId: "sub-1", name: "Market", plannedAmount: 125, defaultPocketId: null, updateTemplate, templateSubcategoryId: "injected" };
    await expect(api.updateMonthCategory(category)).resolves.toEqual({ id: "month-1" });
    await expect(api.updateMonthSubcategory(subcategory)).resolves.toEqual({ id: "month-1" });
    expect(fetch).toHaveBeenNthCalledWith(1, "/api/months/month-1/categories/cat-1", {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Food", updateTemplate }),
    });
    expect(fetch).toHaveBeenNthCalledWith(2, "/api/months/month-1/subcategories/sub-1", {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Market", plannedAmount: 125, defaultPocketId: null, updateTemplate }),
    });
  });
});

const pocketPayload = {
  id: "pocket-emergency",
  name: "Emergencias",
  goalAmount: 1000,
  active: true,
  balance: 250,
  recentMovements: [
    {
      id: "move-1",
      type: "POCKET_DEPOSIT_FROM_SUBCATEGORY",
      amount: 250,
      description: "Ahorro inicial",
      occurredAt: "2026-05-10",
      direction: "in",
    },
  ],
};

describe("pockets api", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lists active pockets using the backend active filter", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ pockets: [pocketPayload] }), { status: 200 }));

    await expect(api.getPockets("active")).resolves.toEqual([pocketPayload]);

    expect(fetch).toHaveBeenCalledWith("/api/pockets?active=true");
  });

  it("creates, updates, deactivates, and reads pocket details with explicit contracts", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify(pocketPayload), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...pocketPayload, name: "Reserva" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...pocketPayload, active: false }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(pocketPayload), { status: 200 }));

    await expect(api.createPocket({ name: "Emergencias", goalAmount: 1000 })).resolves.toEqual(pocketPayload);
    await expect(api.updatePocket("pocket-emergency", { name: "Reserva", goalAmount: null })).resolves.toMatchObject({ name: "Reserva" });
    await expect(api.deactivatePocket("pocket-emergency")).resolves.toMatchObject({ active: false });
    await expect(api.getPocket("pocket-emergency")).resolves.toEqual(pocketPayload);

    expect(fetch).toHaveBeenNthCalledWith(1, "/api/pockets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Emergencias", goalAmount: 1000 }),
    });
    expect(fetch).toHaveBeenNthCalledWith(2, "/api/pockets/pocket-emergency", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Reserva", goalAmount: null }),
    });
    expect(fetch).toHaveBeenNthCalledWith(3, "/api/pockets/pocket-emergency", { method: "DELETE" });
    expect(fetch).toHaveBeenNthCalledWith(4, "/api/pockets/pocket-emergency");
  });

  it("serializes strict active-month pocket deposits without contradictory source fields", async () => {
    const monthPayload = { month: { id: "month-1" } };
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify(monthPayload), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(monthPayload), { status: 201 }));

    await api.depositToPocket({
      sourceKind: "SUBCATEGORY",
      monthId: "month-1",
      sourceSubcategoryId: "sub-bonus",
      targetPocketId: "pocket-emergency",
      amount: 125,
      occurredAt: "2026-05-12",
    });
    await api.depositToPocket({
      sourceKind: "MONTH_AVAILABLE",
      monthId: "month-1",
      targetPocketId: "pocket-emergency",
      amount: 75,
      occurredAt: "2026-05-13",
    });

    expect(fetch).toHaveBeenNthCalledWith(1, "/api/pockets/deposits", {
      method: "POST",
      headers: expect.objectContaining({ "Content-Type": "application/json", "Idempotency-Key": expect.any(String) }),
      body: JSON.stringify({ sourceKind: "SUBCATEGORY", monthId: "month-1", sourceSubcategoryId: "sub-bonus", targetPocketId: "pocket-emergency", amount: 125, occurredAt: "2026-05-12" }),
    });
    expect(fetch).toHaveBeenNthCalledWith(2, "/api/pockets/deposits", {
      method: "POST",
      headers: expect.objectContaining({ "Content-Type": "application/json", "Idempotency-Key": expect.any(String) }),
      body: JSON.stringify({ sourceKind: "MONTH_AVAILABLE", monthId: "month-1", targetPocketId: "pocket-emergency", amount: 75, occurredAt: "2026-05-13" }),
    });
    const firstHeaders = vi.mocked(fetch).mock.calls[0]?.[1]?.headers as Record<string, string>;
    const secondHeaders = vi.mocked(fetch).mock.calls[1]?.[1]?.headers as Record<string, string>;
    expect(firstHeaders["Idempotency-Key"]).not.toEqual(secondHeaders["Idempotency-Key"]);
  });

  it("serializes a Pockets-only withdrawal with its required source, amount, and date", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ month: null }), { status: 201 }));

    await expect(api.withdrawFromPocket({
      sourcePocketId: "pocket-emergency",
      amount: 75,
      occurredAt: "2026-05-14",
      description: "Groceries",
    })).resolves.toBeNull();

    expect(fetch).toHaveBeenCalledWith("/api/pockets/withdrawals", {
      method: "POST",
      headers: expect.objectContaining({ "Content-Type": "application/json", "Idempotency-Key": expect.any(String) }),
      body: JSON.stringify({ sourcePocketId: "pocket-emergency", amount: 75, occurredAt: "2026-05-14", description: "Groceries" }),
    });
  });

  it("serializes a Pockets-only external deposit without month or subcategory fields", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ month: null }), { status: 201 }));

    await expect(
      api.depositExternalToPocket({
        sourceKind: "EXTERNAL",
        targetPocketId: "pocket-emergency",
        amount: 125,
        occurredAt: "2026-05-14",
        externalSourceLabel: "Employer",
      }),
    ).resolves.toBeNull();

    expect(fetch).toHaveBeenCalledWith("/api/pockets/deposits", {
      method: "POST",
      headers: expect.objectContaining({ "Content-Type": "application/json", "Idempotency-Key": expect.any(String) }),
      body: JSON.stringify({
        sourceKind: "EXTERNAL",
        targetPocketId: "pocket-emergency",
        amount: 125,
        occurredAt: "2026-05-14",
        externalSourceLabel: "Employer",
      }),
    });
  });
});

describe("credit cards api", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lists credit cards with the backend active filter and unwraps cards", async () => {
    const cards = [
      {
        id: "card-1",
        ownerId: "owner-1",
        issuer: "Visa",
        name: "Main",
        limit: 2500,
        closingDay: 20,
        dueDay: 28,
        active: true,
      },
    ];
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ cards }), { status: 200 }));

    await expect(api.getCreditCards("all")).resolves.toEqual(cards);

    expect(fetch).toHaveBeenCalledWith("/api/credit-cards?active=all");
  });

  it("serializes credit-card management mutations with explicit endpoint contracts", async () => {
    const card = {
      id: "card-1",
      ownerId: "owner-1",
      issuer: "Visa",
      name: "Main",
      limit: 2500,
      closingDay: 20,
      dueDay: 28,
      active: true,
    };
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify(card), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...card, name: "Primary" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...card, active: false }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...card, active: true }), { status: 200 }));

    await expect(api.createCreditCard({ issuer: "Visa", name: "Main", limit: 2500, closingDay: 20, dueDay: 28 })).resolves.toEqual(card);
    await expect(api.updateCreditCard("card-1", { name: "Primary", limit: null })).resolves.toMatchObject({ name: "Primary" });
    await expect(api.inactivateCreditCard("card-1")).resolves.toMatchObject({ active: false });
    await expect(api.activateCreditCard("card-1")).resolves.toMatchObject({ active: true });

    expect(fetch).toHaveBeenNthCalledWith(1, "/api/credit-cards", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ issuer: "Visa", name: "Main", limit: 2500, closingDay: 20, dueDay: 28 }),
    });
    expect(fetch).toHaveBeenNthCalledWith(2, "/api/credit-cards/card-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Primary", limit: null }),
    });
    expect(fetch).toHaveBeenNthCalledWith(3, "/api/credit-cards/card-1/inactivate", { method: "PATCH" });
    expect(fetch).toHaveBeenNthCalledWith(4, "/api/credit-cards/card-1/activate", { method: "PATCH" });
  });

  it("preserves backend-owned statement buckets without client classification", async () => {
    const statementPayload = {
      estimation: "APP_ESTIMATED",
      cards: [
        {
          creditCardId: "card-1",
          issuer: "Visa",
          name: "Main",
          limit: 2500,
          closedStatement: {
            periodStart: "2026-06-21",
            periodEnd: "2026-07-20",
            cutoffDate: "2026-07-20",
            dueDate: "2026-07-28",
            amount: 410.5,
          },
          inProgressCycle: {
            periodStart: "2026-07-21",
            periodEnd: "2026-08-20",
            cutoffDate: "2026-08-20",
            amount: 89.5,
          },
        },
      ],
    };
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify(statementPayload), { status: 200 }));

    await expect(api.getCurrentCreditCardStatements()).resolves.toEqual(statementPayload);

    expect(fetch).toHaveBeenCalledWith("/api/credit-cards/statements/current");
  });

  it("propagates backend error messages from credit-card endpoints", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ message: "Credit cards unavailable." }), { status: 503 }));

    await expect(api.getCreditCards()).rejects.toThrow("Credit cards unavailable.");
  });
});

describe("monthly cash and expense api", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("records expenses with payment method, occurred date, and selected credit card", async () => {
    const monthPayload = { id: "month-1", cashBalance: 40 };
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify(monthPayload), { status: 200 }));

    await expect(
      api.recordExpense({
        monthId: "month-1",
        sourceSubcategoryId: "sub-food",
        amount: 25,
        description: "Lunch",
        occurredAt: "2026-05-12",
        paymentMethod: "CASH",
        creditCardId: "card-1",
      }),
    ).resolves.toEqual(monthPayload);

    expect(fetch).toHaveBeenCalledWith("/api/months/month-1/expenses", {
      method: "POST",
      headers: expect.objectContaining({ "Content-Type": "application/json", "Idempotency-Key": expect.any(String) }),
      body: JSON.stringify({
        sourceSubcategoryId: "sub-food",
        amount: 25,
        description: "Lunch",
        occurredAt: "2026-05-12",
        paymentMethod: "CASH",
        creditCardId: "card-1",
      }),
    });
  });

  it("records cash/no-card expenses with an explicit null credit card", async () => {
    const monthPayload = { id: "month-1", cashBalance: 40 };
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify(monthPayload), { status: 200 }));

    await expect(
      api.recordExpense({
        monthId: "month-1",
        sourceSubcategoryId: "sub-food",
        amount: 25,
        description: "Cash lunch",
        occurredAt: "2026-05-12",
        paymentMethod: "CASH",
        creditCardId: null,
      }),
    ).resolves.toEqual(monthPayload);

    expect(fetch).toHaveBeenCalledWith("/api/months/month-1/expenses", {
      method: "POST",
      headers: expect.objectContaining({ "Content-Type": "application/json", "Idempotency-Key": expect.any(String) }),
      body: JSON.stringify({
        sourceSubcategoryId: "sub-food",
        amount: 25,
        description: "Cash lunch",
        occurredAt: "2026-05-12",
        paymentMethod: "CASH",
        creditCardId: null,
      }),
    });
  });

  it("lists expense history using optional filters", async () => {
    const historyPayload = {
      expenses: [
        {
          id: "expense-1",
          occurredAt: "2026-05-12",
          paymentMethod: "NON_CASH",
          amount: 75,
          description: "Groceries",
          creditCardId: "card-1",
          category: { id: "cat-food", name: "Food" },
          subcategory: { id: "sub-grocery", name: "Groceries" },
        },
      ],
    };
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify(historyPayload), { status: 200 }));

    await expect(
      api.getExpenseHistory("month-1", {
        from: "2026-05-01",
        to: "2026-05-31",
        paymentMethod: "NON_CASH",
        subcategoryId: "sub-grocery",
        creditCardId: "card-1",
      }),
    ).resolves.toEqual(historyPayload.expenses);

    expect(fetch).toHaveBeenCalledWith("/api/months/month-1/expenses?from=2026-05-01&to=2026-05-31&paymentMethod=NON_CASH&subcategoryId=sub-grocery&creditCardId=card-1");
  });

  it("serializes an explicit uncategorized history filter", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ expenses: [] }), { status: 200 }));

    await expect(api.getExpenseHistory("month-1", { classification: "UNCATEGORIZED" })).resolves.toEqual([]);

    expect(fetch).toHaveBeenCalledWith("/api/months/month-1/expenses?classification=UNCATEGORIZED");
  });

  it("updates and deletes active-month expenses through correction endpoints", async () => {
    const monthPayload = { id: "month-1", availableMoney: 425, cashBalance: 95 };
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify(monthPayload), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...monthPayload, availableMoney: 450 }), { status: 200 }));

    await expect(
      api.updateExpense({
        monthId: "month-1",
        expenseId: "expense-1",
        sourceSubcategoryId: "sub-food",
        amount: 30,
        description: "Dinner",
        occurredAt: "2026-05-14",
        paymentMethod: "NON_CASH",
        creditCardId: null,
      }),
    ).resolves.toEqual(monthPayload);
    await expect(api.deleteExpense("month-1", "expense-1")).resolves.toMatchObject({ availableMoney: 450 });

    expect(fetch).toHaveBeenNthCalledWith(1, "/api/months/month-1/expenses/expense-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceSubcategoryId: "sub-food",
        amount: 30,
        description: "Dinner",
        occurredAt: "2026-05-14",
        paymentMethod: "NON_CASH",
        creditCardId: null,
      }),
    });
    expect(fetch).toHaveBeenNthCalledWith(2, "/api/months/month-1/expenses/expense-1", { method: "DELETE" });
  });

  it("updates and deletes active-month snapshot categories and subcategories", async () => {
    const monthPayload = { id: "month-1", categories: [{ id: "cat-food", name: "Food" }] };
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify(monthPayload), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...monthPayload, categories: [] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(monthPayload), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(monthPayload), { status: 200 }));

    await expect(api.updateMonthCategory({ monthId: "month-1", categoryId: "cat-food", name: "Food updated" })).resolves.toEqual(monthPayload);
    await expect(api.deleteMonthCategory("month-1", "cat-food")).resolves.toMatchObject({ categories: [] });
    await expect(
      api.updateMonthSubcategory({
        monthId: "month-1",
        subcategoryId: "sub-groceries",
        name: "Groceries updated",
        plannedAmount: 225,
        defaultPocketId: null,
      }),
    ).resolves.toEqual(monthPayload);
    await expect(api.deleteMonthSubcategory("month-1", "sub-groceries")).resolves.toEqual(monthPayload);

    expect(fetch).toHaveBeenNthCalledWith(1, "/api/months/month-1/categories/cat-food", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Food updated" }),
    });
    expect(fetch).toHaveBeenNthCalledWith(2, "/api/months/month-1/categories/cat-food", { method: "DELETE" });
    expect(fetch).toHaveBeenNthCalledWith(3, "/api/months/month-1/subcategories/sub-groceries", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Groceries updated", plannedAmount: 225, defaultPocketId: null }),
    });
    expect(fetch).toHaveBeenNthCalledWith(4, "/api/months/month-1/subcategories/sub-groceries", { method: "DELETE" });
  });

  it("creates active-month categories with explicit template promotion intent", async () => {
    const monthPayload = { id: "month-1", categories: [{ id: "cat-gifts", name: "Gifts" }] };
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify(monthPayload), { status: 201 }));

    await expect(api.createMonthCategory({ monthId: "month-1", name: "Gifts", addToTemplate: false })).resolves.toEqual(monthPayload);

    expect(fetch).toHaveBeenCalledWith("/api/months/month-1/categories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Gifts", addToTemplate: false }),
    });
  });

  it("creates active-month subcategories under the selected parent with zero planned amount and optional pocket", async () => {
    const monthPayload = { id: "month-1", categories: [{ id: "cat-food", subcategories: [{ id: "sub-snacks", name: "Snacks" }] }] };
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify(monthPayload), { status: 201 }));

    await expect(
      api.createMonthSubcategory({
        monthId: "month-1",
        categoryId: "cat-food",
        name: "Snacks",
        plannedAmount: 0,
        defaultPocketId: "pocket-emergency",
        addToTemplate: true,
      }),
    ).resolves.toEqual(monthPayload);

    expect(fetch).toHaveBeenCalledWith("/api/months/month-1/categories/cat-food/subcategories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Snacks", plannedAmount: 0, defaultPocketId: "pocket-emergency", addToTemplate: true }),
    });
  });

  it("surfaces 409 deletion guard messages from month correction endpoints", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ message: "Cannot delete subcategory because associated movements exist." }), { status: 409 }));

    await expect(api.deleteMonthSubcategory("month-1", "sub-groceries")).rejects.toThrow("Cannot delete subcategory because associated movements exist.");
  });

  it("withdraws cash and reads the cash summary contract", async () => {
    const monthPayload = { month: { id: "month-1", cashBalance: 125 } };
    const cashPayload = {
      monthId: "month-1",
      cashBalance: 125,
      events: [
        {
          id: "cash-1",
          type: "CASH_WITHDRAWAL",
          amount: 125,
          occurredAt: "2026-05-10",
          description: "ATM",
        },
      ],
    };
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify(monthPayload), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(cashPayload), { status: 200 }));

    await expect(api.withdrawCash({ monthId: "month-1", amount: 125, occurredAt: "2026-05-10", description: "ATM" })).resolves.toEqual(monthPayload.month);
    await expect(api.getCashSummary("month-1")).resolves.toEqual(cashPayload);

    expect(fetch).toHaveBeenNthCalledWith(1, "/api/months/month-1/cash-withdrawals", {
      method: "POST",
      headers: expect.objectContaining({ "Content-Type": "application/json", "Idempotency-Key": expect.any(String) }),
      body: JSON.stringify({ amount: 125, occurredAt: "2026-05-10", description: "ATM" }),
    });
    expect(fetch).toHaveBeenNthCalledWith(2, "/api/months/month-1/cash");
  });

  it("reads the basic monthly report from the month report endpoint", async () => {
    const reportPayload = {
      summary: {
        monthId: "month-1",
        year: 2026,
        month: 5,
        status: "ACTIVE",
        monthlyIncomeTotal: 3200,
        availableMoney: 850,
        cashBalance: 120,
        totalPlanned: 2100,
        totalSpentCash: 75,
        totalSpentNonCash: 225,
      },
      topSpendingSubcategories: [
        {
          subcategoryId: "sub-groceries",
          subcategoryName: "Groceries",
          categoryId: "cat-living",
          categoryName: "Living",
          amount: 225,
        },
      ],
      surplusSubcategories: [
        {
          subcategoryId: "sub-savings",
          subcategoryName: "Savings",
          categoryId: "cat-future",
          categoryName: "Future",
          amount: 300,
        },
      ],
      deficitSubcategories: [
        {
          subcategoryId: "sub-rent",
          subcategoryName: "Rent",
          categoryId: "cat-home",
          categoryName: "Home",
          amount: -50,
        },
      ],
    };
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify(reportPayload), { status: 200 }));

    await expect(api.getBasicReport("month-1")).resolves.toEqual(reportPayload);

    expect(fetch).toHaveBeenCalledWith("/api/months/month-1/reports/basic");
  });
});

describe("active month api contract", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ["an active month", { month: { id: "month-1", status: "ACTIVE" } }, { id: "month-1", status: "ACTIVE" }],
    ["an unopened month", { month: null }, null],
  ])("reads %s from the established envelope", async (_scenario, payload, expected) => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify(payload), { status: 200 }));

    await expect(api.getActiveMonth()).resolves.toEqual(expected);

    expect(fetch).toHaveBeenCalledWith("/api/months/active");
  });
});


describe("idempotent financial create headers", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });



  it("uses caller-supplied idempotency keys for scoped financial creates", async () => {
    const monthPayload = { id: "month-1" };
    const closurePayload = { monthId: "month-1", status: "ACTIVE", pendingSurpluses: [], pendingDeficits: [], budgetVariances: [], availableMoney: 0, availableMoneyBlocker: null, canClose: true };
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify(monthPayload), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ month: monthPayload }), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(monthPayload), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ month: monthPayload }), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(closurePayload), { status: 201 }));

    await api.recordExpense({ monthId: "month-1", sourceSubcategoryId: "sub-food", amount: 25, occurredAt: "2026-05-12", paymentMethod: "CASH" }, { idempotencyKey: "expense-retry-key" });
    await api.withdrawCash({ monthId: "month-1", amount: 50, occurredAt: "2026-05-12" }, { idempotencyKey: "cash-retry-key" });
    await api.createMonthlyIncome({ monthId: "month-1", sourceName: "Salary", amount: 1000, receivedAt: "2026-05-01" }, { idempotencyKey: "income-retry-key" });
    await api.depositToPocket({ sourceKind: "MONTH_AVAILABLE", monthId: "month-1", targetPocketId: "pocket-1", amount: 25, occurredAt: "2026-05-13" }, { idempotencyKey: "deposit-retry-key" });

    expect(vi.mocked(fetch).mock.calls.map(([, init]) => (init?.headers as Record<string, string>)["Idempotency-Key"])).toEqual([
      "expense-retry-key",
      "cash-retry-key",
      "income-retry-key",
      "deposit-retry-key",
    ]);
  });

  it("lets callers reuse the same supplied key after an ambiguous expense failure", async () => {
    const monthPayload = { id: "month-1" };
    const input = { monthId: "month-1", sourceSubcategoryId: "sub-food", amount: 25, occurredAt: "2026-05-12", paymentMethod: "CASH" as const };
    vi.mocked(fetch)
      .mockRejectedValueOnce(new TypeError("network lost"))
      .mockResolvedValueOnce(new Response(JSON.stringify(monthPayload), { status: 201 }));

    await expect(api.recordExpense(input, { idempotencyKey: "retryable-expense-key" })).rejects.toThrow("network lost");
    await expect(api.recordExpense(input, { idempotencyKey: "retryable-expense-key" })).resolves.toEqual(monthPayload);

    expect(vi.mocked(fetch).mock.calls.map(([, init]) => (init?.headers as Record<string, string>)["Idempotency-Key"])).toEqual([
      "retryable-expense-key",
      "retryable-expense-key",
    ]);
  });

  it("sends Idempotency-Key on monthly income creates", async () => {
    const monthPayload = { id: "month-1" };
    const closurePayload = { monthId: "month-1", status: "ACTIVE", pendingSurpluses: [], pendingDeficits: [], budgetVariances: [], availableMoney: 0, availableMoneyBlocker: null, canClose: true };
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify(monthPayload), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(closurePayload), { status: 201 }));

    await expect(api.createMonthlyIncome({ monthId: "month-1", sourceName: "Salary", amount: 1000, receivedAt: "2026-05-01" })).resolves.toEqual(monthPayload);

    expect(fetch).toHaveBeenNthCalledWith(1, "/api/months/month-1/incomes", expect.objectContaining({
      method: "POST",
      headers: expect.objectContaining({ "Content-Type": "application/json", "Idempotency-Key": expect.any(String) }),
    }));
    expect(api).not.toHaveProperty("applyClosureAction");
  });
});

describe("credit card statement API", () => {
  beforeEach(() => { vi.stubGlobal("fetch", vi.fn()); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("posts statement payments with an Idempotency-Key and reads card history", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "st-1" }), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ creditCardId: "card-1", statements: [] }), { status: 200 }));

    await api.registerCreditCardStatementPayment("st-1", { amount: 40000, paidAt: "2026-07-20", notes: null }, { idempotencyKey: "pay-1" });
    expect(fetch).toHaveBeenNthCalledWith(1, "/api/credit-cards/statements/st-1/payments", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "pay-1" },
      body: JSON.stringify({ amount: 40000, paidAt: "2026-07-20", notes: null }),
    });

    await expect(api.getCreditCardStatements("card-1")).resolves.toEqual({ creditCardId: "card-1", statements: [] });
    expect(fetch).toHaveBeenNthCalledWith(2, "/api/credit-cards/card-1/statements");
  });
});

describe("credit card installment API", () => {
  beforeEach(() => { vi.stubGlobal("fetch", vi.fn()); });
  afterEach(() => { vi.unstubAllGlobals(); });

  const purchaseInput = { description: "Celular", totalAmount: 1200000, installmentCount: 12, purchaseDate: "2026-12-20", installmentsPaidBefore: 3 };

  it("registers, lists, edits and deletes installment purchases", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "ip-1" }), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ creditCardId: "card-1", purchases: [] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "ip-1" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    await expect(api.createInstallmentPurchase("card-1", purchaseInput, { idempotencyKey: "ip-key" })).resolves.toEqual({ id: "ip-1" });
    expect(fetch).toHaveBeenNthCalledWith(1, "/api/credit-cards/card-1/installment-purchases", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "ip-key" },
      body: JSON.stringify(purchaseInput),
    });
    await expect(api.getInstallmentPurchases("card-1")).resolves.toEqual({ creditCardId: "card-1", purchases: [] });
    expect(fetch).toHaveBeenNthCalledWith(2, "/api/credit-cards/card-1/installment-purchases");
    await api.updateInstallmentPurchase("ip-1", purchaseInput);
    expect(fetch).toHaveBeenNthCalledWith(3, "/api/credit-cards/installment-purchases/ip-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(purchaseInput),
    });
    await expect(api.deleteInstallmentPurchase("ip-1")).resolves.toBeUndefined();
    expect(fetch).toHaveBeenNthCalledWith(4, "/api/credit-cards/installment-purchases/ip-1", { method: "DELETE" });
  });

  it("surfaces the server message when a purchase is locked", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ message: "La compra ya tiene cuotas pagadas en la app; no se puede editar ni borrar." }), { status: 409 }));
    await expect(api.deleteInstallmentPurchase("ip-1")).rejects.toThrow("La compra ya tiene cuotas pagadas en la app; no se puede editar ni borrar.");
  });

  it("posts item payments and pay-offs with an Idempotency-Key", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "st-1" }), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "ip-1" }), { status: 200 }));
    const itemPayment = { paidAt: "2026-12-20", purchaseMovementIds: ["m-1"], installments: [{ installmentId: "i-1", source: { type: "EXTERNAL" as const } }] };

    await api.registerCreditCardItemPayment("st-1", itemPayment, { idempotencyKey: "item-key" });
    expect(fetch).toHaveBeenNthCalledWith(1, "/api/credit-cards/statements/st-1/item-payments", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "item-key" },
      body: JSON.stringify(itemPayment),
    });
    await api.payOffInstallmentPurchase("ip-1", { paidAt: "2026-12-20", source: { type: "POCKET", pocketId: "p-1" } }, { idempotencyKey: "off-key" });
    expect(fetch).toHaveBeenNthCalledWith(2, "/api/credit-cards/installment-purchases/ip-1/payoff", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "off-key" },
      body: JSON.stringify({ paidAt: "2026-12-20", source: { type: "POCKET", pocketId: "p-1" } }),
    });
  });

  it("generates a distinct Idempotency-Key per call when none is given", async () => {
    vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify({ id: "x" }), { status: 201 }));
    await api.createInstallmentPurchase("card-1", purchaseInput);
    await api.createInstallmentPurchase("card-1", purchaseInput);
    const keys = vi.mocked(fetch).mock.calls.map(([, init]) => (init?.headers as Record<string, string>)["Idempotency-Key"]);
    expect(keys[0]).toEqual(expect.any(String));
    expect(keys[0]).not.toEqual(keys[1]);
  });
});
