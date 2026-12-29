import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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

// A statement from a v1.0 server: no purchases[] / installments[], paid by amount.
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

const summary = (id: string, name: string, issuer: string, closed: CreditCardStoredStatementView) => ({
  creditCardId: id,
  issuer,
  name,
  limit: null,
  closedStatement: closed,
  inProgressCycle: { periodStart: "2026-07-21", periodEnd: "2026-08-20", cutoffDate: "2026-08-20", amount: 90_000 },
});

const statements: CreditCardStatementSummaryListView = {
  estimation: "APP_ESTIMATED",
  cards: [
    { ...summary("card-1", "Principal", "Visa", pendingStatement), limit: 2_500_000 },
    summary("card-3", "Compras", "Amex", { ...pendingStatement, id: "st-3", creditCardId: "card-3", amount: 50_000, paidAmount: 50_000, remainingAmount: 0, status: "PAID", payments: [] }),
    summary("card-4", "Reserva", "Visa", { ...pendingStatement, id: "st-4", creditCardId: "card-4", amount: 0, paidAmount: 0, remainingAmount: 0, status: "NO_CHARGES", payments: [] }),
    summary("card-5", "Tarde", "Davivienda", { ...pendingStatement, id: "st-5", creditCardId: "card-5", dueDate: "2026-07-20", amount: 60_000, paidAmount: 0, remainingAmount: 60_000, status: "OVERDUE", payments: [] }),
    summary("card-6", "Nueva", "Bancolombia", { ...pendingStatement, id: "st-6", creditCardId: "card-6", dueDate: "2026-07-26", amount: 80_000, paidAmount: 0, remainingAmount: 80_000, status: "PENDING", payments: [] }),
  ],
};

const statementArticle = (name: string) => screen.getByRole("article", { name: `Extracto de ${name}` });
const lead = (name: string) => within(statementArticle(name)).getByRole("group", { name: "Cuánto debés y para cuándo" });

