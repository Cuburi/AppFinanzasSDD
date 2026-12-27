import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CreditCardsPage } from "./CreditCardsPage";
import { formatBusinessDate } from "../lib/businessDate";
import type { CreditCardStatementSummaryListView, CreditCardStoredStatementView, CreditCardView } from "../types";

const apiMock = vi.hoisted(() => ({
  getCreditCards: vi.fn(),
  getCurrentCreditCardStatements: vi.fn(),
  getCreditCardStatements: vi.fn(),
  registerCreditCardStatementPayment: vi.fn(),
  getInstallmentPurchases: vi.fn(),
  createCreditCard: vi.fn(),
  updateCreditCard: vi.fn(),
  activateCreditCard: vi.fn(),
  inactivateCreditCard: vi.fn(),
}));

vi.mock("../lib/api", () => ({ api: apiMock }));

const longDate = (value: string) => formatBusinessDate(value, { day: "numeric", month: "short", year: "numeric" });

const cards: CreditCardView[] = [
  { id: "card-1", ownerId: "owner-1", issuer: "Visa", name: "Principal", limit: 2_500_000, closingDay: 20, dueDay: 28, active: true },
  { id: "card-2", ownerId: "owner-1", issuer: "Mastercard", name: "Viajes", limit: null, closingDay: 5, dueDay: 12, active: false },
];

const pendingStatement: CreditCardStoredStatementView = {
  id: "st-1",
  creditCardId: "card-1",
  periodStart: "2026-06-21",
  periodEnd: "2026-07-20",
  cutoffDate: "2026-07-20",
  dueDate: "2026-07-28",
  amount: 410_000,
  paidAmount: 100_000,
  remainingAmount: 310_000,
  status: "PARTIAL",
  payments: [{ id: "pay-1", amount: 100_000, paidAt: "2026-07-22", notes: "Primer abono" }],
};

const statements: CreditCardStatementSummaryListView = {
  estimation: "APP_ESTIMATED",
  cards: [
    {
      creditCardId: "card-1",
      issuer: "Visa",
      name: "Principal",
      limit: 2_500_000,
      closedStatement: pendingStatement,
      inProgressCycle: { periodStart: "2026-07-21", periodEnd: "2026-08-20", cutoffDate: "2026-08-20", amount: 90_000 },
    },
    {
      creditCardId: "card-3",
      issuer: "Amex",
      name: "Compras",
      limit: null,
      closedStatement: { ...pendingStatement, id: "st-3", creditCardId: "card-3", amount: 50_000, paidAmount: 50_000, remainingAmount: 0, status: "PAID", payments: [] },
      inProgressCycle: { periodStart: "2026-07-21", periodEnd: "2026-08-20", cutoffDate: "2026-08-20", amount: 10_000 },
    },
    {
      creditCardId: "card-4",
      issuer: "Visa",
      name: "Reserva",
      limit: null,
      closedStatement: { ...pendingStatement, id: "st-4", creditCardId: "card-4", amount: 0, paidAmount: 0, remainingAmount: 0, status: "NO_CHARGES", payments: [] },
      inProgressCycle: { periodStart: "2026-07-21", periodEnd: "2026-08-20", cutoffDate: "2026-08-20", amount: 0 },
    },
  ],
};

const statementArticle = (name: string) => screen.getByRole("article", { name: `Extracto de ${name}` });

