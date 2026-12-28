import { useCallback, useRef, useState } from "react";

import { api } from "../../lib/api";
import type { SavingsPocket } from "../../types";
import { errorMessage } from "./model";

export type SubcategoryOption = { id: string; name: string; categoryName: string; available: number };

export type SourceOptions = {
  status: "idle" | "loading" | "ready" | "error";
  error: string | null;
  hasActiveMonth: boolean;
  subcategories: SubcategoryOption[];
  pockets: SavingsPocket[];
  /** Loads the active month and pockets the first time a source selector needs them. */
  ensure: () => void;
  /** Reloads them if they were ever loaded (balances change after a payment). */
  reload: () => void;
};

const idle = { status: "idle" as const, error: null, hasActiveMonth: false, subcategories: [], pockets: [] };

/** Options for the funding source of an installment: the active month's subcategories and the active pockets, with their balances. */
export const useSourceOptions = (): SourceOptions => {
  const [state, setState] = useState<Omit<SourceOptions, "ensure" | "reload">>(idle);
  const requested = useRef(false);

  const load = useCallback(async () => {
    requested.current = true;
    setState((current) => ({ ...current, status: "loading", error: null }));
    try {
      const [month, pockets] = await Promise.all([api.getActiveMonth(), api.getPockets("active")]);
      const open = month !== null && month.status === "ACTIVE";
      setState({
        status: "ready",
        error: null,
        hasActiveMonth: open,
        subcategories: open
          ? month.categories.flatMap((category) => category.subcategories.map((subcategory) => ({ id: subcategory.id, name: subcategory.name, categoryName: category.name, available: subcategory.available })))
          : [],
        pockets,
      });
    } catch (error) {
      setState({ ...idle, status: "error", error: errorMessage(error, "No se pudieron cargar las fuentes de pago.") });
    }
  }, []);

  const ensure = useCallback(() => {
    if (!requested.current) void load();
  }, [load]);
  const reload = useCallback(() => {
    if (requested.current) void load();
  }, [load]);

  return { ...state, ensure, reload };
};
