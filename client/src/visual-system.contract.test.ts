import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const projectRoot = resolve(__dirname, "../..");
const styles = readFileSync(resolve(projectRoot, "client/src/styles.css"), "utf8").replace(/\r\n/g, "\n");
const visualSystemSkill = readFileSync(resolve(projectRoot, ".opencode/skills/visual-system-ui/SKILL.md"), "utf8");

function cssBlock(selector: string): string {
  const start = styles.lastIndexOf(selector);
  if (start === -1) return "";

  const openBrace = styles.indexOf("{", start);
  const closeBrace = styles.indexOf("}", openBrace);
  return styles.slice(openBrace + 1, closeBrace);
}

function firstCssBlock(selector: string): string {
  const start = styles.indexOf(selector);
  if (start === -1) return "";

  const openBrace = styles.indexOf("{", start);
  const closeBrace = styles.indexOf("}", openBrace);
  return styles.slice(openBrace + 1, closeBrace);
}

function topLevelCssBlock(selector: string): string {
  const start = styles.indexOf(`\n${selector} {`);
  if (start === -1) return "";

  const openBrace = styles.indexOf("{", start);
  const closeBrace = styles.indexOf("}", openBrace);
  return styles.slice(openBrace + 1, closeBrace);
}

function cssBlockAfter(selector: string, after: string): string {
  const afterIndex = styles.indexOf(after);
  const start = styles.indexOf(selector, afterIndex);
  if (start === -1) return "";

  const openBrace = styles.indexOf("{", start);
  const closeBrace = styles.indexOf("}", openBrace);
  return styles.slice(openBrace + 1, closeBrace);
}

function mediaBlock(query: string): string {
  const start = styles.indexOf(`@media ${query}`);
  if (start === -1) return "";

  const openBrace = styles.indexOf("{", start);
  let depth = 0;
  for (let index = openBrace; index < styles.length; index += 1) {
    const char = styles[index];
    if (char === "{") depth += 1;
    if (char === "}") depth -= 1;
    if (depth === 0) return styles.slice(openBrace + 1, index);
  }

  return "";
}

function effectiveDeclaration(source: string, selector: string, property: string): string {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const escapedProperty = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const blocks = source.matchAll(new RegExp(`(?:^|\\n)${escapedSelector}\\s*\\{([^}]*)\\}`, "g"));
  let value = "";

  for (const block of blocks) {
    const declarations = block[1].matchAll(new RegExp(`(?:^|;)\\s*${escapedProperty}\\s*:\\s*([^;]+)`, "g"));
    for (const declaration of declarations) value = declaration[1].trim();
  }

  return value;
}

