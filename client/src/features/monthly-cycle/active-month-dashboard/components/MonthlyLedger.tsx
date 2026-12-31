import { useId, useState } from "react";

import type { ExpenseHistoryItem } from "../../../../types";
import { ExpenseLedgerFilters, emptyExpenseLedgerFilter } from "./ExpenseLedgerFilters";
import { Button, Card, SectionHeader, StatusPill } from "../../../../components/ui";
import { formatCop } from "../../../../lib/money";
import { formatBusinessDate } from "../../../../lib/businessDate";
import type { LedgerDay, LedgerViewEntry } from "../model/monthlyLedger";

export type LedgerSplitLabel = { summary: string; status: string; tone: "warning" | "success" | "neutral" };

type MonthlyLedgerProps = {
  days: LedgerDay[];
  expenseHistory?: ExpenseHistoryItem[];
  expenseHistoryReady?: boolean;
  actionLabel?: (entry: LedgerViewEntry) => string;
  identityLabel?: (entry: LedgerViewEntry) => string | undefined;
  /** Visible "$X este mes · $Y en <mes>" summary and status of a card purchase split between two months. */
  splitLabel?: (entry: LedgerViewEntry) => LedgerSplitLabel | undefined;
  isActionable?: (entry: LedgerViewEntry) => boolean;
  onDelete?: (entry: LedgerViewEntry) => void;
  onEdit?: (entry: LedgerViewEntry) => void;
  onRetry?: () => void;
  unavailableActionReason?: (entry: LedgerViewEntry) => string | undefined;
  status: "loading" | "refreshing" | "ready" | "error";
};

const eventLabels: Record<string, string> = { MONTHLY_INCOME: "Ingreso", CASH_EXPENSE: "Gasto", NON_CASH_EXPENSE: "Gasto", CASH_WITHDRAWAL: "Retiro de efectivo", POCKET_DEPOSIT_FROM_SUBCATEGORY: "Depósito a bolsillo", POCKET_DEPOSIT_FROM_AVAILABLE: "Depósito a bolsillo", CASH_CARRYOVER: "Arrastre de efectivo", CLOSURE_SURPLUS: "Excedente de cierre", DEFICIT_RESOLUTION: "Resolución de déficit" };
const entityLabels: Record<string, string> = { MONTH: "Mes", SUBCATEGORY: "Subcategoría", POCKET: "Bolsillo", CASH: "Efectivo", EXTERNAL: "Externo", EXPENSE: "Gasto" };
const directionLabels = { INFLOW: "Entrada", OUTFLOW: "Salida", TRANSFER: "Transferencia" };
const money = formatCop;
const day = (value: string) => formatBusinessDate(value, { dateStyle: "long" });
const readOnlyReason = (entry: LedgerViewEntry, actionable: boolean, unavailableActionReason?: string) => {
  if (entry.metadata.isSystemEvent) return "Este movimiento fue generado automáticamente y no se puede editar ni eliminar.";
  if (entry.direction === "TRANSFER") return "Esta transferencia no se puede editar ni eliminar desde este historial.";
  if (!(entry.eventType in eventLabels)) return "Este tipo de movimiento no se reconoce y no se puede editar ni eliminar desde este historial.";
  if (!actionable) return unavailableActionReason ?? "El registro original ya no está disponible para editar ni eliminar desde este historial.";
  return "Este tipo de movimiento no se puede editar ni eliminar desde este historial.";
};

function previewDays(days: LedgerDay[], limit: number): LedgerDay[] {
  let remaining = limit;
  const result: LedgerDay[] = [];

  for (const ledgerDay of days) {
    if (remaining <= 0) break;
    const items = ledgerDay.items.slice(0, remaining);
    if (items.length > 0) result.push({ ...ledgerDay, items });
    remaining -= items.length;
  }

  return result;
}

