import { readNonEmptyString } from "./shared-parsers.js";

export type ApplyCardPurchaseSplitInput = { monthId: string; splitId: string; /** `subcategoryId: null` = apply uncategorized; omitted = the mapped subcategory, or uncategorized when none (S3, L19). */
  subcategoryId?: string | null };
export type PayCardPurchaseSplitFromPocketInput = { monthId: string; splitId: string; pocketId: string };

/** The body may be empty or `{}`: the part then goes to the subcategory mapped from the one chosen at registration, or uncategorized. */
export const parseApplyCardPurchaseSplitInput = (monthId: string, splitId: string, payload: unknown): ApplyCardPurchaseSplitInput => {
  const raw = payload === undefined || payload === null ? {} : payload;
  if (typeof raw !== "object" || Array.isArray(raw)) throw new Error("Los datos para aplicar la parte del mes siguiente no son válidos.");
  const { subcategoryId } = raw as { subcategoryId?: unknown };

  return {
    monthId: readNonEmptyString(monthId, "Identificador del mes"),
    splitId: readNonEmptyString(splitId, "Identificador de la parte pendiente"),
    ...(subcategoryId === undefined ? {} : { subcategoryId: subcategoryId === null ? null : readNonEmptyString(subcategoryId, "Subcategoría") }),
  };
};

export const parsePayCardPurchaseSplitFromPocketInput = (monthId: string, splitId: string, payload: unknown): PayCardPurchaseSplitFromPocketInput => {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Se requiere el bolsillo desde el que pagar la parte del mes siguiente.");

  return {
    monthId: readNonEmptyString(monthId, "Identificador del mes"),
    splitId: readNonEmptyString(splitId, "Identificador de la parte pendiente"),
    pocketId: readNonEmptyString((payload as { pocketId?: unknown }).pocketId, "Bolsillo"),
  };
};
