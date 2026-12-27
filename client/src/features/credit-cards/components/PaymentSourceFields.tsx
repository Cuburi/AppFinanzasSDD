import { useEffect } from "react";

import { formatCop } from "../../../lib/money";
import { sourceLabels, type SourceDraft } from "../model";
import type { SourceOptions } from "../useSourceOptions";
import type { InstallmentPaymentSourceType } from "../../../types";

const types: InstallmentPaymentSourceType[] = ["CURRENT_MONTH", "POCKET", "EXTERNAL"];

/** Funding source for installments (S4): current month + subcategory, pocket, or external. Renders inside a labelled fieldset. */
export const PaymentSourceFields = ({
  disabled,
  draft,
  onChange,
  options,
}: {
  disabled: boolean;
  draft: SourceDraft;
  onChange: (draft: SourceDraft) => void;
  options: SourceOptions;
}) => {
  const { ensure } = options;
  useEffect(() => ensure(), [ensure]);

  return (
    <>
      <label className="field">
        <span>Fuente</span>
        <select disabled={disabled} value={draft.type} onChange={(event) => onChange({ ...draft, type: event.target.value as SourceDraft["type"] })}>
          <option value="">Elegí la fuente</option>
          {types.map((type) => (
            <option disabled={type === "CURRENT_MONTH" && options.status === "ready" && !options.hasActiveMonth} key={type} value={type}>
              {sourceLabels[type]}
            </option>
          ))}
        </select>
      </label>
      {draft.type === "CURRENT_MONTH" ? (
        <label className="field">
          <span>Subcategoría del mes</span>
          <select disabled={disabled} value={draft.subcategoryId} onChange={(event) => onChange({ ...draft, subcategoryId: event.target.value })}>
            <option value="">Elegí la subcategoría</option>
            {options.subcategories.map((subcategory) => (
              <option key={subcategory.id} value={subcategory.id}>{subcategory.label}</option>
            ))}
          </select>
        </label>
      ) : null}
      {draft.type === "POCKET" ? (
        <label className="field">
          <span>Bolsillo</span>
          <select disabled={disabled} value={draft.pocketId} onChange={(event) => onChange({ ...draft, pocketId: event.target.value })}>
            <option value="">Elegí el bolsillo</option>
            {options.pockets.map((pocket) => (
              <option key={pocket.id} value={pocket.id}>{`${pocket.name} (${formatCop(pocket.balance)})`}</option>
            ))}
          </select>
        </label>
      ) : null}
      {draft.type === "CURRENT_MONTH" && options.status === "ready" && !options.hasActiveMonth ? <p className="credit-card-hint">No hay un mes activo: elegí un bolsillo o un pago externo.</p> : null}
      {draft.type === "EXTERNAL" ? <p className="credit-card-hint">Marca el pago sin cambiar ningún saldo en la app.</p> : null}
      {options.error ? <p className="credit-card-hint" role="alert">{options.error}</p> : null}
    </>
  );
};
