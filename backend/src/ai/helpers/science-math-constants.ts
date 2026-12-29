export const SPEED_OF_SOUND_AIR_MS = 343.0;
export const SPEED_OF_LIGHT_MS = 299_792_458.0;
export const MAX_EXPRESSION_LENGTH = 256;
export const MAX_TOKENS = 128;
export const MAX_DFT_SAMPLES = 512;

export const CONSTANTS: Readonly<Record<string, number>> = {
  pi: Math.PI,
  e: Math.E,
  c: SPEED_OF_LIGHT_MS,
  g: 9.80665,
  phi: (1 + Math.sqrt(5)) / 2,
};

export const FUNCTIONS: Readonly<Record<string, (x: number) => number>> = {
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