function LedgerEntry({ actionLabel, entry, identityLabel, isActionable, onDelete, onEdit, splitLabel, unavailableActionReason }: Pick<MonthlyLedgerProps, "actionLabel" | "identityLabel" | "isActionable" | "onDelete" | "onEdit" | "splitLabel" | "unavailableActionReason"> & { entry: LedgerViewEntry }) {
  const actionable = isActionable?.(entry) ?? true;
  const hasAvailableAction = !entry.isReadOnly && actionable && (onEdit || onDelete);
  const entryLabel = eventLabels[entry.eventType] ?? "Movimiento no reconocido";
  const actionName = actionLabel?.(entry) ?? entry.metadata.description ?? entryLabel;
  const identity = identityLabel?.(entry);
  const split = splitLabel?.(entry);
  const isPocketDeposit = entry.eventType === "POCKET_DEPOSIT_FROM_SUBCATEGORY" || entry.eventType === "POCKET_DEPOSIT_FROM_AVAILABLE";
  const movementIcon = entry.direction === "INFLOW" ? "+" : isPocketDeposit ? "↓" : "−";
  const amountTone = entry.direction === "INFLOW" ? "positive" : entry.direction === "OUTFLOW" && !isPocketDeposit ? "negative" : undefined;
  const signedAmount = `${entry.direction === "INFLOW" ? "+ " : entry.direction === "OUTFLOW" ? "− " : ""}${money(Math.abs(entry.amount))}`;
  const previewTitle = entry.metadata.description ?? actionName.replace(/^(ingreso|gasto)\s+/i, "") ?? entryLabel;

  return <article className="monthly-ledger-entry" data-entry-key={entry.entryKey}>
    <details><summary className="monthly-ledger-disclosure"><div className="monthly-ledger-row"><span aria-hidden="true" className="monthly-ledger-icon">{movementIcon}</span><div className="monthly-ledger-summary"><strong>{previewTitle}</strong><small>{entryLabel} · <time dateTime={entry.occurredAt}>{formatBusinessDate(entry.occurredAt)}</time></small><span className="sr-only">{directionLabels[entry.direction]}</span>{identity ? <span className="sr-only">{identity}</span> : null}{entry.metadata.creditCardName ? <span className="monthly-ledger-card"><span aria-hidden="true">💳</span> {entry.metadata.creditCardName}</span> : null}{split ? <span className="monthly-ledger-split"><span>{split.summary}</span><StatusPill tone={split.tone}>{split.status}</StatusPill></span> : null}</div><strong className={`monthly-ledger-amount${amountTone ? ` ${amountTone}` : ""}`}>{signedAmount}</strong>{entry.direction !== "TRANSFER" ? <span className="sr-only">{money(entry.amount)}</span> : null}</div><span className="monthly-ledger-disclosure-show">Ver detalles de {actionName}</span><span className="monthly-ledger-disclosure-hide">Ocultar detalles de {actionName}</span></summary><dl className="monthly-ledger-details"><div><dt>Origen</dt><dd>Origen: {entityLabels[entry.source.kind]}</dd></div><div><dt>Destino</dt><dd>Destino: {entityLabels[entry.destination.kind]}</dd></div><div><dt>Descripción</dt><dd>Descripción: {entry.metadata.description ?? entryLabel}</dd></div><div><dt>Medio de pago</dt><dd>Medio de pago: {entry.metadata.paymentMethod === "NON_CASH" ? "No efectivo" : entry.metadata.paymentMethod === "CASH" ? "Efectivo" : "Sin registrar"}</dd></div><div><dt>Efectos</dt><dd>Disponible del mes: {money(entry.balanceEffects.availableMoney)}</dd><dd>Saldo en efectivo: {money(entry.balanceEffects.cashBalance)}</dd><dd>Disponible de subcategoría: {money(entry.balanceEffects.subcategoryAvailable)}</dd><dd>Saldo del bolsillo: {money(entry.balanceEffects.pocketBalance)}</dd></div></dl></details>
  {hasAvailableAction ? <div className="monthly-ledger-actions">{onEdit ? <Button onClick={() => onEdit(entry)} type="button" variant="secondary">Editar {actionName}</Button> : null}{onDelete ? <Button onClick={() => onDelete(entry)} type="button" variant="tertiary">Eliminar {actionName}</Button> : null}</div> : <p className="monthly-ledger-read-only">{readOnlyReason(entry, actionable, unavailableActionReason?.(entry))}</p>}
  </article>;
}

function SystemRun({ actionLabel, entries, isActionable, onDelete, onEdit, unavailableActionReason }: Pick<MonthlyLedgerProps, "actionLabel" | "isActionable" | "onDelete" | "onEdit" | "unavailableActionReason"> & { entries: LedgerViewEntry[] }) {
  const [open, setOpen] = useState(false); const id = useId(); const count = entries.length;
  return <section className="monthly-ledger-system-run" data-ledger-item={entries[0].entryKey}><button aria-controls={id} aria-expanded={open} className="monthly-ledger-disclosure" onClick={() => setOpen(!open)} type="button">{count} {count === 1 ? "movimiento automático" : "movimientos automáticos"}</button>{open ? <div id={id}>{entries.map((entry) => <LedgerEntry actionLabel={actionLabel} entry={entry} isActionable={isActionable} key={entry.entryKey} onDelete={onDelete} onEdit={onEdit} unavailableActionReason={unavailableActionReason} />)}</div> : null}</section>;
}

