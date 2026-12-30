/**
 * Mathematics, Science, Frequency & Vibration Specialist Engine for ACI.
 *
 * Pure, deterministic, zero-cost TypeScript computation engine:
 * - Safe recursive-descent arithmetic/scientific expression parser (NO eval / new Function).
 * - Frequency, wavelength, harmonic overtone series, beat frequency, and decibel ratios.
 * - Single-degree-of-freedom (SDOF) mechanical resonance & damping analysis.
 * - Discrete Fourier Transform (DFT) spectral analysis on supplied waveform samples.
 * - Descriptive statistics, ordinary least-squares linear regression, and Simpson integration.
 * - Exact SI/scientific unit conversions.
 *
 * Never invents scientific discoveries or presents hypotheses as established facts.
 */
import type { CognitiveEngine } from "./cognitive-core.js";

const SPEED_OF_SOUND_AIR_MS = 343.0; // dry air at 20 C
const SPEED_OF_LIGHT_MS = 299_792_458.0;
const MAX_EXPRESSION_LENGTH = 256;
const MAX_TOKENS = 128;
const MAX_DFT_SAMPLES = 512;

const CONSTANTS: Readonly<Record<string, number>> = {
  pi: Math.PI,
  e: Math.E,
  c: SPEED_OF_LIGHT_MS,
  g: 9.80665,
  phi: (1 + Math.sqrt(5)) / 2,
};

const FUNCTIONS: Readonly<Record<string, (x: number) => number>> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sqrt: Math.sqrt,
  cbrt: Math.cbrt,
  abs: Math.abs,
  ln: Math.log,
  log10: Math.log10,
  log2: Math.log2,
  exp: Math.exp,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
};

type Token =
  | { type: "number"; value: number }
  | { type: "ident"; value: string }
  | { type: "op"; value: string }
  | { type: "lparen" }
  | { type: "rparen" };

function tokenize(expr: string): Token[] {
  if (expr.length === 0 || expr.length > MAX_EXPRESSION_LENGTH) {
    throw new Error(`Expression length must be between 1 and ${MAX_EXPRESSION_LENGTH} characters.`);
  }
  const tokens: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < expr.length && /[0-9.eE]/.test(expr[j]!)) {
        if ((expr[j] === "e" || expr[j] === "E") && (expr[j + 1] === "+" || expr[j + 1] === "-")) {
          j += 2;
        } else {
          j += 1;
        }
      }
      const raw = expr.slice(i, j);
      const val = Number(raw);
      if (!Number.isFinite(val)) {
        throw new Error(`Invalid number literal: "${raw}".`);
      }
      tokens.push({ type: "number", value: val });
      i = j;
    } else if (/[a-zA-Z_]/.test(ch)) {
      let j = i;
      while (j < expr.length && /[a-zA-Z0-9_]/.test(expr[j]!)) j += 1;
      tokens.push({ type: "ident", value: expr.slice(i, j).toLowerCase() });
      i = j;
    } else if (ch === "(") {
      tokens.push({ type: "lparen" });
      i += 1;
    } else if (ch === ")") {
      tokens.push({ type: "rparen" });
      i += 1;
    } else if ("+-*/^%".includes(ch)) {
      tokens.push({ type: "op", value: ch });
      i += 1;
    } else {
      throw new Error(`Unsupported character "${ch}" in expression.`);
    }
    if (tokens.length > MAX_TOKENS) {
      throw new Error("Expression exceeds maximum token limit.");
    }
  }
  return tokens;
}

/**
 * Safe recursive-descent math expression evaluator (supports x variable binding).
 * Never uses eval() or dynamic code generation.
 */
