import { useRef, useState } from "react";

import { Button, FeedbackBanner } from "../../../components/ui";
import { api } from "../../../lib/api";
import { formatCop } from "../../../lib/money";
import type { CreditCardStoredStatementView, RegisterCreditCardItemPaymentInput } from "../../../types";
import { emptySourceDraft, errorMessage, installmentLabel, newIdempotencyKey, sourceFromDraft, todayInBogota, type SourceDraft } from "../model";
import type { SourceOptions } from "../useSourceOptions";
import { PaymentSourceFields } from "./PaymentSourceFields";

const successMessage = "Pago registrado. Las compras a una cuota no cambian tu disponible del mes (ya se descontaron al comprar); cada cuota descontó de la fuente que elegiste.";

/** Pays a closed statement by ticking the unpaid items it covers; only installments ask for a source (S4, S9). */
export const StatementItemPaymentForm = ({
  onRegistered,
  options,
  statement,
}: {
  onRegistered: (message: string) => Promise<void>;
  options: SourceOptions;
  statement: CreditCardStoredStatementView;
}) => {
  const purchases = (statement.purchases ?? []).filter((purchase) => !purchase.paid);
  const installments = (statement.installments ?? []).filter((installment) => !installment.paid);
  const [purchaseIds, setPurchaseIds] = useState<string[]>([]);
  const [sources, setSources] = useState<Record<string, SourceDraft>>({});
  const [paidAt, setPaidAt] = useState(todayInBogota);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // One key per intended payment: a retry after a lost response reuses it; any edit makes it a different payment.
  const idempotencyKey = useRef<string | null>(null);
  const edit = (apply: () => void) => {
    idempotencyKey.current = null;
    apply();
  };

  const total =
    purchases.filter((purchase) => purchaseIds.includes(purchase.id)).reduce((sum, purchase) => sum + purchase.amount, 0) +
    installments.filter((installment) => installment.id in sources).reduce((sum, installment) => sum + installment.amount, 0);

  const togglePurchase = (id: string) => edit(() => setPurchaseIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id])));
  const toggleInstallment = (id: string) =>
    edit(() =>
      setSources((current) => {
        if (id in current) return Object.fromEntries(Object.entries(current).filter(([key]) => key !== id));
        return { ...current, [id]: emptySourceDraft() };
      }),
    );

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const selected = installments.filter((installment) => installment.id in sources);
    if (purchaseIds.length + selected.length === 0) {
      setError("Selecciona al menos una compra o una cuota para pagar.");
      return;
    }
    if (paidAt > todayInBogota()) {
      setError("La fecha del pago no puede ser futura.");
      return;
    }
    const payload: RegisterCreditCardItemPaymentInput = { paidAt, purchaseMovementIds: purchases.filter((purchase) => purchaseIds.includes(purchase.id)).map((purchase) => purchase.id), installments: [] };
    for (const installment of selected) {
      const resolved = sourceFromDraft(sources[installment.id]!, installmentLabel(installment));
      if ("error" in resolved) {
        setError(resolved.error);
        return;
      }
      payload.installments.push({ installmentId: installment.id, source: resolved.source });
    }

    setSaving(true);
    setError(null);
    idempotencyKey.current ??= newIdempotencyKey();
    try {
      await api.registerCreditCardItemPayment(statement.id, payload, { idempotencyKey: idempotencyKey.current });
    } catch (paymentError) {
      setError(errorMessage(paymentError, "No se pudo registrar el pago."));
      setSaving(false);
      return;
    }
    setSaving(false);
    idempotencyKey.current = null;
    setPurchaseIds([]);
    setSources({});
    await onRegistered(successMessage);
  };

  return (
    <details className="credit-card-disclosure">
      <summary>Registrar pago</summary>
      <form aria-label={`Pagar ítems del extracto de ${statement.cutoffDate}`} className="stack-sm" noValidate onSubmit={submit}>
        {purchases.length > 0 ? (
          <fieldset className="credit-card-checklist">
            <legend>Compras a una cuota</legend>
            {purchases.map((purchase) => (
              <label className="credit-card-check" key={purchase.id}>
                <input checked={purchaseIds.includes(purchase.id)} disabled={saving} onChange={() => togglePurchase(purchase.id)} type="checkbox" />
                <span>{`${purchase.description ?? "Compra sin descripción"} · ${formatCop(purchase.amount)}`}</span>
              </label>
            ))}
          </fieldset>
        ) : null}
        {installments.length > 0 ? (
          <fieldset className="credit-card-checklist">
            <legend>Cuotas del extracto</legend>
            {installments.map((installment) => (
              <div className="stack-sm" key={installment.id}>
                <label className="credit-card-check">
                  <input checked={installment.id in sources} disabled={saving} onChange={() => toggleInstallment(installment.id)} type="checkbox" />
                  <span>{`${installmentLabel(installment)} · ${formatCop(installment.amount)}`}</span>
                </label>
                {installment.id in sources ? (
                  <fieldset className="credit-card-form credit-card-source">
                    <legend>{`Fuente de ${installmentLabel(installment)}`}</legend>
                    <PaymentSourceFields
                      disabled={saving}
                      draft={sources[installment.id]!}
                      onChange={(draft) => edit(() => setSources((current) => ({ ...current, [installment.id]: draft })))}
                      options={options}
                    />
                  </fieldset>
                ) : null}
              </div>
            ))}
          </fieldset>
        ) : null}
        <div className="credit-card-form">
          <label className="field">
            <span>Fecha del pago</span>
            <input disabled={saving} max={todayInBogota()} type="date" value={paidAt} onChange={(event) => { const value = event.target.value; edit(() => setPaidAt(value)); }} />
          </label>
          <div aria-label="Total seleccionado" className="credit-card-figure" role="group">
            <span>Total seleccionado</span>
            <strong>{formatCop(total)}</strong>
          </div>
        </div>
        <Button disabled={saving} type="submit">Pagar selección</Button>
      </form>
      {error ? <FeedbackBanner tone="error">{error}</FeedbackBanner> : null}
    </details>
  );
};
