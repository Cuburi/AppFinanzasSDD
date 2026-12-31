import type { ReactNode } from "react";

import { formatCop } from "../../../lib/money";
import type { SavingsPocket } from "../../../types";
import type { FundingChoice } from "./splitModel";

export type CardPurchaseFundingFieldsProps = {
  /** The purchase being registered; the pocket must cover it. */
  amount: number;
  /** Fields of "Repartir entre meses", shown under its radio. */
  children: ReactNode;
  choice: FundingChoice;
  disabled: boolean;
  /** Pocket and external money can only be chosen when registering: the source is fixed afterwards. */
  moneyOptions: boolean;
  onChoiceChange: (choice: FundingChoice) => void;
  onPocketChange: (pocketId: string) => void;
  pocketId: string;
  pockets: SavingsPocket[];
  pocketsStatus: "loading" | "ready" | "error";
};

const choices: Array<{ value: FundingChoice; label: string; money: boolean }> = [
  { value: "MONTH", label: "Mes actual", money: false },
  { value: "SPLIT", label: "Repartir entre meses", money: false },
  { value: "POCKET", label: "Bolsillo", money: true },
  { value: "EXTERNAL", label: "Externo", money: true },
];

/** The pocket the purchase would be paid from, when it cannot cover it. */
export const insufficientPocketMessage = (pocket: SavingsPocket | undefined, amount: number) =>
  pocket && amount > pocket.balance ? `Fondos insuficientes: ${pocket.name} tiene ${formatCop(pocket.balance)} y la compra es de ${formatCop(amount)}.` : null;

/** "¿De dónde sale la plata?" (S11): Mes actual (default), Repartir entre meses, Bolsillo or Externo. */
export const CardPurchaseFundingFields = ({ amount, children, choice, disabled, moneyOptions, onChoiceChange, onPocketChange, pocketId, pockets, pocketsStatus }: CardPurchaseFundingFieldsProps) => {
  const selected = pockets.find((pocket) => pocket.id === pocketId);
  const shortage = choice === "POCKET" ? insufficientPocketMessage(selected, amount) : null;

  return (
    <fieldset className="card-funding">
      <legend>¿De dónde sale la plata?</legend>
      <div className="card-funding-options">
        {choices.filter((option) => moneyOptions || !option.money).map((option) => (
          <label className="card-split-toggle" key={option.value}>
            <input checked={choice === option.value} disabled={disabled} name="card-purchase-funding" onChange={() => onChoiceChange(option.value)} type="radio" value={option.value} />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
      {choice === "SPLIT" ? children : null}
      {choice === "POCKET" ? (
        <div className="card-split-fields">
          <p className="card-split-hint">No resta de este mes: el bolsillo baja ahora, con la fecha de la compra. El extracto de la tarjeta no cambia.</p>
          <label className="field">
            <span>Bolsillo de origen</span>
            <select disabled={disabled || pocketsStatus !== "ready"} onChange={(event) => onPocketChange(event.target.value)} value={pocketId}>
              <option value="">Elegí el bolsillo</option>
              {pockets.map((pocket) => <option key={pocket.id} value={pocket.id}>{`${pocket.name} (${formatCop(pocket.balance)})`}</option>)}
            </select>
          </label>
          {pocketsStatus === "loading" ? <p className="card-split-hint" role="status">Cargando bolsillos activos…</p> : null}
          {pocketsStatus === "error" ? <p className="card-split-error" role="alert">No se pudieron cargar los bolsillos activos.</p> : null}
          {shortage ? <p className="card-split-error" role="alert">{shortage}</p> : null}
        </div>
      ) : null}
      {choice === "EXTERNAL" ? <p className="card-split-hint">No resta de este mes: la plata sale de fuera de la app y no cambia ningún saldo. El extracto de la tarjeta cuenta la compra completa.</p> : null}
    </fieldset>
  );
};