export function evaluateMathExpression(
  expression: string,
  variables: Readonly<Record<string, number>> = {}
): number {
  const tokens = tokenize(expression.trim());
  let pos = 0;

  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token => tokens[pos++]!;

  const parseExpression = (): number => {
    let left = parseTerm();
    while (peek()?.type === "op" && (peek() as { value: string }).value.match(/^[+-]$/)) {
      const op = (consume() as { value: string }).value;
      const right = parseTerm();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parsePower();
    while (peek()?.type === "op" && (peek() as { value: string }).value.match(/^[*/%]$/)) {
      const op = (consume() as { value: string }).value;
      const right = parsePower();
      if (op === "*") left *= right;
      else if (op === "/") {
        if (right === 0) throw new Error("Division by zero.");
        left /= right;
      } else {
        if (right === 0) throw new Error("Modulo by zero.");
        left %= right;
      }
    }
    return left;
  };

  const parsePower = (): number => {
    const base = parseUnary();
    if (peek()?.type === "op" && (peek() as { value: string }).value === "^") {
      consume();
      const exp = parsePower(); // right-associative
      return Math.pow(base, exp);
    }
    return base;
  };

  const parseUnary = (): number => {
    if (peek()?.type === "op" && (peek() as { value: string }).value === "-") {
      consume();
      return -parseUnary();
    }
    if (peek()?.type === "op" && (peek() as { value: string }).value === "+") {
      consume();
      return parseUnary();
    }
    return parsePrimary();
  };

  const parsePrimary = (): number => {
    const tok = peek();
    if (!tok) throw new Error("Unexpected end of expression.");
    if (tok.type === "number") {
      consume();
      return tok.value;
    }
    if (tok.type === "lparen") {
      consume();
      const val = parseExpression();
      if (peek()?.type !== "rparen") throw new Error("Missing closing parenthesis.");
      consume();
      return val;
    }
    if (tok.type === "ident") {
      consume();
      const name = tok.value;
      if (peek()?.type === "lparen") {
        const fn = FUNCTIONS[name];
        if (!fn) throw new Error(`Unsupported function "${name}".`);
        consume();
        const arg = parseExpression();
        if (peek()?.type !== "rparen") throw new Error(`Missing closing parenthesis for ${name}().`);
        consume();
        const out = fn(arg);
        if (!Number.isFinite(out)) throw new Error(`Function ${name}() produced a non-finite result.`);
        return out;
      }
      if (Object.prototype.hasOwnProperty.call(variables, name)) {
        const v = variables[name]!;
        if (!Number.isFinite(v)) throw new Error(`Variable "${name}" is non-finite.`);
        return v;
      }
      if (Object.prototype.hasOwnProperty.call(CONSTANTS, name)) {
        return CONSTANTS[name]!;
      }
      throw new Error(`Unknown identifier "${name}".`);
    }
    throw new Error("Invalid syntax in expression.");
  };

  const result = parseExpression();
  if (pos !== tokens.length) {
    throw new Error("Unexpected trailing tokens in expression.");
  }
  if (!Number.isFinite(result)) {
    throw new Error("Expression evaluated to a non-finite value.");
  }
  return result;
}

export function integrateSimpson(
  expression: string,
  a: number,
  b: number,
  intervals = 100
): { value: number; intervals: number; a: number; b: number; method: "simpson_rule" } {
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    throw new Error("Integration bounds must be finite numbers.");
  }
  const n = Math.min(400, Math.max(2, intervals % 2 === 0 ? intervals : intervals + 1));
  const h = (b - a) / n;
  let sum = evaluateMathExpression(expression, { x: a }) + evaluateMathExpression(expression, { x: b });
  for (let i = 1; i < n; i += 1) {
    const x = a + i * h;
    sum += (i % 2 === 0 ? 2 : 4) * evaluateMathExpression(expression, { x });
  }
  return {
    value: (h / 3) * sum,
    intervals: n,
    a,
    b,
    method: "simpson_rule",
  };
}

export interface FrequencyAnalysisResult {
  frequency_hz: number;
  period_s: number;
  angular_frequency_rad_s: number;
  wavelength_air_m: number;
  wavelength_vacuum_m: number;
  wavelength_custom_m: number | null;
  harmonics_hz: number[];
  beat_frequency_hz: number | null;
  db_amplitude_ratio: number | null;
  db_power_ratio: number | null;
  medium_speed_ms: number | null;
}