describe("visual system contracts", () => {
  it("keeps semantic primitive styling backed by shared CSS tokens", () => {
    expect(firstCssBlock(":root")).toContain("--color-success-border:");
    expect(firstCssBlock(":root")).toContain("--color-warning-border:");
    expect(firstCssBlock(":root")).toContain("--color-danger-border:");

    expect(cssBlock(".pill.success")).toContain("border-color: var(--color-success-border);");
    expect(cssBlock(".pill.warning")).toContain("border-color: var(--color-warning-border);");
    expect(cssBlock(".pill.danger")).toContain("border-color: var(--color-danger-border);");
  });

  it("documents future UI work as token-first and primitive-driven", () => {
    expect(visualSystemSkill).toContain("Use existing CSS custom properties");
    expect(visualSystemSkill).toContain("Reuse `client/src/components/ui` primitives");
    expect(visualSystemSkill).toContain("Do not copy static mock HTML/CSS directly into React");
    expect(visualSystemSkill).toContain("Do not adopt Tailwind, shadcn, CSS-in-JS, or a new component library");
  });

  it("keeps mobile and tablet layouts constrained against horizontal overflow", () => {
    const tabletRules = mediaBlock("(max-width: 1119px)");

    expect(cssBlock("body")).not.toContain("min-width: 320px;");
    expect(firstCssBlock(".app-shell")).toContain("max-width: 1180px;");
    expect(styles).toContain("grid-template-columns: 18.75rem minmax(0, 1fr);");
    expect(styles).toContain("min-width: 0;");
    expect(cssBlockAfter(".budget-line", ".dashboard-kpi-grid")).toContain("overflow-wrap: anywhere;");
    expect(cssBlockAfter(".grid-subcategory", ".wrap")).toContain("grid-template-columns: minmax(0, 1fr) 200px auto;");

    expect(tabletRules).toContain(".app-shell { display: block; padding-inline: 0; }");
    expect(tabletRules).toContain(".app-header");
    expect(tabletRules).toContain("height: auto;");
    expect(tabletRules).toContain(".menu-trigger { align-items: center; display: inline-flex;");
    expect(tabletRules).toContain("min-height: 44px;");
    expect(tabletRules).toContain("grid-template-columns: 1fr;");
    expect(tabletRules).toContain(".dashboard-runway");
  });

  it("keeps dashboard context and controls usable at the mobile breakpoint", () => {
    const tabletRules = mediaBlock("(max-width: 1119px)");

    expect(cssBlock(".field input,\n.field select")).toContain("min-height: 44px;");
    expect(topLevelCssBlock(".button")).toContain("min-height: 44px;");
    expect(topLevelCssBlock(".button")).toContain("min-inline-size: 44px;");
    expect(styles).toMatch(/\.dashboard-context\s*\{\s*align-items: center;\s*gap: var\(--space-2\);\s*grid-template-columns: minmax\(0, 1fr\) auto;/);
    expect(tabletRules).toContain(".navigation-drawer");
    expect(tabletRules).toContain("min-height: 100vh;");
    expect(tabletRules).toContain("transform: translateX(1rem) scale(0.98);");
    expect(tabletRules).toContain("transition: opacity 180ms ease, transform 220ms");
    expect(tabletRules).toContain("@starting-style");
    expect(tabletRules).toContain(".navigation-drawer nav");
  });

  it("switches to the labeled navigation drawer before the desktop rail can compress the active-month context", () => {
    const compactShellRules = mediaBlock("(max-width: 1119px)");

    expect(compactShellRules).toContain(".app-shell { display: block; padding-inline: 0; }");
    expect(compactShellRules).toContain(".app-header");
    expect(compactShellRules).toContain("flex-direction: row;");
    expect(compactShellRules).toContain(".app-header .eyebrow,");
    expect(compactShellRules).toContain(".menu-trigger { align-items: center; display: inline-flex;");
    expect(compactShellRules).toContain(".menu-trigger-icon");
    expect(compactShellRules).toContain(".navigation-drawer[open]");
    expect(compactShellRules).toContain("opacity: 1; transform: translateX(0) scale(1);");
    expect(compactShellRules).toContain("@starting-style");
    expect(compactShellRules).toContain(".dashboard-runway { grid-template-columns: 1fr; }");
  });

  it("makes the Prototype D shell declarations win the cascade", () => {
    expect(effectiveDeclaration(styles, ".app-header", "background")).toBe("var(--ww-sidebar)");
    expect(effectiveDeclaration(styles, ".app-header", "border-radius")).toBe("0");
    expect(effectiveDeclaration(styles, ".nav a", "background")).toBe("transparent");
    expect(effectiveDeclaration(styles, ".nav a", "border")).toBe("0");
    expect(effectiveDeclaration(styles, ".card", "background")).toBe("var(--ww-surface)");
    expect(effectiveDeclaration(styles, ".button.primary", "background")).toBe("var(--color-primary)");
  });

  it("keeps the Prototype D accents purposeful while preserving semantic distinction", () => {
    const prototypeTokens = cssBlock(":root");

    expect(prototypeTokens).toContain("--ww-canvas: #101817;");
    expect(prototypeTokens).toContain("--ww-sidebar: #0b1212;");
    expect(prototypeTokens).toContain("--ww-teal: #6de1c3;");
    expect(prototypeTokens).toContain("--ww-lime: #d5f576;");
    expect(prototypeTokens).toContain("--ww-coral: #ff9d8b;");
    expect(prototypeTokens).toContain("--color-primary: var(--ww-teal);");
    expect(prototypeTokens).toContain("--color-success: var(--ww-lime);");
    expect(prototypeTokens).toContain("--color-danger: var(--ww-coral);");
    expect(cssBlock(".registration-slip-edit")).toContain("border-color: var(--color-guidance);");
  });

  it("retains the Prototype D rail while a labeled drawer and 320px contracts protect compact widths", () => {
    const compactShellRules = mediaBlock("(max-width: 1119px)");

    expect(compactShellRules).toContain(".app-shell { display: block; padding-inline: 0; }");
    expect(compactShellRules).toContain(".app-header .nav { display: none; }");
    expect(compactShellRules).toContain(".navigation-drawer");
    expect(cssBlock("body")).not.toContain("min-width: 320px;");
    expect(effectiveDeclaration(styles, ".app-header", "background")).toBe("var(--ww-sidebar)");
    expect(effectiveDeclaration(styles, ".nav a", "background")).toBe("transparent");
    expect(effectiveDeclaration(styles, ".button.primary", "background")).toBe("var(--color-primary)");
  });

  it("keeps the desktop rail top-aligned and sticky while the routes remain immediately available", () => {
    expect(styles).toMatch(/\.app-header\s*\{\s*align-self: start;\s*height: 100vh;\s*justify-content: flex-start;\s*overflow-y: auto;\s*position: sticky;\s*top: 0;/);
  });

  it("keeps registration slips grid-based, container-safe, and stacked on narrow screens", () => {
    const compactRules = mediaBlock("(max-width: 767px)");

    expect(topLevelCssBlock(".registration-slip")).toContain("min-width: 0;");
    expect(topLevelCssBlock(".registration-slip-supporting-fields")).toContain("grid-template-columns: repeat(2, minmax(0, 1fr));");
    expect(cssBlock("body")).not.toContain("overflow-x: hidden;");
    expect(compactRules).toContain(".expense-capture-form .registration-slip-primary-fields,");
    expect(compactRules).toContain(".registration-slip-supporting-fields { grid-template-columns: 1fr; }");
    expect(compactRules).toContain(".registration-slip-actions .button { width: 100%; }");
  });

  it("keeps the expense category pair intentional and stacked on compact screens", () => {
    const compactRules = mediaBlock("(max-width: 767px)");

    expect(topLevelCssBlock(".expense-capture-form .expense-category-fields")).toContain("grid-template-columns: repeat(2, minmax(0, 1fr));");
    expect(topLevelCssBlock(".expense-capture-form .expense-category-fields")).toContain("border: 1px solid var(--ww-line);");
    expect(topLevelCssBlock(".expense-capture-form .registration-slip-supporting-fields .field")).toContain("padding: 11px 12px;");
    expect(styles).toContain(".expense-capture-form .expense-category-fields,\n  .expense-capture-form .registration-slip-supporting-fields {\n    grid-template-columns: 1fr;");
  });

  it("keeps expense capture intrinsically sized independently of ledger expansion", () => {
    expect(effectiveDeclaration(styles, ".dashboard-expense-capture", "align-self")).toBe("start");
    expect(effectiveDeclaration(styles, ".dashboard-expense-capture > .registration-slip", "height")).toBe("auto");
    expect(effectiveDeclaration(styles, ".dashboard-expense-capture > .registration-slip", "align-self")).toBe("start");
    expect(effectiveDeclaration(styles, ".dashboard-expense-capture > .registration-slip", "display")).toBe("flex");
    expect(effectiveDeclaration(styles, ".dashboard-expense-capture > .registration-slip", "flex-direction")).toBe("column");
    expect(topLevelCssBlock(".expense-capture-form")).toContain("display: flex;");
    expect(topLevelCssBlock(".expense-capture-form")).toContain("flex: 1 1 auto;");
    expect(topLevelCssBlock(".expense-capture-form")).toContain("flex-direction: column;");
    expect(topLevelCssBlock(".expense-capture-form")).toContain("height: 100%;");
    expect(topLevelCssBlock(".expense-capture-form")).toContain("min-height: 0;");
    expect(topLevelCssBlock(".expense-capture-form .registration-slip-actions")).toContain("align-self: stretch;");
    expect(topLevelCssBlock(".expense-capture-form .registration-slip-actions")).toContain("margin-top: auto;");
    expect(topLevelCssBlock(".expense-capture-form .registration-slip-actions")).not.toContain("margin-top: 20px;");
  });

  it("keeps the active-month dashboard readable and actionable from tablet through narrow and zoomed viewports", () => {
    const tabletRules = mediaBlock("(max-width: 768px)");
    const phoneRules = mediaBlock("(max-width: 390px)");
    const narrowRules = mediaBlock("(max-width: 320px)");

    expect(tabletRules).toContain(".active-month-dashboard .dashboard-context-actions");
    expect(tabletRules).toContain("width: 100%;");
    expect(tabletRules).toContain("justify-content: space-between;");
    expect(tabletRules).toContain(".active-month-dashboard .financial-summary");
    expect(tabletRules).toContain("padding: var(--space-3);");
    expect(cssBlockAfter(".active-month-dashboard .financial-primary-value", "@media (max-width: 768px)")).toContain("overflow-wrap: anywhere;");

    expect(phoneRules).toContain(".active-month-dashboard .financial-secondary-metrics");
    expect(phoneRules).toContain("grid-template-columns: 1fr;");
    expect(phoneRules).toContain(".active-month-dashboard .dashboard-context-actions");
    expect(phoneRules).toContain("align-items: flex-start;");

    expect(narrowRules).toContain(".active-month-dashboard .dashboard-actions");
    expect(narrowRules).toContain("display: grid;");
    expect(narrowRules).toContain(".active-month-dashboard .button");
    expect(narrowRules).toContain("width: 100%;");

    expect(styles).toContain("@media (max-width: 768px)");
    expect(styles).toContain("@media (max-width: 390px)");
    expect(styles).toContain("@media (max-width: 320px)");
  });

  it("keeps the expense registration card and monthly ledger paired on the first workspace row", () => {
    const workspaceCorrection = "Prototype D correction: workspace cards share the first row";

    expect(cssBlockAfter(".dashboard-expense-slip", workspaceCorrection)).toContain("grid-row: 1;");
    expect(styles).toContain(".monthly-ledger {\n  grid-column: 2;\n  grid-row: 1;\n}");
    expect(styles).toContain(".secondary-action-strip {\n  grid-column: 1 / -1;\n  grid-row: 2;\n}");
  });

  it("gives disclosed secondary movement panels the full desktop workspace width", () => {
    const compactRules = mediaBlock("(max-width: 767px)");

    expect(topLevelCssBlock(".secondary-form-panel")).toContain("grid-column: 1 / -1;");
    expect(topLevelCssBlock(".secondary-form-panel")).toContain("min-width: 0;");
    expect(topLevelCssBlock(".secondary-form-panel > .registration-slip")).toContain("width: 100%;");
    expect(compactRules).toContain(".secondary-form-panel { grid-column: 1; }");
  });

  it("keeps degraded-support warnings before activity in the grid at desktop and mobile widths", () => {
    const desktopRules = topLevelCssBlock(".active-month-dashboard.dashboard-operational");
    const tabletRules = mediaBlock("(max-width: 768px)");

    expect(desktopRules).not.toContain('"activity activity"');
    expect(tabletRules).not.toContain('"activity"');
    expect(cssBlock(".active-month-dashboard .dashboard-activity")).toContain("grid-column: auto;");
  });

  it("keeps template category disclosures and cards stable in the dark visual system", () => {
    const compactRules = mediaBlock("(max-width: 760px)");

    expect(topLevelCssBlock(".template-structure-page")).toContain("max-width: none;");
    expect(topLevelCssBlock(".template-category-card")).toContain("background: var(--ww-surface);");
    expect(topLevelCssBlock(".template-category-card")).toContain("border-color: var(--ww-line);");
    expect(topLevelCssBlock(".template-category-card")).not.toContain("transform:");
    expect(topLevelCssBlock(".template-category-card")).not.toContain("radial-gradient");
    expect(styles).not.toContain(".template-category-card:hover");
    expect(topLevelCssBlock(".template-structure-header")).toContain("radial-gradient(circle at var(--hero-x) var(--hero-y)");
    expect(topLevelCssBlock(".template-structure-header")).toContain("perspective(1100px) rotateX(var(--tilt-x)) rotateY(var(--tilt-y));");
    expect(styles).toContain(".template-structure-header:hover { border-color:");
    expect(styles).toContain(".template-structure-header { transition-duration: 0ms; transform: none !important; }");
    expect(topLevelCssBlock(".template-category-disclosure > summary")).toContain("min-height: 56px;");
    expect(topLevelCssBlock(".template-category-disclosure > summary")).toContain("cursor: pointer;");
    expect(topLevelCssBlock(".template-category-disclosure[open] > summary::after")).toContain('content: "−";');
    expect(topLevelCssBlock(".template-category-content")).toContain("border-top: 1px solid var(--ww-line);");
    expect(compactRules).toContain(".template-category-disclosure > summary");
  });

  it("keeps month structure rows container-safe and Template options distinct from fields", () => {
    expect(topLevelCssBlock(".month-subcategory-fields, .month-subcategory-columns")).toContain("grid-template-columns: repeat(3, minmax(0, 1fr));");
    expect(topLevelCssBlock(".month-template-option label")).toContain("display: flex;");
    expect(topLevelCssBlock(".month-template-option input")).toContain("width: auto;");
    expect(styles).toContain(".month-subcategory-fields { grid-template-columns: 1fr; }");
    expect(styles).toContain(".month-subcategory-columns { display: none; }");
  });

  it("keeps pocket money flows, balances, and maintenance visually distinct at compact widths", () => {
    // A single open pocket form spans the full width; two open forms sit side by side.
    expect(topLevelCssBlock(".pockets-action-grid")).toContain("grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 1fr));");
    expect(topLevelCssBlock(".pockets-page")).toContain("max-width: none;");
    expect(topLevelCssBlock(".pocket-card")).toContain("display: block;");
    expect(topLevelCssBlock(".pocket-card-title-actions")).toContain("justify-content: flex-end;");
    expect(topLevelCssBlock(".pocket-card-name")).toContain("font-size: 1.5rem;");
    expect(topLevelCssBlock(".pocket-card-name")).toContain("font-weight: 800;");
    expect(topLevelCssBlock(".pocket-movement-in")).toContain("border-left-color: var(--color-success);");
    expect(topLevelCssBlock(".pocket-movement-out")).toContain("border-left-color: var(--color-warning);");
    expect(styles).toContain(".pockets-create-form, .pockets-action-grid, .pockets-action-form { grid-template-columns: 1fr; }");
    expect(styles).toContain(".pockets-action-form .button { justify-self: stretch; width: 100%; }");
  });

  it("keeps the active-month hero breathable at desktop without forcing compact viewport height", () => {
    const heroRules = cssBlockAfter(
      ".financial-summary.hero.active-month-hero",
      "Prototype D correction: keep the card visibly three-dimensional, breathable, and safe for live COP values.",
    );
    const compactRules = mediaBlock("(max-width: 980px)");

    expect(heroRules).toContain("align-items: center;");
    expect(heroRules).toContain("column-gap: clamp(2rem, 5vw, 5rem);");
    expect(heroRules).toContain("min-height: 390px;");
    expect(heroRules).toContain("padding: clamp(2rem, 5vw, 3.75rem);");
    expect(cssBlock(".financial-primary")).toContain("padding-inline-start: clamp(0rem, 1vw, 0.75rem);");
    expect(compactRules).toContain("min-height: 0;");
  });

  it("keeps active-month motion compositor-safe, interruptible, and removable for reduced motion", () => {
    const reducedMotionRules = mediaBlock("(prefers-reduced-motion: reduce)");

    expect(styles).toContain(".active-month-dashboard {");
    expect(styles).toContain("--active-month-motion-duration: 180ms;");
    expect(styles).toContain("--active-month-motion-easing: cubic-bezier(0.23, 1, 0.32, 1);");
    expect(styles).toContain(".active-month-dashboard > .dashboard-context,");
    expect(styles).toContain("section[aria-label=\"Resumen financiero\"]");
    expect(styles).toContain("transition-property: opacity, transform;");
    expect(styles).toContain("transform: translateY(0.375rem);");
    expect(styles).toContain(".active-month-dashboard .button:active");
    expect(styles).toContain("transform: scale(0.98);");
    // Prototype D permits only these named availability-hero animations; all other motion stays transition-based.
    const keyframeNames = [...styles.matchAll(/@keyframes\s+([a-z0-9-]+)/g)].map((match) => match[1]);
    expect(keyframeNames).toEqual([
      "financial-hero-ambient",
      "financial-pulse-flow",
      "financial-float-orb-a",
      "financial-float-orb-b",
      "financial-ring-drift",
    ]);

    expect(reducedMotionRules).toContain(".active-month-dashboard > .dashboard-context,");
    expect(reducedMotionRules).toContain("transition-duration: 0ms;");
    expect(reducedMotionRules).toContain(".active-month-dashboard .button:active");
    expect(reducedMotionRules).toContain("transform: none;");
  });
});
