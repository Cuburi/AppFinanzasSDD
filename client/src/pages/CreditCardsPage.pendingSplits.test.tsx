import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CreditCardsPage } from "./CreditCardsPage";
import type { CreditCardStatementSummaryListView, CreditCardStoredStatementView, CreditCardView, Month } from "../types";

const apiMock = vi.hoisted(() => ({
  getCreditCards: vi.fn(),
  getCurrentCreditCardStatements: vi.fn(),
  getCreditCardStatements: vi.fn(),
  registerCreditCardStatementPayment: vi.fn(),
  registerCreditCardItemPayment: vi.fn(),
  getInstallmentPurchases: vi.fn(),
  getActiveMonth: vi.fn(),
  getPockets: vi.fn(),
}));
vi.mock("../lib/api", () => ({ api: apiMock }));

const blockMessage = "Esta compra tiene una parte pendiente del mes siguiente: abrí el mes siguiente y resolvela, o cubrila desde un bolsillo o como plata externa al pagar el extracto.";
const cards: CreditCardView[] = [{ id: "card-1", ownerId: "owner-1", issuer: "Bancolombia", name: "Principal", limit: null, closingDay: 6, dueDay: 16, active: true }];

const statement: CreditCardStoredStatementView = {
  id: "st-1",
  creditCardId: "card-1",
  periodStart: "2026-11-07",
  periodEnd: "2026-12-06",
  cutoffDate: "2026-12-06",
  dueDate: "2026-12-16",
  amount: 220_000,
  purchasesAmount: 120_000,
  purchasesPaidAmount: 0,
  installmentsAmount: 100_000,
  installmentsPaidAmount: 0,
  paidAmount: 0,
  remainingAmount: 220_000,
  status: "PENDING",
  payments: [],
  purchases: [{ id: "mv-1", description: "Mercado", amount: 120_000, occurredAt: "2026-11-20", paid: false }],
  installments: [{ id: "in-1", description: "Celular", number: 3, installmentCount: 12, amount: 100_000, paid: false }],
  pendingSplits: [{ splitId: "sp-1", movementId: "mv-1", description: "Mercado", amount: 60_000 }],
};
const withoutInstallments: CreditCardStoredStatementView = { ...statement, amount: 120_000, installmentsAmount: 0, remainingAmount: 120_000, installments: [] };

const summary = (closed: CreditCardStoredStatementView): CreditCardStatementSummaryListView => ({
  estimation: "APP_ESTIMATED",
  cards: [{
    creditCardId: "card-1",
    issuer: "Bancolombia",
    name: "Principal",
    limit: null,
    closedStatement: closed,
    inProgressCycle: { periodStart: "2026-12-07", periodEnd: "2027-01-06", cutoffDate: "2027-01-06", amount: 0 },
  }],
});

const month = {
  id: "month-1",
  status: "ACTIVE",
  categories: [{ id: "cat-1", name: "Hogar", sortOrder: 0, templateCategoryId: null, subcategories: [{ id: "sub-1", name: "Cuotas", plannedAmount: 0, available: 500_000, defaultPocketId: null, templateSubcategoryId: null, sortOrder: 0 }] }],
} as unknown as Month;
const pockets = [
  { id: "pocket-1", name: "Vacaciones", goalAmount: null, active: true, balance: 800_000 },
  { id: "pocket-2", name: "Hogar", goalAmount: null, active: true, balance: 50_000 },
];

type User = ReturnType<typeof userEvent.setup>;
const button = (dialog: HTMLElement, name: string) => within(dialog).getByRole("button", { name });
const openDrawer = async (user: User) => {
  await user.click(await screen.findByRole("button", { name: /^Pagar .+ · Principal$/ }));
  return screen.findByRole("dialog", { name: "Pagar extracto · Principal" });
};
const toSources = async (user: User, dialog: HTMLElement, next = "Siguiente: de dónde sale") => {
  await user.click(button(dialog, next));
  await within(dialog).findByRole("heading", { name: "De dónde sale la plata" });
};
const splitGroup = (dialog: HTMLElement) => within(dialog).getByRole("group", { name: "Fuente de pago de Parte del mes siguiente · Mercado" });
const installmentGroup = (dialog: HTMLElement) => within(dialog).getByRole("group", { name: "Fuente de pago de Celular · cuota 3 de 12" });