export function analyzeFrequency(params: {
  frequencyHz: number;
  harmonicsCount?: number;
  mediumSpeedMs?: number;
  secondFrequencyHz?: number;
  referenceAmplitude?: number;
  measuredAmplitude?: number;
}): FrequencyAnalysisResult {
  const f = params.frequencyHz;
  if (!Number.isFinite(f) || f <= 0) {
    throw new Error("frequencyHz must be a positive finite number.");
  }
  const nHarmonics = Math.min(16, Math.max(1, Math.round(params.harmonicsCount ?? 6)));
  const harmonics: number[] = [];
  for (let k = 1; k <= nHarmonics; k += 1) {
    harmonics.push(Number((f * k).toFixed(6)));
  }
  const beat =
    typeof params.secondFrequencyHz === "number" && Number.isFinite(params.secondFrequencyHz)
      ? Number(Math.abs(f - params.secondFrequencyHz).toFixed(6))
      : null;

  const hasRatio =
    typeof params.referenceAmplitude === "number" &&
    typeof params.measuredAmplitude === "number" &&
    params.referenceAmplitude > 0 &&
    params.measuredAmplitude > 0;

  const dbAmp = hasRatio
    ? Number((20 * Math.log10(params.measuredAmplitude! / params.referenceAmplitude!)).toFixed(4))
    : null;
  const dbPow = hasRatio
    ? Number((10 * Math.log10(params.measuredAmplitude! / params.referenceAmplitude!)).toFixed(4))
    : null;

  return {
    frequency_hz: f,
    period_s: Number((1 / f).toExponential(8)),
    angular_frequency_rad_s: Number((2 * Math.PI * f).toFixed(6)),
    wavelength_air_m: Number((SPEED_OF_SOUND_AIR_MS / f).toFixed(6)),
    wavelength_vacuum_m: Number((SPEED_OF_LIGHT_MS / f).toExponential(8)),
    wavelength_custom_m:
      typeof params.mediumSpeedMs === "number" && params.mediumSpeedMs > 0
        ? Number((params.mediumSpeedMs / f).toFixed(6))
        : null,
    harmonics_hz: harmonics,
    beat_frequency_hz: beat,
    db_amplitude_ratio: dbAmp,
    db_power_ratio: dbPow,
    medium_speed_ms:
      typeof params.mediumSpeedMs === "number" && params.mediumSpeedMs > 0
        ? params.mediumSpeedMs
        : null,
  };
}

export interface SdOfResonanceResult {
  mass_kg: number;
  stiffness_n_m: number;
  damping_n_s_m: number;
  undamped_natural_freq_hz: number;
  undamped_omega_rad_s: number;
  critical_damping_n_s_m: number;
  damping_ratio_zeta: number;
  damped_natural_freq_hz: number | null;
  q_factor: number | null;
  regime: "undamped" | "underdamped" | "critically_damped" | "overdamped";
}

export function analyzeMechanicalResonance(params: {
  massKg: number;
  stiffnessNM: number;
  dampingNSM?: number;
}): SdOfResonanceResult {
  const m = params.massKg;
  const k = params.stiffnessNM;
  const c = params.dampingNSM ?? 0;
  if (!Number.isFinite(m) || m <= 0 || !Number.isFinite(k) || k <= 0 || !Number.isFinite(c) || c < 0) {
    throw new Error("massKg and stiffnessNM must be positive; dampingNSM must be >= 0.");
  }
  const omegaN = Math.sqrt(k / m);
  const fN = omegaN / (2 * Math.PI);
  const cCrit = 2 * Math.sqrt(k * m);
  const zeta = c / cCrit;

  let regime: SdOfResonanceResult["regime"];
  if (zeta === 0) regime = "undamped";
  else if (Math.abs(zeta - 1) < 1e-6) regime = "critically_damped";
  else if (zeta < 1) regime = "underdamped";
  else regime = "overdamped";

  const fD =
    zeta < 1 ? Number((fN * Math.sqrt(1 - zeta * zeta)).toFixed(6)) : null;
  const qFactor = zeta > 0 ? Number((1 / (2 * zeta)).toFixed(6)) : null;

  return {
    mass_kg: m,
    stiffness_n_m: k,
    damping_n_s_m: c,
    undamped_natural_freq_hz: Number(fN.toFixed(6)),
    undamped_omega_rad_s: Number(omegaN.toFixed(6)),
    critical_damping_n_s_m: Number(cCrit.toFixed(6)),
    damping_ratio_zeta: Number(zeta.toFixed(6)),
    damped_natural_freq_hz: fD,
    q_factor: qFactor,
    regime,
  };
}

