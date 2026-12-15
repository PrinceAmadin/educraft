/**
 * The estimation results a secondary-data Chapter 4 reports, computed from the
 * dataset in code, so no figure is ever written by the model and the specialist
 * has numbers to check instead of tables to fill in. Pure.
 *
 *   Panel (company by year): pooled OLS, fixed effects (within), random effects
 *   (Swamy-Arora, unbalanced panels allowed), the F test for fixed effects, the
 *   Breusch-Pagan LM test and the Hausman test, with firm-clustered standard
 *   errors beside the conventional ones for the model the tests select.
 *
 *   Time series: the augmented Dickey-Fuller test at level and first difference
 *   (constant, lag by SIC as EViews does by default), and, when Chapter 3 names
 *   OLS, the regression with Durbin-Watson, Breusch-Godfrey and Breusch-Pagan.
 *
 * Anything else a chapter names (ARDL, VECM, GMM, Granger) is not computed here
 * and stays with the specialist.
 */

import { describeColumn } from "./dataset-csv";

// ─── Distributions ───────────────────────────────────────────────────────────

function logGamma(x: number): number {
  const g = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x;
  const tmp = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
  let ser = 1.000000000190015;
  for (const c of g) ser += c / ++y;
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

/** Regularised incomplete beta I_x(a, b), by continued fraction. */
export function incompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x > (a + 1) / (a + b + 2)) return 1 - incompleteBeta(1 - x, b, a);
  const front = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x)) / a;
  const tiny = 1e-300;
  let c = 1;
  let d = 1 - ((a + b) * x) / (a + 1);
  d = 1 / (Math.abs(d) < tiny ? tiny : d);
  let f = d;
  for (let m = 1; m <= 500; m++) {
    for (const num of [(m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m)), (-(a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1))]) {
      d = 1 + num * d;
      d = 1 / (Math.abs(d) < tiny ? tiny : d);
      c = 1 + num / c;
      if (Math.abs(c) < tiny) c = tiny;
      f *= c * d;
    }
    if (Math.abs(c * d - 1) < 1e-14) break;
  }
  return front * f;
}

/** Upper tail of the chi-square distribution. */
export function chi2P(x: number, df: number): number {
  if (!(x > 0)) return 1;
  const a = df / 2;
  const h = x / 2;
  const front = Math.exp(-h + a * Math.log(h) - logGamma(a));
  if (h < a + 1) {
    let sum = 1 / a;
    let term = sum;
    for (let n = 1; n < 1000 && Math.abs(term) > Math.abs(sum) * 1e-15; n++) {
      term *= h / (a + n);
      sum += term;
    }
    return Math.max(0, 1 - front * sum);
  }
  let b = h + 1 - a;
  let c = 1e300;
  let d = 1 / b;
  let f = d;
  for (let i = 1; i < 1000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = 1 / (an * d + b);
    c = b + an / c;
    f *= d * c;
    if (Math.abs(d * c - 1) < 1e-14) break;
  }
  return front * f;
}

/** Two-sided p-value of a t statistic. */
export const tP = (t: number, df: number) => incompleteBeta(df / (df + t * t), df / 2, 0.5);
/** Upper tail of the F distribution. */
export const fP = (f: number, d1: number, d2: number) => (f > 0 ? incompleteBeta(d2 / (d2 + d1 * f), d2 / 2, d1 / 2) : 1);

// ─── Matrices ────────────────────────────────────────────────────────────────

type Matrix = number[][];

