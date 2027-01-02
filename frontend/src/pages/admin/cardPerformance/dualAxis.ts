/**
 * Dual-axis chart geometry: bars on the left axis, a line on the right axis, so two trends read on one time line.
 * A port of dual_axis() in the approved preview generator (sample_report2.py): same margins, same "nice" 4-step
 * left scale, same bar width and offsets. Pure, so the scale math is unit tested without rendering.
 */
export interface DualAxisInput {
  labels: string[];
  bars: number[];
  /** null = no value that day (for example no visits, so no lead rate); the line breaks there. */
  line: Array<number | null>;
  lineMax: number;
  width?: number;
  height?: number;
  unit?: string;
}

export interface Tick { y: number; text: string }
export interface BarGeom { x: number; y: number; width: number; height: number; value: number }
export interface LabelGeom { x: number; text: string }
export interface Point { x: number; y: number }

export interface DualAxisLayout {
  width: number;
  height: number;
  plot: { left: number; right: number; top: number; bottom: number };
  barMax: number;
  lineMax: number;
  leftTicks: Tick[];
  rightTicks: Tick[];
  gridY: number[];
  bars: BarGeom[];
  labels: LabelGeom[];
  labelY: number;
  /** Runs of consecutive points; a null value ends a run. */
  segments: Point[][];
  points: Point[];
}

export const MARGIN = { left: 34, right: 38, top: 10, bottom: 22 } as const;
const NICE_STEPS = [1, 2, 5, 10, 15, 20, 25, 50, 100, 250, 500];
const MAX_LABELS = 15;

/** The left axis tops out at 4 equal "nice" steps that cover the tallest bar (preview: raw = max / 4). */
export function niceBarScale(maxValue: number): { step: number; max: number } {
  const raw = Math.max(0, maxValue) / 4;
  for (let factor = 1; ; factor *= 10) {
    const step = NICE_STEPS.find((m) => m * factor >= raw);
    if (step !== undefined) return { step: step * factor, max: step * factor * 4 };
  }
}

/** The right axis keeps the preferred top (40% in the preview) unless a value is higher, then max x 1.25 rounded up. */
export function lineMaxFor(values: Array<number | null>, preferred = 40): number {
  const known = values.filter((v): v is number => v !== null && Number.isFinite(v));
  const top = known.length ? Math.max(...known) : 0;
  return top <= preferred ? preferred : Math.ceil(top * 1.25);
}

const r1 = (n: number) => Math.round(n * 10) / 10;

export function dualAxisLayout(input: DualAxisInput): DualAxisLayout {
  const width = input.width ?? 700;
  const height = input.height ?? 170;
  const unit = input.unit ?? '%';
  const { left, right, top, bottom } = MARGIN;
  const pw = width - left - right;
  const ph = height - top - bottom;
  const n = Math.max(input.labels.length, 1);
  const bw = pw / n;
  const { max: barMax } = niceBarScale(input.bars.length ? Math.max(...input.bars) : 0);
  const lineMax = input.lineMax > 0 ? input.lineMax : 1;
  const every = Math.ceil(input.labels.length / MAX_LABELS) || 1;

  const gridY: number[] = [];
  const leftTicks: Tick[] = [];
  const rightTicks: Tick[] = [];
  for (let k = 0; k < 5; k += 1) {
    const y = r1(top + (ph * k) / 4);
    gridY.push(y);
    leftTicks.push({ y: r1(y + 3), text: String(Math.round((barMax * (4 - k)) / 4)) });
    rightTicks.push({ y: r1(y + 3), text: `${Math.round((lineMax * (4 - k)) / 4)}${unit}` });
  }

  const bars: BarGeom[] = [];
  const labels: LabelGeom[] = [];
  const points: Point[] = [];
  const segments: Point[][] = [];
  let run: Point[] = [];
  input.labels.forEach((label, i) => {
    const value = input.bars[i] ?? 0;
    const bh = (ph * value) / barMax;
    const x = left + i * bw;
    bars.push({ x: r1(x + bw * 0.18), y: r1(top + ph - bh), width: r1(bw * 0.64), height: r1(bh), value });
    if (i % every === 0) labels.push({ x: r1(x + bw / 2), text: label });
    const lv = input.line[i];
    if (lv === null || lv === undefined) {
      if (run.length) segments.push(run);
      run = [];
      return;
    }
    const p = { x: r1(x + bw / 2), y: r1(top + ph - (ph * Math.min(lv, lineMax)) / lineMax) };
    points.push(p);
    run.push(p);
  });
  if (run.length) segments.push(run);

  return {
    width, height, plot: { left, right: width - right, top, bottom: top + ph }, barMax, lineMax,
    leftTicks, rightTicks, gridY, bars, labels, labelY: height - 7, segments, points,
  };
}
