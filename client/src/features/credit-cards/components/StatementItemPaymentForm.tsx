import { formatBusinessDate } from "../../../lib/businessDate";
import { formatCop } from "../../../lib/money";
import type { CreditCardStoredStatementView } from "../../../types";
import { installmentLabel, monthName, unpaidInstallments, unpaidPurchases } from "../model";

const lockedReason = "Se cobran sí o sí en este corte";

/**
 * Step "Qué pagás" of a statement payment (S9, L19): the whole statement comes selected. The installments of the cutoff are always
 * included and locked, because the bank charges them anyway; "Pagar solo una parte" only unlocks the single purchases.
 */
export const StatementItemsStep = ({
  disabled,
  onPartialChange,
  onTogglePurchase,
  partial,
  selectedPurchaseIds,
  statement,
  total,
}: {
  disabled: boolean;
  onPartialChange: (partial: boolean) => void;
  onTogglePurchase: (id: string) => void;
  partial: boolean;
  selectedPurchaseIds: string[];
  statement: CreditCardStoredStatementView;
  total: number;
}) => {
  const purchases = unpaidPurchases(statement);
  const installments = unpaidInstallments(statement);
  const left = statement.remainingAmount - total;

  return (
    <>
      {purchases.length > 0 ? (
        <div className="credit-card-slip">
          <label className="credit-card-check">
            <input aria-describedby="partial-hint" aria-label="Pagar solo una parte" checked={partial} disabled={disabled} onChange={(event) => onPartialChange(event.target.checked)} type="checkbox" />
            <span>
              <strong>Pagar solo una parte</strong>
              <small id="partial-hint">{partial ? "Desmarcá las compras que no pagás ahora. Las cuotas se pagan siempre." : "Ahora pagás el extracto completo."}</small>
            </span>
          </label>
        </div>
      ) : null}

      {purchases.length > 0 ? (
        <section aria-labelledby="statement-purchases" className="stack-sm">
          <div className="credit-card-group-heading">
            <h3 id="statement-purchases">Compras del extracto</h3>
            <span>{formatCop(purchases.reduce((sum, purchase) => sum + purchase.amount, 0))}</span>
          </div>
          <div className="credit-card-panel">
            {purchases.map((purchase) => (
              <label className="credit-card-row credit-card-row-select" key={purchase.id}>
                <input
                  aria-label={`${purchase.description ?? "Compra sin descripción"} · ${formatCop(purchase.amount)}`}
                  checked={selectedPurchaseIds.includes(purchase.id)}
                  disabled={disabled || !partial}
                  onChange={() => onTogglePurchase(purchase.id)}
                  type="checkbox"
                />
                <span className="credit-card-row-text">
                  <strong>{purchase.description ?? "Compra sin descripción"}</strong>
                  <small>{`Compra a 1 cuota · ${formatBusinessDate(purchase.occurredAt.slice(0, 10), { day: "numeric", month: "short" })}`}</small>
                </span>
                <strong className="credit-card-amount">{formatCop(purchase.amount)}</strong>
              </label>
            ))}
          </div>
        </section>
      ) : null}

      {installments.length > 0 ? (
        <section aria-labelledby="statement-installments" className="stack-sm">
          <div className="credit-card-group-heading">
            <h3 id="statement-installments">Cuotas de este corte</h3>
            <span>{formatCop(installments.reduce((sum, installment) => sum + installment.amount, 0))}</span>
          </div>
          <div className="credit-card-panel">
            {installments.map((installment) => (
              <label className="credit-card-row credit-card-row-select" key={installment.id}>
                <input
                  aria-describedby={`locked-${installment.id}`}
                  aria-label={`${installmentLabel(installment)} · ${formatCop(installment.amount)}`}
                  checked
                  disabled
                  readOnly
                  type="checkbox"
                />
                <span className="credit-card-row-text">
                  <strong>{installment.description}</strong>
                  <small>{`Cuota ${installment.number} de ${installment.installmentCount}`}</small>
                  <small className="credit-card-locked" id={`locked-${installment.id}`}>{lockedReason}</small>
                </span>
                <strong className="credit-card-amount">{formatCop(installment.amount)}</strong>
              </label>
            ))}
          </div>
        </section>
      ) : null}

      <div aria-label="Total a pagar" className="credit-card-slip" role="group">
        <div className="credit-card-sumline">
          <span>Total a pagar</span>
          <strong className="credit-card-total-amount">{formatCop(total)}</strong>
        </div>
        <p className="credit-card-hint">{left > 0 ? `Quedan ${formatCop(left)} sin pagar en el extracto.` : `Cubre todo el extracto de ${monthName(statement.cutoffDate)}.`}</p>
      </div>
    </>
  );
};