describe("CreditCardsPage statement with pending card purchase parts (S8)", () => {
  afterEach(() => cleanup());

  beforeEach(() => {
    vi.resetAllMocks();
    apiMock.getCreditCards.mockResolvedValue(cards);
    apiMock.getCurrentCreditCardStatements.mockResolvedValue(summary(statement));
    apiMock.getCreditCardStatements.mockResolvedValue({ creditCardId: "card-1", statements: [] });
    apiMock.getInstallmentPurchases.mockResolvedValue({ creditCardId: "card-1", purchases: [] });
    apiMock.getActiveMonth.mockResolvedValue(month);
    apiMock.getPockets.mockResolvedValue(pockets);
    apiMock.registerCreditCardItemPayment.mockResolvedValue(statement);
  });

  it("warns on the first step and asks for a pocket or external source for each part, without 'Mes actual'", async () => {
    const user = userEvent.setup();
    render(<CreditCardsPage />);
    const dialog = await openDrawer(user);

    expect(within(dialog).getByText("Este extracto tiene una compra con parte pendiente del mes siguiente: $60.000 COP. La cubrís en el siguiente paso.")).toBeInTheDocument();
    await toSources(user, dialog);
    const section = within(dialog).getByRole("region", { name: "Partes pendientes del mes siguiente" });
    expect(section).toHaveTextContent("Cubrilas desde un bolsillo o como plata externa");
    const group = splitGroup(dialog);
    expect(within(group).getAllByRole("radio").map((radio) => (radio as HTMLInputElement).value)).toEqual(["POCKET", "EXTERNAL"]);
    expect(within(dialog).getByText("$60.000 COP", { selector: ".credit-card-amount" })).toBeInTheDocument();
    expect(button(dialog, "Revisar pago")).toBeDisabled();
    expect(within(dialog).getByRole("status")).toHaveTextContent("Falta elegir la fuente de 1 cuota y 1 parte del mes siguiente");
  });

  it("sends pendingSplits with a pocket source together with the installments", async () => {
    const user = userEvent.setup();
    render(<CreditCardsPage />);
    const dialog = await openDrawer(user);
    await toSources(user, dialog);
    await user.click(within(installmentGroup(dialog)).getByRole("radio", { name: "Externo" }));
    await user.click(within(splitGroup(dialog)).getByRole("radio", { name: "Bolsillo" }));
    await user.selectOptions(within(splitGroup(dialog)).getByLabelText("Bolsillo de origen"), "pocket-1");
    expect(within(splitGroup(dialog)).getByText("Saldo de Vacaciones: $800.000 COP → $740.000 COP")).toBeInTheDocument();
    await user.click(button(dialog, "Revisar pago"));
    const summaryList = await within(dialog).findByRole("list", { name: "Resumen del pago" });
    expect(summaryList).toHaveTextContent("Parte del mes siguiente · Mercado");
    expect(summaryList).toHaveTextContent("Bolsillo Vacaciones");
    await user.click(button(dialog, "Pagar $220.000 COP"));

    expect(apiMock.registerCreditCardItemPayment).toHaveBeenCalledTimes(1);
    expect(apiMock.registerCreditCardItemPayment).toHaveBeenCalledWith(
      "st-1",
      {
        paidAt: expect.any(String),
        purchaseMovementIds: ["mv-1"],
        installments: [{ installmentId: "in-1", source: { type: "EXTERNAL" } }],
        pendingSplits: [{ splitId: "sp-1", source: { type: "POCKET", pocketId: "pocket-1" } }],
      },
      { idempotencyKey: expect.any(String) },
    );
    expect(await within(dialog).findByText("Retiro de bolsillo Vacaciones $60.000 COP · Parte del mes siguiente · Mercado")).toBeInTheDocument();
  });

  it("sends an external source for a statement without installments", async () => {
    apiMock.getCurrentCreditCardStatements.mockResolvedValue(summary(withoutInstallments));
    const user = userEvent.setup();
    render(<CreditCardsPage />);
    const dialog = await openDrawer(user);
    await toSources(user, dialog, "Siguiente: de dónde sale");
    await user.click(within(splitGroup(dialog)).getByRole("radio", { name: "Externo" }));
    await user.click(button(dialog, "Revisar pago"));
    await user.click(await within(dialog).findByRole("button", { name: "Pagar $120.000 COP" }));

    expect(apiMock.registerCreditCardItemPayment.mock.calls[0]![1]).toEqual({
      paidAt: expect.any(String),
      purchaseMovementIds: ["mv-1"],
      installments: [],
      pendingSplits: [{ splitId: "sp-1", source: { type: "EXTERNAL" } }],
    });
  });

  it("blocks a pocket that cannot cover the part and does not offer the current month", async () => {
    const user = userEvent.setup();
    render(<CreditCardsPage />);
    const dialog = await openDrawer(user);
    await toSources(user, dialog);
    await user.click(within(installmentGroup(dialog)).getByRole("radio", { name: "Externo" }));
    await user.click(within(splitGroup(dialog)).getByRole("radio", { name: "Bolsillo" }));
    await user.selectOptions(within(splitGroup(dialog)).getByLabelText("Bolsillo de origen"), "pocket-2");

    const problem = within(splitGroup(dialog)).getByRole("alert");
    expect(problem).toHaveTextContent("El bolsillo Hogar no alcanza.");
    expect(problem).toHaveTextContent("Tiene $50.000 COP y esta parte necesita $60.000 COP: faltan $10.000 COP.");
    expect(within(problem).queryByRole("button", { name: "Pagarla con el mes actual" })).not.toBeInTheDocument();
    expect(within(problem).getByRole("button", { name: "Usar Vacaciones (saldo $800.000 COP)" })).toBeInTheDocument();
    expect(button(dialog, "Revisar pago")).toBeDisabled();
  });

  it("shows the server's block message clearly when the payment is rejected", async () => {
    apiMock.registerCreditCardItemPayment.mockRejectedValue(new Error(blockMessage));
    apiMock.getCurrentCreditCardStatements.mockResolvedValue(summary(withoutInstallments));
    const user = userEvent.setup();
    render(<CreditCardsPage />);
    const dialog = await openDrawer(user);
    await toSources(user, dialog);
    await user.click(within(splitGroup(dialog)).getByRole("radio", { name: "Externo" }));
    await user.click(button(dialog, "Revisar pago"));
    await user.click(await within(dialog).findByRole("button", { name: "Pagar $120.000 COP" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(blockMessage);
    expect(within(dialog).getByRole("heading", { name: "Confirmá el pago" })).toBeInTheDocument();
  });

  it("shows the server's block message on the amount payment of a v1.0 statement", async () => {
    const v1: CreditCardStoredStatementView = { ...statement, purchases: undefined, installments: undefined };
    apiMock.getCurrentCreditCardStatements.mockResolvedValue(summary(v1));
    apiMock.registerCreditCardStatementPayment.mockRejectedValue(new Error(blockMessage));
    const user = userEvent.setup();
    render(<CreditCardsPage />);
    const dialog = await openDrawer(user);
    await user.click(button(dialog, "Siguiente: confirmar"));
    await user.click(await within(dialog).findByRole("button", { name: /^Pagar \$/ }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(blockMessage);
    expect(apiMock.registerCreditCardStatementPayment.mock.calls[0]![1]).not.toHaveProperty("pendingSplits");
    expect(apiMock.registerCreditCardItemPayment).not.toHaveBeenCalled();
  });

  it("pays a statement without pending parts exactly as before", async () => {
    const plain: CreditCardStoredStatementView = { ...withoutInstallments, pendingSplits: [] };
    apiMock.getCurrentCreditCardStatements.mockResolvedValue(summary(plain));
    const user = userEvent.setup();
    render(<CreditCardsPage />);
    const dialog = await openDrawer(user);
    expect(within(dialog).queryByText(/parte pendiente del mes siguiente/)).not.toBeInTheDocument();
    await user.click(button(dialog, "Siguiente: confirmar"));
    await user.click(await within(dialog).findByRole("button", { name: "Pagar $120.000 COP" }));

    expect(apiMock.registerCreditCardItemPayment.mock.calls[0]![1]).not.toHaveProperty("pendingSplits");
  });
});
