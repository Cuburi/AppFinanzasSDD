import { useEffect, useState } from "react";

import { FeedbackBanner } from "../../../components/ui";
import { api } from "../../../lib/api";
import { formatBusinessDate } from "../../../lib/businessDate";
import { formatCop } from "../../../lib/money";
import type { CreditCardStatementHistoryView, CreditCardStatementSummaryView } from "../../../types";
import { errorMessage, statusLabels } from "../model";
import { StatementItemLists } from "./StatementItemLists";

const formatDate = (value: string) => formatBusinessDate(value, { day: "numeric", month: "short", year: "numeric" });

/** History reads as a record of what happened, so a settled statement says "Pagado". */
const historyLabel = (status: CreditCardStatementHistoryView["statements"][number]["status"]) => (status === "PAID" ? "Pagado" : statusLabels[status]);

type Loadable<T> = { data: T | null; error: string | null; loading: boolean };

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
            <li key={stored.id}>{`Corte ${formatDate(stored.cutoffDate)} · ${formatCop(stored.amount)} · ${historyLabel(stored.status)}`}</li>
          ))}
        </ul>
      ) : null}
    </details>
  );
};

/** Everything a statement has that the headline leaves out: figures, items, period, payments and history. Secondary, closed by default. */
export const StatementDetail = ({ creditCardId, historyVersion, summary }: { creditCardId: string; historyVersion: string; summary: CreditCardStatementSummaryView }) => {
  const { closedStatement: statement } = summary;

  return (
    <>
      <details className="credit-card-disclosure">
        <summary>Ver detalle del extracto</summary>
        <div className="stack-sm">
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
                <div aria-label="Pendiente" className="credit-card-figure" role="group">
                  <span>Pendiente</span>
                  <strong>{formatCop(statement.remainingAmount)}</strong>
                </div>
              </>
            ) : null}
          </div>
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
        </div>
      </details>
      <StatementHistory creditCardId={creditCardId} version={historyVersion} />
    </>
  );
};
