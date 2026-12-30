import { useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent } from "react";

import { api } from "../lib/api";
import { formatCop, parseAmountInput, toMoneyInputValue } from "../lib/money";
import { Button, Card, FeedbackBanner, MoneyInput, StatusPill } from "../components/ui";
import { ActiveMonthDashboard } from "../features/monthly-cycle/active-month-dashboard/components/ActiveMonthDashboard";
import { RegistrationSlip } from "../features/monthly-cycle/active-month-dashboard/components/RegistrationSlip";
import { MonthlyLedger } from "../features/monthly-cycle/active-month-dashboard/components/MonthlyLedger";
import { useActiveMonthDashboard } from "../features/monthly-cycle/active-month-dashboard/controllers/useActiveMonthDashboard";
import { useActiveMonthLedger } from "../features/monthly-cycle/active-month-dashboard/controllers/useActiveMonthLedger";
import { buildMonthlyLedgerViewModel } from "../features/monthly-cycle/active-month-dashboard/model/monthlyLedger";
import { CardPurchaseFundingFields, insufficientPocketMessage } from "../features/monthly-cycle/card-purchase-split/CardPurchaseFundingFields";
import { CardPurchaseSplitFields } from "../features/monthly-cycle/card-purchase-split/CardPurchaseSplitFields";
import { PendingSplitsBanner } from "../features/monthly-cycle/card-purchase-split/PendingSplitsBanner";
import { defaultThisMonthAmount, fundingLabel, nextMonthName, splitStatusLabels, splitAmountsText, splitStatusTones, splitSummary, templateSubcategoryOptions, type FundingChoice, type TemplateSubcategoryOption } from "../features/monthly-cycle/card-purchase-split/splitModel";
import type { CardPurchaseFundingSource, CardPurchaseSplitInput, CreditCardView, ExpenseHistoryItem, ExpenseHistorySplit, Month, MonthCategory, MonthlyIncome, MonthSubcategory, PaymentMethod, SavingsPocket } from "../types";

const now = new Date();

const localCalendarDate = (date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};
const formatMonthDate = (month: Month) => `${month.year}-${String(month.month).padStart(2, "0")}-01`;
const defaultMovementDate = (month: Month, date = new Date()) => (date.getFullYear() === month.year && date.getMonth() + 1 === month.month ? localCalendarDate(date) : formatMonthDate(month));
const formatPaymentMethod = (paymentMethod: PaymentMethod) => (paymentMethod === "CASH" ? "Efectivo" : "No efectivo");
const balanceTrend = (amount: number) => (amount < 0 ? "negative" : amount > 0 ? "positive" : "neutral");
const formatCreditCardLabel = (card: CreditCardView) => `${card.issuer} ${card.name}`;
export { formatCop } from "../lib/money";

type MonthlyExpenseHistoryStatus = "idle" | "loading" | "ready" | "error";

