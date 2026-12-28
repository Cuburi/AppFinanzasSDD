import { useEffect, useState } from "react";

import { Button, Card, FeedbackBanner, SectionHeader } from "../components/ui";
import { api } from "../lib/api";
import { formatBusinessDate } from "../lib/businessDate";
import { formatCop } from "../lib/money";
import { CardManagement, CreateCardForm } from "../features/credit-cards/components/CardManagement";
import { CardOverview } from "../features/credit-cards/components/CardOverview";
import { InstallmentPurchasesSection } from "../features/credit-cards/components/InstallmentPurchasesSection";
import { PaymentDrawer, type PaymentTarget } from "../features/credit-cards/components/PaymentDrawer";
import { canPayStatement, errorMessage, todayInBogota } from "../features/credit-cards/model";
import { useIsPhone } from "../features/credit-cards/useIsPhone";
import { useSourceOptions } from "../features/credit-cards/useSourceOptions";
import type { CreateCreditCardInput, CreditCardStatementSummaryListView, CreditCardStatementSummaryView, CreditCardView } from "../types";

type Loadable<T> = {
  data: T | null;
  error: string | null;
  loading: boolean;
};

const initialState = <T,>(): Loadable<T> => ({ data: null, error: null, loading: true });

type OpenDrawer = { target: PaymentTarget; trigger: HTMLElement | null };

