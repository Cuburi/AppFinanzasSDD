import { Button } from "../../../components/ui";
import { formatCop } from "../../../lib/money";
import type { InstallmentPaymentSourceType } from "../../../types";
import { emptySourceDraft, type SourceDraft } from "../model";
import { alternativePocket, type ItemEffect, type PlanItem, type PocketProblem } from "../paymentPlan";
import type { SourceOptions } from "../useSourceOptions";

const choices: Array<{ type: InstallmentPaymentSourceType; label: string }> = [
  { type: "CURRENT_MONTH", label: "Mes actual" },
  { type: "POCKET", label: "Bolsillo" },
  { type: "EXTERNAL", label: "Externo" },
];

export type PaymentSourceFieldsProps = {
  disabled: boolean;
  draft: SourceDraft;
  effect: ItemEffect | undefined;
  item: PlanItem;
  /** Why the source is not valid yet, in Spanish. */
  missing: string | undefined;
  onChange: (draft: SourceDraft) => void;
  options: SourceOptions;
  problem: PocketProblem | undefined;
  /** Restricts the offered sources (a pending next-month part of a purchase can only come from a pocket or be external). */
  sourceTypes?: InstallmentPaymentSourceType[];
  warning: string | undefined;
};

/** Funding source of one item (S4): Mes actual + subcategoría, Bolsillo or Externo, with the balance before and after. */
export const PaymentSourceFields = ({ disabled, draft, effect, item, missing, onChange, options, problem, sourceTypes, warning }: PaymentSourceFieldsProps) => {
  const monthUnavailable = options.status === "ready" && !options.hasActiveMonth;
  const offered = choices.filter((choice) => !sourceTypes || sourceTypes.includes(choice.type));
  const monthAllowed = !sourceTypes || sourceTypes.includes("CURRENT_MONTH");
  const alternative = problem ? alternativePocket(item, problem, options.pockets) : null;

  return (
    <fieldset className="credit-card-source">
      <legend className="sr-only">{`Fuente de pago de ${item.subject}`}</legend>
      <div className="credit-card-seg">
        {offered.map((choice) => (
          <label key={choice.type}>
            <input
              checked={draft.type === choice.type}
              disabled={disabled || (choice.type === "CURRENT_MONTH" && monthUnavailable)}
              name={`source-${item.id}`}
              onChange={() => onChange({ ...draft, type: choice.type })}
              type="radio"
              value={choice.type}
            />
            <span>{choice.label}</span>
          </label>
        ))}
      </div>

      {draft.type === "CURRENT_MONTH" ? (
        <label className="field">
          <span>Subcategoría del mes</span>
          <select disabled={disabled} value={draft.subcategoryId} onChange={(event) => onChange({ ...draft, subcategoryId: event.target.value })}>
            <option value="">Elegí la subcategoría</option>
            {options.subcategories.map((subcategory) => (
              <option key={subcategory.id} value={subcategory.id}>{`${subcategory.categoryName} / ${subcategory.name} · Disponible ${formatCop(subcategory.available)}`}</option>
            ))}
          </select>
        </label>
      ) : null}
      {draft.type === "POCKET" ? (
        <label className="field">
          <span>Bolsillo de origen</span>
          <select disabled={disabled} value={draft.pocketId} onChange={(event) => onChange({ ...draft, pocketId: event.target.value })}>
            <option value="">Elegí el bolsillo</option>
            {options.pockets.map((pocket) => (
              <option key={pocket.id} value={pocket.id}>{`${pocket.name} · saldo ${formatCop(pocket.balance)}`}</option>
            ))}
          </select>
        </label>
      ) : null}

      {effect?.type === "CURRENT_MONTH" ? <p className="credit-card-hint">{`Disponible de ${effect.subcategory.name}: ${formatCop(effect.before)} → ${formatCop(effect.after)}`}</p> : null}
      {warning ? <p className="credit-card-hint credit-card-hint-warn">{warning}</p> : null}
      {effect?.type === "POCKET" && !problem ? <p className="credit-card-hint">{`Saldo de ${effect.pocket.name}: ${formatCop(effect.before)} → ${formatCop(effect.after)}`}</p> : null}
      {draft.type === "EXTERNAL" ? <p className="credit-card-hint">Lo pagaste con plata que no está en la app. Solo marcamos el pago: no cambia ningún saldo.</p> : null}
      {missing ? <p className="credit-card-hint credit-card-hint-warn">{missing}</p> : null}

      {problem ? (
        <div className="credit-card-problem" role="alert">
          <p>
            <strong>{`El bolsillo ${problem.pocket.name} no alcanza.`}</strong>{" "}
            {`Tiene ${formatCop(problem.have)} y ${item.need} necesita ${formatCop(problem.need)}: faltan ${formatCop(problem.missing)}. No se registró nada.`}
          </p>
          <p>Para seguir, elegí una de estas salidas:</p>
          <div className="credit-card-fixes">
            {options.hasActiveMonth && monthAllowed ? (
              <Button onClick={() => onChange({ ...emptySourceDraft(), type: "CURRENT_MONTH" })} type="button" variant="secondary">Pagarla con el mes actual</Button>
            ) : null}
            {alternative ? (
              <Button onClick={() => onChange({ ...draft, type: "POCKET", pocketId: alternative.id })} type="button" variant="secondary">{`Usar ${alternative.name} (saldo ${formatCop(alternative.balance)})`}</Button>
            ) : null}
            <Button onClick={() => onChange({ ...draft, type: "EXTERNAL" })} type="button" variant="secondary">Marcarla como Externo</Button>
          </div>
          <p className="credit-card-hint">O sumale plata al bolsillo desde Bolsillos y volvé.</p>
        </div>
      ) : null}
    </fieldset>
  );
};
