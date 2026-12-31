export const LINEAR_UNIT_FACTORS: Readonly<Record<string, { group: string; toBase: number }>> = {
  m: { group: "length", toBase: 1 },
  km: { group: "length", toBase: 1000 },
  cm: { group: "length", toBase: 0.01 },
  mm: { group: "length", toBase: 0.001 },
  in: { group: "length", toBase: 0.0254 },
  ft: { group: "length", toBase: 0.3048 },
  mi: { group: "length", toBase: 1609.344 },
  kg: { group: "mass", toBase: 1 },
  g: { group: "mass", toBase: 0.001 },
  mg: { group: "mass", toBase: 1e-6 },
  lb: { group: "mass", toBase: 0.45359237 },
  hz: { group: "frequency", toBase: 1 },
  khz: { group: "frequency", toBase: 1e3 },
  mhz: { group: "frequency", toBase: 1e6 },
  ghz: { group: "frequency", toBase: 1e9 },
  rpm: { group: "frequency", toBase: 1 / 60 },
  s: { group: "time", toBase: 1 },
  ms: { group: "time", toBase: 0.001 },
  min: { group: "time", toBase: 60 },
  h: { group: "time", toBase: 3600 },
  j: { group: "energy", toBase: 1 },
  kj: { group: "energy", toBase: 1000 },
  wh: { group: "energy", toBase: 3600 },
  kwh: { group: "energy", toBase: 3.6e6 },
  cal: { group: "energy", toBase: 4.184 },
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