describe("CreditCardsPage", () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
    apiMock.getCreditCards.mockResolvedValue(cards);
    apiMock.getCurrentCreditCardStatements.mockResolvedValue(statements);
    apiMock.getCreditCardStatements.mockResolvedValue({ creditCardId: "card-1", statements: [pendingStatement] });
    apiMock.getInstallmentPurchases.mockResolvedValue({ creditCardId: "card-1", purchases: [] });
    apiMock.registerCreditCardStatementPayment.mockResolvedValue({ ...pendingStatement, paidAmount: 410_000, remainingAmount: 0, status: "PAID" });
  });

  it("shows each closed statement in Spanish with its status, paid and pending amounts, payments and in-progress cycle", async () => {
    render(<CreditCardsPage />);

    expect(await screen.findByRole("heading", { level: 1, name: "Tarjetas de crédito" })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Pendiente por pagar" })).getByText("$310.000 COP")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Ciclo en curso" })).getByText("$100.000 COP")).toBeInTheDocument();

    const principal = statementArticle("Principal");
    expect(within(principal).getByRole("status", { name: "Estado del extracto: Pago parcial" })).toBeInTheDocument();
    expect(within(within(principal).getByRole("group", { name: "Extracto cerrado" })).getByText("$410.000 COP")).toBeInTheDocument();
    expect(within(within(principal).getByRole("group", { name: "Pagado" })).getByText("$100.000 COP")).toBeInTheDocument();
    expect(within(within(principal).getByRole("group", { name: "Pendiente" })).getByText("$310.000 COP")).toBeInTheDocument();
    expect(within(principal).getByText(`${longDate("2026-06-21")} – ${longDate("2026-07-20")}`)).toBeInTheDocument();
    expect(within(principal).getByText(longDate("2026-07-28"))).toBeInTheDocument();
    expect(within(principal).getByText(`$90.000 COP · corta el ${longDate("2026-08-20")}`)).toBeInTheDocument();
    const payment = within(within(principal).getByRole("list", { name: "Pagos del extracto" })).getByRole("listitem");
    expect(payment).toHaveTextContent(`${longDate("2026-07-22")}Primer abono$100.000 COP`);
    expect(screen.queryByText(/statement|Closed|Due date|unavailable/i)).not.toBeInTheDocument();
  });

  it("offers payment only for statements with something left to pay", async () => {
    render(<CreditCardsPage />);

    await screen.findByRole("article", { name: "Extracto de Principal" });
    expect(within(statementArticle("Principal")).getByText("Registrar pago")).toBeInTheDocument();
    expect(within(statementArticle("Compras")).getByRole("status", { name: "Estado del extracto: Pagado" })).toBeInTheDocument();
    expect(within(statementArticle("Compras")).queryByText("Registrar pago")).not.toBeInTheDocument();
    expect(within(statementArticle("Reserva")).getByRole("status", { name: "Estado del extracto: Sin consumos" })).toBeInTheDocument();
    expect(within(statementArticle("Reserva")).queryByText("Registrar pago")).not.toBeInTheDocument();
  });

  it("registers a statement payment with the typed amount, date and note, then refreshes", async () => {
    const user = userEvent.setup();
    render(<CreditCardsPage />);
    const principal = await screen.findByRole("article", { name: "Extracto de Principal" });

    await user.click(within(principal).getByText("Registrar pago"));
    await user.type(within(principal).getByLabelText("Monto del pago"), "310000");
    await user.clear(within(principal).getByLabelText("Fecha del pago"));
    await user.type(within(principal).getByLabelText("Fecha del pago"), "2026-07-25");
    await user.type(within(principal).getByLabelText("Nota (opcional)"), "Saldo");
    await user.click(within(principal).getByRole("button", { name: "Guardar pago" }));

    expect(apiMock.registerCreditCardStatementPayment).toHaveBeenCalledWith("st-1", { amount: 310_000, paidAt: "2026-07-25", notes: "Saldo" }, { idempotencyKey: expect.any(String) });
    expect(await screen.findByText("Pago registrado. No cambia tu disponible del mes: el gasto ya se descontó al comprar.")).toBeInTheDocument();
    expect(apiMock.getCurrentCreditCardStatements).toHaveBeenCalledTimes(2);
  });

  it("rejects a payment above the pending balance without calling the API", async () => {
    const user = userEvent.setup();
    render(<CreditCardsPage />);
    const principal = await screen.findByRole("article", { name: "Extracto de Principal" });

    await user.click(within(principal).getByText("Registrar pago"));
    await user.type(within(principal).getByLabelText("Monto del pago"), "310001");
    await user.click(within(principal).getByRole("button", { name: "Guardar pago" }));

    expect(await within(principal).findByText("El pago debe ser mayor que cero y no puede superar el saldo pendiente ($310.000 COP).")).toBeInTheDocument();
    expect(apiMock.registerCreditCardStatementPayment).not.toHaveBeenCalled();
  });

  it("shows the server error when a payment is rejected", async () => {
    const user = userEvent.setup();
    apiMock.registerCreditCardStatementPayment.mockRejectedValueOnce(new Error("El pago supera el saldo pendiente del extracto."));
    render(<CreditCardsPage />);
    const principal = await screen.findByRole("article", { name: "Extracto de Principal" });

    await user.click(within(principal).getByText("Registrar pago"));
    await user.type(within(principal).getByLabelText("Monto del pago"), "1000");
    await user.click(within(principal).getByRole("button", { name: "Guardar pago" }));

    expect(await screen.findByText("El pago supera el saldo pendiente del extracto.")).toBeInTheDocument();
    expect(screen.queryByText(/Pago registrado/)).not.toBeInTheDocument();
  });

  it("loads a card's statement history when it is opened", async () => {
    const user = userEvent.setup();
    render(<CreditCardsPage />);
    const principal = await screen.findByRole("article", { name: "Extracto de Principal" });

    await user.click(within(principal).getByText("Ver historial"));

    expect(apiMock.getCreditCardStatements).toHaveBeenCalledWith("card-1");
    expect(await within(principal).findByText(`Corte ${longDate("2026-07-20")} · $410.000 COP · Pago parcial`)).toBeInTheDocument();
  });

  it("explains how to start when there are no cards and creates the first card", async () => {
    const user = userEvent.setup();
    apiMock.getCreditCards.mockResolvedValueOnce([]).mockResolvedValue([cards[0]]);
    apiMock.getCurrentCreditCardStatements.mockResolvedValueOnce({ estimation: "APP_ESTIMATED", cards: [] }).mockResolvedValue(statements);
    apiMock.createCreditCard.mockResolvedValue(cards[0]);
    render(<CreditCardsPage />);

    expect(await screen.findByText("Todavía no tenés tarjetas")).toBeInTheDocument();
    const form = screen.getByRole("form", { name: "Crear tarjeta" });
    await user.type(within(form).getByLabelText("Banco o emisor"), "Visa");
    await user.type(within(form).getByLabelText("Nombre de la tarjeta"), "Principal");
    await user.type(within(form).getByLabelText("Cupo (opcional)"), "2500000");
    await user.type(within(form).getByLabelText("Día de corte"), "20");
    await user.type(within(form).getByLabelText("Día de pago"), "28");
    await user.click(within(form).getByRole("button", { name: "Crear tarjeta" }));

    expect(apiMock.createCreditCard).toHaveBeenCalledWith({ issuer: "Visa", name: "Principal", limit: 2_500_000, closingDay: 20, dueDay: 28 });
    expect(await screen.findByText("Tarjeta creada.")).toBeInTheDocument();
  });

  it("validates the card form in Spanish before calling the API", async () => {
    const user = userEvent.setup();
    render(<CreditCardsPage />);
    const form = await screen.findByRole("form", { name: "Crear tarjeta" });

    await user.click(within(form).getByRole("button", { name: "Crear tarjeta" }));

    expect(await screen.findByText("Ingresá el emisor y el nombre de la tarjeta, un cupo mayor que cero si lo registrás, y días de corte y de pago entre 1 y 31.")).toBeInTheDocument();
    expect(apiMock.createCreditCard).not.toHaveBeenCalled();
  });

  it("edits, deactivates and reactivates cards in Spanish and refreshes", async () => {
    const user = userEvent.setup();
    apiMock.updateCreditCard.mockResolvedValue(cards[0]);
    apiMock.inactivateCreditCard.mockResolvedValue({ ...cards[0], active: false });
    apiMock.activateCreditCard.mockResolvedValue({ ...cards[1], active: true });
    render(<CreditCardsPage />);

    const principal = await screen.findByRole("article", { name: "Tarjeta Principal" });
    expect(within(principal).getByRole("status", { name: "Estado de la tarjeta: Activa" })).toBeInTheDocument();
    expect(within(principal).getByText("Visa · Cupo: $2.500.000 COP · Corte día 20 · Pago día 28")).toBeInTheDocument();
    expect(within(screen.getByRole("article", { name: "Tarjeta Viajes" })).getByText("Mastercard · Sin cupo registrado · Corte día 5 · Pago día 12")).toBeInTheDocument();

    await user.click(within(principal).getByText("Editar tarjeta"));
    const edit = within(principal).getByRole("form", { name: "Editar Principal" });
    await user.clear(within(edit).getByLabelText("Nombre de la tarjeta"));
    await user.type(within(edit).getByLabelText("Nombre de la tarjeta"), "Principal 2");
    await user.click(within(edit).getByRole("button", { name: "Guardar cambios" }));
    expect(apiMock.updateCreditCard).toHaveBeenCalledWith("card-1", { issuer: "Visa", name: "Principal 2", limit: 2_500_000, closingDay: 20, dueDay: 28 });
    expect(await screen.findByText("Tarjeta actualizada.")).toBeInTheDocument();

    await user.click(within(principal).getByRole("button", { name: "Desactivar" }));
    expect(apiMock.inactivateCreditCard).toHaveBeenCalledWith("card-1");
    expect(await screen.findByText("Tarjeta desactivada.")).toBeInTheDocument();

    await user.click(within(screen.getByRole("article", { name: "Tarjeta Viajes" })).getByRole("button", { name: "Reactivar" }));
    expect(apiMock.activateCreditCard).toHaveBeenCalledWith("card-2");
    expect(await screen.findByText("Tarjeta reactivada.")).toBeInTheDocument();
  });

  it("keeps statements visible when the card list fails and reports load errors in Spanish", async () => {
    apiMock.getCreditCards.mockRejectedValue(new Error("Network down"));
    render(<CreditCardsPage />);

    expect(await screen.findByText("Network down")).toBeInTheDocument();
    expect(screen.getByText("Los extractos siguen visibles aunque no se pudo cargar el listado de tarjetas.")).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Extracto de Principal" })).toBeInTheDocument();
  });

  it("retries a failed payment with the same Idempotency-Key and uses a new key for a different payment", async () => {
    const user = userEvent.setup();
    apiMock.registerCreditCardStatementPayment.mockRejectedValueOnce(new Error("La conexión se interrumpió."));
    render(<CreditCardsPage />);
    const principal = await screen.findByRole("article", { name: "Extracto de Principal" });

    await user.click(within(principal).getByText("Registrar pago"));
    await user.type(within(principal).getByLabelText("Monto del pago"), "1000");
    await user.click(within(principal).getByRole("button", { name: "Guardar pago" }));
    expect(await screen.findByText("La conexión se interrumpió.")).toBeInTheDocument();
    apiMock.registerCreditCardStatementPayment.mockRejectedValueOnce(new Error("Otra vez sin conexión."));
    await user.click(within(principal).getByRole("button", { name: "Guardar pago" }));
    expect(await screen.findByText("Otra vez sin conexión.")).toBeInTheDocument();

    const [first, retry] = apiMock.registerCreditCardStatementPayment.mock.calls;
    expect(retry[2].idempotencyKey).toBe(first[2].idempotencyKey);

    await user.type(within(principal).getByLabelText("Monto del pago"), "0");
    await user.click(within(principal).getByRole("button", { name: "Guardar pago" }));
    const changed = apiMock.registerCreditCardStatementPayment.mock.calls[2];
    expect(changed[1].amount).toBe(10_000);
    expect(changed[2].idempotencyKey).not.toBe(first[2].idempotencyKey);
  });

  it("retries a failed history load when reopened and reloads an open history after a payment", async () => {
    const user = userEvent.setup();
    apiMock.getCreditCardStatements.mockRejectedValueOnce(new Error("Historial no disponible."));
    render(<CreditCardsPage />);
    const principal = await screen.findByRole("article", { name: "Extracto de Principal" });

    await user.click(within(principal).getByText("Ver historial"));
    expect(await within(principal).findByText("Historial no disponible.")).toBeInTheDocument();
    await user.click(within(principal).getByText("Ver historial"));
    await user.click(within(principal).getByText("Ver historial"));
    expect(await within(principal).findByText(`Corte ${longDate("2026-07-20")} · $410.000 COP · Pago parcial`)).toBeInTheDocument();
    expect(apiMock.getCreditCardStatements).toHaveBeenCalledTimes(2);

    apiMock.getCreditCardStatements.mockResolvedValue({ creditCardId: "card-1", statements: [{ ...pendingStatement, paidAmount: 410_000, remainingAmount: 0, status: "PAID" }] });
    apiMock.getCurrentCreditCardStatements.mockResolvedValue({
      ...statements,
      cards: statements.cards.map((card) => (card.creditCardId === "card-1" ? { ...card, closedStatement: { ...pendingStatement, paidAmount: 410_000, remainingAmount: 0, status: "PAID" } } : card)),
    });
    await user.click(within(principal).getByText("Registrar pago"));
    await user.type(within(principal).getByLabelText("Monto del pago"), "310000");
    await user.click(within(principal).getByRole("button", { name: "Guardar pago" }));

    expect(await within(statementArticle("Principal")).findByText(`Corte ${longDate("2026-07-20")} · $410.000 COP · Pagado`)).toBeInTheDocument();
  });
});
