import { useEffect, useRef, useState } from "react";

import { Button, Card, FeedbackBanner, MoneyInput, SectionHeader, StatusPill } from "../components/ui";
import { formatCop, toMoneyInputValue } from "../lib/money";
import { api } from "../lib/api";
import { formatBusinessDate } from "../lib/businessDate";
import { InstallmentPurchasesSection } from "../features/credit-cards/components/InstallmentPurchasesSection";
import { StatementItemLists } from "../features/credit-cards/components/StatementItemLists";
import { StatementItemPaymentForm } from "../features/credit-cards/components/StatementItemPaymentForm";
import { errorMessage, newIdempotencyKey, todayInBogota } from "../features/credit-cards/model";
import { useSourceOptions, type SourceOptions } from "../features/credit-cards/useSourceOptions";
import type {
  CreditCardStatementHistoryView,
  CreditCardStatementStatus,
  CreditCardStatementSummaryListView,
  CreditCardStatementSummaryView,
  CreditCardStoredStatementView,
  CreditCardView,
} from "../types";

const formatDate = (value: string) => formatBusinessDate(value, { day: "numeric", month: "short", year: "numeric" });

const statusLabels: Record<CreditCardStatementStatus, string> = {
  PENDING: "Pendiente",
  PARTIAL: "Pago parcial",
  PAID: "Pagado",
  OVERDUE: "Vencido",
  NO_CHARGES: "Sin consumos",
};

const statusTones: Record<CreditCardStatementStatus, "success" | "warning" | "danger" | "neutral"> = {
  PENDING: "warning",
  PARTIAL: "warning",
  PAID: "success",
  OVERDUE: "danger",
  NO_CHARGES: "neutral",
};

const emptyCardForm = () => ({ issuer: "", name: "", limit: "", closingDay: "", dueDay: "" });

type CardForm = ReturnType<typeof emptyCardForm>;

type Loadable<T> = {
  data: T | null;
  error: string | null;
  loading: boolean;
};

const initialState = <T,>(): Loadable<T> => ({ data: null, error: null, loading: true });

const cardFormFromView = (card: CreditCardView): CardForm => ({
  issuer: card.issuer,
  name: card.name,
  limit: toMoneyInputValue(card.limit),
  closingDay: card.closingDay.toString(),
  dueDay: card.dueDay.toString(),
});

function cardInput(form: CardForm) {
  return {
    issuer: form.issuer.trim(),
    name: form.name.trim(),
    limit: form.limit.trim() === "" ? null : Number(form.limit),
    closingDay: Number(form.closingDay),
    dueDay: Number(form.dueDay),
  };
}

const isDay = (value: number) => Number.isInteger(value) && value >= 1 && value <= 31;

const validCardInput = (input: ReturnType<typeof cardInput>) =>
  input.issuer.length > 0 &&
  input.name.length > 0 &&
  (input.limit === null || (Number.isFinite(input.limit) && input.limit > 0)) &&
  isDay(input.closingDay) &&
  isDay(input.dueDay);

const validationMessage = "Ingresá el emisor y el nombre de la tarjeta, un cupo mayor que cero si lo registrás, y días de corte y de pago entre 1 y 31.";

const CardFormFields = ({ disabled, form, onChange }: { disabled: boolean; form: CardForm; onChange: (field: keyof CardForm, value: string) => void }) => (
  <>
    <label className="field">
      <span>Banco o emisor</span>
      <input disabled={disabled} value={form.issuer} onChange={(event) => onChange("issuer", event.target.value)} />
    </label>
    <label className="field">
      <span>Nombre de la tarjeta</span>
      <input disabled={disabled} value={form.name} onChange={(event) => onChange("name", event.target.value)} />
    </label>
    <label className="field">
      <span>Cupo (opcional)</span>
      <MoneyInput disabled={disabled} value={form.limit} onValueChange={(digits) => onChange("limit", digits)} />
    </label>
    <label className="field">
      <span>Día de corte</span>
      <input disabled={disabled} min="1" max="31" step="1" type="number" value={form.closingDay} onChange={(event) => onChange("closingDay", event.target.value)} />
    </label>
    <label className="field">
      <span>Día de pago</span>
      <input disabled={disabled} min="1" max="31" step="1" type="number" value={form.dueDay} onChange={(event) => onChange("dueDay", event.target.value)} />
    </label>
  </>
);