export interface SpectralAnalysisResult {
  sample_count: number;
  sample_rate_hz: number;
  dc_offset: number;
  rms: number;
  peak_amplitude: number;
  crest_factor: number | null;
  dominant_frequency_hz: number;
  spectral_centroid_hz: number;
  estimated_thd_pct: number | null;
  top_peaks: Array<{ frequency_hz: number; magnitude: number; normalized: number }>;
  note: string;
}

/**
 * Computes real discrete Fourier transform (DFT) spectrum metrics on supplied samples.
 */
export function analyzeWaveformSpectrum(
  samples: readonly number[],
  sampleRateHz: number
): SpectralAnalysisResult {
  if (!Array.isArray(samples) || samples.length < 4) {
    throw new Error("At least 4 numeric waveform samples are required.");
  }
  if (samples.length > MAX_DFT_SAMPLES) {
    throw new Error(`Maximum ${MAX_DFT_SAMPLES} samples supported per synchronous DFT analysis.`);
  }
  if (!Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
    throw new Error("sampleRateHz must be a positive finite number.");
  }
  const N = samples.length;
  for (const s of samples) {
    if (!Number.isFinite(s)) throw new Error("All waveform samples must be finite numbers.");
  }

  const mean = samples.reduce((a, b) => a + b, 0) / N;
  const centered = samples.map((s) => s - mean);
  const rms = Math.sqrt(samples.reduce((a, b) => a + b * b, 0) / N);
  const peak = Math.max(...samples.map((s) => Math.abs(s)));
  const crestFactor = rms > 0 ? Number((peak / rms).toFixed(4)) : null;

  const halfN = Math.floor(N / 2);
  const bins: Array<{ bin: number; frequency_hz: number; magnitude: number }> = [];
  for (let k = 1; k <= halfN; k += 1) {
    let re = 0;
    let im = 0;
    for (let n = 0; n < N; n += 1) {
      const angle = (2 * Math.PI * k * n) / N;
      re += centered[n]! * Math.cos(angle);
      im -= centered[n]! * Math.sin(angle);
    }
    const mag = (2 / N) * Math.sqrt(re * re + im * im);
    bins.push({
      bin: k,
      frequency_hz: Number(((k * sampleRateHz) / N).toFixed(4)),
      magnitude: mag,
    });
  }

  const sorted = [...bins].sort((a, b) => b.magnitude - a.magnitude);
  const dominant = sorted[0] ?? { bin: 1, frequency_hz: 0, magnitude: 0 };
  const totalMag = bins.reduce((acc, b) => acc + b.magnitude, 0);
  const centroid =
    totalMag > 0
      ? bins.reduce((acc, b) => acc + b.frequency_hz * b.magnitude, 0) / totalMag
      : 0;

  let thdPct: number | null = null;
  if (dominant.magnitude > 1e-9 && dominant.bin > 0) {
    let harmonicPower = 0;
    for (let h = 2; h <= 5; h += 1) {
      const targetBin = dominant.bin * h;
      const found = bins.find((b) => b.bin === targetBin);
      if (found) harmonicPower += found.magnitude * found.magnitude;
    }
    thdPct = Number(((Math.sqrt(harmonicPower) / dominant.magnitude) * 100).toFixed(4));
  }

  return {
    sample_count: N,
    sample_rate_hz: sampleRateHz,
    dc_offset: Number(mean.toFixed(6)),
    rms: Number(rms.toFixed(6)),
    peak_amplitude: Number(peak.toFixed(6)),
    crest_factor: crestFactor,
    dominant_frequency_hz: dominant.frequency_hz,
    spectral_centroid_hz: Number(centroid.toFixed(4)),
    estimated_thd_pct: thdPct,
    top_peaks: sorted.slice(0, 5).map((p) => ({
      frequency_hz: p.frequency_hz,
      magnitude: Number(p.magnitude.toFixed(6)),
      normalized: dominant.magnitude > 0 ? Number((p.magnitude / dominant.magnitude).toFixed(4)) : 0,
    })),
    note: "Exact discrete Fourier transform (rectangular window) computed over supplied samples.",
  };
}

export interface StatisticsAndRegressionResult {
  count: number;
  mean: number;
  median: number;
  variance_sample: number | null;
  std_dev_sample: number | null;
  min: number;
  max: number;
  linear_regression: {
    slope: number;
    intercept: number;
    r_squared: number;
  } | null;
}

