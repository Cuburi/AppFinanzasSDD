import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TemplatePage } from "./TemplatePage";
import type { SavingsPocket, Template } from "../types";

const apiMock = vi.hoisted(() => ({
  getTemplate: vi.fn(),
  getPockets: vi.fn(),
  updateTemplate: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  api: apiMock,
}));

const template: Template = {
  categories: [
    {
      id: "cat-house",
      name: "Hogar",
      sortOrder: 0,
      subcategories: [
        {
          id: "sub-food",
          name: "Supermercado",
          plannedAmount: 300,
          defaultPocketId: null,
          active: true,
          sortOrder: 0,
        },
      ],
    },
  ],
};

const activePockets: SavingsPocket[] = [
  { id: "pocket-emergency", name: "Emergencias", goalAmount: 1000, active: true, balance: 250 },
  { id: "pocket-food", name: "Comida", goalAmount: null, active: true, balance: 75 },
];

describe("TemplatePage", () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    apiMock.getTemplate.mockResolvedValue(template);
    apiMock.getPockets.mockResolvedValue(activePockets);
    apiMock.updateTemplate.mockImplementation(async (input) => ({
      categories: input.categories.map((category: { id?: string; name: string; subcategories: Array<{ id?: string; name: string; plannedAmount: number; defaultPocketId: string | null }> }) => ({
        id: category.id ?? `saved-${category.name}`,
        name: category.name,
        sortOrder: 0,
        subcategories: category.subcategories.map((subcategory, index) => ({
          id: subcategory.id ?? `saved-sub-${index}`,
          name: subcategory.name,
          plannedAmount: subcategory.plannedAmount,
          defaultPocketId: subcategory.defaultPocketId,
          active: true,
          sortOrder: index,
        })),
      })),
    }));
  });

  it("presents the template as a future-month budget hierarchy with planned totals", async () => {
    render(<TemplatePage />);

    expect(await screen.findByRole("heading", { name: "Estructura para meses futuros" })).toBeInTheDocument();
    expect(screen.getByText("Los meses ya abiertos conservan su snapshot. Si querés renombrar algo del mes activo, hacelo desde Editar categorías de este mes.")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Plan total de próximos meses" })).toHaveTextContent("$300 COP");
    expect(screen.getByRole("article", { name: "Categoría Hogar" })).toHaveTextContent("Subtotal de Hogar$300 COP");
    expect(screen.getByLabelText("Subcategoría Supermercado")).toHaveValue("Supermercado");
  });

  it("keeps category cards static while reserving pointer tilt for the template hero", async () => {
    const { container } = render(<TemplatePage />);

    await screen.findByRole("heading", { name: "Estructura para meses futuros" });
    const header = container.querySelector<HTMLElement>(".template-structure-header");
    const category = screen.getByRole("article", { name: "Categoría Hogar" });
    if (!header) throw new Error("Missing template hero.");
    Object.defineProperty(header, "getBoundingClientRect", {
      value: () => ({ bottom: 100, height: 100, left: 0, right: 200, top: 0, width: 200, x: 0, y: 0 }),
    });

    fireEvent(header, new MouseEvent("pointermove", { bubbles: true, clientX: 150, clientY: 25 }));

    expect(header).toHaveStyle("--hero-x: 75%; --hero-y: 25%; --tilt-x: 2deg; --tilt-y: 2.5deg;");
    expect(category).not.toHaveAttribute("style");
  });

  it("uses an initially open native disclosure for each category's editable subcategories", async () => {
    const user = userEvent.setup();

    render(<TemplatePage />);

    const disclosure = await screen.findByRole("group", { name: "Subcategorías de Hogar" });
    const trigger = disclosure.querySelector("summary");

    expect(disclosure).toHaveAttribute("open");
    expect(trigger).toHaveAttribute("aria-label", "Alternar subcategorías de Hogar");

    await user.click(trigger!);

    expect(disclosure).not.toHaveAttribute("open");

    await user.click(screen.getByRole("button", { name: "Agregar categoría" }));

    expect(disclosure).not.toHaveAttribute("open");
  });

  it("offers a top save action using the existing payload and feedback", async () => {
    const user = userEvent.setup();
    render(<TemplatePage />);
    const topSave = await screen.findByRole("button", { name: "Guardar plantilla (arriba)" });
    expect(topSave.compareDocumentPosition(screen.getByRole("article", { name: "Categoría Hogar" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(topSave);
    await waitFor(() => expect(apiMock.updateTemplate).toHaveBeenCalledWith({ categories: [
      { id: "cat-house", name: "Hogar", subcategories: [
        { id: "sub-food", name: "Supermercado", plannedAmount: 300, defaultPocketId: null },
      ] },
    ] }));
    expect(apiMock.updateTemplate).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Plantilla guardada/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar plantilla" })).toBeEnabled();
  });

  it("shares pending state and errors between both save actions", async () => {
    const user = userEvent.setup();
    let rejectSave!: (error: Error) => void;
    apiMock.updateTemplate.mockImplementationOnce(() => new Promise((_, reject) => { rejectSave = reject; }));
    render(<TemplatePage />);
    const top = await screen.findByRole("button", { name: "Guardar plantilla (arriba)" });
    await user.click(top);
    expect(top).toBeDisabled();
    expect(top).toHaveTextContent("Guardando...");
    expect(screen.getByRole("button", { name: "Guardando..." })).toBeDisabled();
    await user.click(top);
    expect(apiMock.updateTemplate).toHaveBeenCalledTimes(1);
    rejectSave(new Error("No se pudo guardar"));
    expect(await screen.findByText("No se pudo guardar")).toBeInTheDocument();
    expect(top).toBeEnabled();
    expect(screen.getByRole("button", { name: "Guardar plantilla" })).toBeEnabled();
  });

  it("provides mobile label hooks for every editable subcategory field", async () => {
    render(<TemplatePage />);
    const name = await screen.findByLabelText("Subcategoría Supermercado");
    for (const [control, text] of [
      [name, "Subcategoría"],
      [screen.getByLabelText("Monto planificado de Supermercado"), "Monto planificado"],
      [screen.getByLabelText("Bolsillo por defecto (opcional)"), "Bolsillo por defecto (opcional)"],
    ] as const) {
      expect(control.closest("label")?.querySelector(".template-mobile-label")).toHaveTextContent(text);
    }
  });

  it("normalizes leading zeros in planned amounts", async () => {
    render(<TemplatePage />);

    const amount = await screen.findByLabelText("Monto planificado de Supermercado");
    fireEvent.change(amount, { target: { value: "0124" } });

    expect(amount).toHaveValue("$ 124");
  });

  it("confirms saved template changes affect future months while the active month keeps its snapshot", async () => {
    const user = userEvent.setup();

    render(<TemplatePage />);

    await user.click(await screen.findByRole("button", { name: "Guardar plantilla" }));

    expect(await screen.findByText("Plantilla guardada. Los próximos meses usarán este snapshot; el mes activo conserva sus nombres hasta que lo corrijas desde Editar categorías de este mes.")).toBeInTheDocument();
  });

  it("keeps the default pocket optional and saves an empty selection as no default", async () => {
    const user = userEvent.setup();

    render(<TemplatePage />);

    const defaultPocketSelect = await screen.findByLabelText("Bolsillo por defecto (opcional)");
    expect(defaultPocketSelect).toHaveValue("");
    expect(screen.getByRole("option", { name: "Sin bolsillo por defecto" })).toBeInTheDocument();
    expect(apiMock.getPockets).toHaveBeenCalledWith("active");

    await user.click(screen.getByRole("button", { name: "Guardar plantilla" }));

    await waitFor(() =>
      expect(apiMock.updateTemplate).toHaveBeenCalledWith({
        categories: [
          {
            id: "cat-house",
            name: "Hogar",
            subcategories: [{ id: "sub-food", name: "Supermercado", plannedAmount: 300, defaultPocketId: null }],
          },
        ],
      }),
    );
  });

  it("preserves renamed record identities and omits ids for new entries", async () => {
    const user = userEvent.setup();
    render(<TemplatePage />);
    fireEvent.change(await screen.findByLabelText("Categoría"), { target: { value: "Casa" } });
    fireEvent.change(screen.getByLabelText("Subcategoría Supermercado"), { target: { value: "Comida" } });
    await user.click(screen.getByRole("button", { name: "Agregar subcategoría" }));
    await user.click(screen.getByRole("button", { name: "Agregar categoría" }));
    await user.click(screen.getByRole("button", { name: "Guardar plantilla" }));
    await waitFor(() => expect(apiMock.updateTemplate).toHaveBeenCalledWith({
      categories: [
        { id: "cat-house", name: "Casa", subcategories: [
          { id: "sub-food", name: "Comida", plannedAmount: 300, defaultPocketId: null },
          { name: "", plannedAmount: 0, defaultPocketId: null },
        ] },
        { name: "", subcategories: [{ name: "", plannedAmount: 0, defaultPocketId: null }] },
      ],
    }));
  });

  it("carries server-assigned ids into subsequent saves and omits removed entries", async () => {
    const user = userEvent.setup();
    render(<TemplatePage />);
    await user.click(await screen.findByRole("button", { name: "Agregar subcategoría" }));
    fireEvent.change(screen.getByLabelText("Subcategoría 2"), { target: { value: "Nueva" } });
    await user.click(screen.getByRole("button", { name: "Guardar plantilla" }));
    await screen.findByText(/Plantilla guardada/);
    await user.click(screen.getByRole("button", { name: "Quitar subcategoría Supermercado" }));
    await user.click(screen.getByRole("button", { name: "Guardar plantilla" }));
    await waitFor(() => expect(apiMock.updateTemplate).toHaveBeenLastCalledWith({ categories: [
      { id: "cat-house", name: "Hogar", subcategories: [{ id: "saved-sub-1", name: "Nueva", plannedAmount: 0, defaultPocketId: null }] },
    ] }));
  });

  it("saves a selected active pocket as the optional default", async () => {
    const user = userEvent.setup();

    render(<TemplatePage />);

    await user.selectOptions(await screen.findByLabelText("Bolsillo por defecto (opcional)"), "pocket-food");

    expect(screen.getByRole("option", { name: "Comida ($75 COP)" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Guardar plantilla" }));

    await waitFor(() =>
      expect(apiMock.updateTemplate).toHaveBeenCalledWith({
        categories: [
          {
            id: "cat-house",
            name: "Hogar",
            subcategories: [{ id: "sub-food", name: "Supermercado", plannedAmount: 300, defaultPocketId: "pocket-food" }],
          },
        ],
      }),
    );
  });
});
