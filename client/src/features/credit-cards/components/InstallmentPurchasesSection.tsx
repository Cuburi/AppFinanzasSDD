import { useEffect, useRef, useState } from "react";

import { Button, FeedbackBanner, MoneyInput, StatusPill } from "../../../components/ui";
import { api } from "../../../lib/api";
import { formatBusinessDate } from "../../../lib/businessDate";
import { formatCop, toMoneyInputValue } from "../../../lib/money";
import type { CreditCardView, InstallmentPurchaseInput, InstallmentPurchaseView } from "../../../types";
import { emptySourceDraft, errorMessage, newIdempotencyKey, sourceFromDraft, sourceLabels, todayInBogota, type SourceDraft } from "../model";
import type { SourceOptions } from "../useSourceOptions";
import { PaymentSourceFields } from "./PaymentSourceFields";

const formatDate = (value: string) => formatBusinessDate(value, { day: "numeric", month: "short", year: "numeric" });

type PurchaseForm = { description: string; total: string; count: string; date: string; paidBefore: string };

const emptyForm = (): PurchaseForm => ({ description: "", total: "", count: "", date: todayInBogota(), paidBefore: "" });

const formFromPurchase = (purchase: InstallmentPurchaseView): PurchaseForm => ({
  description: purchase.description,
  total: toMoneyInputValue(purchase.totalAmount),
  count: String(purchase.installmentCount),
  date: purchase.purchaseDate,
  paidBefore: String(purchase.installmentsPaidBefore),
});

/** Returns the request body or the Spanish message that explains what is wrong (mirrors the server rules). */
const inputFromForm = (form: PurchaseForm): { input: InstallmentPurchaseInput } | { error: string } => {
  const description = form.description.trim();
  const totalAmount = Number(form.total);
  const installmentCount = Number(form.count);
  const installmentsPaidBefore = form.paidBefore.trim() === "" ? 0 : Number(form.paidBefore);
  if (description === "" || !Number.isFinite(totalAmount) || totalAmount <= 0 || !Number.isInteger(installmentCount) || installmentCount < 2 || installmentCount > 120) {
    return { error: "Ingresá la descripción, un total mayor que cero y entre 2 y 120 cuotas." };
  }
  if (!Number.isInteger(installmentsPaidBefore) || installmentsPaidBefore < 0 || installmentsPaidBefore >= installmentCount) {
    return { error: "Las cuotas ya pagadas deben ser menos que el total de cuotas." };
  }
  if (form.date === "" || form.date > todayInBogota()) return { error: "La fecha de compra no puede ser futura." };
  return { input: { description, totalAmount, installmentCount, purchaseDate: form.date, installmentsPaidBefore } };
};

const PurchaseFormFields = ({ disabled, form, onChange }: { disabled: boolean; form: PurchaseForm; onChange: (field: keyof PurchaseForm, value: string) => void }) => (
  <>
    <label className="field">
      <span>Descripción</span>
      <input disabled={disabled} maxLength={120} value={form.description} onChange={(event) => onChange("description", event.target.value)} />
    </label>
    <label className="field">
      <span>Total de la compra</span>
      <MoneyInput disabled={disabled} value={form.total} onValueChange={(digits) => onChange("total", digits)} />
    </label>
    <label className="field">
      <span>Cuotas</span>
      <input disabled={disabled} type="number" value={form.count} onChange={(event) => onChange("count", event.target.value)} />
    </label>
    <label className="field">
      <span>Fecha de compra</span>
      <input disabled={disabled} max={todayInBogota()} type="date" value={form.date} onChange={(event) => onChange("date", event.target.value)} />
    </label>
    <label className="field">
      <span>Cuotas ya pagadas (opcional)</span>
      <input disabled={disabled} type="number" value={form.paidBefore} onChange={(event) => onChange("paidBefore", event.target.value)} />
    </label>
  </>
);

