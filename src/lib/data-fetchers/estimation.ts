/**
 * From a stored dataset to the estimation results Chapter 4 reports: picks the
 * complete rows, takes the logarithms Chapter 3 asks for, runs econometrics.ts
 * and prints the tables the chapter copies. Pure.
 */

import { roundTo, rowKeys, splitKey, type Dataset } from "./dataset-csv";
import { estimateOls, estimatePanel, unitRoot, type EstimationResults, type Regression } from "./econometrics";
import type { ModelSpec } from "./model-spec";

/** Techniques whose regression is ordinary least squares on the series as they stand. */
const OLS = /\bols\b|ordinary least square|multiple (?:linear )?regression|linear regression/i;
const NOT_OLS = /ardl|autoregressive distributed|vecm|error correction|\bvar\b|vector auto|gmm|garch|fmols|dols|fully modified|dynamic ols|co-?integrat|threshold|\bgls\b/i;

export function estimateDataset(d: Dataset, spec: Pick<ModelSpec, "variables" | "technique">): { results: EstimationResults | null; why: string | null } {
  const dep = d.columns.find((c) => c.role === "dependent");
  const xs = d.columns.filter((c) => c.role === "independent" && c.source);
  const lost = d.columns.filter((c) => c.role === "independent" && !c.source).map((c) => c.symbol);
  if (!dep?.source) return { results: null, why: "The dependent variable has no data, so nothing could be estimated." };
  if (!xs.length) return { results: null, why: "No explanatory variable has data, so nothing could be estimated." };
  const left = lost.length ? [`${lost.join(", ")} ${lost.length === 1 ? "has" : "have"} no data, so the model was estimated without ${lost.length === 1 ? "it" : "them"}.`] : [];

  if (d.panel) {
    const rows = rowKeys(d).flatMap((k) => {
      const y = dep.values[k];
      const x = xs.map((c) => c.values[k]);
      const { index, year } = splitKey(k);
      return y === undefined || x.some((v) => v === undefined) ? [] : [{ entity: index, year, y, x: x as number[] }];
    });
    const r = estimatePanel(dep.symbol, xs.map((c) => c.symbol), rows);
    if ("error" in r) return { results: null, why: r.error };
    const all = rowKeys(d).length;
    return { results: { ...r, notes: [...left, ...(rows.length < all ? [`${rows.length} of the ${all} rows are complete and were used.`] : []), ...r.notes] }, why: null };
  }

  const logged = new Set(spec.variables.filter((v) => v.logged).map((v) => v.symbol));
  const notes = [...left];
  const cols = [dep, ...xs].map((c) => {
    const keys = rowKeys(d).filter((y) => c.values[y] !== undefined);
    const log = logged.has(c.symbol) && keys.every((y) => c.values[y] > 0);
    if (logged.has(c.symbol) && !log) notes.push(`${c.symbol} has values of zero or below, so its logarithm was not taken.`);
    return { name: log ? `ln${c.symbol}` : c.symbol, values: Object.fromEntries(keys.map((y) => [y, log ? Math.log(c.values[y]) : c.values[y]])) as Record<number, number> };
  });
  const unitRoots = cols.flatMap((c) => {
    const ys = Object.keys(c.values).map(Number).sort((a, b) => a - b);
    // A gap in the middle breaks the lags: only an unbroken run is tested.
    if (ys.length < 12 || ys[ys.length - 1] - ys[0] !== ys.length - 1) return [];
    const u = unitRoot(c.name, ys.map((y) => c.values[y]));
    return u ? [u] : [];
  });
  const out: EstimationResults = { shape: "series", dependent: cols[0].name, regressions: [], selected: null, tests: [], vif: [], unitRoots, notes };
  if (OLS.test(spec.technique) && !NOT_OLS.test(spec.technique)) {
    const ys = rowKeys(d).filter((y) => cols.every((c) => c.values[y] !== undefined));
    const r = estimateOls(cols.slice(1).map((c) => c.name), ys.map((y) => cols.slice(1).map((c) => c.values[y])), ys.map((y) => cols[0].values[y]));
    if (r) {
      out.regressions = [r.regression];
      out.selected = r.regression.method;
      out.tests = r.tests;
      out.vif = r.vif;
    } else notes.push("Too few complete years for the regression.");
  }
  return out.unitRoots.length || out.regressions.length ? { results: out, why: null } : { results: null, why: "Too few unbroken years of data to estimate anything." };
}

// ─── The tables, as the chapter copies them ─────────────────────────────────

const f4 = (v: number) => (!Number.isFinite(v) ? "n/a" : Math.abs(v) > 0 && Math.abs(v) < 0.0001 ? v.toExponential(2) : roundTo(v, 4).toFixed(4));
const table = (head: string[], rows: string[][]) => [head.join(" | "), head.map(() => "---").join(" | "), ...rows.map((r) => r.join(" | "))].join("\n");

export function regressionText(r: Regression): string {
  const robust = r.coefficients.some((c) => c.robustError !== undefined);
  return [
    table(
      ["Variable", "Coefficient", "Std. Error", "t-Statistic", "Prob.", ...(robust ? ["Clustered Std. Error", "Clustered Prob."] : [])],
      r.coefficients.map((c) => [c.name, f4(c.coefficient), f4(c.stdError), f4(c.t), f4(c.p), ...(robust ? [f4(c.robustError ?? NaN), f4(c.robustP ?? NaN)] : [])])
    ),
    `R-squared ${f4(r.rSquared)}${r.adjustedRSquared !== null ? `; Adjusted R-squared ${f4(r.adjustedRSquared)}` : ""}; F-statistic ${f4(r.f)} (${r.fDf.join(", ")}), Prob. ${f4(r.fP)}; Observations ${r.observations}.${r.dropped.length ? ` Left out (no variation within units): ${r.dropped.join(", ")}.` : ""}`,
  ].join("\n");
}

/** Every computed table with its name, in the order a chapter presents them. */
export function estimationTables(e: EstimationResults): { title: string; text: string }[] {
  const out: { title: string; text: string }[] = [];
  if (e.unitRoots.length)
    out.push({
      title: "Augmented Dickey-Fuller unit root test (constant, lag by SIC)",
      text: table(
        ["Variable", "Level t", "5% critical", "First difference t", "5% critical", "Order"],
        e.unitRoots.map((u) => [u.symbol, f4(u.levelT), f4(u.critical5Level), f4(u.differenceT), f4(u.critical5Difference), u.order])
      ),
    });
  if (e.vif.length) out.push({ title: "Variance inflation factors", text: table(["Variable", "VIF"], e.vif.map((v) => [v.name, f4(v.vif)])) });
  for (const r of e.regressions) out.push({ title: `${r.method}; dependent variable ${e.dependent}${e.regressions.length > 1 && r.method === e.selected ? " (the selected model)" : ""}`, text: regressionText(r) });
  if (e.tests.length) out.push({ title: e.shape === "panel" ? "Model selection and diagnostic tests" : "Diagnostic tests", text: table(["Test", "Statistic", "df", "Prob.", "Reading at 5%"], e.tests.map((t) => [t.name, f4(t.statistic), t.df || "-", f4(t.p), t.reading])) });
  return out;
}

export function estimationText(e: EstimationResults): string {
  return [...estimationTables(e).map((t) => `${t.title}:\n${t.text}`), ...(e.notes.length ? [`Notes: ${e.notes.join(" ")}`] : [])].join("\n\n");
}