/** Inverse by Gauss-Jordan on the scaled matrix; null when it is singular (a variable is a combination of others). */
export function inverse(m: Matrix): Matrix | null {
  const n = m.length;
  const scale = m.map((row, i) => Math.sqrt(Math.abs(row[i])) || 1);
  const a = m.map((row, i) => [...row.map((v, j) => v / (scale[i] * scale[j])), ...row.map((_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    if (Math.abs(a[p][c]) < 1e-10) return null;
    [a[c], a[p]] = [a[p], a[c]];
    const v = a[c][c];
    for (let j = 0; j < 2 * n; j++) a[c][j] /= v;
    for (let r = 0; r < n; r++) {
      if (r === c || a[r][c] === 0) continue;
      const k = a[r][c];
      for (let j = 0; j < 2 * n; j++) a[r][j] -= k * a[c][j];
    }
  }
  return a.map((row, i) => row.slice(n).map((v, j) => v / (scale[i] * scale[j])));
}

interface Fit {
  beta: number[];
  /** (X'X)^-1 */
  xxi: Matrix;
  residuals: number[];
  ssr: number;
  n: number;
  k: number;
}

export function leastSquares(X: Matrix, y: number[]): Fit | null {
  const k = X[0]?.length ?? 0;
  if (!k || X.length <= k) return null;
  const xx = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => X.reduce((s, r) => s + r[i] * r[j], 0)));
  const xxi = inverse(xx);
  if (!xxi) return null;
  const xy = Array.from({ length: k }, (_, i) => X.reduce((s, r, t) => s + r[i] * y[t], 0));
  const beta = xxi.map((row) => row.reduce((s, v, j) => s + v * xy[j], 0));
  const residuals = y.map((v, t) => v - X[t].reduce((s, x, j) => s + x * beta[j], 0));
  return { beta, xxi, residuals, ssr: residuals.reduce((s, e) => s + e * e, 0), n: X.length, k };
}

const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
const sumSq = (v: number[]) => {
  const m = mean(v);
  return v.reduce((s, x) => s + (x - m) ** 2, 0);
};

// ─── Results ─────────────────────────────────────────────────────────────────

export interface Coefficient {
  name: string;
  coefficient: number;
  stdError: number;
  t: number;
  p: number;
  /** Firm-clustered standard error and its p-value (panel models only). */
  robustError?: number;
  robustP?: number;
}

export interface Regression {
  method: "Ordinary least squares" | "Pooled ordinary least squares" | "Fixed effects (within)" | "Random effects (Swamy-Arora)";
  coefficients: Coefficient[];
  observations: number;
  rSquared: number;
  adjustedRSquared: number | null;
  f: number;
  fP: number;
  fDf: [number, number];
  /** Regressors left out because they do not vary within the companies (fixed effects). */
  dropped: string[];
}

export interface TestResult {
  name: string;
  statistic: number;
  df: string;
  p: number;
  reading: string;
}

export interface UnitRoot {
  symbol: string;
  levelT: number;
  levelLags: number;
  differenceT: number;
  differenceLags: number;
  critical5Level: number;
  critical5Difference: number;
  order: "I(0)" | "I(1)" | "above I(1)";
}

export interface EstimationResults {
  shape: "panel" | "series";
  dependent: string;
  regressions: Regression[];
  /** Panel: the model the F, LM and Hausman tests select. */
  selected: Regression["method"] | null;
  tests: TestResult[];
  vif: { name: string; vif: number }[];
  unitRoots: UnitRoot[];
  notes: string[];
}

const reads = (p: number, yes: string, no: string) => (p < 0.05 ? yes : no);

function coefs(fit: Fit, names: string[], df: number, robust?: Matrix, groups?: number): Coefficient[] {
  const s2 = fit.ssr / df;
  return names.map((name, i) => {
    const se = Math.sqrt(s2 * fit.xxi[i][i]);
    const t = fit.beta[i] / se;
    const rse = robust ? Math.sqrt(Math.max(0, robust[i][i])) : null;
    return { name, coefficient: fit.beta[i], stdError: se, t, p: tP(t, df), ...(rse && groups ? { robustError: rse, robustP: tP(fit.beta[i] / rse, groups - 1) } : {}) };
  });
}

/** The cluster-robust (Arellano) covariance, with the usual small-sample correction. */
function clustered(fit: Fit, X: Matrix, group: number[], absorbed: number): Matrix {
  const k = fit.k;
  const ids = [...new Set(group)];
  const meat: Matrix = Array.from({ length: k }, () => Array(k).fill(0));
  for (const g of ids) {
    const u = Array(k).fill(0) as number[];
    X.forEach((r, t) => {
      if (group[t] === g) r.forEach((x, j) => (u[j] += x * fit.residuals[t]));
    });
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) meat[i][j] += u[i] * u[j];
  }
  const G = ids.length;
  const c = (G / (G - 1)) * ((fit.n - 1) / (fit.n - k - absorbed));
  const mul = (a: Matrix, b: Matrix) => a.map((r) => b[0].map((_, j) => r.reduce((s, v, l) => s + v * b[l][j], 0)));
  return mul(mul(fit.xxi, meat), fit.xxi).map((r) => r.map((v) => v * c));
}

