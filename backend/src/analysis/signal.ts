export interface SignalAnalysisInput {
  sampleRateHz: number;
  samples: readonly number[];
}

export interface SpectrumPoint {
  frequencyHz: number;
  amplitude: number;
}

export interface SignalAnalysisResult {
  sampleRateHz: number;
  sampleCount: number;
  fftSize: number;
  frequencyResolutionHz: number;
  rmsAmplitude: number;
  peakAmplitude: number;
  crestFactor: number | null;
  dominantFrequencyHz: number | null;
  spectralCentroidHz: number | null;
  peaks: SpectrumPoint[];
  spectrum: SpectrumPoint[];
  window: "hann";
}

export class SignalAnalysisError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly httpStatus = 400
  ) {
    super(message);
    this.name = "SignalAnalysisError";
  }
}

function nextPowerOfTwo(value: number): number {
  let size = 1;
  while (size < value) size *= 2;
  return size;
}

function fft(real: Float64Array, imag: Float64Array): void {
  const n = real.length;
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    while ((j & bit) !== 0) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const realValue = real[i]!;
      real[i] = real[j]!;
      real[j] = realValue;
      const imagValue = imag[i]!;
      imag[i] = imag[j]!;
      imag[j] = imagValue;
    }
  }

  for (let length = 2; length <= n; length <<= 1) {
    const angle = (-2 * Math.PI) / length;
    const stepReal = Math.cos(angle);
    const stepImag = Math.sin(angle);
    for (let offset = 0; offset < n; offset += length) {
      let twiddleReal = 1;
      let twiddleImag = 0;
      const half = length >> 1;
      for (let k = 0; k < half; k++) {
        const even = offset + k;
        const odd = even + half;
        const oddReal = real[odd]! * twiddleReal - imag[odd]! * twiddleImag;
        const oddImag = real[odd]! * twiddleImag + imag[odd]! * twiddleReal;
        const evenReal = real[even]!;
        const evenImag = imag[even]!;
        real[even] = evenReal + oddReal;
        imag[even] = evenImag + oddImag;
        real[odd] = evenReal - oddReal;
        imag[odd] = evenImag - oddImag;
        const nextTwiddleReal = twiddleReal * stepReal - twiddleImag * stepImag;
        twiddleImag = twiddleReal * stepImag + twiddleImag * stepReal;
        twiddleReal = nextTwiddleReal;
      }
    }
  }
}

function rounded(value: number, digits = 6): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** Analyze a bounded real-valued sample buffer using a Hann-windowed radix-2 FFT. */
export function analyzeSignal(input: SignalAnalysisInput): SignalAnalysisResult {
  const { sampleRateHz, samples } = input;
  if (!Number.isFinite(sampleRateHz) || sampleRateHz <= 0 || sampleRateHz > 1_000_000) {
    throw new SignalAnalysisError("INVALID_SAMPLE_RATE", "sampleRateHz must be greater than 0 and at most 1,000,000.");
  }
  if (!Array.isArray(samples) || samples.length < 8 || samples.length > 65_536) {
    throw new SignalAnalysisError("INVALID_SAMPLE_COUNT", "samples must contain between 8 and 65,536 numeric values.");
  }
  for (let i = 0; i < samples.length; i++) {
    if (!Number.isFinite(samples[i])) {
      throw new SignalAnalysisError("INVALID_SAMPLE", `samples[${i}] must be a finite number.`);
    }
  }

  const fftSize = nextPowerOfTwo(samples.length);
  const real = new Float64Array(fftSize);
  const imag = new Float64Array(fftSize);
  let windowSum = 0;
  let squareSum = 0;
  let peakAmplitude = 0;

  for (let i = 0; i < samples.length; i++) {
    const value = samples[i]!;
    const window = samples.length === 1
      ? 1
      : 0.5 * (1 - Math.cos((2 * Math.PI * i) / (samples.length - 1)));
    real[i] = value * window;
    windowSum += window;
    squareSum += value * value;
    peakAmplitude = Math.max(peakAmplitude, Math.abs(value));
  }

  fft(real, imag);
  const binCount = fftSize / 2 + 1;
  const allBins: SpectrumPoint[] = [];
  let dominant: SpectrumPoint | null = null;
  let weightedMagnitude = 0;
  let magnitudeTotal = 0;

  for (let k = 0; k < binCount; k++) {
    const magnitude = Math.hypot(real[k]!, imag[k]!);
    const scale = k === 0 || k === fftSize / 2 ? 1 : 2;
    const amplitude = windowSum > 0 ? (magnitude * scale) / windowSum : 0;
    const point = {
      frequencyHz: rounded((k * sampleRateHz) / fftSize, 6),
      amplitude: rounded(amplitude, 8),
    };
    allBins.push(point);
    if (k > 0 && (!dominant || amplitude > dominant.amplitude)) {
      dominant = { frequencyHz: point.frequencyHz, amplitude };
    }
    weightedMagnitude += point.frequencyHz * amplitude;
    magnitudeTotal += amplitude;
  }

  const localPeaks: SpectrumPoint[] = [];
  for (let k = 1; k < allBins.length - 1; k++) {
    const current = allBins[k]!;
    if (current.amplitude >= allBins[k - 1]!.amplitude &&
        current.amplitude >= allBins[k + 1]!.amplitude &&
        current.amplitude > 0) {
      localPeaks.push(current);
    }
  }
  localPeaks.sort((a, b) => b.amplitude - a.amplitude);
  const peaks = localPeaks.slice(0, 5);

  const maxSpectrumPoints = 2048;
  const stride = Math.max(1, Math.ceil(allBins.length / maxSpectrumPoints));
  const spectrum: SpectrumPoint[] = [];
  for (let start = 0; start < allBins.length; start += stride) {
    const group = allBins.slice(start, Math.min(allBins.length, start + stride));
    let strongest = group[0]!;
    for (const point of group) {
      if (point.amplitude > strongest.amplitude) strongest = point;
    }
    spectrum.push(strongest);
  }

  const rmsAmplitude = Math.sqrt(squareSum / samples.length);
  const dominantFrequencyHz =
    dominant && dominant.amplitude > 1e-12 ? dominant.frequencyHz : null;

  return {
    sampleRateHz,
    sampleCount: samples.length,
    fftSize,
    frequencyResolutionHz: rounded(sampleRateHz / fftSize, 8),
    rmsAmplitude: rounded(rmsAmplitude, 8),
    peakAmplitude: rounded(peakAmplitude, 8),
    crestFactor: rmsAmplitude > 0 ? rounded(peakAmplitude / rmsAmplitude, 6) : null,
    dominantFrequencyHz,
    spectralCentroidHz: magnitudeTotal > 1e-12
      ? rounded(weightedMagnitude / magnitudeTotal, 6)
      : null,
    peaks,
    spectrum,
    window: "hann",
  };
}