/** Register or edit form; a retry of the same data reuses the Idempotency-Key when registering. */
const PurchaseFormPanel = ({
  initial,
  label,
  onSaved,
  save,
  submitLabel,
}: {
  initial: PurchaseForm;
  label: string;
  onSaved: () => Promise<void>;
  save: (input: InstallmentPurchaseInput, key: string) => Promise<unknown>;
  submitLabel: string;
}) => {
  const [form, setForm] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const idempotencyKey = useRef<string | null>(null);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = inputFromForm(form);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setSaving(true);
    setError(null);
    idempotencyKey.current ??= newIdempotencyKey();
    try {
      await save(result.input, idempotencyKey.current);
    } catch (saveError) {
      setError(errorMessage(saveError, "No se pudo guardar la compra a cuotas."));
      setSaving(false);
      return;
    }
    setSaving(false);
    idempotencyKey.current = null;
    setForm(initial);
    await onSaved();
  };

  return (
    <>
      <form aria-label={label} className="credit-card-form" noValidate onSubmit={submit}>
        <PurchaseFormFields
          disabled={saving}
          form={form}
          onChange={(field, value) => {
            idempotencyKey.current = null;
            setForm((current) => ({ ...current, [field]: value }));
          }}
        />
        <Button disabled={saving} type="submit">{submitLabel}</Button>
      </form>
      {error ? <FeedbackBanner tone="error">{error}</FeedbackBanner> : null}
    </>
  );
};

const PayOffForm = ({ onDone, options, purchase }: { onDone: (message: string) => Promise<void>; options: SourceOptions; purchase: InstallmentPurchaseView }) => {
  const [draft, setDraft] = useState<SourceDraft>(emptySourceDraft);
  const [paidAt, setPaidAt] = useState(todayInBogota);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const idempotencyKey = useRef<string | null>(null);
  const edit = (apply: () => void) => {
    idempotencyKey.current = null;
    apply();
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (paidAt > todayInBogota()) {
      setError("La fecha del pago no puede ser futura.");
      return;
    }
    const resolved = sourceFromDraft(draft, purchase.description);
    if ("error" in resolved) {
      setError(resolved.error);
      return;
    }
    setSaving(true);
    setError(null);
    idempotencyKey.current ??= newIdempotencyKey();
    try {
      await api.payOffInstallmentPurchase(purchase.id, { paidAt, source: resolved.source }, { idempotencyKey: idempotencyKey.current });
    } catch (payError) {
      setError(errorMessage(payError, "No se pudo saldar la compra."));
      setSaving(false);
      return;
    }
    setSaving(false);
    idempotencyKey.current = null;
    await onDone("Compra saldada. Las cuotas pendientes quedaron pagadas con la fuente que elegiste.");
  };

  return (
    <details className="credit-card-disclosure">
      <summary>Saldar compra</summary>
      <form aria-label={`Saldar compra ${purchase.description}`} className="credit-card-form" noValidate onSubmit={submit}>
        <p className="credit-card-hint">{`Se pagará todo lo que falta: ${formatCop(purchase.remainingAmount)}.`}</p>
        <PaymentSourceFields disabled={saving} draft={draft} onChange={(next) => edit(() => setDraft(next))} options={options} />
        <label className="field">
          <span>Fecha del pago</span>
          <input disabled={saving} max={todayInBogota()} type="date" value={paidAt} onChange={(event) => { const value = event.target.value; edit(() => setPaidAt(value)); }} />
        </label>
        <Button disabled={saving} type="submit">Pagar lo que falta</Button>
      </form>
      {error ? <FeedbackBanner tone="error">{error}</FeedbackBanner> : null}
    </details>
  );
};

const installmentState = (installment: InstallmentPurchaseView["installments"][number]) => {
  if (installment.paidBeforeTracking) return "Pagada antes de usar la app";
  if (installment.paidAt) return `Pagada el ${formatDate(installment.paidAt)}${installment.paymentSource ? ` · ${sourceLabels[installment.paymentSource].replace(" (fuera de la app)", "")}` : ""}`;
  return "Pendiente";
};