export const CreditCardsPage = () => {
  const [cardsState, setCardsState] = useState<Loadable<CreditCardView[]>>(initialState);
  const [statementState, setStatementState] = useState<Loadable<CreditCardStatementSummaryListView>>(initialState);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [managing, setManaging] = useState(false);
  const [drawer, setDrawer] = useState<OpenDrawer | null>(null);
  // Bumped after every change so the installment purchase lists reload.
  const [version, setVersion] = useState(0);
  const sourceOptions = useSourceOptions();
  const reloadSources = sourceOptions.reload;
  const isPhone = useIsPhone();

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
        if (!ignore) setCardsState({ data, error: null, loading: false });
      })
      .catch((error) => {
        if (!ignore) setCardsState({ data: null, error: errorMessage(error, "No se pudieron cargar las tarjetas."), loading: false });
      });

    return () => {
      ignore = true;
    };
  }, []);

  /** Reloads cards, statements and balances after a change. A payment shows its own success in the drawer, so it passes no message. */
  const refresh = async (success: string | null) => {
    setMessage(null);
    setMutationError(null);
    try {
      const [cards, statements] = await Promise.all([api.getCreditCards("all"), api.getCurrentCreditCardStatements()]);
      setCardsState({ data: cards, error: null, loading: false });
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

  const createCard = (input: CreateCreditCardInput) => completeMutation(() => api.createCreditCard(input), "Tarjeta creada.");

  const updateCard = async (card: CreditCardView, input: CreateCreditCardInput) => {
    await completeMutation(() => api.updateCreditCard(card.id, input), "Tarjeta actualizada.");
  };

  const changeLifecycle = async (card: CreditCardView) => {
    await completeMutation(
      () => (card.active ? api.inactivateCreditCard(card.id) : api.activateCreditCard(card.id)),
      card.active ? "Tarjeta desactivada." : "Tarjeta reactivada.",
    );
  };

  const payStatement = (summary: CreditCardStatementSummaryView, trigger: HTMLElement) =>
    setDrawer({ target: { kind: "statement", cardId: summary.creditCardId, cardName: summary.name, statement: summary.closedStatement }, trigger });

  const statements = statementState.data?.cards ?? [];
  const activeCards = (cardsState.data ?? []).filter((card) => card.active);
  const hasNoCards = !cardsState.loading && !cardsState.error && cardsState.data?.length === 0;
  const today = todayInBogota();
  const firstPayable = statements.find((summary) => canPayStatement(summary.closedStatement));

  const createForm = <CreateCardForm disabled={submitting} onInvalid={setMutationError} onSubmit={createCard} />;

  return (
    <section className="page stack-lg">
      <header className="page-header">
        <div>
          <p className="eyebrow">Deuda con el banco</p>
          <h1>Tarjetas de crédito</h1>
          <p>Qué debés, para cuándo y cómo pagarlo.</p>
        </div>
        {!hasNoCards ? (
          <Button aria-controls="credit-card-management" aria-expanded={managing} onClick={() => setManaging((current) => !current)} type="button" variant="secondary">Gestionar tarjetas</Button>
        ) : null}
      </header>

      {message ? <FeedbackBanner tone="success">{message}</FeedbackBanner> : null}
      {mutationError ? <FeedbackBanner tone="error">{mutationError}</FeedbackBanner> : null}
      {cardsState.error ? <FeedbackBanner tone="error">{cardsState.error}</FeedbackBanner> : null}

      {hasNoCards ? (
        <Card aria-label="Sin tarjetas" className="stack-md">
          <SectionHeader
            description="Creá tu primera tarjeta con su día de corte y de pago. Después, al registrar un gasto en Mes activo, elegí la tarjeta y acá vas a ver cuánto debés y para cuándo."
            title="Todavía no tenés tarjetas"
          />
          {createForm}
        </Card>
      ) : null}

      {managing && !hasNoCards ? (
        <Card aria-label="Tus tarjetas" className="stack-md" id="credit-card-management">
          <SectionHeader description="Creá, editá, desactivá o reactivá tus tarjetas." title="Tus tarjetas" />
          <CardManagement
            cards={cardsState.data}
            disabled={submitting}
            error={cardsState.error}
            loading={cardsState.loading}
            onChangeLifecycle={changeLifecycle}
            onCreate={createCard}
            onInvalid={setMutationError}
            onUpdate={updateCard}
          />
        </Card>
      ) : null}

      {statementState.loading ? <p>Cargando extractos...</p> : null}
      {statementState.error ? <FeedbackBanner tone="error">{statementState.error}</FeedbackBanner> : null}

      {statements.length > 0 ? (
        <div className="credit-card-overviews">
          {statements.map((summary) => (
            <CardOverview
              historyVersion={`${summary.closedStatement.id}:${summary.closedStatement.paidAmount}:${summary.closedStatement.status}`}
              key={summary.creditCardId}
              onPay={payStatement}
              showPay={!(isPhone && firstPayable?.creditCardId === summary.creditCardId)}
              summary={summary}
              today={today}
            />
          ))}
        </div>
      ) : null}

      {activeCards.length > 0 ? (
        <Card aria-label="Compras a cuotas" className="stack-md">
          <SectionHeader
            description="Registrá una compra en 2 o más cuotas sin intereses: no resta del mes al registrarla. Cada cuota se cobra en el extracto de su corte; también podés saldar una compra entera."
            title="Compras a cuotas"
          />
          {activeCards.map((card) => (
            <InstallmentPurchasesSection
              card={card}
              key={card.id}
              onChanged={refresh}
              onPayOff={(owner, purchase, trigger) => setDrawer({ target: { kind: "payoff", cardId: owner.id, cardName: owner.name, purchase }, trigger })}
              version={version}
            />
          ))}
        </Card>
      ) : null}

      {isPhone && firstPayable ? (
        <div className="credit-card-sticky">
          <span>
            <small>{`Debés antes del ${formatBusinessDate(firstPayable.closedStatement.dueDate, { day: "numeric", month: "short" })}`}</small>
            <strong>{formatCop(firstPayable.closedStatement.remainingAmount)}</strong>
          </span>
          <Button aria-label={`Pagar ${formatCop(firstPayable.closedStatement.remainingAmount)} · ${firstPayable.name}`} onClick={(event) => payStatement(firstPayable, event.currentTarget)} type="button">Pagar</Button>
        </div>
      ) : null}

      {drawer ? <PaymentDrawer onClose={() => setDrawer(null)} onPaid={() => refresh(null)} options={sourceOptions} target={drawer.target} trigger={drawer.trigger} /> : null}
    </section>
  );
};
