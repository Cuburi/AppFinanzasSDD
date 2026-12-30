import type { CardPurchaseSplitUseCases } from "./application/use-cases/card-purchase-split-use-cases.js";
import type { CashUseCases } from "./application/use-cases/cash-use-cases.js";
import type { ClosureUseCases } from "./application/use-cases/closure-use-cases.js";
import type { ExpenseHistoryUseCases } from "./application/use-cases/expense-history-use-cases.js";
import type { IncomeUseCases } from "./application/use-cases/income-use-cases.js";
import type { LedgerUseCases } from "./application/use-cases/ledger-use-cases.js";
import type { LifecycleUseCases } from "./application/use-cases/lifecycle-use-cases.js";
import type { MonthStructureUseCases } from "./application/use-cases/month-structure-use-cases.js";
import type { MovementUseCases } from "./application/use-cases/movement-use-cases.js";
import type { ReportsUseCases } from "./application/use-cases/reports-use-cases.js";
import type { TemplateUseCases } from "./application/use-cases/template-use-cases.js";

export type MonthlyCycleServiceParts = {
  lifecycleUseCases: LifecycleUseCases;
  movementUseCases: MovementUseCases;
  templateUseCases: TemplateUseCases;
  incomeUseCases: IncomeUseCases;
  ledgerUseCases: LedgerUseCases;
  cashUseCases: CashUseCases;
  reportsUseCases: ReportsUseCases;
  expenseHistoryUseCases: ExpenseHistoryUseCases;
  closureUseCases: ClosureUseCases;
  monthStructureUseCases: MonthStructureUseCases;
  cardPurchaseSplitUseCases: CardPurchaseSplitUseCases;
};

export const composeMonthlyCycleService = ({
  lifecycleUseCases,
  movementUseCases,
  templateUseCases,
  incomeUseCases,
  ledgerUseCases,
  cashUseCases,
  reportsUseCases,
  expenseHistoryUseCases,
  closureUseCases,
  monthStructureUseCases,
  cardPurchaseSplitUseCases,
}: MonthlyCycleServiceParts) => ({
  getTemplate: templateUseCases.getTemplate,
  updateTemplate: templateUseCases.updateTemplate,
  openMonth: lifecycleUseCases.openMonth,
  getActiveMonth: lifecycleUseCases.getActiveMonth,
  recordExpense: movementUseCases.recordExpense,
  updateExpense: movementUseCases.updateExpense,
  deleteExpense: movementUseCases.deleteExpense,
  createMonthCategory: monthStructureUseCases.createMonthCategory,
  updateMonthCategory: monthStructureUseCases.updateMonthCategory,
  deleteMonthCategory: monthStructureUseCases.deleteMonthCategory,
  createMonthSubcategory: monthStructureUseCases.createMonthSubcategory,
  updateMonthSubcategory: monthStructureUseCases.updateMonthSubcategory,
  deleteMonthSubcategory: monthStructureUseCases.deleteMonthSubcategory,
  listExpenseHistory: expenseHistoryUseCases.listExpenseHistory,
  getBasicReport: reportsUseCases.getBasicReport,
  getMonthlyLedger: ledgerUseCases.getMonthlyLedger,
  withdrawCash: cashUseCases.withdrawCash,
  getCashSummary: cashUseCases.getCashSummary,
  depositToPocket: movementUseCases.depositToPocket,
  withdrawFromPocket: movementUseCases.withdrawFromPocket,
  createMonthlyIncome: incomeUseCases.createMonthlyIncome,
  updateMonthlyIncome: incomeUseCases.updateMonthlyIncome,
  deleteMonthlyIncome: incomeUseCases.deleteMonthlyIncome,
  getClosureReview: closureUseCases.getClosureReview,
  closeMonth: closureUseCases.closeMonth,
  getMonth: closureUseCases.getMonth,
  getLatestClosedMonth: closureUseCases.getLatestClosedMonth,
  applyCardPurchaseSplit: cardPurchaseSplitUseCases.applyCardPurchaseSplit,
  payCardPurchaseSplitFromPocket: cardPurchaseSplitUseCases.payCardPurchaseSplitFromPocket,
});

export type MonthlyCycleService = ReturnType<typeof composeMonthlyCycleService>;
