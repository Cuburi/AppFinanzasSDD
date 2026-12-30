import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GuidedClosure } from "../features/monthly-cycle/month-closure/GuidedClosure";
import type { ClosureReview, Month } from "../types";

const month: Month = {
  id: "m1",
  year: 2027,
  month: 1,
  status: "ACTIVE",
  openedAt: "2027-01-01",
  closedAt: null,
  incomes: [],
  monthlyIncomeTotal: 1_000_000,
  openingBalance: 0,
  availableMoney: 300_000,
  cashBalance: 0,
  categories: [],
};
const blocker = "Tenés partes de compras con tarjeta pendientes de este mes; aplicalas o pagalas desde un bolsillo antes de cerrar.";
const review: ClosureReview = {
  monthId: "m1",
  status: "ACTIVE",
  canClose: true,
  requiresAcknowledgement: false,
  warningsKey: null,
  shortfallAmount: 0,
  availableMoney: 300_000,
  availableMoneyBlocker: null,
  pendingDeficits: [],
  pendingSurpluses: [],
  budgetVariances: [],
};
const blocked: ClosureReview = {
  ...review,
  canClose: false,
  pendingSplitsBlocker: blocker,
  pendingSplitsAmount: 65_000,
  pendingSplits: [
    { id: "s1", movementId: "mv1", description: "Nevera", purchaseAmount: 100_000, amount: 40_000, purchaseDate: "2026-12-10", creditCardId: "c1", creditCardName: "Visa Daily", subcategory: null },
    { id: "s2", movementId: "mv2", description: "Lavadora", purchaseAmount: 50_000, amount: 25_000, purchaseDate: "2026-12-12", creditCardId: "c1", creditCardName: "Visa Daily", subcategory: null },
  ],
};

const renderClosure = (value: ClosureReview) => render(
  <MemoryRouter>
    <GuidedClosure month={month} review={value} pending={false} onClose={vi.fn()} />
  </MemoryRouter>,
);

describe("GuidedClosure pending card purchase parts", () => {
  afterEach(() => cleanup());

  it("shows the block with the pending total, a link to resolve them and disables continuing", () => {
    renderClosure(blocked);

    const block = screen.getByRole("region", { name: "Partes pendientes de compras con tarjeta" });
    expect(within(block).getByText(blocker)).toBeInTheDocument();
    expect(block).toHaveTextContent("2 partes pendientes · $65.000 COP");
    expect(within(block).getByRole("link", { name: "Resolver partes pendientes" })).toHaveAttribute("href", "/active-month");
    expect(screen.getByRole("button", { name: "Elegir destino →" })).toBeDisabled();
    expect(screen.queryByText("Cierre listo para revisar")).not.toBeInTheDocument();
  });

  it("falls back to a plain link outside a router", () => {
    render(<GuidedClosure month={month} review={blocked} pending={false} onClose={vi.fn()} />);

    expect(screen.getByRole("link", { name: "Resolver partes pendientes" })).toHaveAttribute("href", "/active-month");
  });

  it("keeps closing available without pending parts", () => {
    renderClosure(review);

    expect(screen.queryByRole("region", { name: "Partes pendientes de compras con tarjeta" })).not.toBeInTheDocument();
    expect(screen.getByText("Cierre listo para revisar")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Elegir destino →" })).toBeEnabled();
  });
});
