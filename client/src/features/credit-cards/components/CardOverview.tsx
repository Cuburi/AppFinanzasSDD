import { Button, StatusPill } from "../../../components/ui";
import { formatBusinessDate } from "../../../lib/businessDate";
import { formatCop } from "../../../lib/money";
import type { CreditCardStatementSummaryView } from "../../../types";
import { canPayStatement, daysBetween, issuerArt, monthName, networkOf, pendingSplit, pluralize, statusLabels, statusTones } from "../model";
import { StatementDetail } from "./StatementDetail";

const formatDate = (value: string) => formatBusinessDate(value, { day: "numeric", month: "short", year: "numeric" });
const formatShort = (value: string) => formatBusinessDate(value, { day: "numeric", month: "short" });

/** "faltan 6 días", "vence hoy" or, past the due date, the wording of an overdue statement. */
const dueWording = (dueDate: string, today: string, overdue: boolean) => {
  const days = daysBetween(today, dueDate);
  if (overdue || days < 0) return { late: true as const, text: `· venció el ${formatDate(dueDate)}${days < 0 ? ` (hace ${-days} ${pluralize(-days, "día", "días")})` : ""}` };
  const relative = days === 0 ? "vence hoy" : days === 1 ? "falta 1 día" : `faltan ${days} días`;
  return { late: false as const, text: `antes del ${formatDate(dueDate)} · ${relative}` };
};

/** Real-plastic illustration of the card (decorative): the issuer gradient, a chip and the status chip. */
const Plastic = ({ summary, plasticStatus }: { summary: CreditCardStatementSummaryView; plasticStatus: string }) => {
  const { closedStatement: statement } = summary;
  const network = networkOf(summary);
  return (
    <div aria-hidden="true" className={`credit-card-plastic credit-card-plastic-${issuerArt(summary.issuer)}`}>
      <div className="credit-card-plastic-top">
        <span className="credit-card-plastic-issuer">{summary.issuer}</span>
        <svg aria-hidden="true" fill="none" focusable="false" height="26" stroke="currentColor" strokeLinecap="round" strokeWidth="2" viewBox="0 0 26 26" width="26">
          <path d="M8 6c3 4 3 10 0 14M13 3.5c4.5 5.5 4.5 13.5 0 19M18 1c6 7 6 17 0 24" />
        </svg>
      </div>
      <div className="credit-card-plastic-mid">
        <span className="credit-card-plastic-chip" />
        <span className="credit-card-plastic-dots">•••• ••••</span>
      </div>
      <StatusPill aria-label={`Estado en la tarjeta: ${plasticStatus}`} className="credit-card-plastic-status" tone={statusTones[statement.status]}>{plasticStatus}</StatusPill>
      <div className="credit-card-plastic-bottom">
        <div>
          <div className="credit-card-plastic-name">{summary.name}</div>
          <div className="credit-card-plastic-cycle">{`Corte ${formatShort(statement.cutoffDate)} · Vence ${formatShort(statement.dueDate)}`}</div>
        </div>
        {network === "visa" ? <span className="credit-card-plastic-visa">VISA</span> : network === "mastercard" ? <span className="credit-card-plastic-mc"><i /><i /></span> : null}
      </div>
    </div>
  );
};

