import { Button, MoneyInput } from "../../../components/ui";
import { formatMoneyInput } from "../../../lib/money";
import type { TemplateSubcategoryOption } from "./splitModel";

export type CardPurchaseSplitFieldsProps = {
  /** Whole pesos left for the next month; shown read-only. */
  nextAmount: number;
  nextMonth: string;
  /** The subcategory currently stored on the split, kept selectable even if the Template list does not include it. */
  currentOption?: { id: string; name: string } | null;
  disabled: boolean;
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
  onRetryTemplate: () => void;
  onSubcategoryChange: (id: string) => void;
  onThisMonthChange: (digits: string) => void;
  options: TemplateSubcategoryOption[];
  subcategoryId: string;
  templateStatus: "idle" | "loading" | "ready" | "error";
  thisMonth: string;
};

/** "Repartir entre meses" (S1-S3, S10): this month's part is typed, the next month's is what is left, with its Template subcategory. */
export const CardPurchaseSplitFields = ({
  currentOption,
  disabled,
  enabled,
  nextAmount,
  nextMonth,
  onEnabledChange,
  onRetryTemplate,
  onSubcategoryChange,
  onThisMonthChange,
  options,
  subcategoryId,
  templateStatus,
  thisMonth,
}: CardPurchaseSplitFieldsProps) => {
  const extra = currentOption && !options.some((option) => option.id === currentOption.id) ? currentOption : null;

  return (
    <div className="card-split-section">
      <label className="card-split-toggle">
        <input checked={enabled} disabled={disabled} onChange={(event) => onEnabledChange(event.target.checked)} type="checkbox" />
        <span>Repartir entre meses</span>
      </label>
      {enabled ? (
        <div className="card-split-fields">
          <p className="card-split-hint">{`Una compra, dos meses: la parte de ${nextMonth} queda pendiente hasta que la confirmes al abrir ese mes. El extracto de la tarjeta no cambia.`}</p>
          <label className="field field-amount">
            <span>Este mes</span>
            <MoneyInput disabled={disabled} onValueChange={onThisMonthChange} value={thisMonth} />
          </label>
          <label className="field field-amount">
            <span>Mes siguiente</span>
            <input readOnly value={formatMoneyInput(String(Math.max(0, nextAmount)))} />
          </label>
          <label className="field">
            <span>Subcategoría del mes siguiente</span>
            <select disabled={disabled} onChange={(event) => onSubcategoryChange(event.target.value)} value={subcategoryId}>
              <option value="">Elegí la subcategoría</option>
              {extra ? <option value={extra.id}>{extra.name}</option> : null}
              {options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select>
          </label>
          {templateStatus === "loading" ? <p className="card-split-hint" role="status">Cargando las subcategorías de la plantilla…</p> : null}
          {templateStatus === "error" ? (
            <div className="card-split-error" role="alert">
              <p>No se pudo cargar la plantilla para elegir la subcategoría del mes siguiente.</p>
              <Button onClick={onRetryTemplate} type="button" variant="tertiary">Reintentar plantilla</Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