export function computeStatisticsAndRegression(
  values: readonly number[],
  pairedX?: readonly number[]
): StatisticsAndRegressionResult {
  if (!Array.isArray(values) || values.length === 0) {
    throw new Error("At least one numeric value is required.");
  }
  const clean = values.map((v) => {
    if (!Number.isFinite(v)) throw new Error("All statistical inputs must be finite numbers.");
    return v;
  });
  const sorted = [...clean].sort((a, b) => a - b);
  const n = clean.length;
  const mean = clean.reduce((a, b) => a + b, 0) / n;
  const mid = Math.floor(n / 2);
  const median = n % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
  const variance =
    n > 1 ? clean.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / (n - 1) : null;
  const stdDev = variance !== null ? Math.sqrt(variance) : null;

  let regression: StatisticsAndRegressionResult["linear_regression"] = null;
  if (pairedX && pairedX.length === n && n >= 2) {
    const meanX = pairedX.reduce((a, b) => a + b, 0) / n;
    let num = 0;
    let den = 0;
    let ssTot = 0;
    for (let i = 0; i < n; i += 1) {
      const dx = pairedX[i]! - meanX;
      const dy = clean[i]! - mean;
      num += dx * dy;
      den += dx * dx;
      ssTot += dy * dy;
    }
    if (den > 0) {
      const slope = num / den;
      const intercept = mean - slope * meanX;
      let ssRes = 0;
      for (let i = 0; i < n; i += 1) {
        const err = clean[i]! - (slope * pairedX[i]! + intercept);
        ssRes += err * err;
      }
      const rSquared = ssTot > 0 ? Math.max(0, 1 - ssRes / ssTot) : 1;
      regression = {
        slope: Number(slope.toFixed(6)),
        intercept: Number(intercept.toFixed(6)),
        r_squared: Number(rSquared.toFixed(6)),
      };
    }
  }

  return {
    count: n,
    mean: Number(mean.toFixed(6)),
    median: Number(median.toFixed(6)),
    variance_sample: variance !== null ? Number(variance.toFixed(6)) : null,
    std_dev_sample: stdDev !== null ? Number(stdDev.toFixed(6)) : null,
    min: sorted[0]!,
    max: sorted[n - 1]!,
    linear_regression: regression,
  };
}

const LINEAR_UNIT_FACTORS: Readonly<Record<string, { group: string; toBase: number }>> = {
  // Length (meters)
  m: { group: "length", toBase: 1 },
  km: { group: "length", toBase: 1000 },
  cm: { group: "length", toBase: 0.01 },
  mm: { group: "length", toBase: 0.001 },
  in: { group: "length", toBase: 0.0254 },
  ft: { group: "length", toBase: 0.3048 },
  mi: { group: "length", toBase: 1609.344 },
  // Mass (kilograms)
  kg: { group: "mass", toBase: 1 },
  g: { group: "mass", toBase: 0.001 },
  mg: { group: "mass", toBase: 1e-6 },
  lb: { group: "mass", toBase: 0.45359237 },
  // Frequency (Hz)
  hz: { group: "frequency", toBase: 1 },
  khz: { group: "frequency", toBase: 1e3 },
  mhz: { group: "frequency", toBase: 1e6 },
  ghz: { group: "frequency", toBase: 1e9 },
  rpm: { group: "frequency", toBase: 1 / 60 },
  // Time (seconds)
  s: { group: "time", toBase: 1 },
  ms: { group: "time", toBase: 0.001 },
  min: { group: "time", toBase: 60 },
  h: { group: "time", toBase: 3600 },
  // Energy (joules)
  j: { group: "energy", toBase: 1 },
  kj: { group: "energy", toBase: 1000 },
  wh: { group: "energy", toBase: 3600 },
  kwh: { group: "energy", toBase: 3.6e6 },
  cal: { group: "energy", toBase: 4.184 },
  // Pressure (pascals)
  pa: { group: "pressure", toBase: 1 },
  kpa: { group: "pressure", toBase: 1000 },
  bar: { group: "pressure", toBase: 1e5 },
  atm: { group: "pressure", toBase: 101325 },
  psi: { group: "pressure", toBase: 6894.757293 },
};