/** F test that every slope is zero, from the coefficients' own covariance (constant at index 0 when there is one). */
function slopesF(fit: Fit, df: number, first: number): number {
  const idx = fit.beta.map((_, i) => i).slice(first);
  const inv = inverse(idx.map((i) => idx.map((j) => fit.xxi[i][j])));
  if (!inv) return NaN;
  const b = idx.map((i) => fit.beta[i]);
  const q = b.reduce((s, bi, i) => s + bi * inv[i].reduce((z, v, j) => z + v * b[j], 0), 0);
  return q / idx.length / (fit.ssr / df);
}

export function vifs(names: string[], x: Matrix): { name: string; vif: number }[] {
  if (names.length < 2) return [];
  return names.map((name, i) => {
    const y = x.map((r) => r[i]);
    const fit = leastSquares(x.map((r) => [1, ...r.filter((_, j) => j !== i)]), y);
    const tss = sumSq(y);
    return { name, vif: fit && tss > 0 && fit.ssr > 0 ? tss / fit.ssr : Infinity };
  });
}

// ─── Panel ───────────────────────────────────────────────────────────────────

export interface PanelRow {
  entity: number;
  year: number;
  y: number;
  x: number[];
}

/** Below these a panel regression is not worth reporting. */
export const MIN_PANEL_ENTITIES = 3;
const MIN_SPARE = 5;