const PurchaseItem = ({ onChanged, options, purchase }: { onChanged: (message: string) => Promise<void>; options: SourceOptions; purchase: InstallmentPurchaseView }) => {
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  // Same rule as the server (S13): installments paid in the app lock the purchase; those paid before tracking do not.
  const locked = purchase.installments.some((installment) => !installment.paidBeforeTracking && installment.paidAt !== null);

  const remove = async () => {
    setDeleting(true);
    setError(null);
    try {
      await api.deleteInstallmentPurchase(purchase.id);
    } catch (deleteError) {
      setError(errorMessage(deleteError, "No se pudo borrar la compra a cuotas."));
      setDeleting(false);
      return;
    }
    setDeleting(false);
    await onChanged("Compra a cuotas borrada.");
  };

  return (
    <article aria-label={`Compra a cuotas ${purchase.description}`} className="credit-card-purchase stack-sm">
      <div className="credit-card-statement-heading">
        <div>
          <strong>{purchase.description}</strong>
          <p>{`${formatCop(purchase.totalAmount)} en ${purchase.installmentCount} cuotas · compra del ${formatDate(purchase.purchaseDate)}`}</p>
        </div>
        <StatusPill aria-label={`Progreso de ${purchase.description}`} tone={purchase.remainingCount === 0 ? "success" : "neutral"}>{`${purchase.paidCount} de ${purchase.installmentCount} pagadas`}</StatusPill>
      </div>
      <p>{`Falta pagar: ${formatCop(purchase.remainingAmount)}`}</p>
      <p>
        {purchase.nextInstallment
          ? `Próxima cuota: cuota ${purchase.nextInstallment.number} de ${purchase.installmentCount} · ${formatCop(purchase.nextInstallment.amount)} · corte ${formatDate(purchase.nextInstallment.cutoffDate)}`
          : "Compra saldada."}
      </p>
      <details className="credit-card-disclosure">
        <summary>Ver cuotas</summary>
        <ul aria-label={`Cuotas de ${purchase.description}`} className="credit-card-items">
          {purchase.installments.map((installment) => (
            <li key={installment.id}>
              <span>{`Cuota ${installment.number} de ${purchase.installmentCount}`}</span>
              <strong>{formatCop(installment.amount)}</strong>
              <span>{installmentState(installment)}</span>
            </li>
          ))}
        </ul>
      </details>
      {purchase.remainingCount > 0 ? <PayOffForm onDone={onChanged} options={options} purchase={purchase} /> : null}
      {locked ? (
        <p className="credit-card-hint">Tiene pagos registrados en la app: no se puede editar ni borrar.</p>
      ) : (
        <>
          <details className="credit-card-disclosure">
            <summary>Editar compra</summary>
            <PurchaseFormPanel
              key={JSON.stringify(formFromPurchase(purchase))}
              initial={formFromPurchase(purchase)}
              label={`Editar compra ${purchase.description}`}
              onSaved={() => onChanged("Compra a cuotas actualizada.")}
              save={(input) => api.updateInstallmentPurchase(purchase.id, input)}
              submitLabel="Guardar cambios"
            />
          </details>
          <div>
            <Button disabled={deleting} onClick={() => void remove()} type="button" variant="tertiary">Borrar compra</Button>
          </div>
        </>
      )}
      {error ? <FeedbackBanner tone="error">{error}</FeedbackBanner> : null}
    </article>
  );
};

/** Installment purchases of one card: register (S1, S6), progress (S5), pay off (S12), edit/delete while unpaid (S13). */
export const InstallmentPurchasesSection = ({
  card,
  onChanged,
  options,
  version,
}: {
  card: CreditCardView;
  onChanged: (message: string) => Promise<void>;
  options: SourceOptions;
  version: number;
}) => {
  const [state, setState] = useState<{ purchases: InstallmentPurchaseView[] | null; error: string | null }>({ purchases: null, error: null });

  useEffect(() => {
    let ignore = false;
    void api
      .getInstallmentPurchases(card.id)
      .then((data) => {
        if (!ignore) setState({ purchases: data.purchases, error: null });
      })
      .catch((error) => {
        if (!ignore) setState((current) => ({ purchases: current.purchases, error: errorMessage(error, "No se pudieron cargar las compras a cuotas.") }));
      });
    return () => {
      ignore = true;
    };
  }, [card.id, version]);

  return (
    <article aria-label={`Compras a cuotas de ${card.name}`} className="credit-card-item stack-sm">
      <strong>{`${card.name} · ${card.issuer}`}</strong>
      {state.error ? <FeedbackBanner tone="error">{state.error}</FeedbackBanner> : null}
      {state.purchases === null && !state.error ? <p>Cargando compras a cuotas...</p> : null}
      {state.purchases?.length === 0 ? <p>Todavía no registraste compras a cuotas con esta tarjeta.</p> : null}
      {state.purchases?.map((purchase) => <PurchaseItem key={purchase.id} onChanged={onChanged} options={options} purchase={purchase} />)}
      <details className="credit-card-disclosure">
        <summary>Registrar compra a cuotas</summary>
        <PurchaseFormPanel
          initial={emptyForm()}
          label={`Registrar compra a cuotas de ${card.name}`}
          onSaved={() => onChanged("Compra a cuotas registrada. No cambia el Disponible del mes: cada cuota se paga desde el extracto o con «Saldar compra».")}
          save={(input, key) => api.createInstallmentPurchase(card.id, input, { idempotencyKey: key })}
          submitLabel="Registrar compra"
        />
      </details>
    </article>
  );
};