/** What the v1.0 amount payment can still cover: the purchases part only; installments are paid per item (S9). */
const purchasesRemaining = (statement: CreditCardStoredStatementView) =>
  (statement.purchasesAmount ?? statement.amount) - (statement.purchasesPaidAmount ?? Math.max(0, statement.paidAmount - (statement.installmentsPaidAmount ?? 0)));

const StatementPaymentForm = ({
  statement,
  onRegistered,
}: {
  statement: CreditCardStoredStatementView;
  onRegistered: (message: string) => Promise<void>;
}) => {
  const [amount, setAmount] = useState("");
  const [paidAt, setPaidAt] = useState(todayInBogota);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // One key per intended payment: a retry after a lost response reuses it so the server stores the payment once.
  const idempotencyKey = useRef<string | null>(null);
  const editPayment = (apply: () => void) => {
    idempotencyKey.current = null;
    apply();
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0 || value > purchasesRemaining(statement)) {
      setError(`El pago debe ser mayor que cero y no puede superar el saldo pendiente (${formatCop(purchasesRemaining(statement))}).`);
      return;
    }

    setSaving(true);
    setError(null);
    idempotencyKey.current ??= newIdempotencyKey();
    try {
      await api.registerCreditCardStatementPayment(
        statement.id,
        { amount: value, paidAt, notes: notes.trim() === "" ? null : notes.trim() },
        { idempotencyKey: idempotencyKey.current },
      );
    } catch (paymentError) {
      setError(errorMessage(paymentError, "No se pudo registrar el pago."));
      setSaving(false);
      return;
    }
    setSaving(false);
    idempotencyKey.current = null;
    setAmount("");
    setNotes("");
    await onRegistered("Pago registrado. No cambia tu disponible del mes: el gasto ya se descontó al comprar.");
  };

  return (
    <details className="credit-card-disclosure">
      <summary>Registrar pago</summary>
      <form aria-label={`Registrar pago del extracto de ${statement.cutoffDate}`} className="credit-card-form" onSubmit={submit}>
        <label className="field">
          <span>Monto del pago</span>
          <MoneyInput disabled={saving} value={amount} onValueChange={(digits) => editPayment(() => setAmount(digits))} />
        </label>
        <label className="field">
          <span>Fecha del pago</span>
          <input disabled={saving} type="date" value={paidAt} onChange={(event) => { const value = event.target.value; editPayment(() => setPaidAt(value)); }} />
        </label>
        <label className="field">
          <span>Nota (opcional)</span>
          <input disabled={saving} maxLength={200} value={notes} onChange={(event) => { const value = event.target.value; editPayment(() => setNotes(value)); }} />
        </label>
        <Button disabled={saving} type="submit">Guardar pago</Button>
      </form>
      {error ? <FeedbackBanner tone="error">{error}</FeedbackBanner> : null}
    </details>
  );
};

/** Reloads whenever it is opened and when the statement it belongs to changes, so it never shows stale or failed data. */
const StatementHistory = ({ creditCardId, version }: { creditCardId: string; version: string }) => {
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<Loadable<CreditCardStatementHistoryView> | null>(null);

  useEffect(() => {
    if (!open) return;
    let ignore = false;
    setHistory((current) => ({ data: current?.data ?? null, error: null, loading: true }));
    void api
      .getCreditCardStatements(creditCardId)
      .then((data) => {
        if (!ignore) setHistory({ data, error: null, loading: false });
      })
      .catch((error) => {
        if (!ignore) setHistory({ data: null, error: errorMessage(error, "No se pudo cargar el historial."), loading: false });
      });
    return () => {
      ignore = true;
    };
  }, [creditCardId, open, version]);

  return (
    <details className="credit-card-disclosure" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Ver historial</summary>
      {history?.loading && !history.data ? <p>Cargando historial...</p> : null}
      {history?.error ? <FeedbackBanner tone="error">{history.error}</FeedbackBanner> : null}
      {history?.data && history.data.statements.length === 0 ? <p>Todavía no hay extractos guardados para esta tarjeta.</p> : null}
      {history?.data?.statements.length ? (
        <ul className="credit-card-history">
          {history.data.statements.map((stored) => (
            <li key={stored.id}>{`Corte ${formatDate(stored.cutoffDate)} · ${formatCop(stored.amount)} · ${statusLabels[stored.status]}`}</li>
          ))}
        </ul>
      ) : null}
    </details>
  );
};