export function estimatePanel(dependent: string, names: string[], rows: PanelRow[]): EstimationResults | { error: string } {
  const notes: string[] = [];
  // A regressor that never changes in the sample is the constant again.
  const usable = names.map((_, j) => sumSq(rows.length ? rows.map((r) => r.x[j]) : [0]) > 1e-12);
  const constant = names.filter((_, j) => !usable[j]);
  if (constant.length) notes.push(`${constant.join(", ")} has the same value in every row of the sample, so it cannot be estimated and was left out.`);
  const keep = names.filter((_, j) => usable[j]);
  const data = rows.map((r) => ({ ...r, x: r.x.filter((_, j) => usable[j]) }));
  const k = keep.length;
  const ids = [...new Set(data.map((r) => r.entity))];
  const N = ids.length;
  const n = data.length;
  if (N < MIN_PANEL_ENTITIES) return { error: `Only ${N} ${N === 1 ? "unit has" : "units have"} complete rows; a panel regression needs at least ${MIN_PANEL_ENTITIES}.` };
  if (!k) return { error: "No explanatory variable varies in the sample." };
  if (n < N + k + MIN_SPARE) return { error: `Only ${n} complete rows for ${k} variables and ${N} units; too few to estimate the model.` };

  const y = data.map((r) => r.y);
  const group = data.map((r) => r.entity);
  const tss = sumSq(y);

  // Pooled OLS
  const Xp = data.map((r) => [1, ...r.x]);
  const pooled = leastSquares(Xp, y);
  if (!pooled) return { error: "Some explanatory variables are exact combinations of others, so the model cannot be estimated as Chapter 3 states it." };
  const dfP = n - k - 1;
  const regression = (method: Regression["method"], fit: Fit, labels: string[], df: number, total: number, first: number, robust: Matrix, dropped: string[]): Regression => {
    const f = slopesF(fit, df, first);
    const r2 = 1 - fit.ssr / total;
    return {
      method,
      coefficients: coefs(fit, labels, df, robust, N),
      observations: n,
      rSquared: r2,
      adjustedRSquared: method.startsWith("Fixed") ? null : 1 - ((1 - r2) * (n - 1)) / df,
      f,
      fP: fP(f, fit.k - first, df),
      fDf: [fit.k - first, df],
      dropped,
    };
  };
  const pooledR = regression("Pooled ordinary least squares", pooled, ["C", ...keep], dfP, tss, 1, clustered(pooled, Xp, group, 0), []);

  // Fixed effects: deviations from each company's own mean.
  const means = new Map(
    ids.map((id) => {
      const own = data.filter((r) => r.entity === id);
      return [id, { y: mean(own.map((r) => r.y)), x: keep.map((_, j) => mean(own.map((r) => r.x[j]))), T: own.length }];
    })
  );
  const within = keep.map((_, j) => data.reduce((s, r) => s + (r.x[j] - means.get(r.entity)!.x[j]) ** 2, 0) > 1e-9 * Math.max(1e-9, sumSq(data.map((r) => r.x[j]))));
  const feNames = keep.filter((_, j) => within[j]);
  const dropped = keep.filter((_, j) => !within[j]);
  if (dropped.length) notes.push(`${dropped.join(", ")} never changes within a unit over the period, so the fixed effects model cannot estimate it.`);
  const Xw = data.map((r) => r.x.map((v, j) => v - means.get(r.entity)!.x[j]).filter((_, j) => within[j]));
  const yw = data.map((r) => r.y - means.get(r.entity)!.y);
  const kf = feNames.length;
  const dfF = n - N - kf;
  const fe = kf && dfF > 0 ? leastSquares(Xw, yw) : null;
  const out: Regression[] = [pooledR];
  const tests: TestResult[] = [];
  if (!fe) {
    notes.push("The fixed effects model could not be estimated (no within-unit variation); the pooled model is reported.");
    return { shape: "panel", dependent, regressions: out, selected: pooledR.method, tests, vif: vifs(keep, data.map((r) => r.x)), unitRoots: [], notes };
  }
  const withinTss = yw.reduce((s, v) => s + v * v, 0);
  const feR = regression("Fixed effects (within)", fe, feNames, dfF, withinTss, 0, clustered(fe, Xw, group, 0), dropped);
  out.push(feR);

  // F test of the company effects, against the pooled model with the same regressors.
  const pooledSame = dropped.length ? leastSquares(data.map((r) => [1, ...r.x.filter((_, j) => within[j])]), y)! : pooled;
  const fEff = (pooledSame.ssr - fe.ssr) / (N - 1) / (fe.ssr / dfF);
  const fEffP = fP(fEff, N - 1, dfF);
  tests.push({ name: "F test for fixed effects", statistic: fEff, df: `${N - 1}, ${dfF}`, p: fEffP, reading: reads(fEffP, "The unit effects are significant: fixed effects are preferred to pooled OLS.", "The unit effects are not significant: pooled OLS is adequate against fixed effects.") });

  // Breusch-Pagan LM (Baltagi-Li, unbalanced).
  const sums = new Map<number, number>();
  data.forEach((r, t) => sums.set(r.entity, (sums.get(r.entity) ?? 0) + pooled.residuals[t]));
  const T2 = ids.reduce((s, id) => s + means.get(id)!.T ** 2, 0);
  const a1 = [...sums.values()].reduce((s, v) => s + v * v, 0) / pooled.ssr;
  const lm = ((n * n) / (2 * (T2 - n))) * (a1 - 1) ** 2;
  const lmP = chi2P(lm, 1);
  tests.push({ name: "Breusch-Pagan Lagrange multiplier test", statistic: lm, df: "1", p: lmP, reading: reads(lmP, "Random effects are preferred to pooled OLS.", "Pooled OLS is adequate against random effects.") });

  // Random effects: Swamy-Arora variance components, then GLS by quasi-demeaning.
  const s2e = fe.ssr / dfF;
  const between = N > k + 1 ? leastSquares(ids.map((id) => [1, ...means.get(id)!.x]), ids.map((id) => means.get(id)!.y)) : null;
  let re: Fit | null = null;
  if (between) {
    const harmonic = N / ids.reduce((s, id) => s + 1 / means.get(id)!.T, 0);
    const s2u = Math.max(0, between.ssr / (N - k - 1) - s2e / harmonic);
    const theta = (id: number) => 1 - Math.sqrt(s2e / (s2e + means.get(id)!.T * s2u));
    const Xr = data.map((r) => [1 - theta(r.entity), ...r.x.map((v, j) => v - theta(r.entity) * means.get(r.entity)!.x[j])]);
    const yr = data.map((r) => r.y - theta(r.entity) * means.get(r.entity)!.y);
    re = leastSquares(Xr, yr);
    if (re) {
      out.push(regression("Random effects (Swamy-Arora)", re, ["C", ...keep], dfP, sumSq(yr), 1, clustered(re, Xr, group, 0), []));
      if (s2u === 0) notes.push("The estimated variance of the unit effects is zero, so the random effects model equals pooled OLS.");
    }
  } else notes.push(`Random effects need more units (${N}) than coefficients (${k + 1}), so that model and the Hausman test are not reported.`);

  let hausmanP: number | null = null;
  if (re) {
    const pos = feNames.map((nme) => keep.indexOf(nme) + 1);
    const s2r = re.ssr / dfP;
    const d = feNames.map((_, i) => fe.beta[i] - re!.beta[pos[i]]);
    // Both variances on the same error variance (the fixed effects one), which keeps the difference positive definite.
    const V = feNames.map((_, i) => feNames.map((_, j) => s2e * fe.xxi[i][j] - s2e * re!.xxi[pos[i]][pos[j]]));
    const Vi = inverse(V);
    const h = Vi ? d.reduce((s, di, i) => s + di * Vi[i].reduce((z, v, j) => z + v * d[j], 0), 0) : NaN;
    if (Number.isFinite(h) && h >= 0 && s2r > 0) {
      hausmanP = chi2P(h, kf);
      tests.push({ name: "Hausman test", statistic: h, df: String(kf), p: hausmanP, reading: reads(hausmanP, "Fixed effects are preferred to random effects.", "Random effects are preferred to fixed effects.") });
    } else notes.push("The Hausman statistic could not be computed for this sample (its variance matrix is not positive definite).");
  }

  const selected: Regression["method"] =
    fEffP >= 0.05 && lmP >= 0.05 ? "Pooled ordinary least squares" : hausmanP !== null ? (hausmanP < 0.05 ? "Fixed effects (within)" : "Random effects (Swamy-Arora)") : fEffP < 0.05 ? "Fixed effects (within)" : re ? "Random effects (Swamy-Arora)" : "Pooled ordinary least squares";

  const chosen = selected.startsWith("Fixed") ? fe : selected.startsWith("Random") ? re! : pooled;
  // Studentised Breusch-Pagan (Koenker) on the selected model's residuals.
  const het = koenker(chosen.residuals, data.map((r) => r.x));
  if (het) tests.push(het);
  const jb = describeColumn("e", chosen.residuals);
  if (jb.jarqueBera !== null && jb.probability !== null) tests.push({ name: "Jarque-Bera normality of residuals", statistic: jb.jarqueBera, df: "2", p: jb.probability, reading: reads(jb.probability, "The residuals are not normally distributed.", "The residuals are normally distributed.") });

  return { shape: "panel", dependent, regressions: out, selected, tests, vif: vifs(keep, data.map((r) => r.x)), unitRoots: [], notes };
}