/** One card: plastic with its status, "Debés $X antes del …", Compras · Cuotas, the total debt and a single Pagar (S7, S8). */
export const CardOverview = ({
  historyVersion,
  onPay,
  showPay,
  summary,
  today,
}: {
  historyVersion: string;
  onPay: (summary: CreditCardStatementSummaryView, trigger: HTMLElement) => void;
  /** False when the Pagar of this card lives in the sticky bottom bar (phones). */
  showPay: boolean;
  summary: CreditCardStatementSummaryView;
  today: string;
}) => {
  const { closedStatement: statement, debt, inProgressCycle } = summary;
  const payable = canPayStatement(statement);
  const settled = statement.status === "PAID";
  const noCharges = statement.status === "NO_CHARGES";
  const due = dueWording(statement.dueDate, today, statement.status === "OVERDUE");
  const split = pendingSplit(statement);
  const itemBased = statement.purchases !== undefined;
  const nextInstallmentsAmount = inProgressCycle.installmentsAmount ?? 0;
  const plasticStatus = noCharges
    ? "Sin cargos en este corte"
    : settled
      ? `A paz y salvo con el extracto de ${monthName(statement.cutoffDate)}`
      : due.late
        ? `Vencido · venció el ${formatShort(statement.dueDate)}`
        : `${statusLabels[statement.status]} · vence ${formatShort(statement.dueDate)}`;

  return (
    <article aria-label={`Extracto de ${summary.name}`} className="credit-card-row-layout">
      <Plastic plasticStatus={plasticStatus} summary={summary} />
      <div className="credit-card-info">
        <div className="credit-card-info-head">
          <h2 id={`card-heading-${summary.creditCardId}`} tabIndex={-1}>{summary.name}</h2>
          <StatusPill aria-label={`Estado del extracto: ${statusLabels[statement.status]}`} tone={statusTones[statement.status]}>{statusLabels[statement.status]}</StatusPill>
        </div>

        {settled || noCharges ? (
          <div aria-label="Cuánto debés y para cuándo" className="credit-card-lead credit-card-lead-ok" role="group">
            <strong className="credit-card-lead-amount">{settled ? "A paz y salvo" : "Sin cargos en este corte"}</strong>{" "}
            <span>{settled ? `Pagaste el extracto de ${monthName(statement.cutoffDate)}.` : `No hubo consumos ni cuotas en el extracto de ${monthName(statement.cutoffDate)}.`}</span>
          </div>
        ) : (
          <div aria-label="Cuánto debés y para cuándo" className={`credit-card-lead${due.late ? " credit-card-lead-late" : ""}`} role="group">
            Debés{" "}
            <strong className="credit-card-lead-amount">{formatCop(statement.remainingAmount)}</strong>{" "}
            <span>{due.text}</span>
          </div>
        )}

        {payable ? (
          <div aria-label="Compras y cuotas" className="credit-card-split" role="group">
            Compras <strong>{formatCop(split.purchases)}</strong>
            {itemBased ? (
              <>
                {" "}· Cuotas <strong>{formatCop(split.installments)}</strong>
              </>
            ) : null}
          </div>
        ) : null}
        {payable && statement.paidAmount > 0 ? <p className="credit-card-hint">{`Ya pagaste ${formatCop(statement.paidAmount)} de ${formatCop(statement.amount)} del extracto.`}</p> : null}

        {settled || noCharges ? (
          <>
            <p className="credit-card-hint">{nextInstallmentsAmount > 0 ? `Próximo corte ${formatDate(inProgressCycle.cutoffDate)} · cuotas ${formatCop(nextInstallmentsAmount)}` : `Próximo corte ${formatDate(inProgressCycle.cutoffDate)} · sin cuotas por venir`}</p>
            {inProgressCycle.installments && inProgressCycle.installments.length > 0 ? (
              <ul aria-label="Cuotas del próximo corte" className="credit-card-upnext">
                {inProgressCycle.installments.map((installment) => (
                  <li key={installment.id}>
                    <span>{`${installment.description} · cuota ${installment.number} de ${installment.installmentCount}`}</span>
                    <strong>{formatCop(installment.amount)}</strong>
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ) : null}

        {debt ? (
          <div aria-label="Deuda total" className="credit-card-debt" role="group">
            <span>
              Deuda total <small>(extracto + cuotas que faltan)</small>
              <small className="credit-card-debt-installments">{debt.remainingInstallments === 0 ? "No quedan cuotas por pagar" : debt.remainingInstallments === 1 ? "1 cuota por pagar" : `${debt.remainingInstallments} cuotas por pagar`}</small>
            </span>
            <strong>{formatCop(debt.totalDebt)}</strong>
          </div>
        ) : null}

        {payable && showPay ? (
          <Button aria-label={`Pagar ${formatCop(statement.remainingAmount)} · ${summary.name}`} className="credit-card-pay" onClick={(event) => onPay(summary, event.currentTarget)} type="button">
            {`Pagar ${formatCop(statement.remainingAmount)}`}
          </Button>
        ) : null}

        <StatementDetail creditCardId={summary.creditCardId} historyVersion={historyVersion} summary={summary} />
      </div>
    </article>
  );
};