export function convertScientificUnit(
  value: number,
  fromUnitRaw: string,
  toUnitRaw: string
): { value: number; from: string; to: string; converted: number } {
  if (!Number.isFinite(value)) throw new Error("Unit conversion value must be finite.");
  const from = fromUnitRaw.trim().toLowerCase();
  const to = toUnitRaw.trim().toLowerCase();

  if (["c", "f", "k"].includes(from) && ["c", "f", "k"].includes(to)) {
    const kelvin =
      from === "k" ? value : from === "c" ? value + 273.15 : (value - 32) * (5 / 9) + 273.15;
    const out =
      to === "k" ? kelvin : to === "c" ? kelvin - 273.15 : (kelvin - 273.15) * (9 / 5) + 32;
    return { value, from, to, converted: Number(out.toFixed(6)) };
  }

  const f = LINEAR_UNIT_FACTORS[from];
  const t = LINEAR_UNIT_FACTORS[to];
  if (!f || !t) {
    throw new Error(`Unsupported unit conversion: "${from}" to "${to}".`);
  }
  if (f.group !== t.group) {
    throw new Error(`Incompatible unit dimensions: "${from}" (${f.group}) vs "${to}" (${t.group}).`);
  }
  const base = value * f.toBase;
  return {
    value,
    from,
    to,
    converted: Number((base / t.toBase).toPrecision(10)),
  };
}

export function solveLinearSystem(matrixA: number[][], vectorB: number[]): {
  solution: number[];
  dimension: number;
  max_residual: number;
  method: "gaussian_elimination_partial_pivot";
} {
  const n = matrixA.length;
  if (n < 1 || n > 32) {
    throw new Error("Matrix dimension must be between 1 and 32.");
  }
  if (vectorB.length !== n) {
    throw new Error("Vector b length must match matrix A row count.");
  }
  const aug = matrixA.map((row, i) => {
    if (!Array.isArray(row) || row.length !== n) {
      throw new Error(`Row ${i} must have exactly ${n} numeric entries.`);
    }
    return [...row.map(Number), Number(vectorB[i])];
  });
  for (const r of aug) {
    if (r.some((v) => !Number.isFinite(v))) {
      throw new Error("Matrix A and vector b must contain only finite numbers.");
    }
  }

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(aug[row]![col]!) > Math.abs(aug[pivotRow]![col]!)) {
        pivotRow = row;
      }
    }
    if (Math.abs(aug[pivotRow]![col]!) < 1e-12) {
      throw new Error("Matrix is singular or nearly singular; no unique solution exists.");
    }
    if (pivotRow !== col) {
      const tmp = aug[col]!;
      aug[col] = aug[pivotRow]!;
      aug[pivotRow] = tmp;
    }
    const pivot = aug[col]![col]!;
    for (let row = col + 1; row < n; row++) {
      const factor = aug[row]![col]! / pivot;
      for (let j = col; j <= n; j++) {
        aug[row]![j] = aug[row]![j]! - factor * aug[col]![j]!;
      }
    }
  }

  const x = new Array<number>(n).fill(0);
  for (let row = n - 1; row >= 0; row--) {
    let sum = aug[row]![n]!;
    for (let col = row + 1; col < n; col++) {
      sum -= aug[row]![col]! * x[col]!;
    }
    x[row] = sum / aug[row]![row]!;
  }

  let maxResidual = 0;
  for (let i = 0; i < n; i++) {
    let ax = 0;
    for (let j = 0; j < n; j++) ax += Number(matrixA[i]![j]) * x[j]!;
    maxResidual = Math.max(maxResidual, Math.abs(ax - Number(vectorB[i])));
  }

  return {
    solution: x.map((v) => Math.round(v * 1e9) / 1e9),
    dimension: n,
    max_residual: Math.round(maxResidual * 1e12) / 1e12,
    method: "gaussian_elimination_partial_pivot",
  };
}

