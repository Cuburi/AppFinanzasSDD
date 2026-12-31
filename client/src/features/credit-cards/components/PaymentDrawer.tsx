import { useEffect, useRef, useState, type ReactNode } from "react";

import { Button, FeedbackBanner, MoneyInput } from "../../../components/ui";
import { api } from "../../../lib/api";
import { formatBusinessDate } from "../../../lib/businessDate";
import { formatCop } from "../../../lib/money";
import type { CreditCardStoredStatementView, InstallmentPaymentSourceType, InstallmentPurchaseView, PendingSplitPaymentSource } from "../../../types";
import { emptySourceDraft, errorMessage, installmentLabel, monthName, newIdempotencyKey, pluralize, purchasesRemaining, todayInBogota, unpaidInstallments, unpaidPurchases, type SourceDraft } from "../model";
import { computeEffects, isBlocked, type PlanEffects, type PlanItem } from "../paymentPlan";
import type { SourceOptions } from "../useSourceOptions";
import { DrawerShell, type DrawerStep } from "./DrawerShell";
import { PaymentSourceFields } from "./PaymentSourceFields";
import { StatementItemsStep } from "./StatementItemPaymentForm";

/** What the drawer pays. A snapshot taken when it opens: the page refreshes behind it after a payment. */
export type PaymentTarget =
  | { kind: "statement"; cardId: string; cardName: string; statement: CreditCardStoredStatementView }
  | { kind: "payoff"; cardId: string; cardName: string; purchase: InstallmentPurchaseView };

type StepId = "items" | "sources" | "confirm" | "done";

type Done = { banner: string; moves: string[]; progress: string[]; effects: string[]; note: string | null };

const formatDay = (value: string) => formatBusinessDate(value, { day: "numeric", month: "short", year: "numeric" });

const sourceOrder: InstallmentPaymentSourceType[] = ["CURRENT_MONTH", "POCKET", "EXTERNAL"];

const payoffLabel = (purchase: InstallmentPurchaseView) => {
  const from = purchase.paidCount + 1;
  const count = purchase.installmentCount;
  return purchase.remainingCount === 1 ? `Cuota ${from} de ${count}` : `Cuotas ${from} a ${count} de ${count} (${purchase.remainingCount} cuotas)`;
};

/** A pending next-month part of a card purchase as an item that needs a funding source. */
const planItemOfSplit = (split: { splitId: string; description: string | null; amount: number }): PlanItem => {
  const description = split.description ?? "Compra sin descripción";
  return {
    id: split.splitId,
    subject: `Parte del mes siguiente · ${description}`,
    description,
    detail: "Parte del mes siguiente",
    amount: split.amount,
    need: "esta parte",
    tag: `Parte del mes siguiente · ${description}`,
    plural: false,
  };
};

const splitSourceTypes: InstallmentPaymentSourceType[] = ["POCKET", "EXTERNAL"];

/** The installments of a statement, or everything left of a purchase, as items that need a funding source. */
const planItemsOf = (target: PaymentTarget): PlanItem[] => {
  if (target.kind === "statement") {
    return unpaidInstallments(target.statement).map((installment) => ({
      id: installment.id,
      subject: installmentLabel(installment),
      description: installment.description,
      detail: `Cuota ${installment.number} de ${installment.installmentCount}`,
      amount: installment.amount,
      need: "esta cuota",
      tag: `Cuota ${installment.number}/${installment.installmentCount} ${installment.description}`,
      plural: false,
    }));
  }
  const { purchase } = target;
  const from = purchase.paidCount + 1;
  const count = purchase.installmentCount;
  const single = purchase.remainingCount === 1;
  return [
    {
      id: purchase.id,
      subject: purchase.description,
      description: purchase.description,
      detail: payoffLabel(purchase),
      amount: purchase.remainingAmount,
      need: "el saldo de la compra",
      tag: single ? `Cuota ${from}/${count} ${purchase.description}` : `Cuotas ${from} a ${count}/${count} ${purchase.description}`,
      plural: !single,
    },
  ];
};

/**
 * The payment drawer: Qué pagás → De dónde sale la plata → Confirmá → Listo. One flow for a statement (items or, for a v1.0 server, an amount)
 * and for paying off an installment purchase. Installments always come included; only their funding source is chosen (S4, S9, S12).
 */
