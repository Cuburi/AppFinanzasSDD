import { type Request, Router } from "express";

import { runIdempotentCreate, type IdempotencyStore, type StoredIdempotencyResponse } from "../../lib/idempotency.js";

import {
  type BasicMonthlyReportView,
  type CreateMonthCategoryInput,
  type CreateMonthSubcategoryInput,
  type CreateMonthlyIncomeInput,
  type ExpenseHistoryQueryInput,
  type ExpenseHistoryView,
  type MonthlyLedgerView,
  type MonthView,
  type OpenMonthInput,
  type RecordExpenseInput,
  type UpdateExpenseInput,
  type UpdateMonthCategoryInput,
  type UpdateMonthSubcategoryInput,
  type UpdateMonthlyIncomeInput,
  parseApplyCardPurchaseSplitInput,
  parsePayCardPurchaseSplitFromPocketInput,
  parseCreateMonthlyIncomeInput,
  parseCloseMonthInput,
  parseCreateMonthCategoryInput,
  parseCreateMonthSubcategoryInput,
  parseCashSummaryInput,
  parseDepositToPocketInput,
  parseWithdrawFromPocketInput,
  parseDeleteExpenseInput,
  parseDeleteMonthCategoryInput,
  parseDeleteMonthSubcategoryInput,
  parseExpenseHistoryQueryInput,
  parseMonthlyLedgerQueryInput,
  parseBasicReportInput,
  parseOpenMonthInput,
  parseRecordExpenseInput,
  parseTemplateInput,
  parseUpdateExpenseInput,
  parseUpdateMonthCategoryInput,
  parseUpdateMonthlyIncomeInput,
  parseUpdateMonthSubcategoryInput,
  parseWithdrawCashInput,
} from "./dto/index.js";
import type { LifecycleUseCases } from "./application/use-cases/lifecycle-use-cases.js";
import type { MovementUseCases } from "./application/use-cases/movement-use-cases.js";
import type { TemplateUseCases } from "./application/use-cases/template-use-cases.js";
import type { IncomeUseCases } from "./application/use-cases/income-use-cases.js";
import type { CashUseCases } from "./application/use-cases/cash-use-cases.js";
import type { ClosureUseCases } from "./application/use-cases/closure-use-cases.js";
import type { ReportsUseCases } from "./application/use-cases/reports-use-cases.js";
import type { ExpenseHistoryUseCases } from "./application/use-cases/expense-history-use-cases.js";
import type { MonthStructureUseCases } from "./application/use-cases/month-structure-use-cases.js";
import type { LedgerUseCases } from "./application/use-cases/ledger-use-cases.js";
import type { CardPurchaseSplitUseCases } from "./application/use-cases/card-purchase-split-use-cases.js";
import { CardPurchaseSplitRuleError, DomainError, SemanticError } from "./shared/service-errors.js";

const isDomainError = (error: unknown): error is DomainError => error instanceof DomainError;

/** An answer that is sent but not stored for the Idempotency-Key (thrown out of `runIdempotentCreate`, which releases the key). */
class UnstoredAnswer extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly body: { code?: string; message: string },
  ) {
    super(body.message);
    this.name = "UnstoredAnswer";
  }
}

const readMessage = (error: unknown) => (error instanceof Error ? error.message : "Error inesperado.");

export type TemplateRouteService = TemplateUseCases;
export type IncomeRouteService = IncomeUseCases;
export type CashRouteService = CashUseCases;
export type ClosureRouteService = ClosureUseCases;
export type ReportsRouteService = ReportsUseCases;
export type ExpenseHistoryRouteService = ExpenseHistoryUseCases;
export type LifecycleRouteService = Pick<LifecycleUseCases, "openMonth" | "getActiveMonth">;
export type MovementRouteService = MovementUseCases;
export type MonthStructureRouteService = MonthStructureUseCases;
export type LedgerRouteService = LedgerUseCases;
export type CardPurchaseSplitRouteService = CardPurchaseSplitUseCases;

export type MonthlyCycleRouteService = TemplateRouteService & IncomeRouteService & CashRouteService & ClosureRouteService & ReportsRouteService & ExpenseHistoryRouteService & LifecycleRouteService & MovementRouteService & MonthStructureRouteService & LedgerRouteService & CardPurchaseSplitRouteService;

type CreateMonthlyCycleRouterOptions = {
  idempotencyStore?: IdempotencyStore;
};