export function findRootBisection(
  expression: string,
  a: number,
  b: number,
  tolerance = 1e-9,
  maxIterations = 100
): {
  root: number;
  residual: number;
  iterations: number;
  interval: [number, number];
  converged: boolean;
} {
  if (!Number.isFinite(a) || !Number.isFinite(b) || a >= b) {
    throw new Error("Bracket must satisfy finite a < b.");
  }
  const tol = Math.max(1e-12, Math.min(1e-2, tolerance));
  const maxIter = Math.max(5, Math.min(200, Math.round(maxIterations)));
  let lo = a;
  let hi = b;
  let flo = evaluateMathExpression(expression, { x: lo });
  const fhi = evaluateMathExpression(expression, { x: hi });
  if (Math.abs(flo) <= tol) {
    return { root: lo, residual: flo, iterations: 0, interval: [lo, hi], converged: true };
  }
  if (Math.abs(fhi) <= tol) {
    return { root: hi, residual: fhi, iterations: 0, interval: [lo, hi], converged: true };
  }
  if (flo * fhi > 0) {
    throw new Error("Function values at bracket endpoints must have opposite signs (f(a) * f(b) < 0).");
  }

  let mid = lo;
  let fmid = flo;
  let iter = 0;
  for (iter = 1; iter <= maxIter; iter++) {
    mid = (lo + hi) / 2;
    fmid = evaluateMathExpression(expression, { x: mid });
    if (Math.abs(fmid) <= tol || (hi - lo) / 2 <= tol) {
      return {
        root: Math.round(mid * 1e9) / 1e9,
        residual: Math.round(fmid * 1e12) / 1e12,
        iterations: iter,
        interval: [lo, hi],
        converged: true,
      };
    }
    if (flo * fmid < 0) {
      hi = mid;
    } else {
      lo = mid;
      flo = fmid;
    }
  }
  return {
    root: Math.round(mid * 1e9) / 1e9,
    residual: Math.round(fmid * 1e12) / 1e12,
    iterations: iter - 1,
    interval: [lo, hi],
    converged: false,
  };
}

export function minimizeGoldenSection(
  expression: string,
  a: number,
  b: number,
  tolerance = 1e-7,
  maxIterations = 120
): {
  x_min: number;
  f_min: number;
  iterations: number;
  interval_width: number;
  method: "golden_section_search";
} {
  if (!Number.isFinite(a) || !Number.isFinite(b) || a >= b) {
    throw new Error("Search interval must satisfy finite a < b.");
  }
  const tol = Math.max(1e-10, Math.min(1e-2, tolerance));
  const maxIter = Math.max(5, Math.min(250, Math.round(maxIterations)));
  const invPhi = (Math.sqrt(5) - 1) / 2;
  let lo = a;
  let hi = b;
  let c = hi - invPhi * (hi - lo);
  let d = lo + invPhi * (hi - lo);
  let fc = evaluateMathExpression(expression, { x: c });
  let fd = evaluateMathExpression(expression, { x: d });
  let iter = 0;

  while (Math.abs(hi - lo) > tol && iter < maxIter) {
    iter += 1;
    if (fc < fd) {
      hi = d;
      d = c;
      fd = fc;
      c = hi - invPhi * (hi - lo);
      fc = evaluateMathExpression(expression, { x: c });
    } else {
      lo = c;
      c = d;
      fc = fd;
      d = lo + invPhi * (hi - lo);
      fd = evaluateMathExpression(expression, { x: d });
    }
  }
  const xMin = (lo + hi) / 2;
  const fMin = evaluateMathExpression(expression, { x: xMin });
  return {
    x_min: Math.round(xMin * 1e8) / 1e8,
    f_min: Math.round(fMin * 1e8) / 1e8,
    iterations: iter,
    interval_width: Math.round((hi - lo) * 1e10) / 1e10,
    method: "golden_section_search",
  };
}

export type ScienceOperation =
  | "evaluate"
  | "integrate"
  | "frequency"
  | "resonance"
  | "spectrum"
  | "statistics"
  | "convert"
  | "solve_linear"
  | "find_root"
  | "minimize";