export const PaymentDrawer = ({
  onClose,
  onPaid,
  options,
  target,
  trigger,
}: {
  onClose: () => void;
  onPaid: () => Promise<void>;
  options: SourceOptions;
  target: PaymentTarget;
  trigger: HTMLElement | null;
}) => {
  const statement = target.kind === "statement" ? target.statement : null;
  const purchase = target.kind === "payoff" ? target.purchase : null;
  const amountBased = statement !== null && statement.purchases === undefined;
  const items = amountBased ? [] : planItemsOf(target);
  const purchases = statement && !amountBased ? unpaidPurchases(statement) : [];
  // S8: pending next-month parts of the statement's purchases; each needs a pocket or external source in the same payment.
  const splitItems: PlanItem[] = statement && !amountBased ? (statement.pendingSplits ?? []).map(planItemOfSplit) : [];
  const allItems = [...items, ...splitItems];

  const [stepId, setStepId] = useState<StepId>("items");
  const [partial, setPartial] = useState(false);
  const [purchaseIds, setPurchaseIds] = useState<string[]>(() => purchases.map((entry) => entry.id));
  const [drafts, setDrafts] = useState<Record<string, SourceDraft>>({});
  const [amount, setAmount] = useState(() => (statement && amountBased ? String(Math.max(0, purchasesRemaining(statement))) : ""));
  const [notes, setNotes] = useState("");
  const [paidAt, setPaidAt] = useState(todayInBogota);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  // One key per intended payment: a retry after a lost response reuses it; any edit makes it a different payment.
  const idempotencyKey = useRef<string | null>(null);
  const edit = (apply: () => void) => {
    idempotencyKey.current = null;
    setError(null);
    apply();
  };

  const needsSources = allItems.length > 0;
  const { ensure } = options;
  useEffect(() => {
    if (needsSources && (stepId === "sources" || stepId === "confirm")) ensure();
  }, [ensure, needsSources, stepId]);

  const today = todayInBogota();
  const plan: PlanEffects = computeEffects(allItems, drafts, options);
  const selectedPurchases = purchases.filter((entry) => purchaseIds.includes(entry.id));
  const purchasesTotal = selectedPurchases.reduce((sum, entry) => sum + entry.amount, 0);
  const itemsTotal = items.reduce((sum, item) => sum + item.amount, 0);
  const amountValue = Number(amount);
  const amountMax = statement && amountBased ? purchasesRemaining(statement) : 0;
  const amountValid = Number.isFinite(amountValue) && amountValue > 0 && amountValue <= amountMax;
  const total = amountBased ? (amountValid ? amountValue : 0) : purchasesTotal + itemsTotal;
  const blocked = isBlocked(allItems, plan);
  const dateError = paidAt === "" ? "Poné la fecha del pago." : paidAt > today ? "La fecha del pago no puede ser futura." : null;

  const stepList: DrawerStep[] = [
    { id: "items", label: purchase ? "Qué saldás" : "Qué pagás" },
    ...(needsSources ? [{ id: "sources", label: "De dónde sale la plata" }] : []),
    { id: "confirm", label: "Confirmá" },
    { id: "done", label: "Listo" },
  ];
  const headings: Record<StepId, string> = { items: purchase ? "Qué saldás" : "Qué pagás", sources: "De dónde sale la plata", confirm: "Confirmá el pago", done: "Listo" };
  const goTo = (next: StepId) => setStepId(next);
  const afterItems: StepId = needsSources ? "sources" : "confirm";

  const updateDrafts = (itemIds: string[], changes: Partial<SourceDraft>) =>
    edit(() => setDrafts((current) => Object.fromEntries([...Object.entries(current), ...itemIds.map((id) => [id, { ...(current[id] ?? emptySourceDraft()), ...changes }] as const)])));

  const applyToAll = (type: InstallmentPaymentSourceType) => {
    const first = drafts[items[0]?.id ?? ""] ?? emptySourceDraft();
    edit(() => setDrafts(Object.fromEntries(items.map((item) => [item.id, { type, subcategoryId: first.subcategoryId, pocketId: first.pocketId }]))));
  };

  const doneFor = (): Done => {
    const effects = [
      ...Object.values(plan.bySubcategory).map((entry) => `Disponible de ${entry.name}: ${formatCop(entry.before)} → ${formatCop(entry.after)}`),
      ...Object.values(plan.byPocket).map((entry) => `Saldo de ${entry.name}: ${formatCop(entry.before)} → ${formatCop(entry.after)}`),
    ];
    const moves: string[] = [];
    const progress: string[] = [];
    if (selectedPurchases.length > 0) moves.push(`Compras del extracto ${formatCop(purchasesTotal)} marcadas como pagadas · no cambian tu mes (ya estaban descontadas)`);
    for (const item of allItems) {
      const effect = plan.effects[item.id];
      if (effect?.type === "CURRENT_MONTH") moves.push(`Gasto en ${effect.subcategory.name} ${formatCop(item.amount)} · ${item.tag}`);
      else if (effect?.type === "POCKET") moves.push(`Retiro de bolsillo ${effect.pocket.name} ${formatCop(item.amount)} · ${item.tag}`);
      else moves.push(`Sin movimiento · ${item.tag} ${item.plural ? "marcadas" : "marcada"} como pagada${item.plural ? "s" : ""} fuera de la app (${formatCop(item.amount)})`);
    }
    if (statement) {
      for (const installment of unpaidInstallments(statement)) progress.push(`${installment.description} · ${installment.number - 1} de ${installment.installmentCount} → ${installment.number} de ${installment.installmentCount} pagadas`);
    }
    if (purchase) progress.push(`${purchase.description} · ${purchase.paidCount} de ${purchase.installmentCount} → ${purchase.installmentCount} de ${purchase.installmentCount} pagadas · compra saldada`);

    const date = formatDay(paidAt);
    if (purchase) return { banner: `Saldaste ${purchase.description}: ${formatCop(total)} el ${date}.`, moves, progress, effects, note: null };
    const settled = statement !== null && total >= statement.remainingAmount;
    const month = monthName(statement!.cutoffDate);
    if (amountBased) return { banner: `Pagaste ${formatCop(total)} del extracto de ${month} el ${date}.${settled ? ` ${target.cardName} quedó a paz y salvo.` : ""}`, moves: [], progress: [], effects: [], note: "No cambia tu disponible del mes: el gasto ya se descontó al comprar." };
    return { banner: `Pagaste el extracto de ${month}: ${formatCop(total)} el ${date}.${settled ? ` ${target.cardName} quedó a paz y salvo.` : ""}`, moves, progress, effects, note: null };
  };

  const submit = async () => {
    if (saving || dateError || blocked || total <= 0) return;
    setSaving(true);
    setError(null);
    idempotencyKey.current ??= newIdempotencyKey();
    const request = { idempotencyKey: idempotencyKey.current };
    try {
      if (purchase) {
        const source = plan.sources[purchase.id]!;
        await api.payOffInstallmentPurchase(purchase.id, { paidAt, source }, request);
      } else if (statement && amountBased) {
        await api.registerCreditCardStatementPayment(statement.id, { amount: amountValue, paidAt, notes: notes.trim() === "" ? null : notes.trim() }, request);
      } else if (statement) {
        // Every unpaid installment of the statement is always part of the payment (S9, L19).
        await api.registerCreditCardItemPayment(
          statement.id,
          {
            paidAt,
            purchaseMovementIds: selectedPurchases.map((entry) => entry.id),
            installments: items.map((item) => ({ installmentId: item.id, source: plan.sources[item.id]! })),
            // Every pending split of the statement must be covered by this payment.
            ...(splitItems.length > 0 ? { pendingSplits: splitItems.map((item) => ({ splitId: item.id, source: plan.sources[item.id] as PendingSplitPaymentSource })) } : {}),
          },
          request,
        );
      }
    } catch (paymentError) {
      setError(errorMessage(paymentError, purchase ? "No se pudo saldar la compra." : "No se pudo registrar el pago."));
      setSaving(false);
      return;
    }
    idempotencyKey.current = null;
    setDone(doneFor());
    setSaving(false);
    goTo("done");
    await onPaid();
  };

  const close = () => {
    if (!saving) onClose();
  };

  const missingCount = items.filter((item) => item.id in plan.missing).length;
  const missingSplits = splitItems.filter((item) => item.id in plan.missing).length;
  const missingParts = [
    ...(missingCount > 0 ? [`${missingCount} ${pluralize(missingCount, "cuota", "cuotas")}`] : []),
    ...(missingSplits > 0 ? [`${missingSplits} ${pluralize(missingSplits, "parte del mes siguiente", "partes del mes siguiente")}`] : []),
  ];
  const sourceStatus = Object.keys(plan.problems).length > 0 ? "Corregí el bolsillo para seguir" : missingParts.length > 0 ? `Falta elegir la fuente de ${missingParts.join(" y ")}` : purchase ? "La fuente está lista" : splitItems.length > 0 ? "Todas las fuentes están listas" : "Todas las cuotas tienen fuente";
  const splitsTotal = splitItems.reduce((sum, item) => sum + item.amount, 0);
  const monthUnavailable = options.status === "ready" && !options.hasActiveMonth;
  const afterPayment = statement ? statement.remainingAmount - total : 0;

  let body: ReactNode = null;
  let actions: ReactNode = null;

  if (stepId === "items") {
    if (purchase) {
      body = (
        <>
          <div className="credit-card-panel credit-card-panel-pad">
            <div className="credit-card-sumline">
              <span className="credit-card-row-text">
                <strong>{purchase.description}</strong>
                <small>{payoffLabel(purchase)}</small>
              </span>
              <strong className="credit-card-amount">{formatCop(purchase.remainingAmount)}</strong>
            </div>
          </div>
          <p className="credit-card-hint">Saldás toda la compra: se marcan como pagadas todas las cuotas que faltan, con una sola fuente.</p>
          <div aria-label="Total a pagar" className="credit-card-slip" role="group">
            <div className="credit-card-sumline">
              <span>Total a pagar</span>
              <strong className="credit-card-total-amount">{formatCop(total)}</strong>
            </div>
          </div>
        </>
      );
    } else if (statement && amountBased) {
      body = (
        <>
          <label className="field">
            <span>Monto del pago</span>
            <MoneyInput disabled={saving} value={amount} onValueChange={(digits) => edit(() => setAmount(digits))} />
          </label>
          {amountValid ? <p className="credit-card-hint">{`Podés pagar hasta ${formatCop(amountMax)}.`}</p> : <p className="credit-card-hint credit-card-hint-warn">{`El pago debe ser mayor que cero y no puede superar el saldo pendiente (${formatCop(amountMax)}).`}</p>}
        </>
      );
    } else if (statement) {
      body = (
        <>
        {splitItems.length > 0 ? (
          <p className="credit-card-note credit-card-note-warning">{`Este extracto tiene ${splitItems.length === 1 ? "una compra con parte pendiente" : `${splitItems.length} compras con parte pendiente`} del mes siguiente: ${formatCop(splitsTotal)}. La cubrís en el siguiente paso.`}</p>
        ) : null}
        <StatementItemsStep
          disabled={saving}
          onPartialChange={(next) =>
            edit(() => {
              setPartial(next);
              if (!next) setPurchaseIds(purchases.map((entry) => entry.id));
            })
          }
          onTogglePurchase={(id) => edit(() => setPurchaseIds((current) => (current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id])))}
          partial={partial}
          selectedPurchaseIds={purchaseIds}
          statement={statement}
          total={total}
        />
        </>
      );
    }
    actions = (
      <>
        <Button onClick={close} type="button" variant="tertiary">Cancelar</Button>
        <Button disabled={total <= 0} onClick={() => goTo(afterItems)} type="button">{needsSources ? "Siguiente: de dónde sale" : "Siguiente: confirmar"}</Button>
      </>
    );
  } else if (stepId === "sources") {
    body = (
      <>
        {options.error ? <p className="credit-card-hint credit-card-hint-danger" role="alert">{options.error}</p> : null}
        {options.status === "loading" ? <p className="credit-card-hint">Cargando tus subcategorías y bolsillos…</p> : null}
        {monthUnavailable ? <p className="credit-card-hint">No hay un mes activo: elegí un bolsillo o un pago externo.</p> : null}
        {selectedPurchases.length > 0 ? (
          <div className="credit-card-panel credit-card-panel-pad">
            <div className="credit-card-sumline">
              <span className="credit-card-row-text">
                <strong>Compras del extracto</strong>
                <small>Ya descontadas de tu mes cuando compraste. No piden fuente.</small>
              </span>
              <strong className="credit-card-amount">{formatCop(purchasesTotal)}</strong>
            </div>
          </div>
        ) : null}
        {items.length > 1 ? (
          <div aria-label="Usar la misma fuente para todas" className="credit-card-all" role="group">
            <span className="eyebrow">Usar la misma fuente para todas</span>
            {(["CURRENT_MONTH", "POCKET", "EXTERNAL"] as const).map((type) => (
              <Button disabled={saving || (type === "CURRENT_MONTH" && monthUnavailable)} key={type} onClick={() => applyToAll(type)} type="button" variant="tertiary">
                {type === "CURRENT_MONTH" ? "Mes actual" : type === "POCKET" ? "Bolsillo" : "Externo"}
              </Button>
            ))}
          </div>
        ) : null}
        {items.map((item) => (
          <section aria-label={item.subject} className="credit-card-panel credit-card-panel-pad stack-sm" key={item.id}>
            <div className="credit-card-sumline">
              <span className="credit-card-row-text">
                <strong>{item.description}</strong>
                <small>{item.detail}</small>
              </span>
              <strong className="credit-card-amount">{formatCop(item.amount)}</strong>
            </div>
            <PaymentSourceFields
              disabled={saving}
              draft={drafts[item.id] ?? emptySourceDraft()}
              effect={plan.effects[item.id]}
              item={item}
              missing={plan.missing[item.id]}
              onChange={(next) => updateDrafts([item.id], next)}
              options={options}
              problem={plan.problems[item.id]}
              warning={plan.warnings[item.id]}
            />
          </section>
        ))}
        {splitItems.length > 0 ? (
          <section aria-label="Partes pendientes del mes siguiente" className="stack-sm">
            <div className="credit-card-group-heading">
              <h3>Partes pendientes del mes siguiente</h3>
              <span>{formatCop(splitsTotal)}</span>
            </div>
            <p className="credit-card-hint">Estas compras se repartieron entre este mes y el siguiente, y esa parte todavía no se resolvió. Cubrilas desde un bolsillo o como plata externa (fuera de la app) para poder pagar el extracto; no suman al total del pago.</p>
            {splitItems.map((item) => (
              <section aria-label={item.subject} className="credit-card-panel credit-card-panel-pad stack-sm" key={item.id}>
                <div className="credit-card-sumline">
                  <span className="credit-card-row-text">
                    <strong>{item.description}</strong>
                    <small>{item.detail}</small>
                  </span>
                  <strong className="credit-card-amount">{formatCop(item.amount)}</strong>
                </div>
                <PaymentSourceFields
                  disabled={saving}
                  draft={drafts[item.id] ?? emptySourceDraft()}
                  effect={plan.effects[item.id]}
                  item={item}
                  missing={plan.missing[item.id]}
                  onChange={(next) => updateDrafts([item.id], next)}
                  options={options}
                  problem={plan.problems[item.id]}
                  sourceTypes={splitSourceTypes}
                  warning={plan.warnings[item.id]}
                />
              </section>
            ))}
          </section>
        ) : null}
      </>
    );
    actions = (
      <>
        <Button onClick={() => goTo("items")} type="button" variant="tertiary">Atrás</Button>
        <span className="credit-card-hint credit-card-footer-status" id="payment-source-status" role="status">{sourceStatus}</span>
        <Button aria-describedby="payment-source-status" disabled={blocked} onClick={() => goTo("confirm")} type="button">Revisar pago</Button>
      </>
    );
  } else if (stepId === "confirm") {
    const byType = (type: InstallmentPaymentSourceType) => allItems.filter((item) => plan.effects[item.id]?.type === type);
    body = (
      <>
        {error ? <FeedbackBanner tone="error">{error}</FeedbackBanner> : null}
        <ul aria-label="Resumen del pago" className="credit-card-panel credit-card-panel-pad credit-card-summary-list">
          {selectedPurchases.length > 0 ? (
            <li>
              <span className="credit-card-row-text">
                <strong>Compras del extracto</strong>
                <small>Ya descontadas de tu mes: no cambian el Disponible.</small>
              </span>
              <strong className="credit-card-amount">{formatCop(purchasesTotal)}</strong>
            </li>
          ) : null}
          {amountBased ? (
            <li>
              <span className="credit-card-row-text">
                <strong>Pago al extracto</strong>
                <small>No cambia tu disponible del mes: el gasto ya se descontó al comprar.</small>
              </span>
              <strong className="credit-card-amount">{formatCop(total)}</strong>
            </li>
          ) : null}
          {sourceOrder.flatMap((type) =>
            byType(type).map((item) => {
              const effect = plan.effects[item.id]!;
              return (
                <li key={item.id}>
                  <span className="credit-card-row-text">
                    <strong>{effect.type === "CURRENT_MONTH" ? `Mes actual · ${effect.subcategory.categoryName} / ${effect.subcategory.name}` : effect.type === "POCKET" ? `Bolsillo ${effect.pocket.name}` : "Externo"}</strong>
                    <span>{item.subject}</span>
                    <small>
                      {effect.type === "CURRENT_MONTH"
                        ? `Disponible de ${effect.subcategory.name}: ${formatCop(effect.before)} → ${formatCop(effect.after)}`
                        : effect.type === "POCKET"
                          ? `Saldo de ${effect.pocket.name}: ${formatCop(effect.before)} → ${formatCop(effect.after)}`
                          : "Se marca como pagada; no cambia ningún saldo."}
                    </small>
                  </span>
                  <strong className="credit-card-amount">{formatCop(item.amount)}</strong>
                </li>
              );
            }),
          )}
          <li className="credit-card-summary-total">
            <strong>Total</strong>
            <strong className="credit-card-total-amount">{formatCop(total)}</strong>
          </li>
        </ul>
        {splitItems.length > 0 ? <p className="credit-card-hint">{`Las partes del mes siguiente (${formatCop(splitsTotal)}) no suman al total: se resuelven con la fuente elegida en este mismo pago.`}</p> : null}
        <div className="field">
          <label htmlFor="payment-date">Fecha del pago</label>
          <input
            aria-describedby="payment-date-help"
            aria-invalid={dateError ? true : undefined}
            disabled={saving}
            id="payment-date"
            max={today}
            onChange={(event) => {
              const value = event.target.value;
              edit(() => setPaidAt(value));
            }}
            type="date"
            value={paidAt}
          />
          {dateError ? <small className="credit-card-field-error" id="payment-date-help" role="alert">{dateError}</small> : <small id="payment-date-help">{`Por defecto hoy (${formatDay(today)}). Podés cambiarla.`}</small>}
        </div>
        {amountBased ? (
          <label className="field">
            <span>Nota (opcional)</span>
            <input disabled={saving} maxLength={200} value={notes} onChange={(event) => edit(() => setNotes(event.target.value))} />
          </label>
        ) : null}
        {statement ? (
          afterPayment > 0 ? (
            <p className="credit-card-note credit-card-note-warning">{`Después de este pago quedan ${formatCop(afterPayment)} sin pagar en este extracto (vence el ${formatDay(statement.dueDate)}).`}</p>
          ) : (
            <p className="credit-card-note credit-card-note-success">{`Con este pago ${target.cardName} queda a paz y salvo con el extracto de ${monthName(statement.cutoffDate)}.`}</p>
          )
        ) : null}
      </>
    );
    actions = (
      <>
        <Button disabled={saving} onClick={() => goTo(needsSources ? "sources" : "items")} type="button" variant="tertiary">Atrás</Button>
        <Button disabled={saving || dateError !== null} onClick={() => void submit()} type="button">{`Pagar ${formatCop(total)}`}</Button>
      </>
    );
  } else if (done) {
    body = (
      <>
        <section aria-label="Pago registrado" className="credit-card-note credit-card-note-success credit-card-done" role="status">
          <span className="pill success">Pago registrado</span>
          <span>{done.banner}</span>
        </section>
        {done.note ? <p className="credit-card-hint">{done.note}</p> : null}
        {done.moves.length > 0 || done.progress.length > 0 ? (
          <div className="credit-card-two-col">
            {done.moves.length > 0 ? (
              <div className="credit-card-panel credit-card-panel-pad">
                <h3 className="eyebrow" id="done-moves">Movimientos creados</h3>
                <ul aria-labelledby="done-moves" className="credit-card-plain-list">{done.moves.map((line) => <li key={line}>{line}</li>)}</ul>
              </div>
            ) : null}
            {done.progress.length > 0 || done.effects.length > 0 ? (
              <div className="credit-card-panel credit-card-panel-pad">
                {done.progress.length > 0 ? (
                  <>
                    <h3 className="eyebrow" id="done-progress">Avance de cuotas</h3>
                    <ul aria-labelledby="done-progress" className="credit-card-plain-list">{done.progress.map((line) => <li key={line}>{line}</li>)}</ul>
                  </>
                ) : null}
                {done.effects.length > 0 ? <ul className="credit-card-plain-list credit-card-hint">{done.effects.map((line) => <li key={line}>{line}</li>)}</ul> : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </>
    );
    actions = <Button onClick={onClose} type="button">Cerrar</Button>;
  }

  return (
    <DrawerShell
      actions={actions}
      closeLabel={stepId === "done" ? "Cerrar ventana" : "Cerrar sin pagar"}
      currentStep={stepId}
      eyebrow={purchase ? `Saldar compra · ${purchase.description}` : `Pagar extracto · ${target.cardName}`}
      fallbackFocusId={`card-heading-${target.cardId}`}
      onClose={close}
      steps={stepList}
      title={headings[stepId]}
      trigger={trigger}
    >
      {body}
    </DrawerShell>
  );
};
