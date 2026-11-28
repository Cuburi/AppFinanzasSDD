import { useEffect, useState } from "react";

import { Card, FeedbackBanner, SectionHeader, StatusPill } from "../components/ui";
import { formatCop } from "../lib/money";
import { api } from "../lib/api";
import type { BasicMonthlyReport, BasicReportSubcategory, Month } from "../types";

const formatMonthLabel = (report: BasicMonthlyReport) => {
  const label = new Intl.DateTimeFormat("es-CO", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(report.summary.year, report.summary.month - 1, 1)));
  return label.charAt(0).toUpperCase() + label.slice(1).replace(" de ", " ");
};
const formatMoney = (amount: number) => formatCop(Math.round(amount));

// Compose Card locally to keep assistive copy Spanish without changing shared KPIs.
const ReportKpi = ({ label, detail, value, trend }: { label: string; detail: string; value: string; trend: "positive" | "negative" }) => (
  <Card aria-label={label} className="kpi-card" tone={trend === "negative" ? "danger" : "success"}>
    <p className="kpi-label">{label}</p>
    <p className="kpi-value">{value}</p>
    <p className="kpi-detail">{detail}</p>
    <p className="sr-only">{trend === "negative" ? "Tendencia negativa" : "Tendencia positiva"}</p>
  </Card>
);
const balanceTrend = (amount: number) => (amount < 0 ? "negative" : "positive");

type ReportSectionProps = {
  title: string;
  emptyMessage: string;
  items: BasicReportSubcategory[];
  deviations?: boolean;
};

const ReportSubcategorySection = ({ title, emptyMessage, items, deviations = false }: ReportSectionProps) => {
  const rows = (
    <div className="stack-sm">
      {items.map((item) => (
        <article className="budget-line align-start" key={item.subcategoryId}>
          <div>
            <strong>{item.subcategoryName}</strong>
            <p>{item.categoryName} · {formatMoney(item.amount)}</p>
          </div>
        </article>
      ))}
    </div>
  );
  return (
    <Card aria-label={title} className="stack-sm" tone={deviations && items.length > 0 ? "warning" : "neutral"}>
      <SectionHeader title={title} />
      {items.length === 0 ? <p>{emptyMessage}</p> : !deviations && items.length > 3 ? (
        <details>
          <summary>Ver detalle ({items.length})</summary>
          {rows}
        </details>
      ) : rows}
    </Card>
  );
};

export const ReportsPage = () => {
  const [activeMonth, setActiveMonth] = useState<Month | null>(null);
  const [report, setReport] = useState<BasicMonthlyReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let ignore = false;

    const loadReport = async () => {
      try {
        const month = await api.getActiveMonth();
        if (ignore) return;

        setActiveMonth(month);
        if (!month) {
          setReport(null);
          return;
        }

        const nextReport = await api.getBasicReport(month.id);
        if (!ignore) {
          setReport(nextReport);
        }
      } catch (loadError) {
        if (!ignore) {
          setError(loadError instanceof Error ? loadError.message : "No se pudo cargar el reporte del mes.");
        }
      } finally {
        if (!ignore) {
          setLoading(false);
        }
      }
    };

    void loadReport();

    return () => {
      ignore = true;
    };
  }, []);

  if (loading) {
    return <p>Cargando reporte del mes...</p>;
  }

  if (error) {
    return <FeedbackBanner tone="error">{error}</FeedbackBanner>;
  }

  if (!activeMonth || !report) {
    return <p>Todavía no hay un mes abierto para consultar.</p>;
  }

  return (
    <section className="page stack-lg">
      <header className="page-header">
        <div>
          <p className="eyebrow">Resumen del mes</p>
          <h1>Reportes</h1>
          <p>Periodo: {formatMonthLabel(report)} · {report.summary.status === "ACTIVE" ? "Mes abierto" : "Mes cerrado"}</p>
        </div>
      </header>

      <Card aria-label="Resumen" className="stack-md">
        <SectionHeader
          description="Ingresos, gastos y saldos del mes consultado."
          title="Resumen"
        />
        <div className="dashboard-kpi-grid">
          <ReportKpi
            detail="Ingresos registrados en este mes"
            label="Ingresos del mes"
            trend="positive"
            value={formatMoney(report.summary.monthlyIncomeTotal)}
          />
          <ReportKpi
            detail="Saldo inicial + ingresos − salidas netas. El presupuesto no se descuenta del disponible."
            label="Disponible real"
            trend={balanceTrend(report.summary.availableMoney)}
            value={formatMoney(report.summary.availableMoney)}
          />
          <ReportKpi
            detail="Efectivo físico disponible para gastar"
            label="Saldo en efectivo"
            trend={balanceTrend(report.summary.cashBalance)}
            value={formatMoney(report.summary.cashBalance)}
          />
        </div>
        <div className="row gap-sm wrap">
          <StatusPill>
            Total planeado: {formatMoney(report.summary.totalPlanned)}
          </StatusPill>
          <StatusPill>
            Gastos en efectivo: {formatMoney(report.summary.totalSpentCash)}
          </StatusPill>
          <StatusPill>
            Gastos sin efectivo: {formatMoney(report.summary.totalSpentNonCash)}
          </StatusPill>
        </div>
      </Card>

      <ReportSubcategorySection deviations title="Desvíos del presupuesto" emptyMessage="No hay subcategorías sobrepasadas del presupuesto." items={report.deficitSubcategories} />
      <ReportSubcategorySection title="Gastos por subcategoría" emptyMessage="Todavía no hay gastos registrados en este mes." items={report.topSpendingSubcategories} />
      <Card aria-label="Gastos sin categoría" className="stack-sm">
        <SectionHeader title="Sin categoría" />
        <p>{formatMoney(report.uncategorizedSpending.amount)}</p>
        <p>Efectivo: {formatMoney(report.uncategorizedSpending.cashAmount)} · Sin efectivo: {formatMoney(report.uncategorizedSpending.nonCashAmount)}</p>
      </Card>
      <ReportSubcategorySection title="Saldos a favor del presupuesto" emptyMessage="No hay saldos a favor del presupuesto en este mes." items={report.surplusSubcategories} />
    </section>
  );
};
