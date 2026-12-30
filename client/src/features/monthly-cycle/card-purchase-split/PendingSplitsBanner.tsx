import { useRef, useState } from "react";

import { Button, Card } from "../../../components/ui";
import { api } from "../../../lib/api";
import { formatBusinessDate } from "../../../lib/businessDate";
import { formatCop } from "../../../lib/money";
import type { Month, PendingCardPurchaseSplit, SavingsPocket } from "../../../types";

type Resolution = { splitId: string; mode: "apply" | "pocket" };

const newKey = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
const partName = (split: PendingCardPurchaseSplit) => split.description ?? "compra sin descripción";

export type PendingSplitsBannerProps = {
  disabled?: boolean;
  month: Month;
  /** Called with the refreshed month after a part was resolved. */
  onResolved: (month: Month, message: string) => Promise<void> | void;
  pockets: SavingsPocket[];
};

/** S5, S6: the next-month parts of last month's card purchases, shown first and resolved here (apply in the month or pay from a pocket). */
export const PendingSplitsBanner = ({ disabled = false, month, onResolved, pockets }: PendingSplitsBannerProps) => {
  const splits = month.pendingSplits ?? [];
  const [open, setOpen] = useState<Resolution | null>(null);
  const [subcategoryId, setSubcategoryId] = useState("");
  const [pocketId, setPocketId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // One key per intended operation: retrying the same operation reuses it so the server resolves the part once.
  const operationKey = useRef<{ signature: string; key: string } | null>(null);

  if (splits.length === 0) return null;
  const total = month.pendingSplitsAmount ?? splits.reduce((sum, split) => sum + split.amount, 0);
  const subcategories = month.categories.flatMap((category) => category.subcategories.map((subcategory) => ({ ...subcategory, categoryName: category.name })));

  const start = (split: PendingCardPurchaseSplit, mode: Resolution["mode"]) => {
    setOpen({ splitId: split.id, mode });
    setSubcategoryId(split.subcategory?.id ?? "");
    setPocketId("");
    setError(null);
  };

  const run = async (split: PendingCardPurchaseSplit, mode: Resolution["mode"]) => {
    const pocket = pockets.find((candidate) => candidate.id === pocketId);
    if (mode === "apply" && subcategoryId === "") {
      setError("Elegí la subcategoría de este mes donde aplicar la parte.");
      return;
    }
    if (mode === "pocket" && (!pocket || pocket.balance < split.amount)) {
      setError(pocket ? `El bolsillo ${pocket.name} no alcanza: tiene ${formatCop(pocket.balance)} y la parte necesita ${formatCop(split.amount)}.` : "Elegí el bolsillo del que sale la parte.");
      return;
    }
    const signature = JSON.stringify([mode, month.id, split.id, mode === "apply" ? subcategoryId : pocketId]);
    if (operationKey.current?.signature !== signature) operationKey.current = { signature, key: newKey() };
    const options = { idempotencyKey: operationKey.current.key };

    setBusy(true);
    setError(null);
    try {
      const updated = mode === "apply"
        ? await api.applyCardPurchaseSplit(month.id, split.id, { subcategoryId }, options)
        : await api.payCardPurchaseSplitFromPocket(month.id, split.id, { pocketId }, options);
      operationKey.current = null;
      setOpen(null);
      const subcategoryName = subcategories.find((candidate) => candidate.id === subcategoryId)?.name;
      await onResolved(updated, mode === "apply" ? `Parte de ${partName(split)} aplicada en ${subcategoryName ?? "la subcategoría elegida"}.` : `Parte de ${partName(split)} pagada desde el bolsillo ${pocket?.name ?? ""}.`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "No se pudo resolver la parte pendiente.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card aria-label="Partes pendientes del mes anterior" className="pending-splits-banner" tone="warning">
      <div className="pending-splits-header">
        <h2>{`Tenés ${formatCop(total)} pendientes de compras del mes anterior`}</h2>
        <p>Ya están descontados de tu Disponible. Aplicalos en este mes o pagalos desde un bolsillo: sin resolverlos no podés cerrar el mes ni pagar el extracto de esas compras.</p>
      </div>
      <ul className="pending-splits-list">
        {splits.map((split) => {
          const resolution = open?.splitId === split.id ? open : null;
          const pocket = pockets.find((candidate) => candidate.id === pocketId);
          const short = resolution?.mode === "pocket" && pocket && pocket.balance < split.amount;
          return (
            <li key={split.id}>
              <div aria-label={`Parte pendiente de ${partName(split)}`} className="pending-split-row" role="group">
                <div className="pending-split-info">
                  <strong>{partName(split)}</strong>
                  <small>{`${formatBusinessDate(split.purchaseDate, { day: "numeric", month: "short", year: "numeric" })} · ${split.creditCardName ?? "Tarjeta no disponible"} · compra de ${formatCop(split.purchaseAmount)}`}</small>
                  <small>{split.subcategory ? `Subcategoría: ${split.subcategory.name}` : "Elegí la subcategoría al aplicar"}</small>
                </div>
                <strong className="pending-split-amount">{formatCop(split.amount)}</strong>
                <div className="pending-split-actions">
                  <Button disabled={disabled || busy} onClick={() => start(split, "apply")} type="button">Aplicar</Button>
                  <Button disabled={disabled || busy} onClick={() => start(split, "pocket")} type="button" variant="secondary">Desde un bolsillo</Button>
                </div>
                {resolution ? (
                  <div className="pending-split-resolve">
                    {resolution.mode === "apply" ? (
                      <label className="field">
                        <span>Subcategoría de este mes</span>
                        <select disabled={busy} onChange={(event) => { setSubcategoryId(event.target.value); setError(null); }} value={subcategoryId}>
                          <option value="">Elegí la subcategoría</option>
                          {subcategories.map((subcategory) => <option key={subcategory.id} value={subcategory.id}>{`${subcategory.categoryName} / ${subcategory.name} · Disponible ${formatCop(subcategory.available)}`}</option>)}
                        </select>
                      </label>
                    ) : (
                      <label className="field">
                        <span>Bolsillo</span>
                        <select disabled={busy} onChange={(event) => { setPocketId(event.target.value); setError(null); }} value={pocketId}>
                          <option value="">Elegí el bolsillo</option>
                          {pockets.map((candidate) => <option key={candidate.id} value={candidate.id}>{`${candidate.name} · saldo ${formatCop(candidate.balance)}`}</option>)}
                        </select>
                      </label>
                    )}
                    {short && pocket ? <p className="pending-split-warning">{`El bolsillo ${pocket.name} no alcanza: tiene ${formatCop(pocket.balance)} y la parte necesita ${formatCop(split.amount)}.`}</p> : null}
                    {error && !short ? <p className="pending-split-error" role="alert">{error}</p> : null}
                    <div className="pending-split-actions">
                      <Button disabled={busy || Boolean(short)} onClick={() => void run(split, resolution.mode)} type="button">{busy ? "Guardando..." : "Confirmar"}</Button>
                      <Button disabled={busy} onClick={() => { setOpen(null); setError(null); }} type="button" variant="tertiary">Cancelar</Button>
                    </div>
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
};
