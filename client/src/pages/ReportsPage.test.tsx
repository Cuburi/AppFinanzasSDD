import { fireEvent, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { formatCop } from "../lib/money";
import { ReportsPage } from "./ReportsPage";
import type { BasicMonthlyReport, Month } from "../types";

const apiMock = vi.hoisted(() => ({
  getActiveMonth: vi.fn(),
  getBasicReport: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  api: apiMock,
}));

const activeMonth: Month = {
  id: "month-1",
  year: 2026,
  month: 5,
  status: "ACTIVE",
  openedAt: "2026-05-01T00:00:00.000Z",
  closedAt: null,
  incomes: [],
  monthlyIncomeTotal: 3200,
  availableMoney: 850,
  cashBalance: 120,
  categories: [],
};

const report: BasicMonthlyReport = {
  summary: {
    monthId: "month-1",
    year: 2026,
    month: 5,
    status: "ACTIVE",
    monthlyIncomeTotal: 3200,
    availableMoney: 850,
    cashBalance: 120,
    totalPlanned: 2100,
    totalSpentCash: 75,
    totalSpentNonCash: 225,
  },
  topSpendingSubcategories: [
    {
      subcategoryId: "sub-groceries",
      subcategoryName: "Groceries",
      categoryId: "cat-living",
      categoryName: "Living",
      amount: 225,
    },
  ],
  uncategorizedSpending: {
    label: "Uncategorized",
    amount: 60,
    cashAmount: 20,
    nonCashAmount: 40,
  },
  surplusSubcategories: [
    {
      subcategoryId: "sub-savings",
      subcategoryName: "Savings",
      categoryId: "cat-future",
      categoryName: "Future",
      amount: 300,
    },
  ],
  deficitSubcategories: [
    {
      subcategoryId: "sub-rent",
      subcategoryName: "Rent",
      categoryId: "cat-home",
      categoryName: "Home",
      amount: -50,
    },
  ],
};

const emptyReport: BasicMonthlyReport = {
  ...report,
  summary: {
    ...report.summary,
    monthlyIncomeTotal: 0,
    availableMoney: 0,
    cashBalance: 0,
    totalPlanned: 0,
    totalSpentCash: 0,
    totalSpentNonCash: 0,
  },
  topSpendingSubcategories: [],
  surplusSubcategories: [],
  deficitSubcategories: [],
};

describe("ReportsPage", () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    apiMock.getActiveMonth.mockResolvedValue(activeMonth);
    apiMock.getBasicReport.mockResolvedValue(report);
  });

  it("fetches and renders the basic report for the active month only", async () => {
    render(<ReportsPage />);

    expect(screen.getByText("Cargando reporte del mes...")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Reportes" })).toBeInTheDocument();
    expect(apiMock.getActiveMonth).toHaveBeenCalledTimes(1);
    expect(apiMock.getBasicReport).toHaveBeenCalledWith("month-1");
    expect(screen.queryByRole("combobox", { name: /month/i })).not.toBeInTheDocument();
    expect(screen.getByText("Periodo: Mayo 2026 · Mes abierto")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Ingresos del mes" })).getByText("$3.200 COP")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Disponible real" })).getByText("$850 COP")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Saldo en efectivo" })).getByText("$120 COP")).toBeInTheDocument();
    expect(screen.getByText("Total planeado: $2.100 COP")).toBeInTheDocument();
    expect(screen.getByText("Gastos en efectivo: $75 COP")).toBeInTheDocument();
    expect(screen.getByText("Gastos sin efectivo: $225 COP")).toBeInTheDocument();

    const topSpending = screen.getByRole("region", { name: "Gastos por subcategoría" });
    expect(within(topSpending).getByText("Groceries")).toBeInTheDocument();
    expect(within(topSpending).getByText("Living · $225 COP")).toBeInTheDocument();

    const surplus = screen.getByRole("region", { name: "Saldos a favor del presupuesto" });
    expect(within(surplus).getByText("Savings")).toBeInTheDocument();
    expect(within(surplus).getByText("Future · $300 COP")).toBeInTheDocument();

    const deficit = screen.getByRole("region", { name: "Desvíos del presupuesto" });
    expect(within(deficit).getByText("Rent")).toBeInTheDocument();
    expect(within(deficit).getByText("Home · $-50 COP")).toBeInTheDocument();
  });

  it("presents the report summary as accessible KPI cards without changing values", async () => {
    render(<ReportsPage />);

    expect(await screen.findByRole("heading", { name: "Reportes" })).toBeInTheDocument();

    const monthlyIncome = screen.getByRole("region", { name: "Ingresos del mes" });
    expect(within(monthlyIncome).getByText("$3.200 COP")).toBeInTheDocument();
    expect(within(monthlyIncome).getByText("Tendencia positiva")).toBeInTheDocument();

    const availableMoney = screen.getByRole("region", { name: "Disponible real" });
    expect(within(availableMoney).getByText("$850 COP")).toBeInTheDocument();
    expect(within(availableMoney).getByText("Tendencia positiva")).toBeInTheDocument();

    const cashBalance = screen.getByRole("region", { name: "Saldo en efectivo" });
    expect(within(cashBalance).getByText("$120 COP")).toBeInTheDocument();
    expect(within(cashBalance).getByText("Tendencia positiva")).toBeInTheDocument();
  });

  it("marks negative dashboard balances as risk KPI cards", async () => {
    apiMock.getBasicReport.mockResolvedValue({
      ...report,
      summary: {
        ...report.summary,
        availableMoney: -25,
        cashBalance: -10,
      },
    });

    render(<ReportsPage />);

    const availableMoney = await screen.findByRole("region", { name: "Disponible real" });
    expect(within(availableMoney).getByText("$-25 COP")).toBeInTheDocument();
    expect(within(availableMoney).getByText("Tendencia negativa")).toBeInTheDocument();

    const cashBalance = screen.getByRole("region", { name: "Saldo en efectivo" });
    expect(within(cashBalance).getByText("$-10 COP")).toBeInTheDocument();
    expect(within(cashBalance).getByText("Tendencia negativa")).toBeInTheDocument();
  });

  it("shows empty report states when the active month has no report rows", async () => {
    apiMock.getBasicReport.mockResolvedValue(emptyReport);

    render(<ReportsPage />);

    const monthlyIncome = await screen.findByRole("region", { name: "Ingresos del mes" });
    expect(within(monthlyIncome).getByText("$0 COP")).toBeInTheDocument();
    expect(screen.getByText("Todavía no hay gastos registrados en este mes.")).toBeInTheDocument();
    expect(screen.getByText("No hay saldos a favor del presupuesto en este mes.")).toBeInTheDocument();
    expect(screen.getByText("No hay subcategorías sobrepasadas del presupuesto.")).toBeInTheDocument();
  });

  it("does not request a report when there is no active month", async () => {
    apiMock.getActiveMonth.mockResolvedValue(null);

    render(<ReportsPage />);

    expect(await screen.findByText("Todavía no hay un mes abierto para consultar.")).toBeInTheDocument();
    expect(apiMock.getBasicReport).not.toHaveBeenCalled();
  });

  it("prioritizes deviations and keeps long supporting lists expandable", async () => {
    const rows = Array.from({ length: 8 }, (_, i) => ({ ...report.topSpendingSubcategories[0], subcategoryId: String(i), subcategoryName: `Gasto ${i}` }));
    apiMock.getBasicReport.mockResolvedValue({ ...report, topSpendingSubcategories: rows, surplusSubcategories: rows });
    render(<ReportsPage />);
    const deviations = await screen.findByRole("region", { name: "Desvíos del presupuesto" });
    const spending = screen.getByRole("region", { name: "Gastos por subcategoría" });
    expect(deviations.compareDocumentPosition(spending) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const title of ["Gastos por subcategoría", "Saldos a favor del presupuesto"]) {
      const region = screen.getByRole("region", { name: title });
      const details = region.querySelector("details");
      expect(details).not.toHaveAttribute("open");
      fireEvent.click(within(region).getByText("Ver detalle (8)"));
      expect(details).toHaveAttribute("open");
      expect(within(region).getByText("Gasto 7")).toBeVisible();
    }
    expect(within(screen.getByRole("region", { name: "Ingresos del mes" })).getByText(formatCop(3200))).toBeInTheDocument();
    expect(screen.getByText("Saldo inicial + ingresos − salidas netas. El presupuesto no se descuenta del disponible.")).toBeInTheDocument();
  });

  it("localizes a closed period", async () => {
    apiMock.getBasicReport.mockResolvedValue({ ...report, summary: { ...report.summary, month: 10, status: "CLOSED" } });
    render(<ReportsPage />);
    expect(await screen.findByText("Periodo: Octubre 2026 · Mes cerrado")).toBeInTheDocument();
  });

  it("surfaces report loading errors", async () => {
    apiMock.getBasicReport.mockRejectedValue(new Error("Report not found."));

    render(<ReportsPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Report not found.");
  });
});