export function runScienceMathOperation(
  operation: ScienceOperation,
  payload: Record<string, unknown>
): Record<string, unknown> {
  switch (operation) {
    case "evaluate": {
      const expr = String(payload.expression ?? "");
      const vars =
        payload.variables && typeof payload.variables === "object"
          ? (payload.variables as Record<string, number>)
          : {};
      return {
        operation,
        expression: expr,
        result: evaluateMathExpression(expr, vars),
        safe_parser: true,
      };
    }
    case "integrate": {
      return {
        operation,
        ...integrateSimpson(
          String(payload.expression ?? ""),
          Number(payload.a),
          Number(payload.b),
          typeof payload.intervals === "number" ? payload.intervals : 100
        ),
      };
    }
    case "frequency": {
      return {
        operation,
        ...analyzeFrequency({
          frequencyHz: Number(payload.frequency_hz ?? payload.frequencyHz),
          harmonicsCount:
            typeof payload.harmonics_count === "number" ? payload.harmonics_count : undefined,
          mediumSpeedMs:
            typeof payload.medium_speed_ms === "number" ? payload.medium_speed_ms : undefined,
          secondFrequencyHz:
            typeof payload.second_frequency_hz === "number"
              ? payload.second_frequency_hz
              : undefined,
          referenceAmplitude:
            typeof payload.reference_amplitude === "number"
              ? payload.reference_amplitude
              : undefined,
          measuredAmplitude:
            typeof payload.measured_amplitude === "number"
              ? payload.measured_amplitude
              : undefined,
        }),
      };
    }
    case "resonance": {
      return {
        operation,
        ...analyzeMechanicalResonance({
          massKg: Number(payload.mass_kg ?? payload.massKg),
          stiffnessNM: Number(payload.stiffness_n_m ?? payload.stiffnessNM),
          dampingNSM:
            typeof payload.damping_n_s_m === "number" ? payload.damping_n_s_m : 0,
        }),
      };
    }
    case "spectrum": {
      const samples = Array.isArray(payload.samples) ? payload.samples.map(Number) : [];
      return {
        operation,
        ...analyzeWaveformSpectrum(samples, Number(payload.sample_rate_hz ?? payload.sampleRateHz)),
      };
    }
    case "statistics": {
      const values = Array.isArray(payload.values) ? payload.values.map(Number) : [];
      const x = Array.isArray(payload.x) ? payload.x.map(Number) : undefined;
      return {
        operation,
        ...computeStatisticsAndRegression(values, x),
      };
    }
    case "convert": {
      return {
        operation,
        ...convertScientificUnit(
          Number(payload.value),
          String(payload.from ?? ""),
          String(payload.to ?? "")
        ),
      };
    }
    case "solve_linear": {
      const matrix = Array.isArray(payload.matrix_a ?? payload.matrixA)
        ? ((payload.matrix_a ?? payload.matrixA) as number[][])
        : [];
      const vector = Array.isArray(payload.vector_b ?? payload.vectorB)
        ? ((payload.vector_b ?? payload.vectorB) as number[])
        : [];
      return {
        operation,
        ...solveLinearSystem(matrix, vector),
      };
    }
    case "find_root": {
      return {
        operation,
        ...findRootBisection(
          String(payload.expression ?? ""),
          Number(payload.a),
          Number(payload.b),
          typeof payload.tolerance === "number" ? payload.tolerance : undefined,
          typeof payload.max_iterations === "number" ? payload.max_iterations : undefined
        ),
      };
    }
    case "minimize": {
      return {
        operation,
        ...minimizeGoldenSection(
          String(payload.expression ?? ""),
          Number(payload.a),
          Number(payload.b),
          typeof payload.tolerance === "number" ? payload.tolerance : undefined,
          typeof payload.max_iterations === "number" ? payload.max_iterations : undefined
        ),
      };
    }
    default:
      throw new Error(`Unsupported science/math operation: "${String(operation)}".`);
  }
}

export function createScienceMathCognitiveEngine(): CognitiveEngine<Record<string, unknown>> {
  return {
    descriptor: {
      id: "science.math_vibration",
      version: "1.2.0",
      capabilities: [
        "math_evaluation",
        "numerical_integration",
        "frequency_harmonics",
        "mechanical_resonance",
        "dft_spectral_analysis",
        "statistics_regression",
        "unit_conversion",
        "linear_system_solver",
        "root_finding",
        "numerical_optimization",
      ],
      status: "ready",
    },
    async execute(input) {
      const op = String(input.operation ?? "evaluate") as ScienceOperation;
      return runScienceMathOperation(op, input);
    },
  };
}
