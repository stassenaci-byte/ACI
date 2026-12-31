/**
 * Deterministic signal and vibration analysis primitives for ACI.
 * Pure TypeScript; no paid service, external runtime, or native dependency.
 */
export interface ComplexValue { real: number; imaginary: number }
export interface SpectralPeak { bin: number; frequency_hz: number; magnitude: number }
export interface SignalAnalysis {
  sample_rate_hz: number;
  sample_count: number;
  duration_seconds: number;
  rms: number;
  peak_amplitude: number;
  zero_crossing_rate: number;
  dominant_frequency_hz: number | null;
  spectral_peaks: SpectralPeak[];
  limitations: string[];
}

function nextPowerOfTwo(value: number): number {
  let size = 1;
  while (size < value) size *= 2;
  return size;
}

/** Iterative radix-2 Cooley–Tukey FFT. Input length is padded to a power of two. */
export function fftReal(samples: readonly number[]): ComplexValue[] {
  if (!Array.isArray(samples) || samples.length === 0) throw new Error("At least one sample is required.");
  if (samples.some((sample) => !Number.isFinite(sample))) throw new Error("Samples must be finite numbers.");
  const size = nextPowerOfTwo(samples.length);
  const real = new Array<number>(size).fill(0);
  const imaginary = new Array<number>(size).fill(0);
  for (let i = 0; i < samples.length; i += 1) real[i] = samples[i]!;

  // Bit-reversal permutation.
  let j = 0;
  for (let i = 1; i < size; i += 1) {
    let bit = size >> 1;
    while (j & bit) { j ^= bit; bit >>= 1; }
    j ^= bit;
    if (i < j) {
      [real[i], real[j]] = [real[j]!, real[i]!];
      [imaginary[i], imaginary[j]] = [imaginary[j]!, imaginary[i]!];
    }
  }

  for (let length = 2; length <= size; length *= 2) {
    const angle = (-2 * Math.PI) / length;
    const wLenReal = Math.cos(angle);
    const wLenImag = Math.sin(angle);
    for (let start = 0; start < size; start += length) {
      let wReal = 1;
      let wImag = 0;
      for (let offset = 0; offset < length / 2; offset += 1) {
        const even = start + offset;
        const odd = even + length / 2;
        const oddReal = real[odd]! * wReal - imaginary[odd]! * wImag;
        const oddImag = real[odd]! * wImag + imaginary[odd]! * wReal;
        const evenReal = real[even]!;
        const evenImag = imaginary[even]!;
        real[even] = evenReal + oddReal;
        imaginary[even] = evenImag + oddImag;
        real[odd] = evenReal - oddReal;
        imaginary[odd] = evenImag - oddImag;
        const nextWReal = wReal * wLenReal - wImag * wLenImag;
        wImag = wReal * wLenImag + wImag * wLenReal;
        wReal = nextWReal;
      }
    }
  }
  return real.map((value, index) => ({ real: value, imaginary: imaginary[index]! }));
}

export function analyzeSignal(samples: readonly number[], sampleRateHz: number, peakCount = 5): SignalAnalysis {
  if (!Array.isArray(samples) || samples.length < 2 || samples.length > 1_048_576) {
    throw new Error("Signal must contain 2 to 1,048,576 samples.");
  }
  if (!Number.isFinite(sampleRateHz) || sampleRateHz <= 0 || sampleRateHz > 768_000) {
    throw new Error("Sample rate must be greater than 0 and at most 768,000 Hz.");
  }
  if (!Number.isInteger(peakCount) || peakCount < 1 || peakCount > 32) {
    throw new Error("peakCount must be an integer from 1 to 32.");
  }
  if (samples.some((sample) => !Number.isFinite(sample))) throw new Error("Samples must be finite numbers.");

  const mean = samples.reduce((sum, value) => sum + value, 0) / samples.length;
  const centered = samples.map((value) => value - mean);
  const squareMean = centered.reduce((sum, value) => sum + value * value, 0) / centered.length;
  const rms = Math.sqrt(squareMean);
  const peakAmplitude = centered.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0);
  let crossings = 0;
  for (let i = 1; i < centered.length; i += 1) {
    if ((centered[i - 1]! < 0 && centered[i]! >= 0) || (centered[i - 1]! >= 0 && centered[i]! < 0)) crossings += 1;
  }

  // Hann window reduces leakage; normalize magnitudes by the window sum.
  const windowed = centered.map((value, index) =>
    value * (0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (centered.length - 1))),
  );
  const transformed = fftReal(windowed);
  const size = transformed.length;
  const windowSum = windowed.reduce((sum, value, index) =>
    sum + (0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (windowed.length - 1))), 0);
  const peaks: SpectralPeak[] = [];
  for (let bin = 1; bin < size / 2; bin += 1) {
    const value = transformed[bin]!;
    const magnitude = (2 * Math.hypot(value.real, value.imaginary)) / Math.max(1, windowSum);
    peaks.push({ bin, frequency_hz: (bin * sampleRateHz) / size, magnitude });
  }
  peaks.sort((a, b) => b.magnitude - a.magnitude);
  const selected = peaks.slice(0, peakCount);
  return {
    sample_rate_hz: sampleRateHz,
    sample_count: samples.length,
    duration_seconds: samples.length / sampleRateHz,
    rms,
    peak_amplitude: peakAmplitude,
    zero_crossing_rate: crossings / (samples.length - 1),
    dominant_frequency_hz: selected[0]?.frequency_hz ?? null,
    spectral_peaks: selected,
    limitations: [
      "FFT bins are limited by the sample duration and zero-padding does not add information.",
      "The reported dominant frequency is a windowed spectral estimate, not proof of physical resonance.",
      "Input units, sensor calibration, anti-alias filtering and measurement noise are caller responsibilities.",
    ],
  };
}
