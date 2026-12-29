import { useEffect, useState } from "react";

import { Button, FeedbackBanner, MoneyInput, StatusPill } from "../../../components/ui";
import { formatCop, toMoneyInputValue } from "../../../lib/money";
import type { CreateCreditCardInput, CreditCardView } from "../../../types";

const emptyCardForm = () => ({ issuer: "", name: "", limit: "", closingDay: "", dueDay: "" });

type CardForm = ReturnType<typeof emptyCardForm>;

const cardFormFromView = (card: CreditCardView): CardForm => ({
  issuer: card.issuer,
  name: card.name,
  limit: toMoneyInputValue(card.limit),
  closingDay: card.closingDay.toString(),
  dueDay: card.dueDay.toString(),
});

const cardInput = (form: CardForm): CreateCreditCardInput => ({
  issuer: form.issuer.trim(),
  name: form.name.trim(),
  limit: form.limit.trim() === "" ? null : Number(form.limit),
  closingDay: Number(form.closingDay),
  dueDay: Number(form.dueDay),
});

const isDay = (value: number) => Number.isInteger(value) && value >= 1 && value <= 31;

const validCardInput = (input: CreateCreditCardInput) =>
  input.issuer.length > 0 &&
  input.name.length > 0 &&
  (input.limit === null || input.limit === undefined || (Number.isFinite(input.limit) && input.limit > 0)) &&
  isDay(input.closingDay) &&
  isDay(input.dueDay);

const validationMessage = "Ingresá el emisor y el nombre de la tarjeta, un cupo mayor que cero si lo registrás, y días de corte y de pago entre 1 y 31.";

const CardFormFields = ({ disabled, form, onChange }: { disabled: boolean; form: CardForm; onChange: (field: keyof CardForm, value: string) => void }) => (
  <>
    <label className="field">
      <span>Banco o emisor</span>
      <input disabled={disabled} value={form.issuer} onChange={(event) => onChange("issuer", event.target.value)} />
    </label>
    <label className="field">
      <span>Nombre de la tarjeta</span>
      <input disabled={disabled} value={form.name} onChange={(event) => onChange("name", event.target.value)} />
    </label>
    <label className="field">
      <span>Cupo (opcional)</span>
      <MoneyInput disabled={disabled} value={form.limit} onValueChange={(digits) => onChange("limit", digits)} />
    </label>
    <label className="field">
      <span>Día de corte</span>
      <input disabled={disabled} min="1" max="31" step="1" type="number" value={form.closingDay} onChange={(event) => onChange("closingDay", event.target.value)} />
    </label>
    <label className="field">
      <span>Día de pago</span>
      <input disabled={disabled} min="1" max="31" step="1" type="number" value={form.dueDay} onChange={(event) => onChange("dueDay", event.target.value)} />
    </label>
  </>
);

/** Create-card form. Validates in Spanish; `onSubmit` resolves true when the card was created (the form then clears). */
export const CreateCardForm = ({ disabled, onInvalid, onSubmit }: { disabled: boolean; onInvalid: (message: string) => void; onSubmit: (input: CreateCreditCardInput) => Promise<boolean> }) => {
  const [form, setForm] = useState<CardForm>(emptyCardForm);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = cardInput(form);
    if (!validCardInput(input)) {
      onInvalid(validationMessage);
      return;
    }
    if (await onSubmit(input)) setForm(emptyCardForm());
  };

  return (
    <form aria-label="Crear tarjeta" className="credit-card-form" onSubmit={submit}>
      <CardFormFields disabled={disabled} form={form} onChange={(field, value) => setForm((current) => ({ ...current, [field]: value }))} />
      <Button disabled={disabled} type="submit">Crear tarjeta</Button>
    </form>
  );
};

/** Card maintenance (edit, deactivate, reactivate, add): secondary, shown only when the user asks for it. */
export const CardManagement = ({
  cards,
  disabled,
  error,
  loading,
  onChangeLifecycle,
  onCreate,
  onInvalid,
  onUpdate,
}: {
  cards: CreditCardView[] | null;
  disabled: boolean;
  error: string | null;
  loading: boolean;
  onChangeLifecycle: (card: CreditCardView) => Promise<void>;
  onCreate: (input: CreateCreditCardInput) => Promise<boolean>;
  onInvalid: (message: string) => void;
  onUpdate: (card: CreditCardView, input: CreateCreditCardInput) => Promise<void>;
}) => {
  const [edits, setEdits] = useState<Record<string, CardForm>>({});

  useEffect(() => {
    setEdits(Object.fromEntries((cards ?? []).map((card) => [card.id, cardFormFromView(card)])));
  }, [cards]);

  return (
    <div className="stack-md">
      {loading ? <p>Cargando tarjetas...</p> : null}
      {error ? <FeedbackBanner tone="error">Los extractos siguen visibles aunque no se pudo cargar el listado de tarjetas.</FeedbackBanner> : null}

      {cards?.length ? (
        <div className="stack-sm">
          {cards.map((card) => {
            const form = edits[card.id] ?? cardFormFromView(card);
            const updateForm = (field: keyof CardForm, value: string) => setEdits((current) => ({ ...current, [card.id]: { ...form, [field]: value } }));

            return (
              <article aria-label={`Tarjeta ${card.name}`} className="credit-card-item stack-sm" key={card.id}>
                <div className="credit-card-statement-heading">
                  <div>
                    <strong>{card.name}</strong>
                    <p>
                      {card.issuer} · {card.limit === null ? "Sin cupo registrado" : `Cupo: ${formatCop(card.limit)}`} · Corte día {card.closingDay} · Pago día {card.dueDay}
                    </p>
                  </div>
                  <StatusPill aria-label={`Estado de la tarjeta: ${card.active ? "Activa" : "Inactiva"}`} tone={card.active ? "success" : "neutral"}>{card.active ? "Activa" : "Inactiva"}</StatusPill>
                </div>
                <details className="credit-card-disclosure">
                  <summary>Editar tarjeta</summary>
                  <form
                    aria-label={`Editar ${card.name}`}
                    className="credit-card-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const input = cardInput(form);
                      if (!validCardInput(input)) onInvalid(validationMessage);
                      else void onUpdate(card, input);
                    }}
                  >
                    <CardFormFields disabled={disabled} form={form} onChange={updateForm} />
                    <Button disabled={disabled} type="submit">Guardar cambios</Button>
                  </form>
                </details>
                <div>
                  <Button disabled={disabled} onClick={() => void onChangeLifecycle(card)} type="button" variant="tertiary">
                    {card.active ? "Desactivar" : "Reactivar"}
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      ) : null}

      {cards?.length ? <h2 className="credit-card-subtitle">Agregar otra tarjeta</h2> : null}
      <CreateCardForm disabled={disabled} onInvalid={onInvalid} onSubmit={onCreate} />
    </div>
  );
};