export function MonthlyLedger({ actionLabel, days, expenseHistory, expenseHistoryReady = true, identityLabel, isActionable, onDelete, onEdit, onRetry, splitLabel, status, unavailableActionReason }: MonthlyLedgerProps) {
  const [managerOpen, setManagerOpen] = useState(false);
  const [filters, setFilters] = useState(emptyExpenseLedgerFilter);
  const filtering = expenseHistory !== undefined && Object.values(filters).some(Boolean);
  const invalidRange = Boolean(filters.from && filters.to && filters.from > filters.to);
  const expensesById = new Map(expenseHistory?.map((expense) => [expense.id, expense]));
  const filteredDays = !filtering ? days : !expenseHistoryReady || invalidRange ? [] : days.map((ledgerDay) => ({
    ...ledgerDay,
    items: ledgerDay.items.filter((item) => {
      if (item.kind !== "entry" || !["CASH_EXPENSE", "NON_CASH_EXPENSE"].includes(item.entry.eventType)) return false;
      const expense = expensesById.get(item.entry.entryKey);
      if (filters.from && ledgerDay.key < filters.from || filters.to && ledgerDay.key > filters.to) return false;
      if (filters.paymentMethod && item.entry.metadata.paymentMethod !== filters.paymentMethod) return false;
      if (filters.categoryId === "uncategorized" && (!expense || expense.category !== null)) return false;
      if (filters.categoryId && filters.categoryId !== "uncategorized" && expense?.category?.id !== filters.categoryId) return false;
      return !filters.subcategoryId || expense?.subcategory?.id === filters.subcategoryId;
    }),
  })).filter((ledgerDay) => ledgerDay.items.length > 0);
  const displayedDays = managerOpen || filtering ? filteredDays : previewDays(filteredDays, 5);

  return <Card aria-label="Movimientos del mes" className={`monthly-ledger${managerOpen ? " monthly-ledger-expanded" : ""}`} role="region"><SectionHeader description="Actividad completa del mes en el orden registrado." title="Movimientos del mes" />
    {expenseHistory !== undefined ? <ExpenseLedgerFilters expenses={expenseHistory} ready={expenseHistoryReady} value={filters} onChange={setFilters} /> : null}
    {filtering && invalidRange ? <p role="alert">La fecha desde no puede ser posterior a la fecha hasta.</p> : null}
    {filtering && !invalidRange && expenseHistoryReady && status === "ready" ? <p role="status">{filteredDays.length === 0 ? "No hay gastos que coincidan con los filtros." : `Gastos encontrados: ${filteredDays.reduce((count, ledgerDay) => count + ledgerDay.items.length, 0)}`}</p> : null}
    {status === "loading" || status === "refreshing" ? <p role="status">{status === "loading" ? "Cargando movimientos del mes." : "Actualizando movimientos del mes."}</p> : null}
    {status === "error" ? <div role="alert">No se pudieron cargar los movimientos del mes. {onRetry ? <Button onClick={onRetry} type="button" variant="secondary">Reintentar carga</Button> : null}</div> : null}
    {status === "ready" && days.length === 0 ? <p>No hay movimientos registrados para este mes.</p> : null}
    {displayedDays.map((ledgerDay) => <section aria-labelledby={`ledger-day-${ledgerDay.key}`} className="monthly-ledger-day" key={ledgerDay.key}><h3 id={`ledger-day-${ledgerDay.key}`}>{day(ledgerDay.key)}</h3>{ledgerDay.items.map((item, index) => item.kind === "entry" ? <div data-ledger-item={item.entry.entryKey} key={item.entry.entryKey}><LedgerEntry actionLabel={actionLabel} entry={item.entry} identityLabel={identityLabel} isActionable={isActionable} onDelete={onDelete} onEdit={onEdit} splitLabel={splitLabel} unavailableActionReason={unavailableActionReason} /></div> : <SystemRun actionLabel={actionLabel} entries={item.entries} isActionable={isActionable} key={`${item.entries[0].entryKey}-${index}`} onDelete={onDelete} onEdit={onEdit} unavailableActionReason={unavailableActionReason} />)}</section>)}
    {!filtering && days.some((ledgerDay) => ledgerDay.items.length > 0) ? <button className="manage-trigger monthly-ledger-manage-trigger" onClick={() => setManagerOpen((open) => !open)} type="button">{managerOpen ? "Ocultar gestión de movimientos" : "Ver y gestionar movimientos"}</button> : null}
  </Card>;
}