describe("CreditCardsPage", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-07-25T15:00:00Z") });
    apiMock.getCreditCards.mockResolvedValue(cards);
    apiMock.getCurrentCreditCardStatements.mockResolvedValue(statements);
    apiMock.getCreditCardStatements.mockResolvedValue({ creditCardId: "card-1", statements: [pendingStatement] });
    apiMock.getInstallmentPurchases.mockResolvedValue({ creditCardId: "card-1", purchases: [] });
    apiMock.registerCreditCardStatementPayment.mockResolvedValue({ ...pendingStatement, paidAmount: 410_000, remainingAmount: 0, status: "PAID" });
  });

  const setup = () => userEvent.setup({ advanceTimers: () => undefined });

  it("leads with what is owed and until when for every state, in Spanish", async () => {
    render(<CreditCardsPage />);

    expect(await screen.findByRole("heading", { level: 1, name: "Tarjetas de crédito" })).toBeInTheDocument();
    expect(within(statementArticle("Principal")).getByRole("status", { name: "Estado del extracto: Pago parcial" })).toBeInTheDocument();
    expect(lead("Principal")).toHaveTextContent(`Debés $310.000 COP antes del ${longDate("2026-07-28")} · faltan 3 días`);
    expect(within(statementArticle("Principal")).getByRole("group", { name: "Compras y cuotas" })).toHaveTextContent("Compras $310.000 COP");
    expect(within(statementArticle("Principal")).getByText("Ya pagaste $100.000 COP de $410.000 COP del extracto.")).toBeInTheDocument();

    expect(within(statementArticle("Nueva")).getByRole("status", { name: "Estado del extracto: Pendiente" })).toBeInTheDocument();
    expect(lead("Nueva")).toHaveTextContent(`Debés $80.000 COP antes del ${longDate("2026-07-26")} · falta 1 día`);

    expect(within(statementArticle("Tarde")).getByRole("status", { name: "Estado del extracto: Vencido" })).toBeInTheDocument();
    expect(lead("Tarde")).toHaveTextContent(`Debés $60.000 COP · venció el ${longDate("2026-07-20")} (hace 5 días)`);

    expect(within(statementArticle("Compras")).getByRole("status", { name: "Estado del extracto: A paz y salvo" })).toBeInTheDocument();
    expect(lead("Compras")).toHaveTextContent("A paz y salvo");

    expect(within(statementArticle("Reserva")).getByRole("status", { name: "Estado del extracto: Sin cargos" })).toBeInTheDocument();
    expect(lead("Reserva")).toHaveTextContent("Sin cargos en este corte");
    expect(screen.queryByText(/statement|Closed|Due date|unavailable/i)).not.toBeInTheDocument();
  });

  it("shows the due-today wording", async () => {
    vi.setSystemTime(new Date("2026-07-28T15:00:00Z"));
    render(<CreditCardsPage />);
    await screen.findByRole("article", { name: "Extracto de Principal" });

    expect(lead("Principal")).toHaveTextContent(`Debés $310.000 COP antes del ${longDate("2026-07-28")} · vence hoy`);
  });

  it("offers exactly one primary Pagar per card with something left to pay", async () => {
    render(<CreditCardsPage />);

    await screen.findByRole("article", { name: "Extracto de Principal" });
    expect(within(statementArticle("Principal")).getAllByRole("button", { name: /^Pagar / })).toHaveLength(1);
    expect(within(statementArticle("Principal")).getByRole("button", { name: "Pagar $310.000 COP · Principal" })).toBeInTheDocument();
    expect(within(statementArticle("Tarde")).getAllByRole("button", { name: /^Pagar / })).toHaveLength(1);
    expect(within(statementArticle("Compras")).queryByRole("button", { name: /^Pagar / })).not.toBeInTheDocument();
    expect(within(statementArticle("Reserva")).queryByRole("button", { name: /^Pagar / })).not.toBeInTheDocument();
  });

  it("keeps statement facts, payments and the in-progress cycle in the detail", async () => {
    const user = setup();
    render(<CreditCardsPage />);
    const principal = await screen.findByRole("article", { name: "Extracto de Principal" });

    await user.click(within(principal).getByText("Ver detalle del extracto"));

    expect(within(within(principal).getByRole("group", { name: "Extracto cerrado" })).getByText("$410.000 COP")).toBeInTheDocument();
    expect(within(principal).getByText(`${longDate("2026-06-21")} – ${longDate("2026-07-20")}`)).toBeInTheDocument();
    expect(within(principal).getByText(`$90.000 COP · corta el ${longDate("2026-08-20")}`)).toBeInTheDocument();
    const payment = within(within(principal).getByRole("list", { name: "Pagos del extracto" })).getByRole("listitem");
    expect(payment).toHaveTextContent(`${longDate("2026-07-22")}Primer abono$100.000 COP`);
  });

  describe("v1.0 statements without items: payment by amount", () => {
    const openDrawer = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(await screen.findByRole("button", { name: "Pagar $310.000 COP · Principal" }));
      return screen.findByRole("dialog", { name: "Pagar extracto · Principal" });
    };

    it("pays the typed amount with date and note through the same drawer, then refreshes", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);

      expect(within(dialog).getByRole("list", { name: "Pasos del pago" })).toHaveTextContent("1. Qué pagás2. Confirmá3. Listo");
      expect(within(dialog).getByLabelText("Monto del pago")).toHaveValue("$ 310.000");
      await user.clear(within(dialog).getByLabelText("Monto del pago"));
      await user.type(within(dialog).getByLabelText("Monto del pago"), "250000");
      await user.click(within(dialog).getByRole("button", { name: "Siguiente: confirmar" }));
      fireEvent.change(within(dialog).getByLabelText("Fecha del pago"), { target: { value: "2026-07-24" } });
      await user.type(within(dialog).getByLabelText("Nota (opcional)"), "Saldo");
      await user.click(within(dialog).getByRole("button", { name: "Pagar $250.000 COP" }));

      expect(apiMock.registerCreditCardStatementPayment).toHaveBeenCalledWith("st-1", { amount: 250_000, paidAt: "2026-07-24", notes: "Saldo" }, { idempotencyKey: expect.any(String) });
      expect(await within(dialog).findByRole("status", { name: "Pago registrado" })).toHaveTextContent("$250.000 COP");
      expect(within(dialog).getByText("No cambia tu disponible del mes: el gasto ya se descontó al comprar.")).toBeInTheDocument();
      expect(apiMock.getCurrentCreditCardStatements).toHaveBeenCalledTimes(2);
    });

    it("rejects a payment above the pending balance without calling the API", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);

      await user.clear(within(dialog).getByLabelText("Monto del pago"));
      await user.type(within(dialog).getByLabelText("Monto del pago"), "310001");

      expect(within(dialog).getByText("El pago debe ser mayor que cero y no puede superar el saldo pendiente ($310.000 COP).")).toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: "Siguiente: confirmar" })).toBeDisabled();
      expect(apiMock.registerCreditCardStatementPayment).not.toHaveBeenCalled();
    });

    it("does not accept a future date", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);

      await user.click(within(dialog).getByRole("button", { name: "Siguiente: confirmar" }));
      fireEvent.change(within(dialog).getByLabelText("Fecha del pago"), { target: { value: "2026-07-26" } });

      expect(within(dialog).getByText("La fecha del pago no puede ser futura.")).toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: "Pagar $310.000 COP" })).toBeDisabled();
    });

    it("shows the server error inside the drawer", async () => {
      const user = setup();
      apiMock.registerCreditCardStatementPayment.mockRejectedValueOnce(new Error("El pago supera el saldo pendiente del extracto."));
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);

      await user.click(within(dialog).getByRole("button", { name: "Siguiente: confirmar" }));
      await user.click(within(dialog).getByRole("button", { name: "Pagar $310.000 COP" }));

      expect(await within(dialog).findByText("El pago supera el saldo pendiente del extracto.")).toBeInTheDocument();
      expect(screen.queryByText(/Pago registrado/)).not.toBeInTheDocument();
    });

    it("retries a failed payment with the same Idempotency-Key and uses a new key for a different payment", async () => {
      const user = setup();
      apiMock.registerCreditCardStatementPayment.mockRejectedValueOnce(new Error("La conexión se interrumpió.")).mockRejectedValueOnce(new Error("Otra vez sin conexión."));
      render(<CreditCardsPage />);
      const dialog = await openDrawer(user);

      await user.click(within(dialog).getByRole("button", { name: "Siguiente: confirmar" }));
      await user.click(within(dialog).getByRole("button", { name: "Pagar $310.000 COP" }));
      expect(await within(dialog).findByText("La conexión se interrumpió.")).toBeInTheDocument();
      await user.click(within(dialog).getByRole("button", { name: "Pagar $310.000 COP" }));
      expect(await within(dialog).findByText("Otra vez sin conexión.")).toBeInTheDocument();

      fireEvent.change(within(dialog).getByLabelText("Fecha del pago"), { target: { value: "2026-07-23" } });
      await user.click(within(dialog).getByRole("button", { name: "Pagar $310.000 COP" }));
      const [first, retry, changed] = apiMock.registerCreditCardStatementPayment.mock.calls;
      expect(retry[2].idempotencyKey).toBe(first[2].idempotencyKey);
      expect(changed[2].idempotencyKey).not.toBe(first[2].idempotencyKey);
    });
  });

  it("loads a card's statement history when it is opened", async () => {
    const user = setup();
    render(<CreditCardsPage />);
    const principal = await screen.findByRole("article", { name: "Extracto de Principal" });

    await user.click(within(principal).getByText("Ver historial"));

    expect(apiMock.getCreditCardStatements).toHaveBeenCalledWith("card-1");
    expect(await within(principal).findByText(`Corte ${longDate("2026-07-20")} · $410.000 COP · Pago parcial`)).toBeInTheDocument();
  });

  it("retries a failed history load when reopened and reloads an open history after a payment", async () => {
    const user = setup();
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
      cards: statements.cards.map((card) => (card.creditCardId === "card-1" ? { ...card, closedStatement: { ...pendingStatement, paidAmount: 410_000, remainingAmount: 0, status: "PAID" as const } } : card)),
    });
    await user.click(within(principal).getByRole("button", { name: "Pagar $310.000 COP · Principal" }));
    const dialog = await screen.findByRole("dialog", { name: "Pagar extracto · Principal" });
    await user.click(within(dialog).getByRole("button", { name: "Siguiente: confirmar" }));
    await user.click(within(dialog).getByRole("button", { name: "Pagar $310.000 COP" }));

    expect(await within(statementArticle("Principal")).findByText(`Corte ${longDate("2026-07-20")} · $410.000 COP · Pagado`)).toBeInTheDocument();
  });

  describe("card management stays out of the way", () => {
    it("hides the card list and forms until Gestionar tarjetas is opened", async () => {
      const user = setup();
      render(<CreditCardsPage />);
      await screen.findByRole("article", { name: "Extracto de Principal" });

      expect(screen.queryByRole("form", { name: "Crear tarjeta" })).not.toBeInTheDocument();
      expect(screen.queryByRole("article", { name: "Tarjeta Principal" })).not.toBeInTheDocument();
      const toggle = screen.getByRole("button", { name: "Gestionar tarjetas" });
      expect(toggle).toHaveAttribute("aria-expanded", "false");

      await user.click(toggle);
      expect(toggle).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByRole("form", { name: "Crear tarjeta" })).toBeInTheDocument();
      expect(screen.getByRole("article", { name: "Tarjeta Principal" })).toBeInTheDocument();
    });

    it("explains how to start when there are no cards and creates the first card", async () => {
      const user = setup();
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
      const user = setup();
      render(<CreditCardsPage />);
      await user.click(await screen.findByRole("button", { name: "Gestionar tarjetas" }));
      const form = await screen.findByRole("form", { name: "Crear tarjeta" });

      await user.click(within(form).getByRole("button", { name: "Crear tarjeta" }));

      expect(await screen.findByText("Ingresá el emisor y el nombre de la tarjeta, un cupo mayor que cero si lo registrás, y días de corte y de pago entre 1 y 31.")).toBeInTheDocument();
      expect(apiMock.createCreditCard).not.toHaveBeenCalled();
    });

    it("edits, deactivates and reactivates cards in Spanish and refreshes", async () => {
      const user = setup();
      apiMock.updateCreditCard.mockResolvedValue(cards[0]);
      apiMock.inactivateCreditCard.mockResolvedValue({ ...cards[0], active: false });
      apiMock.activateCreditCard.mockResolvedValue({ ...cards[1], active: true });
      render(<CreditCardsPage />);
      await user.click(await screen.findByRole("button", { name: "Gestionar tarjetas" }));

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
  });

  it("keeps statements visible when the card list fails and reports load errors in Spanish", async () => {
    const user = setup();
    apiMock.getCreditCards.mockRejectedValue(new Error("Network down"));
    render(<CreditCardsPage />);

    expect(await screen.findByText("Network down")).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Extracto de Principal" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Gestionar tarjetas" }));
    expect(screen.getByText("Los extractos siguen visibles aunque no se pudo cargar el listado de tarjetas.")).toBeInTheDocument();
  });

  it("reports a statements load error", async () => {
    apiMock.getCurrentCreditCardStatements.mockRejectedValue(new Error("Extractos no disponibles."));
    render(<CreditCardsPage />);

    expect(await screen.findByText("Extractos no disponibles.")).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Extracto de Principal" })).not.toBeInTheDocument();
  });
});