export const ActiveMonthPage = () => {
  const dashboard = useActiveMonthDashboard();
  const activeMonth = dashboard.viewModel.month ?? null;
  const historyMonthId = useRef<string | null>(null);
  const historyRequestId = useRef(0);
  const monthlyHistoryRequestId = useRef(0);
  const expenseAmountInputRef = useRef<HTMLInputElement>(null);
  const expenseSlipRef = useRef<HTMLElement>(null);
  const incomeSourceInputRef = useRef<HTMLInputElement>(null);
  const incomeSlipRef = useRef<HTMLElement>(null);
  const [openMonthInput, setOpenMonthInput] = useState({ year: now.getFullYear(), month: now.getMonth() + 1 });
  const [submitting, setSubmitting] = useState(false);
  const [expenseSubmitting, setExpenseSubmitting] = useState(false);
  const [incomeSubmitting, setIncomeSubmitting] = useState(false);
  const [activePockets, setActivePockets] = useState<SavingsPocket[]>([]);
  const [activeCreditCards, setActiveCreditCards] = useState<CreditCardView[]>([]);
  const [creditCardLoadError, setCreditCardLoadError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expenseFeedback, setExpenseFeedback] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [incomeFeedback, setIncomeFeedback] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [expenseCategoryId, setExpenseCategoryId] = useState("");
  const [expenseSubcategoryId, setExpenseSubcategoryId] = useState("");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [expenseDescription, setExpenseDescription] = useState("");
  const [expenseOccurredAt, setExpenseOccurredAt] = useState("");
  const [expensePaymentMethod, setExpensePaymentMethod] = useState<PaymentMethod>("NON_CASH");
  const [expenseCreditCardId, setExpenseCreditCardId] = useState("");
  const [expenseInstallments, setExpenseInstallments] = useState("1");
  // "Repartir entre meses": `null` this-month digits means "not edited yet", so the default half follows the amount (S10).
  // "¿De dónde sale la plata?" (S11): the split is one of four choices; the pocket and external ones are only for new purchases.
  const [fundingChoice, setFundingChoice] = useState<FundingChoice>("MONTH");
  const [fundingPocketId, setFundingPocketId] = useState("");
  const [splitThisMonth, setSplitThisMonth] = useState<string | null>(null);
  const [splitSubcategoryId, setSplitSubcategoryId] = useState("");
  const [editingSplit, setEditingSplit] = useState<ExpenseHistorySplit | null>(null);
  const [templateOptions, setTemplateOptions] = useState<{ status: "idle" | "loading" | "ready" | "error"; options: TemplateSubcategoryOption[] }>({ status: "idle", options: [] });
  // One key per intended installment purchase: a retry of the same data reuses it so the server stores it once.
  const installmentPurchaseKey = useRef<{ signature: string; key: string } | null>(null);
  const [editingExpenseId, setEditingExpenseId] = useState<string | null>(null);
  const [expenseHistory, setExpenseHistory] = useState<ExpenseHistoryItem[]>([]);
  const [expenseHistoryMonthId, setExpenseHistoryMonthId] = useState<string | null>(null);
  const [monthlyExpenseHistory, setMonthlyExpenseHistory] = useState<ExpenseHistoryItem[]>([]);
  const [monthlyExpenseHistoryStatus, setMonthlyExpenseHistoryStatus] = useState<MonthlyExpenseHistoryStatus>("idle");
  const [monthlyExpenseHistoryMonthId, setMonthlyExpenseHistoryMonthId] = useState<string | null>(null);
  const [historyCreditCardId, setHistoryCreditCardId] = useState("");
  const [historyClassification, setHistoryClassification] = useState<"ALL" | "UNCATEGORIZED">("ALL");
  const [withdrawalAmount, setWithdrawalAmount] = useState("");
  const [withdrawalOccurredAt, setWithdrawalOccurredAt] = useState("");
  const [withdrawalDescription, setWithdrawalDescription] = useState("");
  const [depositSourceKind, setDepositSourceKind] = useState<"SUBCATEGORY" | "MONTH_AVAILABLE">("SUBCATEGORY");
  const [depositSourceCategoryId, setDepositSourceCategoryId] = useState("");
  const [depositSourceSubcategoryId, setDepositSourceSubcategoryId] = useState("");
  const [depositPocketId, setDepositPocketId] = useState("");
  const [depositAmount, setDepositAmount] = useState("");
  const [depositOccurredAt, setDepositOccurredAt] = useState("");
  const [pocketsLoadStatus, setPocketsLoadStatus] = useState<"loading" | "ready" | "error">("loading");
  const [incomeSourceName, setIncomeSourceName] = useState("");
  const [incomeAmount, setIncomeAmount] = useState("");
  const [incomeReceivedAt, setIncomeReceivedAt] = useState("");
  const [incomeNotes, setIncomeNotes] = useState("");
  const [editingIncomeId, setEditingIncomeId] = useState<string | null>(null);
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [categoryName, setCategoryName] = useState("");
  const [categoryUpdateTemplate, setCategoryUpdateTemplate] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newCategoryAddToTemplate, setNewCategoryAddToTemplate] = useState(false);
  const [editingSubcategoryId, setEditingSubcategoryId] = useState<string | null>(null);
  const [subcategoryName, setSubcategoryName] = useState("");
  const [subcategoryUpdateTemplate, setSubcategoryUpdateTemplate] = useState(false);
  const [subcategoryPlannedAmount, setSubcategoryPlannedAmount] = useState("");
  const [subcategoryDefaultPocketId, setSubcategoryDefaultPocketId] = useState("");
  const [newSubcategoryParentId, setNewSubcategoryParentId] = useState("");
  const [newSubcategoryName, setNewSubcategoryName] = useState("");
  const [newSubcategoryPlannedAmount, setNewSubcategoryPlannedAmount] = useState("");
  const [newSubcategoryDefaultPocketId, setNewSubcategoryDefaultPocketId] = useState("");
  const [newSubcategoryAddToTemplate, setNewSubcategoryAddToTemplate] = useState(false);
  const [structureOpen, setStructureOpen] = useState(false);
  const [secondaryForm, setSecondaryForm] = useState<"income" | "withdrawal" | "deposit" | null>(null);

  const refreshExpenseHistory = async (monthId: string, creditCardId = historyCreditCardId, classification = historyClassification) => {
    const currentRequest = ++historyRequestId.current;
    const expenses = await api.getExpenseHistory(monthId, {
      ...(creditCardId ? { creditCardId } : {}),
      ...(classification === "UNCATEGORIZED" ? { classification: "UNCATEGORIZED" as const } : {}),
    });
    if (currentRequest === historyRequestId.current) {
      setExpenseHistory(expenses);
      setExpenseHistoryMonthId(monthId);
    }
  };

  const refreshMonthlyExpenseHistory = async (monthId: string, updateVisibleHistory = false) => {
    const currentRequest = ++monthlyHistoryRequestId.current;
    const visibleRequest = updateVisibleHistory ? ++historyRequestId.current : null;
    setMonthlyExpenseHistoryMonthId(monthId);
    setMonthlyExpenseHistoryStatus("loading");

    try {
      const expenses = await api.getExpenseHistory(monthId);
      if (currentRequest === monthlyHistoryRequestId.current) {
        setMonthlyExpenseHistory(expenses);
        setMonthlyExpenseHistoryStatus("ready");
      }
      if (visibleRequest === historyRequestId.current) {
        setExpenseHistory(expenses);
        setExpenseHistoryMonthId(monthId);
      }
    } catch (loadError) {
      if (currentRequest === monthlyHistoryRequestId.current) setMonthlyExpenseHistoryStatus("error");
      throw loadError;
    }
  };

  const refreshExpenseHistoryBestEffort = async (monthId: string) => {
    try {
      if (historyCreditCardId) await Promise.all([refreshExpenseHistory(monthId), refreshMonthlyExpenseHistory(monthId)]);
      else await refreshMonthlyExpenseHistory(monthId, true);
    } catch {
      // A failed history refresh must not turn an already-persisted mutation into a user-facing mutation failure.
    }
  };

  const ledger = useActiveMonthLedger(activeMonth?.id ?? null);

  const refresh = async () => {
    historyMonthId.current = null;
    await dashboard.refresh();
    resetCorrectionForms();
  };

  const loadTemplateOptions = () => {
    setTemplateOptions((current) => ({ ...current, status: "loading" }));
    api
      .getTemplate()
      .then((template) => setTemplateOptions({ status: "ready", options: templateSubcategoryOptions(template) }))
      .catch(() => setTemplateOptions({ status: "error", options: [] }));
  };

  const loadActivePockets = async () => {
    setPocketsLoadStatus("loading");
    setError(null);
    try {
      const pockets = await api.getPockets("active");
      setActivePockets(pockets);
      setPocketsLoadStatus("ready");
    } catch (loadError) {
      setPocketsLoadStatus("error");
      setError(loadError instanceof Error ? loadError.message : "No se pudieron cargar los bolsillos activos.");
    }
  };

  useEffect(() => {
    void loadActivePockets();
    void api
      .getCreditCards("active")
      .then((cards) => {
        setCreditCardLoadError(null);
        setActiveCreditCards(cards);
      })
      .catch(() => {
        setCreditCardLoadError("No se pudieron cargar las tarjetas activas. Puedes registrar gastos sin tarjeta.");
        setActiveCreditCards([]);
      });
  }, []);

  useEffect(() => {
    if (dashboard.viewModel.lifecycle === "unopened") {
      ++historyRequestId.current;
      ++monthlyHistoryRequestId.current;
      setExpenseHistory([]);
      setExpenseHistoryMonthId(null);
      setMonthlyExpenseHistory([]);
      setMonthlyExpenseHistoryMonthId(null);
      setMonthlyExpenseHistoryStatus("idle");
      historyMonthId.current = null;
      return;
    }
    if (!activeMonth || historyMonthId.current === activeMonth.id) return;
    historyMonthId.current = activeMonth.id;
    setExpenseHistory([]);
    setExpenseHistoryMonthId(null);
    setExpenseOccurredAt(defaultMovementDate(activeMonth));
    setWithdrawalOccurredAt(defaultMovementDate(activeMonth));
    setDepositOccurredAt(defaultMovementDate(activeMonth));
    void refreshExpenseHistoryBestEffort(activeMonth.id);
  }, [activeMonth?.id, dashboard.viewModel.lifecycle]);

  useEffect(() => {
    if (!editingExpenseId) return;
    if (typeof expenseSlipRef.current?.scrollIntoView === "function") expenseSlipRef.current.scrollIntoView({ behavior: "auto", block: "nearest" });
    expenseAmountInputRef.current?.focus();
  }, [editingExpenseId]);

  useEffect(() => {
    if (!editingIncomeId) return;
    if (typeof incomeSlipRef.current?.scrollIntoView === "function") incomeSlipRef.current.scrollIntoView({ behavior: "auto", block: "nearest" });
    incomeSourceInputRef.current?.focus();
  }, [editingIncomeId]);

  const handleOpenMonth = async (input: { year: number; month: number }) => {
    setSubmitting(true);
    setError(null);
    setMessage(null);

    const createdMonth = await dashboard.openMonth(input);
    if (createdMonth) {
      setMessage(`Mes ${createdMonth.year}-${String(createdMonth.month).padStart(2, "0")} abierto con la estructura de la plantilla vigente.`);
    }
    setSubmitting(false);
  };

  const subcategories = activeMonth?.categories.flatMap((category) => category.subcategories) ?? [];
  const expenseCategory = activeMonth?.categories.find((category) => category.id === expenseCategoryId);
  const depositSourceCategory = activeMonth?.categories.find((category) => category.id === depositSourceCategoryId);
  const depositSourceAvailable = depositSourceKind === "MONTH_AVAILABLE"
    ? activeMonth?.availableMoney
    : depositSourceCategory?.subcategories.find((subcategory) => subcategory.id === depositSourceSubcategoryId)?.available;
  const depositMaximum = depositSourceAvailable !== undefined && depositSourceAvailable > 0 ? Math.round(depositSourceAvailable * 100) / 100 : null;
  const canMutateActiveMonth = activeMonth?.status === "ACTIVE" && !activeMonth.closedAt;
  const plannedBudget = subcategories.reduce((total, subcategory) => total + subcategory.plannedAmount, 0);
  const spentBudget = subcategories.reduce((total, subcategory) => total + Math.max(0, subcategory.plannedAmount - subcategory.available), 0);
  const actualSpent = monthlyExpenseHistory.reduce((total, expense) => total + expense.amount, 0);
  const hasCurrentMonthlyExpenseHistory = monthlyExpenseHistoryStatus === "ready" && monthlyExpenseHistoryMonthId === activeMonth?.id;
  const budgetPercent = plannedBudget === 0 ? 0 : Math.min(100, Math.round((spentBudget / plannedBudget) * 100));
  const expenseTotal = parseAmountInput(expenseAmount);
  const splitEnabled = fundingChoice === "SPLIT";
  const splitResolved = Boolean(editingExpenseId && editingSplit && editingSplit.status !== "PENDING");
  const editingFunding = splitResolved ? editingSplit?.funding ?? null : null;
  const pendingEditingSplit = editingExpenseId && editingSplit?.status === "PENDING" ? editingSplit : null;
  const splitAvailable = Boolean(expenseCreditCardId) && expensePaymentMethod !== "CASH" && Number(expenseInstallments) === 1 && !splitResolved;
  const splitActive = splitAvailable && splitEnabled;
  const fundingSourceActive = splitAvailable && !editingExpenseId && (fundingChoice === "POCKET" || fundingChoice === "EXTERNAL");
  const fundingPocket = activePockets.find((pocket) => pocket.id === fundingPocketId);
  const splitThisMonthDigits = splitThisMonth ?? (expenseTotal > 0 ? String(defaultThisMonthAmount(expenseTotal)) : "");
  const splitThisMonthAmount = parseAmountInput(splitThisMonthDigits);
  const splitNextAmount = expenseTotal - splitThisMonthAmount;
  const splitNextMonthName = activeMonth ? nextMonthName(activeMonth.year, activeMonth.month) : "";

  useEffect(() => {
    if (splitActive && templateOptions.status === "idle") loadTemplateOptions();
  }, [splitActive, templateOptions.status]);

  const resetIncomeForm = (monthData = activeMonth) => {
    setIncomeSourceName("");
    setIncomeAmount("");
    setIncomeReceivedAt(monthData ? defaultMovementDate(monthData) : "");
    setIncomeNotes("");
    setEditingIncomeId(null);
    setSecondaryForm(null);
  };

  const openSecondaryForm = (form: "income" | "withdrawal" | "deposit") => {
    resetIncomeForm();
    setSecondaryForm(form);
  };

  const resetExpenseForm = (monthData = activeMonth) => {
    setExpenseCategoryId("");
    setExpenseSubcategoryId("");
    setExpenseAmount("");
    setExpenseDescription("");
    setExpenseOccurredAt(monthData ? defaultMovementDate(monthData) : "");
    setExpensePaymentMethod("NON_CASH");
    setExpenseCreditCardId("");
    setExpenseInstallments("1");
    setFundingChoice("MONTH");
    setFundingPocketId("");
    setSplitThisMonth(null);
    setSplitSubcategoryId("");
    setEditingSplit(null);
    setEditingExpenseId(null);
  };

  const resetCategoryForm = () => {
    setEditingCategoryId(null);
    setCategoryName("");
    setCategoryUpdateTemplate(false);
  };

  const resetCreateCategoryForm = () => {
    setNewCategoryName("");
    setNewCategoryAddToTemplate(false);
  };

  const resetSubcategoryForm = () => {
    setEditingSubcategoryId(null);
    setSubcategoryName("");
    setSubcategoryUpdateTemplate(false);
    setSubcategoryPlannedAmount("");
    setSubcategoryDefaultPocketId("");
  };

  const resetCreateSubcategoryForm = () => {
    setNewSubcategoryParentId("");
    setNewSubcategoryName("");
    setNewSubcategoryPlannedAmount("");
    setNewSubcategoryDefaultPocketId("");
    setNewSubcategoryAddToTemplate(false);
  };

  const resetCorrectionForms = (monthData = activeMonth) => {
    resetExpenseForm(monthData);
    resetCategoryForm();
    resetSubcategoryForm();
    resetCreateCategoryForm();
    resetCreateSubcategoryForm();
  };

  const applyActiveMonthCorrection = async (mutation: () => Promise<Month>, successMessage: string, fallbackError: string, afterSuccess?: (monthData: Month) => void, setLocalFeedback?: (feedback: { kind: "error" | "success"; text: string } | null) => void, revealStructureOnError = false) => {
    setSubmitting(true);
    setLocalFeedback?.(null);
    if (!setLocalFeedback) {
      setError(null);
      setMessage(null);
    }

    try {
      const updatedMonth = await mutation();
      dashboard.replaceMonth(updatedMonth);
      await refreshExpenseHistoryBestEffort(updatedMonth.id);
      await ledger.retry();
      afterSuccess?.(updatedMonth);
      if (setLocalFeedback) setLocalFeedback({ kind: "success", text: successMessage });
      else setMessage(successMessage);
    } catch (submitError) {
      const text = submitError instanceof Error ? submitError.message : fallbackError;
      if (revealStructureOnError) setStructureOpen(true);
      if (setLocalFeedback) setLocalFeedback({ kind: "error", text });
      else setError(text);
    } finally {
      setSubmitting(false);
    }
  };

  const startEditingIncome = (income: MonthlyIncome) => {
    setIncomeFeedback(null);
    setIncomeSourceName(income.sourceName);
    setIncomeAmount(toMoneyInputValue(income.amount));
    setIncomeReceivedAt(income.receivedAt);
    setIncomeNotes(income.notes ?? "");
    setSecondaryForm("income");
    setEditingIncomeId(income.id);
  };

  const startEditingExpense = (expense: ExpenseHistoryItem) => {
    setExpenseFeedback(null);
    const categoryId = expense.subcategory
      ? activeMonth?.categories.find((category) => category.subcategories.some((subcategory) => subcategory.id === expense.subcategory?.id))?.id ?? ""
      : "";
    setExpenseCategoryId(categoryId);
    setExpenseSubcategoryId(categoryId ? expense.subcategory?.id ?? "" : "");
    setExpenseAmount(toMoneyInputValue(expense.amount));
    setExpenseDescription(expense.description ?? "");
    setExpenseOccurredAt(expense.occurredAt);
    setExpensePaymentMethod(expense.paymentMethod);
    setExpenseCreditCardId(expense.paymentMethod === "CASH" ? "" : expense.creditCardId ?? "");
    setExpenseInstallments("1");
    const pendingSplit = expense.split?.status === "PENDING" ? expense.split : null;
    setEditingSplit(expense.split ?? null);
    setFundingChoice(pendingSplit !== null ? "SPLIT" : "MONTH");
    setFundingPocketId("");
    setSplitThisMonth(pendingSplit ? toMoneyInputValue(pendingSplit.currentMonthAmount) : null);
    setSplitSubcategoryId(pendingSplit?.nextSubcategory?.id ?? "");
    setEditingExpenseId(expense.id);
  };

  const getCreditCardLabel = (creditCardId: string | null) => {
    if (!creditCardId) return null;
    const card = activeCreditCards.find((item) => item.id === creditCardId);
    return card ? formatCreditCardLabel(card) : "Tarjeta no disponible";
  };

  const handleExpenseCategoryChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    setExpenseCategoryId(event.target.value);
    setExpenseSubcategoryId("");
  };

  const handleDepositSourceCategoryChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    setDepositSourceCategoryId(event.target.value);
    setDepositSourceSubcategoryId("");
  };

  const handleDepositSourceKindChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const sourceKind = event.target.value as "SUBCATEGORY" | "MONTH_AVAILABLE";
    setDepositSourceKind(sourceKind);
    if (sourceKind === "MONTH_AVAILABLE") {
      setDepositSourceCategoryId("");
      setDepositSourceSubcategoryId("");
    }
  };

  const handleExpensePaymentMethodChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const paymentMethod = event.target.value as PaymentMethod;
    setExpensePaymentMethod(paymentMethod);
    if (paymentMethod === "CASH") {
      setExpenseCreditCardId("");
      setExpenseInstallments("1");
    }
  };

  const handleExpenseCreditCardChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const creditCardId = event.target.value;
    setExpenseCreditCardId(creditCardId);
    if (creditCardId) setExpensePaymentMethod("NON_CASH");
    else setExpenseInstallments("1");
  };

  const handleHistoryCreditCardChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const creditCardId = event.target.value;
    setHistoryCreditCardId(creditCardId);
    if (activeMonth) void refreshExpenseHistory(activeMonth.id, creditCardId);
  };

  const handleHistoryClassificationChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const classification = event.target.value as "ALL" | "UNCATEGORIZED";
    setHistoryClassification(classification);
    if (activeMonth) void refreshExpenseHistory(activeMonth.id, historyCreditCardId, classification);
  };

  const startEditingCategory = (category: MonthCategory) => {
    setStructureOpen(true);
    setEditingCategoryId(category.id);
    setCategoryName(category.name);
    setCategoryUpdateTemplate(false);
  };

  const startEditingSubcategory = (subcategory: MonthSubcategory) => {
    setStructureOpen(true);
    setEditingSubcategoryId(subcategory.id);
    setSubcategoryName(subcategory.name);
    setSubcategoryUpdateTemplate(false);
    setSubcategoryPlannedAmount(toMoneyInputValue(subcategory.plannedAmount));
    setSubcategoryDefaultPocketId(subcategory.defaultPocketId ?? "");
  };

  /** S15: with 2+ installments the card purchase is not a month expense; each installment is paid later choosing its source. */
  const handleInstallmentPurchase = async (installmentCount: number) => {
    if (!activeMonth || !expenseCreditCardId) return;
    const description = expenseDescription.trim();
    const totalAmount = parseAmountInput(expenseAmount);
    if (!Number.isInteger(installmentCount) || installmentCount < 2 || installmentCount > 120) {
      setExpenseFeedback({ kind: "error", text: "Las cuotas deben ser un número entero entre 1 y 120." });
      return;
    }
    if (description === "") {
      setExpenseFeedback({ kind: "error", text: "Escribí una descripción para registrar la compra a cuotas." });
      return;
    }
    const input = { description, totalAmount, installmentCount, purchaseDate: expenseOccurredAt || defaultMovementDate(activeMonth) };
    const signature = JSON.stringify([expenseCreditCardId, input]);
    if (installmentPurchaseKey.current?.signature !== signature) {
      installmentPurchaseKey.current = { signature, key: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}` };
    }

    setExpenseSubmitting(true);
    setExpenseFeedback(null);
    try {
      await api.createInstallmentPurchase(expenseCreditCardId, input, { idempotencyKey: installmentPurchaseKey.current.key });
      installmentPurchaseKey.current = null;
      resetExpenseForm();
      setExpenseFeedback({ kind: "success", text: "Compra a cuotas registrada. No reduce el Disponible de este mes: cada cuota se descuenta cuando la pagues. Mirá el avance y pagá las cuotas en Tarjetas de crédito, sección «Compras a cuotas»." });
    } catch (submitError) {
      setExpenseFeedback({ kind: "error", text: submitError instanceof Error ? submitError.message : "No se pudo registrar la compra a cuotas." });
    } finally {
      setExpenseSubmitting(false);
    }
  };

  const handleExpense = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeMonth || !canMutateActiveMonth) return;
    const installmentCount = Number(expenseInstallments);
    if (expenseCreditCardId && !editingExpenseId && installmentCount !== 1) {
      await handleInstallmentPurchase(installmentCount);
      return;
    }
    // Omitted keeps the stored split on update; `null` removes it; an object creates or changes it (S7).
    let split: CardPurchaseSplitInput | null | undefined;
    if (splitActive) {
      const unchanged = pendingEditingSplit !== null && splitNextAmount === pendingEditingSplit.nextMonthAmount && splitSubcategoryId === (pendingEditingSplit.nextSubcategory?.id ?? "");
      if (!unchanged) {
        if (splitThisMonthAmount <= 0) {
          setExpenseFeedback({ kind: "error", text: "La parte de este mes debe ser mayor que cero." });
          return;
        }
        if (splitNextAmount <= 0) {
          setExpenseFeedback({ kind: "error", text: "La parte del mes siguiente debe ser mayor que cero: lo de este mes debe ser menor que el total de la compra." });
          return;
        }
        if (splitSubcategoryId === "") {
          setExpenseFeedback({ kind: "error", text: "Elegí la subcategoría del mes siguiente." });
          return;
        }
        split = { nextMonthAmount: splitNextAmount, nextSubcategoryId: splitSubcategoryId };
      }
    } else if (pendingEditingSplit) {
      split = null;
    }
    let fundingSource: CardPurchaseFundingSource | undefined;
    if (fundingSourceActive) {
      if (fundingChoice === "EXTERNAL") fundingSource = { type: "EXTERNAL" };
      else {
        if (!fundingPocket) {
          setExpenseFeedback({ kind: "error", text: "Elegí el bolsillo del que sale la plata." });
          return;
        }
        const shortage = insufficientPocketMessage(fundingPocket, expenseTotal);
        if (shortage) {
          setExpenseFeedback({ kind: "error", text: shortage });
          return;
        }
        fundingSource = { type: "POCKET", pocketId: fundingPocket.id };
      }
    }
    const input = {
      monthId: activeMonth.id,
      sourceSubcategoryId: expenseSubcategoryId || null,
      amount: parseAmountInput(expenseAmount),
      description: expenseDescription,
      occurredAt: expenseOccurredAt || defaultMovementDate(activeMonth),
      paymentMethod: expenseCreditCardId ? "NON_CASH" as const : expensePaymentMethod,
      creditCardId: expensePaymentMethod === "CASH" ? null : expenseCreditCardId || null,
    };
    const splitNote = split
      ? ` Repartido: ${splitAmountsText(splitThisMonthAmount, split.nextMonthAmount, splitNextMonthName)}. La parte de ${splitNextMonthName} queda pendiente hasta que la confirmes al abrir ese mes.`
      : split === null
        ? " El reparto entre meses se quitó."
        : "";
    const fundingNote = fundingSource?.type === "POCKET" ? ` No resta de este mes: sale del bolsillo ${fundingPocket?.name ?? ""}.` : fundingSource ? " No resta de este mes: plata externa." : "";

    setExpenseSubmitting(true);
    try {
      await applyActiveMonthCorrection(
        () => (editingExpenseId ? api.updateExpense({ ...input, expenseId: editingExpenseId, ...(split !== undefined ? { split } : {}) }) : api.recordExpense({ ...input, ...(split ? { split } : {}), ...(fundingSource ? { fundingSource } : {}) })),
        `${editingExpenseId ? "Gasto actualizado en el mes activo y saldos recalculados." : "Gasto registrado y saldos recalculados."}${splitNote}${fundingNote}`,
        editingExpenseId ? "No se pudo actualizar el gasto." : "No se pudo registrar el gasto.",
        resetExpenseForm,
        setExpenseFeedback,
      );
      if (fundingSource?.type === "POCKET") await loadActivePockets();
    } finally {
      setExpenseSubmitting(false);
    }
  };

  const handleDeleteExpense = async (expense: ExpenseHistoryItem) => {
    if (!activeMonth || !canMutateActiveMonth) return;
    setExpenseSubmitting(true);
    try {
      await applyActiveMonthCorrection(
        () => api.deleteExpense(activeMonth.id, expense.id),
        `Gasto eliminado del mes activo y saldos recalculados.${expense.split?.funding?.type === "POCKET" ? " El dinero volvió al bolsillo." : ""}`,
        "No se pudo eliminar el gasto.",
        (updatedMonth) => {
          if (editingExpenseId === expense.id) resetExpenseForm(updatedMonth);
        },
        setExpenseFeedback,
      );
      if (expense.split?.funding?.type === "POCKET") await loadActivePockets();
    } finally {
      setExpenseSubmitting(false);
    }
  };

  const handleCategory = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeMonth || !canMutateActiveMonth || !editingCategoryId) return;
    const updateTemplate = categoryUpdateTemplate && Boolean(activeMonth.categories.find((category) => category.id === editingCategoryId)?.templateCategoryId);
    await applyActiveMonthCorrection(
      () => api.updateMonthCategory({ monthId: activeMonth.id, categoryId: editingCategoryId, name: categoryName, updateTemplate }),
      updateTemplate ? "Categoría actualizada en este mes y en la Plantilla para próximos meses." : "Categoría del mes activo actualizada sin modificar la plantilla global.",
      "No se pudo actualizar la categoría del mes activo.",
      () => resetCategoryForm(),
      undefined,
      true,
    );
  };

  const handleCreateCategory = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeMonth || !canMutateActiveMonth) return;
    const shouldPromote = newCategoryAddToTemplate;
    await applyActiveMonthCorrection(
      () => api.createMonthCategory({ monthId: activeMonth.id, name: newCategoryName, addToTemplate: shouldPromote }),
      shouldPromote
        ? "Categoría creada en este mes y copiada a la plantilla global para próximos meses."
        : "Categoría creada solo en la estructura de este mes; la plantilla global no cambió.",
      "No se pudo crear la categoría del mes activo.",
      () => resetCreateCategoryForm(),
      undefined,
      true,
    );
  };

  const handleSubcategory = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeMonth || !canMutateActiveMonth || !editingSubcategoryId) return;
    const updateTemplate = subcategoryUpdateTemplate && Boolean(subcategories.find((subcategory) => subcategory.id === editingSubcategoryId)?.templateSubcategoryId);
    await applyActiveMonthCorrection(
      () =>
        api.updateMonthSubcategory({
          monthId: activeMonth.id,
          subcategoryId: editingSubcategoryId,
          updateTemplate,
          name: subcategoryName,
          plannedAmount: parseAmountInput(subcategoryPlannedAmount),
          defaultPocketId: subcategoryDefaultPocketId || null,
        }),
      updateTemplate ? "Subcategoría actualizada en este mes y en la Plantilla para próximos meses." : "Subcategoría del mes activo actualizada sin modificar la plantilla global.",
      "No se pudo actualizar la subcategoría del mes activo.",
      () => resetSubcategoryForm(),
      undefined,
      true,
    );
  };

  const handleCreateSubcategory = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeMonth || !canMutateActiveMonth) return;
    const shouldPromote = newSubcategoryAddToTemplate;
    await applyActiveMonthCorrection(
      () =>
        api.createMonthSubcategory({
          monthId: activeMonth.id,
          categoryId: newSubcategoryParentId,
          name: newSubcategoryName,
          plannedAmount: parseAmountInput(newSubcategoryPlannedAmount),
          defaultPocketId: newSubcategoryDefaultPocketId || null,
          addToTemplate: shouldPromote,
        }),
      shouldPromote
        ? "Subcategoría creada en este mes y copiada a la plantilla global para próximos meses."
        : "Subcategoría creada solo en la estructura de este mes; la plantilla global no cambió.",
      "No se pudo crear la subcategoría del mes activo.",
      () => resetCreateSubcategoryForm(),
      undefined,
      true,
    );
  };

  const handleDeleteCategory = async (category: MonthCategory) => {
    if (!activeMonth || !canMutateActiveMonth) return;
    await applyActiveMonthCorrection(
      () => api.deleteMonthCategory(activeMonth.id, category.id),
      "Categoría eliminada del mes activo sin modificar la plantilla global.",
      "No se pudo eliminar la categoría del mes activo.",
      () => {
        if (editingCategoryId === category.id) resetCategoryForm();
      },
      undefined,
      true,
    );
  };

  const handleDeleteSubcategory = async (subcategory: MonthSubcategory) => {
    if (!activeMonth || !canMutateActiveMonth) return;
    await applyActiveMonthCorrection(
      () => api.deleteMonthSubcategory(activeMonth.id, subcategory.id),
      "Subcategoría eliminada del mes activo sin modificar la plantilla global.",
      "No se pudo eliminar la subcategoría del mes activo.",
      () => {
        if (editingSubcategoryId === subcategory.id) resetSubcategoryForm();
      },
      undefined,
      true,
    );
  };

  const handleCashWithdrawal = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeMonth || !canMutateActiveMonth) return;
    setSubmitting(true);
    setError(null);
    setMessage(null);

    try {
      const updatedMonth = await api.withdrawCash({
        monthId: activeMonth.id,
        amount: parseAmountInput(withdrawalAmount),
        occurredAt: withdrawalOccurredAt || defaultMovementDate(activeMonth),
        description: withdrawalDescription || undefined,
      });
      dashboard.replaceMonth(updatedMonth);
      await ledger.retry();
      setWithdrawalAmount("");
      setWithdrawalDescription("");
      setMessage("Retiro de efectivo registrado y saldos recalculados.");
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "No se pudo retirar efectivo.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleIncome = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeMonth || !canMutateActiveMonth) return;
    setSubmitting(true);
    setIncomeSubmitting(true);
    setIncomeFeedback(null);

    try {
      const input = {
        monthId: activeMonth.id,
        sourceName: incomeSourceName,
        amount: parseAmountInput(incomeAmount),
        receivedAt: incomeReceivedAt || defaultMovementDate(activeMonth),
        notes: incomeNotes || null,
      };
      const updatedMonth = editingIncomeId
        ? await api.updateMonthlyIncome({ ...input, incomeId: editingIncomeId })
        : await api.createMonthlyIncome(input);

      dashboard.replaceMonth(updatedMonth);
      await ledger.retry();
      resetIncomeForm(updatedMonth);
      setIncomeFeedback({ kind: "success", text: editingIncomeId ? "Ingreso actualizado y totales recalculados." : "Ingreso registrado y totales recalculados." });
    } catch (submitError) {
      setIncomeFeedback({ kind: "error", text: submitError instanceof Error ? submitError.message : "No se pudo guardar el ingreso." });
    } finally {
      setSubmitting(false);
      setIncomeSubmitting(false);
    }
  };

  const handleDeleteIncome = async (income: MonthlyIncome) => {
    if (!activeMonth || !canMutateActiveMonth) return;
    setSubmitting(true);
    setIncomeSubmitting(true);
    setIncomeFeedback(null);

    try {
      const updatedMonth = await api.deleteMonthlyIncome(activeMonth.id, income.id);
      dashboard.replaceMonth(updatedMonth);
      await ledger.retry();
      if (editingIncomeId === income.id) {
        resetIncomeForm(updatedMonth);
      }
      setIncomeFeedback({ kind: "success", text: `Ingreso de ${income.sourceName} eliminado y totales recalculados.` });
    } catch (submitError) {
      setIncomeFeedback({ kind: "error", text: submitError instanceof Error ? submitError.message : "No se pudo eliminar el ingreso." });
    } finally {
      setSubmitting(false);
      setIncomeSubmitting(false);
    }
  };

  const handleDeposit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeMonth || !canMutateActiveMonth) return;
    setSubmitting(true);
    setError(null);
    setMessage(null);

    try {
      const input = {
        monthId: activeMonth.id,
        targetPocketId: depositPocketId,
        amount: parseAmountInput(depositAmount),
        occurredAt: depositOccurredAt || defaultMovementDate(activeMonth),
      };
      const updatedMonth = await api.depositToPocket(
        depositSourceKind === "SUBCATEGORY"
          ? { ...input, sourceKind: "SUBCATEGORY", sourceSubcategoryId: depositSourceSubcategoryId }
          : { ...input, sourceKind: "MONTH_AVAILABLE" },
      );
      dashboard.replaceMonth(updatedMonth);
      await ledger.retry();
      await loadActivePockets();
      setDepositAmount("");
      setMessage("Depósito a bolsillo registrado.");
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "No se pudo registrar el depósito.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSplitResolved = async (updatedMonth: Month, text: string) => {
    dashboard.replaceMonth(updatedMonth);
    setError(null);
    setMessage(text);
    await refreshExpenseHistoryBestEffort(updatedMonth.id);
    await ledger.retry();
    await loadActivePockets();
  };

  const availabilityState = activeMonth?.availableMoney && activeMonth.availableMoney > 0
    ? { label: "Disponible positivo", tone: "success" as const }
    : activeMonth?.availableMoney && activeMonth.availableMoney < 0
      ? { label: "Disponible en negativo", tone: "danger" as const }
      : { label: "Sin disponible", tone: "neutral" as const };
  const [heroMotionStyle, setHeroMotionStyle] = useState<CSSProperties>({});
  const handleHeroPointerMove = (event: PointerEvent<HTMLElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - bounds.left) / bounds.width) * 100;
    const y = ((event.clientY - bounds.top) / bounds.height) * 100;
    const tiltY = ((x - 50) / 50) * 5;
    const tiltX = -((y - 50) / 50) * 4;

    setHeroMotionStyle({
      "--hero-x": `${x}%`,
      "--hero-y": `${y}%`,
      "--tilt-x": `${tiltX}deg`,
      "--tilt-y": `${tiltY}deg`,
      "--parallax-near-x": `${(x - 50) * 0.18}px`,
      "--parallax-near-y": `${(y - 50) * 0.18}px`,
      "--parallax-mid-x": `${(x - 50) * 0.11}px`,
      "--parallax-mid-y": `${(y - 50) * 0.11}px`,
      "--parallax-far-x": `${(x - 50) * 0.06}px`,
      "--parallax-far-y": `${(y - 50) * 0.06}px`,
    } as CSSProperties);
  };
  const resetHeroMotion = () => setHeroMotionStyle({});

  const monthStructureCategories = (
    <div className="stack-md">
      {activeMonth?.categories.map((category) => (
        <article aria-label={`Categoría ${category.name}`} className="card template-category-card month-category-card" key={category.id}>
          <details className="template-category-disclosure" open>
            <summary aria-label={`Alternar subcategorías de ${category.name}`}>
              <span><strong>{category.name}</strong><small>{category.subcategories.length} subcategorías</small></span>
              <span className="template-category-summary"><span>Subtotal de {category.name}</span><strong>{formatCop(category.subcategories.reduce((total, item) => total + item.plannedAmount, 0))}</strong></span>
            </summary>
            <div className="template-category-content">
              <div className="month-category-header">
                {canMutateActiveMonth && editingCategoryId === category.id ? (
                  <form aria-label="Editar categoría del mes activo" className="month-structure-edit" onSubmit={handleCategory}>
                    <label className="field"><span>Nombre categoría</span><input autoFocus value={categoryName} onChange={(event) => setCategoryName(event.target.value)} required /></label>
                    <div className="month-template-option">
                      <label><input type="checkbox" disabled={submitting || !category.templateCategoryId} checked={categoryUpdateTemplate} onChange={(event) => setCategoryUpdateTemplate(event.target.checked)} /> También actualizar Plantilla para próximos meses</label>
                      {!category.templateCategoryId ? <p>Sin vínculo con Plantilla: puedes editar este elemento solo en este mes.</p> : null}
                    </div>
                    <div className="row gap-sm wrap">
                      <Button disabled={submitting} type="submit">Guardar categoría</Button>
                      <Button variant="secondary" disabled={submitting} onClick={resetCategoryForm} type="button">Cancelar categoría</Button>
                    </div>
                  </form>
                ) : canMutateActiveMonth ? (
                  <div className="row gap-sm wrap">
                    <Button variant="secondary" disabled={submitting} onClick={() => startEditingCategory(category)} type="button">Editar categoría {category.name}</Button>
                  </div>
                ) : null}
                {canMutateActiveMonth ? <Button variant="tertiary" disabled={submitting} onClick={() => void handleDeleteCategory(category)} type="button">Eliminar categoría {category.name}</Button> : null}
              </div>
              <div className="template-subcategory-list">
                <div aria-hidden="true" className="month-subcategory-columns"><span>Subcategoría</span><span>Monto planificado</span><span>Bolsillo por defecto</span></div>
                {category.subcategories.map((subcategory) => (
                  <div className="month-subcategory-item" key={subcategory.id}>
                    {canMutateActiveMonth && editingSubcategoryId === subcategory.id ? (
                      <form aria-label="Editar subcategoría del mes activo" className="month-structure-edit" onSubmit={handleSubcategory}>
                        <div className="month-subcategory-fields">
                          <label className="field"><span>Nombre subcategoría</span><input autoFocus value={subcategoryName} onChange={(event) => setSubcategoryName(event.target.value)} required /></label>
                          <label className="field field-amount"><span>Planificado</span><MoneyInput value={subcategoryPlannedAmount} onValueChange={setSubcategoryPlannedAmount} required /></label>
                          <label className="field"><span>Bolsillo predeterminado</span><select value={subcategoryDefaultPocketId} onChange={(event) => setSubcategoryDefaultPocketId(event.target.value)}><option value="">Sin bolsillo predeterminado</option>{subcategoryDefaultPocketId && !activePockets.some((pocket) => pocket.id === subcategoryDefaultPocketId) ? <option value={subcategoryDefaultPocketId}>Bolsillo no disponible (conservar)</option> : null}{activePockets.map((pocket) => <option key={pocket.id} value={pocket.id}>{pocket.name} ({formatCop(pocket.balance)})</option>)}</select></label>
                        </div>
                        <div className="month-template-option">
                          <label><input type="checkbox" disabled={submitting || !subcategory.templateSubcategoryId} checked={subcategoryUpdateTemplate} onChange={(event) => setSubcategoryUpdateTemplate(event.target.checked)} /> También actualizar Plantilla para próximos meses</label>
                          {!subcategory.templateSubcategoryId ? <p>Sin vínculo con Plantilla: puedes editar este elemento solo en este mes.</p> : null}
                        </div>
                        <div className="row gap-sm wrap">
                          <Button disabled={submitting} type="submit">Guardar subcategoría</Button>
                          <Button variant="secondary" disabled={submitting} onClick={resetSubcategoryForm} type="button">Cancelar subcategoría</Button>
                        </div>
                      </form>
                    ) : (
                      <div className="month-subcategory-fields">
                        <strong>{subcategory.name}</strong>
                        <span><span className="sr-only">Planificado: </span>{formatCop(subcategory.plannedAmount)}</span>
                        <span>{subcategory.defaultPocketId ? activePockets.find((pocket) => pocket.id === subcategory.defaultPocketId)?.name ?? "Bolsillo no disponible" : "Sin bolsillo por defecto"}</span>
                      </div>
                    )}
                    <div className="row between gap-sm wrap">
                      <StatusPill aria-label={`Disponible: ${formatCop(subcategory.available)}`} tone={subcategory.available < 0 ? "danger" : "success"}>Disponible: {formatCop(subcategory.available)}</StatusPill>
                      {canMutateActiveMonth ? <div className="row gap-sm wrap">
                        {editingSubcategoryId !== subcategory.id ? <Button variant="secondary" disabled={submitting} onClick={() => startEditingSubcategory(subcategory)} type="button">Editar subcategoría {subcategory.name}</Button> : null}
                        <Button variant="tertiary" disabled={submitting} onClick={() => void handleDeleteSubcategory(subcategory)} type="button">Eliminar subcategoría {subcategory.name}</Button>
                      </div> : null}
                    </div>
                  </div>
                ))}
                {category.subcategories.length === 0 ? <p>Esta categoría aún no tiene subcategorías.</p> : null}
              </div>
            </div>
          </details>
        </article>
      ))}
      {activeMonth?.categories.length === 0 ? <p>Este mes aún no tiene categorías. Agrega la primera para organizar tu presupuesto.</p> : null}
    </div>
  );

  const financialSummary = activeMonth ? (
    <Card
      aria-label="Resumen financiero del mes"
      className="financial-summary hero active-month-hero"
      onPointerLeave={resetHeroMotion}
      onPointerMove={handleHeroPointerMove}
      style={heroMotionStyle}
    >
      <span aria-hidden="true" className="financial-hero-depth hero-depth">
        <svg aria-hidden="true" className="financial-month-pulse hero-pulse" focusable="false" viewBox="0 0 520 220">
          <defs>
            <linearGradient id="pulseGradient" x1="0" x2="1" y1="0" y2="0">
              <stop offset="0%" stopColor="#6de1c3" stopOpacity="0.18" />
              <stop offset="48%" stopColor="#6de1c3" stopOpacity="0.88" />
              <stop offset="100%" stopColor="#d5f576" stopOpacity="0.78" />
            </linearGradient>
          </defs>
          <path className="financial-month-pulse-area pulse-zone" d="M54 150 C126 82 186 176 252 110 C313 50 356 120 438 64 L482 48 L482 190 L54 190 Z" />
          <path className="financial-month-pulse-track pulse-track" d="M44 150 C112 82 186 176 252 110 C313 50 356 120 438 64 C456 53 470 48 488 44" />
          <path className="financial-month-pulse-line pulse-line" d="M44 150 C112 82 186 176 252 110 C313 50 356 120 438 64 C456 53 470 48 488 44" />
          <circle className="financial-month-pulse-dot pulse-dot" cx="252" cy="110" r="5" />
          <circle className="financial-month-pulse-dot pulse-dot" cx="438" cy="64" r="4" />
        </svg>
      </span>
      <span aria-hidden="true" className="financial-hero-orb financial-hero-orb-a hero-shape hero-shape-a" />
      <span aria-hidden="true" className="financial-hero-orb financial-hero-orb-b hero-shape hero-shape-b" />
      <span aria-hidden="true" className="financial-hero-ring hero-shape hero-shape-c" />
      <div aria-label="Disponible del mes" className="financial-primary hero-copy" role="region">
        <StatusPill tone={availabilityState.tone}>{availabilityState.label}</StatusPill>
        <p className="eyebrow">Disponible del mes</p>
        <p className="financial-primary-value">{formatCop(activeMonth.availableMoney)}</p>
        {activeMonth.pendingSplitsAmount ? <p className="hero-pending-note">{`incluye ${formatCop(activeMonth.pendingSplitsAmount)} pendientes`}</p> : null}
        <p className="financial-primary-description">Lo que queda para decidir y mover durante este mes.</p>
        <p className="sr-only">{activeMonth.availableMoney < 0 ? "Tendencia negativa" : "Tendencia positiva"}</p>
      </div>
      <div className="financial-secondary-metrics hero-metrics">
        <p><span>Ingresos</span><strong>{formatCop(activeMonth.monthlyIncomeTotal)}</strong></p>
        <p>
          <span>Gastado</span>
          <strong>{hasCurrentMonthlyExpenseHistory ? formatCop(actualSpent) : "No disponible"}</strong>
          {monthlyExpenseHistoryStatus === "error" && monthlyExpenseHistoryMonthId === activeMonth?.id ? (
            <span role="alert">
              No se pudo cargar el gasto del mes. <Button onClick={() => void refreshMonthlyExpenseHistory(activeMonth.id, !historyCreditCardId).catch(() => undefined)} type="button" variant="tertiary">Reintentar Gastado</Button>
            </span>
          ) : monthlyExpenseHistoryStatus === "loading" && monthlyExpenseHistoryMonthId === activeMonth?.id ? (
            <span className="sr-only" role="status">Cargando gasto del mes.</span>
          ) : null}
        </p>
        <p aria-label="Efectivo físico" role="region"><span>Efectivo disponible</span><strong>{formatCop(activeMonth.cashBalance)}</strong><span className="sr-only">{activeMonth.cashBalance < 0 ? "Tendencia negativa" : "Tendencia positiva"}</span></p>
      </div>
    </Card>
  ) : null;

  const expenseCapture = activeMonth ? (
    <RegistrationSlip
      actions={<><Button disabled={submitting || !canMutateActiveMonth} type="submit">{expenseSubmitting ? editingExpenseId ? "Guardando corrección..." : "Guardando gasto..." : editingExpenseId ? "Guardar corrección" : "Registrar gasto"}</Button>{editingExpenseId ? <Button variant="secondary" disabled={submitting} onClick={() => resetExpenseForm()} type="button">Cancelar corrección</Button> : null}</>}
      feedback={<>{expenseFeedback ? <FeedbackBanner tone={expenseFeedback.kind}>{expenseFeedback.text}</FeedbackBanner> : null}{!canMutateActiveMonth ? <FeedbackBanner live={false} title="Mes cerrado" tone="error">El mes está cerrado: los gastos son de solo lectura.</FeedbackBanner> : null}</>}
      formClassName="expense-capture-form"
      formId="expense-form"
      mode={editingExpenseId ? "edit" : "create"}
      onSubmit={handleExpense}
      primaryFields={<><label className="field expense-amount-field"><span>Monto</span><MoneyInput ref={expenseAmountInputRef} disabled={splitResolved} value={expenseAmount} onValueChange={setExpenseAmount} required /></label><div className="expense-category-fields"><label className="field expense-category-field"><span>Categoría del gasto</span><select value={expenseCategoryId} onChange={handleExpenseCategoryChange}><option value="">Sin categoría</option>{activeMonth.categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label><label className="field expense-subcategory-field"><span>Subcategoría del gasto</span><select disabled={!expenseCategory} required={Boolean(expenseCategory) && !(expenseCreditCardId && !editingExpenseId && Number(expenseInstallments) !== 1)} value={expenseSubcategoryId} onChange={(event) => setExpenseSubcategoryId(event.target.value)}><option value="">{expenseCategory ? "Selecciona una subcategoría" : "Selecciona primero una categoría"}</option>{expenseCategory?.subcategories.map((subcategory) => <option key={subcategory.id} value={subcategory.id}>{subcategory.name} ({formatCop(subcategory.available)})</option>)}</select></label></div></>}
      purpose={editingExpenseId ? "Corrección del mes" : "Movimiento del mes"}
      slipRef={expenseSlipRef}
      supportingFields={<><label className="field"><span>Fecha del gasto</span><input disabled={splitResolved} type="date" value={expenseOccurredAt || defaultMovementDate(activeMonth)} onChange={(event) => setExpenseOccurredAt(event.target.value)} required /></label><label className="field"><span>Método de pago</span><select disabled={splitResolved} value={expensePaymentMethod} onChange={handleExpensePaymentMethodChange} required><option value="NON_CASH">No efectivo</option><option value="CASH">Efectivo</option></select></label><label className="field"><span>Tarjeta de crédito (opcional)</span><select disabled={splitResolved} value={expenseCreditCardId} onChange={handleExpenseCreditCardChange}><option value="">Sin tarjeta / efectivo</option>{activeCreditCards.map((card) => <option key={card.id} value={card.id}>{formatCreditCardLabel(card)}</option>)}</select></label>{expenseCreditCardId && !editingExpenseId ? <label className="field"><span>Cuotas</span><input inputMode="numeric" type="number" value={expenseInstallments} onChange={(event) => setExpenseInstallments(event.target.value)} /></label> : null}<label className="field expense-description-field"><span>{expenseCreditCardId && !editingExpenseId && Number(expenseInstallments) > 1 ? "Descripción" : "Descripción (opcional)"}</span><input value={expenseDescription} onChange={(event) => setExpenseDescription(event.target.value)} /></label>{splitAvailable ? <CardPurchaseFundingFields amount={expenseTotal} choice={fundingChoice} disabled={submitting} moneyOptions={!editingExpenseId} onChoiceChange={setFundingChoice} onPocketChange={setFundingPocketId} pocketId={fundingPocketId} pockets={activePockets} pocketsStatus={pocketsLoadStatus}><CardPurchaseSplitFields currentOption={pendingEditingSplit?.nextSubcategory} disabled={submitting} nextAmount={splitNextAmount} nextMonth={splitNextMonthName} onRetryTemplate={loadTemplateOptions} onSubcategoryChange={setSplitSubcategoryId} onThisMonthChange={setSplitThisMonth} options={templateOptions.options} subcategoryId={splitSubcategoryId} templateStatus={templateOptions.status} thisMonth={splitThisMonthDigits} /></CardPurchaseFundingFields> : null}{editingFunding ? <div className="card-split-section"><p className="card-funding-source"><strong>{fundingLabel(editingFunding)}</strong></p><p className="card-split-hint card-split-locked">Para cambiar el origen del dinero, borrá la compra y registrala de nuevo. El monto, la fecha y la tarjeta quedan bloqueados.</p></div> : splitResolved ? <p className="card-split-hint card-split-locked">La parte del mes siguiente ya se resolvió: el monto, la fecha y la tarjeta quedan bloqueados.</p> : null}</>}
      title={editingExpenseId ? "Corregir gasto registrado" : "Registrar gasto"}
      variant="primary"
    />
  ) : null;

  return (
    <ActiveMonthDashboard alertContent={activeMonth && canMutateActiveMonth ? <PendingSplitsBanner disabled={submitting || expenseSubmitting} month={activeMonth} onResolved={handleSplitResolved} pockets={activePockets} /> : undefined} expenseContent={expenseCapture} financialContent={financialSummary} input={openMonthInput} onInputChange={setOpenMonthInput} onOpenMonth={(input) => void handleOpenMonth(input)} onRefresh={() => void refresh()} onRetry={() => void dashboard.refresh()} onRetryOpenMonth={(input) => void handleOpenMonth(input)} onRetrySupport={(source) => void dashboard.retrySupport(source)} pending={submitting} viewModel={dashboard.viewModel}>
    <section className="page stack-lg">
      {message ? <FeedbackBanner tone="success">{message}</FeedbackBanner> : null}
      {error ? <FeedbackBanner tone="error">{error}</FeedbackBanner> : null}

      {activeMonth ? (
        <>
          <MonthlyLedger
            key={activeMonth.id}
            expenseHistory={hasCurrentMonthlyExpenseHistory ? monthlyExpenseHistory : []}
            expenseHistoryReady={hasCurrentMonthlyExpenseHistory}
            days={ledger.monthId === activeMonth.id ? buildMonthlyLedgerViewModel({ monthId: activeMonth.id, status: activeMonth.status, entries: ledger.entries }).days : []}
            actionLabel={(entry) => { const income = activeMonth.incomes.find((item) => item.id === entry.entryKey); return income ? `ingreso ${income.sourceName}` : `gasto ${entry.metadata.description ?? "sin descripción"}`; }}
            identityLabel={(entry) => { const income = activeMonth.incomes.find((item) => item.id === entry.entryKey); if (income) return `Fuente: ${income.sourceName}`; const expense = monthlyExpenseHistory.find((item) => item.id === entry.entryKey); return expense ? expense.category && expense.subcategory ? `Categoría: ${expense.category.name} / ${expense.subcategory.name}` : "Categoría: Sin categoría" : undefined; }}
            splitLabel={(entry) => {
              const split = monthlyExpenseHistory.find((item) => item.id === entry.entryKey)?.split;
              if (split?.funding) return { summary: fundingLabel(split.funding), status: splitStatusLabels[split.status], tone: splitStatusTones[split.status] };
              return split ? { summary: splitSummary(split, splitNextMonthName), status: splitStatusLabels[split.status], tone: splitStatusTones[split.status] } : undefined;
            }}
            isActionable={(entry) => entry.eventType === "MONTHLY_INCOME"
              ? activeMonth.incomes.some((item) => item.id === entry.entryKey)
              : hasCurrentMonthlyExpenseHistory && monthlyExpenseHistory.some((item) => item.id === entry.entryKey)}
            onDelete={canMutateActiveMonth && !submitting ? (entry) => {
              const expense = monthlyExpenseHistory.find((item) => item.id === entry.entryKey);
              const income = activeMonth.incomes.find((item) => item.id === entry.entryKey);
              if (expense) void handleDeleteExpense(expense);
              if (income) void handleDeleteIncome(income);
            } : undefined}
            onEdit={canMutateActiveMonth && !submitting ? (entry) => {
              const expense = monthlyExpenseHistory.find((item) => item.id === entry.entryKey);
              const income = activeMonth.incomes.find((item) => item.id === entry.entryKey);
              if (expense) startEditingExpense(expense);
              if (income) startEditingIncome(income);
            } : undefined}
            onRetry={() => void ledger.retry()}
            status={ledger.status}
            unavailableActionReason={(entry) => entry.eventType !== "MONTHLY_INCOME" && !hasCurrentMonthlyExpenseHistory
              ? "No se puede editar ni eliminar este gasto hasta que se actualice el historial de gastos del mes."
              : undefined}
          />
          {creditCardLoadError ? <FeedbackBanner tone="error">{creditCardLoadError}</FeedbackBanner> : null}
          <section aria-label="Acciones secundarias" className="secondary-action-strip">
            <Button disabled={!canMutateActiveMonth || submitting} onClick={() => openSecondaryForm("income")} type="button" variant="secondary">Registrar ingreso</Button>
            <Button disabled={!canMutateActiveMonth || submitting} onClick={() => openSecondaryForm("withdrawal")} type="button" variant="secondary">Retirar efectivo</Button>
            <Button aria-label="Depositar en bolsillo" disabled={!canMutateActiveMonth || submitting} onClick={() => openSecondaryForm("deposit")} type="button" variant="secondary">Depositar bolsillo</Button>
          </section>
          {incomeFeedback && secondaryForm !== "income" ? <FeedbackBanner tone={incomeFeedback.kind}>{incomeFeedback.text}</FeedbackBanner> : null}
          {!canMutateActiveMonth ? <FeedbackBanner live={false} title="Mes cerrado" tone="error">El mes está cerrado: los movimientos son de solo lectura.</FeedbackBanner> : null}
          {secondaryForm === "income" && canMutateActiveMonth ? <div className="secondary-form-panel"><RegistrationSlip
            actions={<><Button disabled={submitting} type="submit">{incomeSubmitting ? editingIncomeId ? "Actualizando ingreso..." : "Guardando ingreso..." : editingIncomeId ? "Actualizar ingreso" : "Registrar ingreso"}</Button><Button variant="secondary" disabled={submitting} onClick={() => resetIncomeForm()} type="button">{editingIncomeId ? "Cancelar edición de ingreso" : "Cancelar ingreso"}</Button></>}
            feedback={incomeFeedback ? <FeedbackBanner tone={incomeFeedback.kind}>{incomeFeedback.text}</FeedbackBanner> : null}
            formClassName="income-capture-form" mode={editingIncomeId ? "edit" : "create"} onSubmit={handleIncome}
            primaryFields={<><label className="field income-source-field"><span>Fuente del ingreso</span><input ref={incomeSourceInputRef} value={incomeSourceName} onChange={(event) => setIncomeSourceName(event.target.value)} required /></label><label className="field income-amount-field"><span>Monto</span><MoneyInput value={incomeAmount} onValueChange={setIncomeAmount} required /></label></>}
            purpose="Entrada del mes" slipRef={incomeSlipRef}
            supportingFields={<><label className="field"><span>Fecha</span><input type="date" value={incomeReceivedAt || defaultMovementDate(activeMonth)} onChange={(event) => setIncomeReceivedAt(event.target.value)} required /></label><label className="field income-notes-field"><span>Notas</span><input value={incomeNotes} onChange={(event) => setIncomeNotes(event.target.value)} /></label></>}
            title={editingIncomeId ? "Editar ingreso" : "Registrar ingreso"} variant="secondary"
          /></div> : null}
          {secondaryForm === "withdrawal" ? <div className="secondary-form-panel"><RegistrationSlip actions={<><Button disabled={submitting || !canMutateActiveMonth} type="submit">Retirar efectivo</Button><Button variant="secondary" disabled={submitting} onClick={() => setSecondaryForm(null)} type="button">Cancelar retiro</Button></>} formClassName="secondary-movement-form" mode="create" onSubmit={handleCashWithdrawal} primaryFields={<><label className="field"><span>Monto a retirar</span><MoneyInput value={withdrawalAmount} onValueChange={setWithdrawalAmount} required /></label><label className="field"><span>Fecha del retiro</span><input type="date" value={withdrawalOccurredAt || formatMonthDate(activeMonth)} onChange={(event) => setWithdrawalOccurredAt(event.target.value)} required /></label></>} purpose="Salida a efectivo" supportingFields={<label className="field"><span>Descripción del retiro (opcional)</span><input value={withdrawalDescription} onChange={(event) => setWithdrawalDescription(event.target.value)} /></label>} title="Retirar efectivo" variant="secondary" /></div> : null}
          {secondaryForm === "deposit" ? <div className="secondary-form-panel"><RegistrationSlip actions={<><Button disabled={submitting || !canMutateActiveMonth || pocketsLoadStatus !== "ready"} type="submit">Depositar en bolsillo</Button><Button variant="secondary" disabled={submitting} onClick={() => setSecondaryForm(null)} type="button">Cancelar depósito</Button></>} formClassName="secondary-movement-form" mode="create" onSubmit={handleDeposit} primaryFields={<><label className="field"><span>Bolsillo destino</span><select disabled={pocketsLoadStatus !== "ready"} value={depositPocketId} onChange={(event) => setDepositPocketId(event.target.value)} required><option value="">Selecciona un bolsillo activo</option>{activePockets.map((pocket) => <option key={pocket.id} value={pocket.id}>{pocket.name} ({formatCop(pocket.balance)})</option>)}</select></label><div className="deposit-amount-group"><label className="field"><span>Monto</span><MoneyInput value={depositAmount} onValueChange={setDepositAmount} required /></label><Button className="deposit-maximum-button" disabled={depositMaximum === null || submitting || !canMutateActiveMonth} onClick={() => { if (depositMaximum !== null) setDepositAmount(toMoneyInputValue(depositMaximum)); }} type="button" variant="secondary">Usar máximo disponible</Button></div></>} purpose="Reserva en bolsillo" supportingFields={<><label className="field"><span>Origen de los fondos</span><select value={depositSourceKind} onChange={handleDepositSourceKindChange} required><option value="SUBCATEGORY">Subcategoría</option><option value="MONTH_AVAILABLE">Disponible del mes</option></select></label>{depositSourceKind === "SUBCATEGORY" ? <><label className="field"><span>Categoría de origen</span><select value={depositSourceCategoryId} onChange={handleDepositSourceCategoryChange} required><option value="">Selecciona una categoría</option>{activeMonth.categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label><label className="field"><span>Subcategoría de origen</span><select disabled={!depositSourceCategory} value={depositSourceSubcategoryId} onChange={(event) => setDepositSourceSubcategoryId(event.target.value)} required><option value="">{depositSourceCategory ? "Selecciona una subcategoría" : "Selecciona primero una categoría"}</option>{depositSourceCategory?.subcategories.map((subcategory) => <option key={subcategory.id} value={subcategory.id}>{subcategory.name} ({formatCop(subcategory.available)})</option>)}</select></label></> : null}<label className="field"><span>Fecha del depósito</span><input type="date" value={depositOccurredAt || formatMonthDate(activeMonth)} onChange={(event) => setDepositOccurredAt(event.target.value)} required /></label>{pocketsLoadStatus === "loading" ? <p role="status">Cargando bolsillos activos.</p> : null}{pocketsLoadStatus === "error" ? <p role="alert">No se pudieron cargar los bolsillos activos.</p> : null}</>} title="Depositar en bolsillo" variant="secondary" /></div> : null}
          {secondaryForm === "deposit" && pocketsLoadStatus === "error" ? <Button onClick={() => void loadActivePockets()} type="button" variant="tertiary">Reintentar bolsillos activos</Button> : null}
        </>
      ) : null}

      <Card aria-label="Editar categorías de este mes" className="month-structure-card">
        <details className="month-structure-disclosure" onToggle={(event) => setStructureOpen(event.currentTarget.open)} open={structureOpen}>
          <summary>
            <span>
              <strong>Editar categorías de este mes</strong>
              <span>Organiza categorías, montos y bolsillos como en Plantilla, sin salir de este mes.</span>
            </span>
          </summary>
          <div className="month-structure-content stack-md">
            <div className="row between wrap">
              <h2>Editar categorías de este mes</h2>
              <Button variant="secondary" onClick={() => void refresh()} type="button">
                Refrescar
              </Button>
            </div>

        {activeMonth ? (
          <>
            <p>
              <strong>
                {activeMonth.year}-{String(activeMonth.month).padStart(2, "0")}
              </strong>{" "}
              · estado {activeMonth.status}
            </p>
            <p>Los cambios se guardan solo en este mes. Marca la opción de Plantilla al guardar si también quieres usarlos en próximos meses. Eliminar nunca modifica la Plantilla.</p>
            <section aria-label="Plan total de este mes" className="template-total-kpi">
              <span>Plan total de este mes</span><strong>{formatCop(plannedBudget)}</strong>
            </section>
            {monthStructureCategories}

            {canMutateActiveMonth ? (
              <section className="month-structure-create stack-md" aria-label="Agregar a la estructura de este mes">
                <h3>Agregar a la estructura de este mes</h3>

                <form aria-label="Crear categoría del mes activo" className="row gap-sm wrap" onSubmit={handleCreateCategory}>
                  <label className="field">
                    <span>Nueva categoría</span>
                    <input value={newCategoryName} onChange={(event) => setNewCategoryName(event.target.value)} required />
                  </label>
                  <label className="field">
                    <span>También agregar a Plantilla para próximos meses</span>
                    <input type="checkbox" checked={newCategoryAddToTemplate} onChange={(event) => setNewCategoryAddToTemplate(event.target.checked)} />
                  </label>
                  <Button disabled={submitting} type="submit">
                    Crear categoría
                  </Button>
                </form>

                <form aria-label="Crear subcategoría del mes activo" className="row gap-sm wrap" onSubmit={handleCreateSubcategory}>
                  <label className="field">
                    <span>Categoría padre</span>
                    <select value={newSubcategoryParentId} onChange={(event) => setNewSubcategoryParentId(event.target.value)} required>
                      <option value="">Selecciona una categoría</option>
                      {activeMonth.categories.map((category) => (
                        <option key={category.id} value={category.id}>
                          {category.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Nueva subcategoría</span>
                    <input value={newSubcategoryName} onChange={(event) => setNewSubcategoryName(event.target.value)} required />
                  </label>
                  <label className="field small-field">
                    <span>Planificado inicial</span>
                    <MoneyInput value={newSubcategoryPlannedAmount} onValueChange={setNewSubcategoryPlannedAmount} required />
                  </label>
                  <label className="field">
                    <span>Bolsillo predeterminado inicial</span>
                    <select value={newSubcategoryDefaultPocketId} onChange={(event) => setNewSubcategoryDefaultPocketId(event.target.value)}>
                      <option value="">Sin bolsillo predeterminado</option>
                      {activePockets.map((pocket) => (
                        <option key={pocket.id} value={pocket.id}>
                          {pocket.name} — predeterminado ({formatCop(pocket.balance)})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>También agregar a Plantilla para próximos meses</span>
                    <input type="checkbox" checked={newSubcategoryAddToTemplate} onChange={(event) => setNewSubcategoryAddToTemplate(event.target.checked)} />
                  </label>
                  <Button disabled={submitting} type="submit">
                    Crear subcategoría
                  </Button>
                </form>
              </section>
            ) : (
              <FeedbackBanner live={false} title="Mes cerrado" tone="error">El mes está cerrado: la estructura es de solo lectura y no se pueden crear categorías ni subcategorías.</FeedbackBanner>
            )}

          </>
        ) : (
            <p>Todavía no hay un mes activo.</p>
          )}
          </div>
        </details>
      </Card>
    </section>
    </ActiveMonthDashboard>
  );
};