const StatementCard = ({ summary, onRegistered, options }: { summary: CreditCardStatementSummaryView; onRegistered: (message: string) => Promise<void>; options: SourceOptions }) => {
  const statement = summary.closedStatement;
  const canPay = statement.status !== "PAID" && statement.status !== "NO_CHARGES";
  const itemBased = statement.purchases !== undefined;
  const hasUnpaidItems = (statement.purchases ?? []).some((purchase) => !purchase.paid) || (statement.installments ?? []).some((installment) => !installment.paid);
  const { debt } = summary;

  return (
    <article aria-label={`Extracto de ${summary.name}`} className="credit-card-statement stack-sm">
      <div className="credit-card-statement-heading">
        <div>
          <strong>{summary.name}</strong>
          <p>{summary.issuer}</p>
        </div>
        <StatusPill aria-label={`Estado del extracto: ${statusLabels[statement.status]}`} tone={statusTones[statement.status]}>{statusLabels[statement.status]}</StatusPill>
      </div>
      <div className="credit-card-figures">
        <div aria-label="Extracto cerrado" className="credit-card-figure" role="group">
          <span>Extracto cerrado</span>
          <strong>{formatCop(statement.amount)}</strong>
        </div>
        {statement.status !== "NO_CHARGES" ? (
          <>
            <div aria-label="Pagado" className="credit-card-figure" role="group">
              <span>Pagado</span>
              <strong>{formatCop(statement.paidAmount)}</strong>
            </div>
            <div aria-label="Pendiente" className="credit-card-figure credit-card-figure-pending" role="group">
              <span>Pendiente</span>
              <strong>{formatCop(statement.remainingAmount)}</strong>
            </div>
          </>
        ) : null}
      </div>
      {debt ? (
        <div className="credit-card-figures">
          <div aria-label="Deuda total" className="credit-card-figure" role="group">
            <span>Deuda total</span>
            <strong>{formatCop(debt.totalDebt)}</strong>
            <small>{debt.remainingInstallments === 1 ? "1 cuota por pagar" : `${debt.remainingInstallments} cuotas por pagar`}</small>
          </div>
          <div aria-label="A paz y salvo con el extracto" className={`credit-card-figure${debt.paidInFull ? " credit-card-figure-settled" : " credit-card-figure-pending"}`} role="group">
            <span>A paz y salvo con el extracto</span>
            <strong>{debt.paidInFull ? "Sí" : "No"}</strong>
            <small>{debt.paidInFull ? "El extracto del mes está pagado." : "Queda saldo del extracto cerrado."}</small>
          </div>
        </div>
      ) : null}
      <StatementItemLists statement={statement} />
      <dl className="credit-card-facts">
        <div>
          <dt>Periodo</dt>
          <dd>{formatDate(statement.periodStart)} – {formatDate(statement.periodEnd)}</dd>
        </div>
        <div>
          <dt>Fecha límite de pago</dt>
          <dd>{formatDate(statement.dueDate)}</dd>
        </div>
        <div>
          <dt>Ciclo en curso</dt>
          <dd>{formatCop(summary.inProgressCycle.amount)} · corta el {formatDate(summary.inProgressCycle.cutoffDate)}</dd>
        </div>
      </dl>
      {statement.payments.length ? (
        <div className="stack-sm">
          <p className="credit-card-subtitle">Pagos</p>
          <ul aria-label="Pagos del extracto" className="credit-card-payments">
            {statement.payments.map((payment) => (
              <li key={payment.id}>
                <span>{formatDate(payment.paidAt)}</span>
                <span>{payment.notes ?? ""}</span>
                <strong>{formatCop(payment.amount)}</strong>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {canPay && itemBased && hasUnpaidItems ? <StatementItemPaymentForm onRegistered={onRegistered} options={options} statement={statement} /> : null}
      {canPay && !itemBased && purchasesRemaining(statement) > 0 ? <StatementPaymentForm onRegistered={onRegistered} statement={statement} /> : null}
      <StatementHistory creditCardId={summary.creditCardId} version={`${statement.id}:${statement.paidAmount}:${statement.status}`} />
    </article>
  );
};

export const CreditCardsPage = () => {
  const [cardsState, setCardsState] = useState<Loadable<CreditCardView[]>>(initialState);
  const [statementState, setStatementState] = useState<Loadable<CreditCardStatementSummaryListView>>(initialState);
  const [newCard, setNewCard] = useState<CardForm>(emptyCardForm);
  const [editCards, setEditCards] = useState<Record<string, CardForm>>({});
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  // Bumped after every change so the installment purchase lists reload.
  const [version, setVersion] = useState(0);
  const sourceOptions = useSourceOptions();
  const reloadSources = sourceOptions.reload;

  const applyCards = (cards: CreditCardView[]) => {
    setCardsState({ data: cards, error: null, loading: false });
    setEditCards(Object.fromEntries(cards.map((card) => [card.id, cardFormFromView(card)])));
  };

  useEffect(() => {
    let ignore = false;

    void api
      .getCurrentCreditCardStatements()
      .then((data) => {
        if (!ignore) setStatementState({ data, error: null, loading: false });
      })
      .catch((error) => {
        if (!ignore) setStatementState({ data: null, error: errorMessage(error, "No se pudieron cargar los extractos."), loading: false });
      });

    void api
      .getCreditCards("all")
      .then((data) => {
        if (!ignore) applyCards(data);
      })
      .catch((error) => {
        if (!ignore) setCardsState({ data: null, error: errorMessage(error, "No se pudieron cargar las tarjetas."), loading: false });
      });

    return () => {
      ignore = true;
    };
  }, []);

  const refresh = async (success: string) => {
    setMessage(null);
    setMutationError(null);
    try {
      const [cards, statements] = await Promise.all([api.getCreditCards("all"), api.getCurrentCreditCardStatements()]);
      applyCards(cards);
      setStatementState({ data: statements, error: null, loading: false });
      setVersion((current) => current + 1);
      reloadSources();
      setMessage(success);
    } catch (error) {
      setMessage(success);
      setMutationError(`El cambio se guardó, pero no se pudo actualizar la información. ${errorMessage(error, "Recargá la página.")}`);
    }
  };

  const completeMutation = async (action: () => Promise<unknown>, success: string) => {
    setSubmitting(true);
    setMessage(null);
    setMutationError(null);

    try {
      await action();
    } catch (error) {
      setMutationError(errorMessage(error, "No se pudo guardar la tarjeta."));
      setSubmitting(false);
      return false;
    }

    await refresh(success);
    setSubmitting(false);
    return true;
  };

  const createCard = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = cardInput(newCard);
    if (!validCardInput(input)) {
      setMutationError(validationMessage);
      return;
    }
    if (await completeMutation(() => api.createCreditCard(input), "Tarjeta creada.")) setNewCard(emptyCardForm());
  };

  const updateCard = async (card: CreditCardView) => {
    const input = cardInput(editCards[card.id] ?? emptyCardForm());
    if (!validCardInput(input)) {
      setMutationError(validationMessage);
      return;
    }
    await completeMutation(() => api.updateCreditCard(card.id, input), "Tarjeta actualizada.");
  };

  const changeLifecycle = async (card: CreditCardView) => {
    await completeMutation(
      () => (card.active ? api.inactivateCreditCard(card.id) : api.activateCreditCard(card.id)),
      card.active ? "Tarjeta desactivada." : "Tarjeta reactivada.",
    );
  };

  const statements = statementState.data?.cards ?? [];
  const pendingTotal = statements.reduce((total, summary) => total + summary.closedStatement.remainingAmount, 0);
  const inProgressTotal = statements.reduce((total, summary) => total + summary.inProgressCycle.amount, 0);
  const activeCards = (cardsState.data ?? []).filter((card) => card.active);
  const hasNoCards = !cardsState.loading && !cardsState.error && cardsState.data?.length === 0;

  const createForm = (
    <form aria-label="Crear tarjeta" className="credit-card-form" onSubmit={createCard}>
      <CardFormFields disabled={submitting} form={newCard} onChange={(field, value) => setNewCard((current) => ({ ...current, [field]: value }))} />
      <Button disabled={submitting} type="submit">Crear tarjeta</Button>
    </form>
  );

  return (
    <section className="page stack-lg">
      <header className="page-header">
        <div>
          <p className="eyebrow">Deuda con el banco</p>
          <h1>Tarjetas de crédito</h1>
          <p>Revisá tus extractos, registrá los pagos y administrá tus tarjetas.</p>
        </div>
      </header>

      {message ? <FeedbackBanner tone="success">{message}</FeedbackBanner> : null}
      {mutationError ? <FeedbackBanner tone="error">{mutationError}</FeedbackBanner> : null}

      {hasNoCards ? (
        <Card aria-label="Sin tarjetas" className="stack-md">
          <SectionHeader
            description="Creá tu primera tarjeta con su día de corte y de pago. Después, al registrar un gasto en Mes activo, elegí la tarjeta y acá vas a ver el extracto de cada corte para registrar sus pagos."
            title="Todavía no tenés tarjetas"
          />
          {createForm}
        </Card>
      ) : null}

      {statementState.loading ? <p>Cargando extractos...</p> : null}
      {statementState.error ? <FeedbackBanner tone="error">{statementState.error}</FeedbackBanner> : null}

      {statements.length > 0 ? (
        <Card aria-label="Extractos" className="stack-md">
          <SectionHeader
            description="El extracto cerrado se guarda con su monto al cortar. Pagarlo no cambia tu disponible del mes: el gasto ya se descontó al comprar."
            title="Extractos"
          />
          <div className="credit-card-summary">
            <section aria-label="Pendiente por pagar" className={`credit-card-summary-item${pendingTotal > 0 ? " credit-card-figure-pending" : ""}`}>
              <span>Pendiente por pagar</span>
              <strong>{formatCop(pendingTotal)}</strong>
              <small>Saldo de los extractos cerrados</small>
            </section>
            <section aria-label="Ciclo en curso" className="credit-card-summary-item">
              <span>Ciclo en curso</span>
              <strong>{formatCop(inProgressTotal)}</strong>
              <small>Consumos desde el último corte</small>
            </section>
          </div>
          <div className="credit-card-statement-grid">
            {statements.map((summary) => (
              <StatementCard key={summary.creditCardId} onRegistered={refresh} options={sourceOptions} summary={summary} />
            ))}
          </div>
        </Card>
      ) : null}

      {activeCards.length > 0 ? (
        <Card aria-label="Compras a cuotas" className="stack-md">
          <SectionHeader
            description="Registrá una compra en 2 o más cuotas sin intereses: no resta del mes al registrarla. Cada cuota se cobra en el extracto de su corte y la pagás eligiendo de dónde sale la plata."
            title="Compras a cuotas"
          />
          {activeCards.map((card) => (
            <InstallmentPurchasesSection card={card} key={card.id} onChanged={refresh} options={sourceOptions} version={version} />
          ))}
        </Card>
      ) : null}

      {!hasNoCards ? (
        <Card aria-label="Tus tarjetas" className="stack-md">
          <SectionHeader description="Creá, editá, desactivá o reactivá tus tarjetas." title="Tus tarjetas" />
          {cardsState.loading ? <p>Cargando tarjetas...</p> : null}
          {cardsState.error ? (
            <>
              <FeedbackBanner tone="error">{cardsState.error}</FeedbackBanner>
              <p>Los extractos siguen visibles aunque no se pudo cargar el listado de tarjetas.</p>
            </>
          ) : null}

          {cardsState.data?.length ? (
            <div className="stack-sm">
              {cardsState.data.map((card) => {
                const form = editCards[card.id] ?? emptyCardForm();
                const updateForm = (field: keyof CardForm, value: string) => {
                  setEditCards((current) => ({ ...current, [card.id]: { ...form, [field]: value } }));
                };

                return (
                  <article aria-label={`Tarjeta ${card.name}`} className="credit-card-item stack-sm" key={card.id}>
                    <div className="credit-card-statement-heading">
                      <div>
                        <strong>{card.name}</strong>
                        <p>
                          {card.issuer} · {card.limit === null ? "Sin cupo registrado" : `Cupo: ${formatCop(card.limit)}`} · Corte día {card.closingDay} · Pago día {card.dueDay}
                        </p>
                      </div>
                      <StatusPill aria-label={`Estado de la tarjeta: ${card.active ? "Activa" : "Inactiva"}`} tone={card.active ? "success" : "neutral"}>{card.active ? "Activa" : "Inactiva"}</StatusPill>
                    </div>
                    <details className="credit-card-disclosure">
                      <summary>Editar tarjeta</summary>
                      <form aria-label={`Editar ${card.name}`} className="credit-card-form" onSubmit={(event) => { event.preventDefault(); void updateCard(card); }}>
                        <CardFormFields disabled={submitting} form={form} onChange={updateForm} />
                        <Button disabled={submitting} type="submit">Guardar cambios</Button>
                      </form>
                    </details>
                    <div>
                      <Button disabled={submitting} onClick={() => void changeLifecycle(card)} type="button" variant="tertiary">
                        {card.active ? "Desactivar" : "Reactivar"}
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : null}

          {cardsState.data?.length ? (
            <>
              <h2 className="credit-card-subtitle">Agregar otra tarjeta</h2>
              {createForm}
            </>
          ) : null}
        </Card>
      ) : null}
    </section>
  );
};