function koenker(residuals: number[], x: Matrix): TestResult | null {
  const e2 = residuals.map((e) => e * e);
  const aux = leastSquares(x.map((r) => [1, ...r]), e2);
  const tss = sumSq(e2);
  if (!aux || tss <= 0) return null;
  const stat = e2.length * (1 - aux.ssr / tss);
  const p = chi2P(stat, x[0].length);
  return { name: "Breusch-Pagan heteroskedasticity test", statistic: stat, df: String(x[0].length), p, reading: reads(p, "The error variance is not constant: use the robust standard errors.", "The error variance is constant.") };
}

// ─── Time series ─────────────────────────────────────────────────────────────

/** MacKinnon (2010) 5% critical value for the constant-only ADF test with `n` observations. */
export const adfCritical5 = (n: number) => -2.86154 - 2.8903 / n - 4.234 / n ** 2 - 40.04 / n ** 3;

/** ADF t statistic with a constant, the lag chosen by SIC from 0 up to EViews' default maximum (held to a third of the sample). */
export function adf(series: number[]): { t: number; lags: number; n: number } | null {
  const N = series.length;
  if (N < 10 || sumSq(series) < 1e-12) return null;
  const dy = series.slice(1).map((v, i) => v - series[i]);
  const max = Math.max(0, Math.min(Math.floor(12 * (N / 100) ** 0.25), Math.floor(N / 3) - 2));
  const run = (p: number, from: number) => {
    const X: Matrix = [];
    const y: number[] = [];
    for (let t = from; t < dy.length; t++) {
      X.push([1, series[t], ...Array.from({ length: p }, (_, l) => dy[t - 1 - l])]);
      y.push(dy[t]);
    }
    return leastSquares(X, y);
  };
  let best = 0;
  let low = Infinity;
  for (let p = 0; p <= max; p++) {
    const fit = run(p, max); // the same sample for every lag, so the criteria compare
    if (!fit || fit.ssr <= 0) continue;
    const sic = Math.log(fit.ssr / fit.n) + (fit.k * Math.log(fit.n)) / fit.n;
    if (sic < low) [low, best] = [sic, p];
  }
  const fit = run(best, best);
  if (!fit || fit.ssr <= 0) return null;
  return { t: fit.beta[1] / Math.sqrt((fit.ssr / (fit.n - fit.k)) * fit.xxi[1][1]), lags: best, n: fit.n };
}

