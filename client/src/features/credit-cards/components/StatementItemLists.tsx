import { StatusPill } from "../../../components/ui";
import { formatCop } from "../../../lib/money";
import type { CreditCardStoredStatementView } from "../../../types";
import { installmentLabel, sourceLabels } from "../model";

/** Single-installment purchases and installments of a closed statement, separately, with totals and paid marks (S9). */
export const StatementItemLists = ({ statement }: { statement: CreditCardStoredStatementView }) => {
  const purchases = statement.purchases ?? [];
  const installments = statement.installments ?? [];

  return (
    <>
      {purchases.length > 0 ? (
        <div className="stack-sm">
          <p className="credit-card-subtitle">Compras a una cuota</p>
          <ul aria-label="Compras a una cuota del extracto" className="credit-card-items">
            {purchases.map((purchase) => {
              const label = purchase.description ?? "Compra sin descripción";
              return (
                <li key={purchase.id}>
                  <span>{label}</span>
                  <strong>{formatCop(purchase.amount)}</strong>
                  <StatusPill aria-label={`Estado de ${label}: ${purchase.paid ? "Pagada" : "Pendiente"}`} tone={purchase.paid ? "success" : "warning"}>{purchase.paid ? "Pagada" : "Pendiente"}</StatusPill>
                </li>
              );
            })}
          </ul>
          <p className="credit-card-total">{`Total de compras: ${formatCop(statement.purchasesAmount ?? purchases.reduce((sum, purchase) => sum + purchase.amount, 0))}`}</p>
        </div>
      ) : null}
      {installments.length > 0 ? (
        <div className="stack-sm">
          <p className="credit-card-subtitle">Cuotas del extracto</p>
          <ul aria-label="Cuotas del extracto" className="credit-card-items">
            {installments.map((installment) => {
              const label = installmentLabel(installment);
              const state = installment.paid ? (installment.paymentSource ? `Pagada · ${sourceLabels[installment.paymentSource].replace(" (fuera de la app)", "")}` : "Pagada") : "Pendiente";
              return (
                <li key={installment.id}>
                  <span>{label}</span>
                  <strong>{formatCop(installment.amount)}</strong>
                  <StatusPill aria-label={`Estado de ${label}: ${state}`} tone={installment.paid ? "success" : "warning"}>{state}</StatusPill>
                </li>
              );
            })}
          </ul>
          <p className="credit-card-total">{`Total de cuotas: ${formatCop(statement.installmentsAmount ?? installments.reduce((sum, installment) => sum + installment.amount, 0))}`}</p>
        </div>
      ) : null}
    </>
  );
};