export const createMonthlyCycleRouter = (routeService: Partial<MonthlyCycleRouteService>, options: CreateMonthlyCycleRouterOptions = {}) => {
  const service = routeService as MonthlyCycleRouteService;
  const router = Router();

  const runCreate = async (request: Request, scope: string, execute: () => Promise<StoredIdempotencyResponse>) =>
    runIdempotentCreate({ request, scope, store: options.idempotencyStore, execute });

  /**
   * Resolving a pending split part is a financial create. Only definitive answers are stored for the Idempotency-Key: success,
   * request validation and the split's own rules. Funding and month-state errors (pocket funds, closed month) depend on state the
   * user can change, so they are answered but released, and a retry with the same key runs again.
   */
  const runSplitResolution = async <T>(request: Request, scope: string, parse: () => T, execute: (input: T) => Promise<MonthView>): Promise<StoredIdempotencyResponse> => {
    try {
      return await runCreate(request, scope, async () => {
        let input: T;
        try {
          input = parse();
        } catch (error) {
          return { statusCode: 400, body: { message: readMessage(error) } };
        }
        try {
          return { statusCode: 201, body: await execute(input) };
        } catch (error) {
          if (error instanceof CardPurchaseSplitRuleError) return { statusCode: error.statusCode, body: { message: error.message } };
          if (isDomainError(error)) throw new UnstoredAnswer(error.statusCode, error instanceof SemanticError ? { code: error.code, message: error.message } : { message: error.message });
          throw error; // unexpected: the key is released so a retry runs again
        }
      });
    } catch (error) {
      if (error instanceof UnstoredAnswer) return { statusCode: error.statusCode, body: error.body };
      console.error(`[monthly-cycle] ${scope} failed`, error);
      return { statusCode: 500, body: { message: "No se pudo resolver la parte pendiente. Intentá de nuevo." } };
    }
  };

  router.get("/template", async (_request, response) => {
    const template = await service.getTemplate();
    response.json(template);
  });

  router.put("/template", async (request, response) => {
    try {
      const payload = parseTemplateInput(request.body);
      const template = await service.updateTemplate(payload);
      response.json(template);
    } catch (error) {
      if (isDomainError(error)) {
        response.status(error.statusCode).json({ message: error.message });
        return;
      }

      response.status(400).json({ message: readMessage(error) });
    }
  });

  router.post("/months/open", async (request, response) => {
    try {
      const payload = parseOpenMonthInput(request.body);
      const month = await service.openMonth(payload);
      response.status(201).json(month);
    } catch (error) {
      if (isDomainError(error)) {
        response.status(error.statusCode).json({ message: error.message });
        return;
      }

      response.status(400).json({ message: readMessage(error) });
    }
  });

  router.get("/months/active", async (_request, response) => {
    const month = await service.getActiveMonth();
    response.json({ month });
  });

  router.get("/months/latest-closed", async (_request, response) => {
    response.json({ month: await service.getLatestClosedMonth() });
  });

  router.get("/months/:id", async (request, response) => {
    try {
      response.json(await service.getMonth(request.params.id));
    } catch (error) {
      response.status(isDomainError(error) ? error.statusCode : 400).json({ message: readMessage(error) });
    }
  });

  router.post("/months/:id/expenses", async (request, response) => {
    const result = await runCreate(request, "POST /api/months/:id/expenses", async () => {
      try {
        const payload = parseRecordExpenseInput(request.params.id, request.body);
        const month = await service.recordExpense(payload);
        return { statusCode: 201, body: month };
      } catch (error) {
        if (isDomainError(error)) return { statusCode: error.statusCode, body: { message: error.message } };

        return { statusCode: 400, body: { message: readMessage(error) } };
      }
    });
    response.status(result.statusCode).json(result.body);
  });

  router.patch("/months/:id/expenses/:expenseId", async (request, response) => {
    try {
      const payload = parseUpdateExpenseInput(request.params.id, request.params.expenseId, request.body);
      const month = await service.updateExpense(payload);
      response.json(month);
    } catch (error) {
      if (isDomainError(error)) {
        response.status(error.statusCode).json({ message: error.message });
        return;
      }

      response.status(400).json({ message: readMessage(error) });
    }
  });

  router.delete("/months/:id/expenses/:expenseId", async (request, response) => {
    try {
      const payload = parseDeleteExpenseInput(request.params.id, request.params.expenseId);
      const month = await service.deleteExpense(payload.monthId, payload.expenseId);
      response.json(month);
    } catch (error) {
      if (isDomainError(error)) {
        response.status(error.statusCode).json({ message: error.message });
        return;
      }

      response.status(400).json({ message: readMessage(error) });
    }
  });

  router.post("/months/:id/categories", async (request, response) => {
    try {
      const payload = parseCreateMonthCategoryInput(request.params.id, request.body);
      const month = await service.createMonthCategory(payload);
      response.status(201).json(month);
    } catch (error) {
      if (isDomainError(error)) {
        response.status(error.statusCode).json({ message: error.message });
        return;
      }

      response.status(400).json({ message: readMessage(error) });
    }
  });

  router.patch("/months/:id/categories/:categoryId", async (request, response) => {
    try {
      const payload = parseUpdateMonthCategoryInput(request.params.id, request.params.categoryId, request.body);
      const month = await service.updateMonthCategory(payload);
      response.json(month);
    } catch (error) {
      if (isDomainError(error)) {
        response.status(error.statusCode).json({ message: error.message });
        return;
      }

      response.status(400).json({ message: readMessage(error) });
    }
  });

  router.delete("/months/:id/categories/:categoryId", async (request, response) => {
    try {
      const payload = parseDeleteMonthCategoryInput(request.params.id, request.params.categoryId);
      const month = await service.deleteMonthCategory(payload.monthId, payload.categoryId);
      response.json(month);
    } catch (error) {
      if (isDomainError(error)) {
        response.status(error.statusCode).json({ message: error.message });
        return;
      }

      response.status(400).json({ message: readMessage(error) });
    }
  });

  router.post("/months/:id/categories/:categoryId/subcategories", async (request, response) => {
    try {
      const payload = parseCreateMonthSubcategoryInput(request.params.id, request.params.categoryId, request.body);
      const month = await service.createMonthSubcategory(payload);
      response.status(201).json(month);
    } catch (error) {
      if (isDomainError(error)) {
        response.status(error.statusCode).json({ message: error.message });
        return;
      }

      response.status(400).json({ message: readMessage(error) });
    }
  });

  router.patch("/months/:id/subcategories/:subcategoryId", async (request, response) => {
    try {
      const payload = parseUpdateMonthSubcategoryInput(request.params.id, request.params.subcategoryId, request.body);
      const month = await service.updateMonthSubcategory(payload);
      response.json(month);
    } catch (error) {
      if (isDomainError(error)) {
        response.status(error.statusCode).json({ message: error.message });
        return;
      }

      response.status(400).json({ message: readMessage(error) });
    }
  });

  router.delete("/months/:id/subcategories/:subcategoryId", async (request, response) => {
    try {
      const payload = parseDeleteMonthSubcategoryInput(request.params.id, request.params.subcategoryId);
      const month = await service.deleteMonthSubcategory(payload.monthId, payload.subcategoryId);
      response.json(month);
    } catch (error) {
      if (isDomainError(error)) {
        response.status(error.statusCode).json({ message: error.message });
        return;
      }

      response.status(400).json({ message: readMessage(error) });
    }
  });

  router.get("/months/:id/expenses", async (request, response) => {
    try {
      const payload = parseExpenseHistoryQueryInput(request.params.id, request.query);
      const history = await service.listExpenseHistory(payload);
      response.json(history);
    } catch (error) {
      if (isDomainError(error)) {
        response.status(error.statusCode).json({ message: error.message });
        return;
      }

      response.status(400).json({ message: readMessage(error) });
    }
  });

  router.get("/months/:id/reports/basic", async (request, response) => {
    try {
      const payload = parseBasicReportInput(request.params.id);
      const report = await service.getBasicReport(payload.monthId);
      response.json(report);
    } catch (error) {
      if (isDomainError(error)) {
        response.status(error.statusCode).json({ message: error.message });
        return;
      }

      response.status(400).json({ message: readMessage(error) });
    }
  });

  router.get("/months/:id/ledger", async (request, response) => {
    try {
      const ledger: MonthlyLedgerView = await service.getMonthlyLedger(parseMonthlyLedgerQueryInput(request.params.id, request.query));
      response.json(ledger);
    } catch (error) {
      if (error instanceof SemanticError) {
        response.status(error.statusCode).json({ code: error.code, message: error.message });
        return;
      }
      if (isDomainError(error)) {
        response.status(error.statusCode).json({ message: error.message });
        return;
      }
      response.status(500).json({ message: "Error interno del servidor." });
    }
  });

  router.post("/months/:id/cash-withdrawals", async (request, response) => {
    const result = await runCreate(request, "POST /api/months/:id/cash-withdrawals", async () => {
      try {
        const payload = parseWithdrawCashInput(request.params.id, request.body);
        const body = await service.withdrawCash(payload);
        return { statusCode: 201, body };
      } catch (error) {
        if (isDomainError(error)) return { statusCode: error.statusCode, body: { message: error.message } };

        return { statusCode: 400, body: { message: readMessage(error) } };
      }
    });
    response.status(result.statusCode).json(result.body);
  });

  router.get("/months/:id/cash", async (request, response) => {
    try {
      const payload = parseCashSummaryInput(request.params.id);
      const summary = await service.getCashSummary(payload.monthId);
      response.json(summary);
    } catch (error) {
      if (isDomainError(error)) {
        response.status(error.statusCode).json({ message: error.message });
        return;
      }

      response.status(400).json({ message: readMessage(error) });
    }
  });

  router.post("/months/:id/incomes", async (request, response) => {
    const result = await runCreate(request, "POST /api/months/:id/incomes", async () => {
      try {
        const payload = parseCreateMonthlyIncomeInput(request.params.id, request.body);
        const month = await service.createMonthlyIncome(payload);
        return { statusCode: 201, body: month };
      } catch (error) {
        if (isDomainError(error)) return { statusCode: error.statusCode, body: { message: error.message } };

        return { statusCode: 400, body: { message: readMessage(error) } };
      }
    });
    response.status(result.statusCode).json(result.body);
  });

  router.patch("/months/:id/incomes/:incomeId", async (request, response) => {
    try {
      const payload = parseUpdateMonthlyIncomeInput(request.params.id, request.params.incomeId, request.body);
      const month = await service.updateMonthlyIncome(payload);
      response.json(month);
    } catch (error) {
      if (isDomainError(error)) {
        response.status(error.statusCode).json({ message: error.message });
        return;
      }

      response.status(400).json({ message: readMessage(error) });
    }
  });

  router.delete("/months/:id/incomes/:incomeId", async (request, response) => {
    try {
      const month = await service.deleteMonthlyIncome(request.params.id, request.params.incomeId);
      response.json(month);
    } catch (error) {
      if (isDomainError(error)) {
        response.status(error.statusCode).json({ message: error.message });
        return;
      }

      response.status(400).json({ message: readMessage(error) });
    }
  });

  router.post("/pockets/deposits", async (request, response) => {
    const result = await runCreate(request, "POST /api/pockets/deposits", async () => {
      try {
        const payload = parseDepositToPocketInput(request.body);
        const month = await service.depositToPocket(payload);
        return { statusCode: 201, body: { month } };
      } catch (error) {
        if (error instanceof SemanticError) return { statusCode: error.statusCode, body: { code: error.code, message: error.message } };
        if (isDomainError(error)) return { statusCode: error.statusCode, body: { message: error.message } };

        return { statusCode: 400, body: { message: readMessage(error) } };
      }
    });
    response.status(result.statusCode).json(result.body);
  });

  router.post("/pockets/withdrawals", async (request, response) => {
    const result = await runCreate(request, "POST /api/pockets/withdrawals", async () => {
      try {
        const payload = parseWithdrawFromPocketInput(request.body);
        const month = await service.withdrawFromPocket(payload);
        return { statusCode: 201, body: { month } };
      } catch (error) {
        if (error instanceof SemanticError) return { statusCode: error.statusCode, body: { code: error.code, message: error.message } };
        if (isDomainError(error)) return { statusCode: error.statusCode, body: { message: error.message } };

        return { statusCode: 400, body: { message: readMessage(error) } };
      }
    });
    response.status(result.statusCode).json(result.body);
  });

  router.post("/months/:id/card-purchase-splits/:splitId/apply", async (request, response) => {
    const result = await runSplitResolution(request, "POST /api/months/:id/card-purchase-splits/:splitId/apply",
      () => parseApplyCardPurchaseSplitInput(request.params.id, request.params.splitId, request.body), (input) => service.applyCardPurchaseSplit(input));
    response.status(result.statusCode).json(result.body);
  });

  router.post("/months/:id/card-purchase-splits/:splitId/pocket", async (request, response) => {
    const result = await runSplitResolution(request, "POST /api/months/:id/card-purchase-splits/:splitId/pocket",
      () => parsePayCardPurchaseSplitFromPocketInput(request.params.id, request.params.splitId, request.body), (input) => service.payCardPurchaseSplitFromPocket(input));
    response.status(result.statusCode).json(result.body);
  });

  router.get("/months/:id/closure-review", async (request, response) => {
    try {
      const review = await service.getClosureReview(request.params.id);
      response.json(review);
    } catch (error) {
      if (isDomainError(error)) {
        response.status(error.statusCode).json({ message: error.message });
        return;
      }

      response.status(400).json({ message: readMessage(error) });
    }
  });

  router.post("/months/:id/close", async (request, response) => {
    try {
      const allocation = parseCloseMonthInput(request.body);
      const month = allocation
        ? await service.closeMonth(request.params.id, allocation)
        : await service.closeMonth(request.params.id);
      response.json(month);
    } catch (error) {
      if (isDomainError(error)) {
        response.status(error.statusCode).json({ message: error.message });
        return;
      }

      response.status(400).json({ message: readMessage(error) });
    }
  });

  return router;
};

export const monthlyCycleRouter = createMonthlyCycleRouter;