export function unitRoot(symbol: string, series: number[]): UnitRoot | null {
  const level = adf(series);
  const diff = adf(series.slice(1).map((v, i) => v - series[i]));
  if (!level || !diff) return null;
  const c0 = adfCritical5(level.n);
  const c1 = adfCritical5(diff.n);
  return { symbol, levelT: level.t, levelLags: level.lags, differenceT: diff.t, differenceLags: diff.lags, critical5Level: c0, critical5Difference: c1, order: level.t < c0 ? "I(0)" : diff.t < c1 ? "I(1)" : "above I(1)" };
}

export function estimateOls(names: string[], x: Matrix, y: number[]): { regression: Regression; tests: TestResult[]; vif: { name: string; vif: number }[] } | null {
  const k = names.length;
  const n = y.length;
  if (n < k + 1 + MIN_SPARE) return null;
  const X = x.map((r) => [1, ...r]);
  const fit = leastSquares(X, y);
  const tss = sumSq(y);
  if (!fit || tss <= 0) return null;
  const df = n - k - 1;
  const r2 = 1 - fit.ssr / tss;
  const f = slopesF(fit, df, 1);
  const e = fit.residuals;
  const dw = e.slice(1).reduce((s, v, i) => s + (v - e[i]) ** 2, 0) / fit.ssr;
  const tests: TestResult[] = [{ name: "Durbin-Watson statistic", statistic: dw, df: "", p: NaN, reading: dw < 1.5 ? "Below 1.5: positive serial correlation is likely." : dw > 2.5 ? "Above 2.5: negative serial correlation is likely." : "Close to 2: no first-order serial correlation." }];
  const lags = 2;
  const aux = leastSquares(X.map((r, t) => [...r, ...Array.from({ length: lags }, (_, l) => e[t - 1 - l] ?? 0)]), e);
  if (aux) {
    const stat = n * (1 - aux.ssr / fit.ssr);
    const p = chi2P(stat, lags);
    tests.push({ name: "Breusch-Godfrey serial correlation LM test", statistic: stat, df: String(lags), p, reading: reads(p, "The residuals are serially correlated.", "No serial correlation in the residuals.") });
  }
  const het = koenker(e, x);
  if (het) tests.push(het);
  const jb = describeColumn("e", e);
  if (jb.jarqueBera !== null && jb.probability !== null) tests.push({ name: "Jarque-Bera normality of residuals", statistic: jb.jarqueBera, df: "2", p: jb.probability, reading: reads(jb.probability, "The residuals are not normally distributed.", "The residuals are normally distributed.") });
  return {
    regression: { method: "Ordinary least squares", coefficients: coefs(fit, ["C", ...names], df), observations: n, rSquared: r2, adjustedRSquared: 1 - ((1 - r2) * (n - 1)) / df, f, fP: fP(f, k, df), fDf: [k, df], dropped: [] },
    tests,
    vif: vifs(names, x),
  };
}
