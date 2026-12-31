import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "./api";

const expenseInput = { monthId: "month-1", sourceSubcategoryId: "sub-1", amount: 100000, occurredAt: "2026-12-10", paymentMethod: "NON_CASH" as const, creditCardId: "card-1", description: "Nevera" };
const bodyOf = (call: number) => JSON.parse((vi.mocked(fetch).mock.calls[call]![1] as RequestInit).body as string) as Record<string, unknown>;

describe("card purchase split API", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ id: "month-1" }), { status: 201 })));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sends the split when recording an expense and leaves it out otherwise", async () => {
    await api.recordExpense({ ...expenseInput, split: { nextMonthAmount: 50000, nextSubcategoryId: "tpl-sub-1" } }, { idempotencyKey: "k1" });
    await api.recordExpense(expenseInput, { idempotencyKey: "k2" });

    expect(bodyOf(0).split).toEqual({ nextMonthAmount: 50000, nextSubcategoryId: "tpl-sub-1" });
    expect(bodyOf(1)).not.toHaveProperty("split");
  });

  it("omits the split on update to keep it, sends the new one to change it and null to remove it", async () => {
    await api.updateExpense({ ...expenseInput, expenseId: "e-1" });
    await api.updateExpense({ ...expenseInput, expenseId: "e-1", split: { nextMonthAmount: 30000, nextSubcategoryId: "tpl-sub-2" } });
    await api.updateExpense({ ...expenseInput, expenseId: "e-1", split: null });

    expect(bodyOf(0)).not.toHaveProperty("split");
    expect(bodyOf(1).split).toEqual({ nextMonthAmount: 30000, nextSubcategoryId: "tpl-sub-2" });
    expect(bodyOf(2).split).toBeNull();
  });

  it("applies a pending part with the chosen subcategory and an Idempotency-Key", async () => {
    await expect(api.applyCardPurchaseSplit("month-2", "split-1", { subcategoryId: "sub-9" }, { idempotencyKey: "apply-key" })).resolves.toEqual({ id: "month-1" });

    expect(fetch).toHaveBeenCalledWith("/api/months/month-2/card-purchase-splits/split-1/apply", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "apply-key" },
      body: JSON.stringify({ subcategoryId: "sub-9" }),
    });
  });

  it("applies a pending part uncategorized with an explicit null subcategory", async () => {
    await api.applyCardPurchaseSplit("month-2", "split-1", { subcategoryId: null }, { idempotencyKey: "apply-null" });

    expect(JSON.parse((vi.mocked(fetch).mock.calls.at(-1)![1] as RequestInit).body as string)).toEqual({ subcategoryId: null });
  });

  it("pays a pending part from a pocket with an Idempotency-Key", async () => {
    await api.payCardPurchaseSplitFromPocket("month-2", "split-1", { pocketId: "pocket-1" }, { idempotencyKey: "pocket-key" });

    expect(fetch).toHaveBeenCalledWith("/api/months/month-2/card-purchase-splits/split-1/pocket", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "pocket-key" },
      body: JSON.stringify({ pocketId: "pocket-1" }),
    });
  });

  it("generates a distinct Idempotency-Key per call when none is given and surfaces the server message", async () => {
    await api.applyCardPurchaseSplit("month-2", "split-1", {});
    await api.applyCardPurchaseSplit("month-2", "split-1", {});
    const keys = vi.mocked(fetch).mock.calls.map((call) => ((call[1] as RequestInit).headers as Record<string, string>)["Idempotency-Key"]);
    expect(keys[0]).toBeTruthy();
    expect(keys[0]).not.toBe(keys[1]);

    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ message: "Esa parte del mes siguiente ya se resolvió." }), { status: 409 }));
    await expect(api.payCardPurchaseSplitFromPocket("month-2", "split-1", { pocketId: "p" })).rejects.toThrow("Esa parte del mes siguiente ya se resolvió.");
  });

  it("sends pendingSplits in the item payment body", async () => {
    const input = {
      paidAt: "2026-12-20",
      purchaseMovementIds: ["m-1"],
      installments: [],
      pendingSplits: [{ splitId: "split-1", source: { type: "POCKET" as const, pocketId: "p-1" } }, { splitId: "split-2", source: { type: "EXTERNAL" as const } }],
    };
    await api.registerCreditCardItemPayment("st-1", input, { idempotencyKey: "item-key" });

    expect(bodyOf(0)).toEqual(input);
  });

  it("sends the funding source when recording an expense, leaves it out otherwise and never sends it on update", async () => {
    await api.recordExpense({ ...expenseInput, fundingSource: { type: "POCKET", pocketId: "pocket-1" } }, { idempotencyKey: "k3" });
    await api.recordExpense({ ...expenseInput, fundingSource: { type: "EXTERNAL" } }, { idempotencyKey: "k4" });
    await api.recordExpense(expenseInput, { idempotencyKey: "k5" });
    await api.updateExpense({ ...expenseInput, expenseId: "e-1" });

    expect(bodyOf(0).fundingSource).toEqual({ type: "POCKET", pocketId: "pocket-1" });
    expect(bodyOf(1).fundingSource).toEqual({ type: "EXTERNAL" });
    expect(bodyOf(2)).not.toHaveProperty("fundingSource");
    expect(bodyOf(3)).not.toHaveProperty("fundingSource");
  });
});
