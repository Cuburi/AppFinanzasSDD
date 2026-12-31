import type { ApplyCardPurchaseSplitInput, PayCardPurchaseSplitFromPocketInput } from "../../dto/index.js";
import type { MonthView } from "../../dto/index.js";
import { mapMonth } from "../../mappers/monthly-cycle-mappers.js";
import { createCardPurchaseSplitOperations } from "../../workflows/card-purchase-split-service.js";
import type { MonthlyCyclePorts } from "../ports/monthly-cycle-ports.js";

import { todayInBogota } from "../../../../shared/business-date.js";

export const CARD_PURCHASE_SPLIT_USE_CASE_NAMES = ["applyCardPurchaseSplit", "payCardPurchaseSplitFromPocket"] as const;

export type CardPurchaseSplitUseCases = {
  applyCardPurchaseSplit(input: ApplyCardPurchaseSplitInput): Promise<MonthView>;
  payCardPurchaseSplitFromPocket(input: PayCardPurchaseSplitFromPocketInput): Promise<MonthView>;
};

/** Resolves the pending part of last month's split card purchase in the active month (S6): apply it there or pay it from a pocket. */
export const createCardPurchaseSplitUseCases = (ports: MonthlyCyclePorts, now: () => Date = () => new Date()): CardPurchaseSplitUseCases => ({
  async applyCardPurchaseSplit(input) {
    const month = await ports.transactionRunner.runSerializable(async (txPorts) => {
      await createCardPurchaseSplitOperations(txPorts).applyInMonth({ ...input, today: todayInBogota(now()) });
      return txPorts.months.findById(input.monthId);
    });

    return mapMonth(month);
  },

  async payCardPurchaseSplitFromPocket(input) {
    const month = await ports.transactionRunner.runSerializable(async (txPorts) => {
      await createCardPurchaseSplitOperations(txPorts).payFromPocketInMonth({ ...input, today: todayInBogota(now()) });
      return txPorts.months.findById(input.monthId);
    });

    return mapMonth(month);
  },
});
