import type { Metric } from "./tracking.ts";

export type RulerSpec = {
  min: number;
  max: number;
  step: number;
  majorEvery: number;
  defaultValue: number;
  allowNegative: boolean;
};

export type ChipSpec = {
  mode: "add" | "nudge" | "set";
  values: number[];
};

export type EntryControlSchema =
  | { kind: "ruler"; ruler: RulerSpec; chips: ChipSpec | null }
  | { kind: "stepper"; min: number; step: number; defaultValue: number; chips: ChipSpec }
  | { kind: "score"; min: number; max: number; defaultValue: number }
  | { kind: "yes_no"; defaultValue: 0 | 1 }
  | { kind: "time_interval" };

const VOLUME_ML = new Set(["ml", "milliliter", "milliliters", "millilitre", "millilitres"]);
const VOLUME_L = new Set(["l", "liter", "liters", "litre", "litres"]);
const MASS_KG_LB = new Set(["kg", "kilogram", "kilograms", "lb", "lbs", "pound", "pounds"]);
const MASS_G = new Set(["g", "gram", "grams"]);
const LENGTH_KM_MI = new Set(["km", "kilometer", "kilometers", "kilometre", "kilometres", "mi", "mile", "miles"]);
const LENGTH_M = new Set(["m", "meter", "meters", "metre", "metres"]);
const TIME_H = new Set(["h", "hr", "hrs", "hour", "hours"]);
const TIME_S = new Set(["s", "sec", "secs", "second", "seconds"]);

const CLEAN_STEPS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 25, 50, 100, 250, 500, 1000];

export function roundClean(value: number) {
  return Math.round(value * 1000) / 1000;
}

function fitStep(span: number, maxTicks = 120): number {
  const safeSpan = Math.max(1, span);
  for (const step of CLEAN_STEPS) {
    if (safeSpan / step <= maxTicks) return step;
  }
  return Math.ceil(safeSpan / maxTicks / 100) * 100;
}

function ceilToMultiple(value: number, step: number): number {
  if (!Number.isFinite(value) || value <= 0) return step;
  return Math.ceil(value / step) * step;
}

function buildCenteredRuler(
  anchor: number,
  step: number,
  ticksPerSide: number,
  majorEvery: number,
  allowNegative: boolean,
): RulerSpec {
  const rawMin = anchor - step * ticksPerSide;
  const min = allowNegative
    ? roundClean(Math.floor(rawMin / step) * step)
    : Math.max(0, roundClean(Math.floor(rawMin / step) * step));
  const max = roundClean(min + step * ticksPerSide * 2);
  return {
    min,
    max,
    step,
    majorEvery,
    defaultValue: roundClean(Math.min(max, Math.max(min, anchor))),
    allowNegative,
  };
}

function scaledQuantityControl(
  goal: number | null,
  anchor: number | null,
  isLatest: boolean,
  cfg: {
    floor: number;
    goalMult: number;
    roundStep: number;
    maxStepThreshold?: number;
    defaultStep: number;
    majorEvery: number;
    defaultValue: number;
    useAnchorDefault?: boolean;
    roundMax?: boolean;
    nudgeChips: number[];
    addChips: number[];
  },
): EntryControlSchema {
  const baseMax = Math.max(
    cfg.floor,
    goal ? ceilToMultiple(goal * cfg.goalMult, cfg.roundStep) : 0,
    anchor ? ceilToMultiple(anchor, cfg.roundStep) : 0,
  );
  const step =
    cfg.maxStepThreshold !== undefined
      ? baseMax > cfg.maxStepThreshold
        ? fitStep(baseMax, 120)
        : cfg.defaultStep
      : fitStep(baseMax, 100);
  const rawMax = ceilToMultiple(baseMax, step);
  return {
    kind: "ruler",
    ruler: {
      min: 0,
      max: cfg.roundMax ? roundClean(rawMax) : rawMax,
      step,
      majorEvery: cfg.majorEvery,
      defaultValue: cfg.useAnchorDefault && anchor !== null && isLatest ? anchor : cfg.defaultValue,
      allowNegative: true,
    },
    chips: isLatest
      ? { mode: "nudge", values: cfg.nudgeChips }
      : { mode: "add", values: cfg.addChips },
  };
}

function defaultQuantityControl(
  goal: number | null,
  anchor: number | null,
  isLatest: boolean,
): EntryControlSchema {
  if (isLatest) {
    const base = anchor ?? goal ?? 50;
    const absBase = Math.abs(base);
    const step = absBase > 0 && absBase < 10 ? 0.1 : absBase < 100 ? 0.5 : absBase < 1000 ? 5 : 25;
    return {
      kind: "ruler",
      ruler: buildCenteredRuler(base, step, 50, 5, true),
      chips: {
        mode: "nudge",
        values: [roundClean(-step * 5), roundClean(-step), step, roundClean(step * 5)],
      },
    };
  }
  const targetSpan = Math.max(
    100,
    goal ? Math.ceil(goal * 1.2) : 0,
    anchor ? Math.ceil(anchor * 1.2) : 0,
  );
  const step = fitStep(targetSpan, 100);
  const max = ceilToMultiple(targetSpan, step * 5);
  const defaultValue = roundClean(Math.min(max, Math.max(step, step * 5)));
  const chipBase = [step, step * 2, step * 5, step * 10]
    .map(roundClean)
    .filter((v, i, arr) => v > 0 && arr.indexOf(v) === i);
  return {
    kind: "ruler",
    ruler: { min: 0, max, step, majorEvery: 5, defaultValue, allowNegative: true },
    chips: { mode: "add", values: chipBase },
  };
}

function quantityControl(
  metric: Pick<Metric, "unit" | "goal" | "aggregation">,
  anchorValue: number | null,
): EntryControlSchema {
  const u = metric.unit.trim().toLowerCase();
  const isLatest = metric.aggregation === "latest";
  const goal = metric.goal !== null && Number.isFinite(metric.goal) && metric.goal > 0 ? metric.goal : null;
  const anchor = anchorValue !== null && Number.isFinite(anchorValue) ? anchorValue : null;

  if (VOLUME_ML.has(u)) {
    return scaledQuantityControl(goal, anchor, isLatest, {
      floor: 2500, goalMult: 1.25, roundStep: 500, maxStepThreshold: 6000, defaultStep: 50,
      majorEvery: 5, defaultValue: 250, useAnchorDefault: true,
      nudgeChips: [-250, -50, 50, 250], addChips: [100, 250, 500],
    });
  }
  if (VOLUME_L.has(u)) {
    return scaledQuantityControl(goal, anchor, isLatest, {
      floor: 4, goalMult: 1.5, roundStep: 1, maxStepThreshold: 12, defaultStep: 0.1,
      majorEvery: 5, defaultValue: 0.5, useAnchorDefault: true, roundMax: true,
      nudgeChips: [-0.5, -0.1, 0.1, 0.5], addChips: [0.25, 0.5, 1],
    });
  }
  if (MASS_KG_LB.has(u)) {
    const isLb = u === "lb" || u === "lbs" || u === "pound" || u === "pounds";
    const base = anchor ?? goal ?? (isLb ? 150 : 70);
    return {
      kind: "ruler",
      ruler: buildCenteredRuler(base, 0.1, 80, 5, false),
      chips: { mode: "nudge", values: [-0.5, -0.1, 0.1, 0.5] },
    };
  }
  if (MASS_G.has(u)) {
    if (isLatest) {
      return {
        kind: "ruler",
        ruler: buildCenteredRuler(anchor ?? goal ?? 500, 10, 50, 5, false),
        chips: { mode: "nudge", values: [-50, -10, 10, 50] },
      };
    }
    return scaledQuantityControl(goal, anchor, false, {
      floor: 1000, goalMult: 1.25, roundStep: 100, defaultStep: 10,
      majorEvery: 5, defaultValue: 100,
      nudgeChips: [-50, -10, 10, 50], addChips: [25, 50, 100, 250],
    });
  }
  if (LENGTH_KM_MI.has(u)) {
    return scaledQuantityControl(goal, anchor, isLatest, {
      floor: 20, goalMult: 1.5, roundStep: 5, maxStepThreshold: 60, defaultStep: 0.5,
      majorEvery: 4, defaultValue: 2,
      nudgeChips: [-1, -0.5, 0.5, 1], addChips: [0.5, 1, 2, 5],
    });
  }
  if (LENGTH_M.has(u)) {
    return scaledQuantityControl(goal, anchor, isLatest, {
      floor: 5000, goalMult: 1.25, roundStep: 500, defaultStep: 50,
      majorEvery: 5, defaultValue: 500,
      nudgeChips: [-500, -100, 100, 500], addChips: [100, 250, 500, 1000],
    });
  }
  return defaultQuantityControl(goal, anchor, isLatest);
}

function durationControl(
  metric: Pick<Metric, "unit" | "goal">,
  anchorValue: number | null,
): EntryControlSchema {
  const u = metric.unit.trim().toLowerCase();
  const goal = metric.goal !== null && Number.isFinite(metric.goal) && metric.goal > 0 ? metric.goal : null;
  const anchor = anchorValue !== null && Number.isFinite(anchorValue) ? anchorValue : null;

  if (TIME_H.has(u)) {
    const baseMax = Math.max(12, goal ? ceilToMultiple(goal * 1.5, 2) : 0, anchor ? ceilToMultiple(anchor, 2) : 0);
    const step = baseMax > 24 ? fitStep(baseMax, 96) : 0.25;
    return {
      kind: "ruler",
      ruler: { min: 0, max: ceilToMultiple(baseMax, step), step, majorEvery: 4, defaultValue: 1, allowNegative: false },
      chips: { mode: "add", values: [0.25, 0.5, 1, 2] },
    };
  }

  if (TIME_S.has(u)) {
    const baseMax = Math.max(600, goal ? ceilToMultiple(goal * 1.5, 60) : 0, anchor ? ceilToMultiple(anchor, 60) : 0);
    const step = baseMax > 1800 ? fitStep(baseMax, 120) : 15;
    return {
      kind: "ruler",
      ruler: { min: 0, max: ceilToMultiple(baseMax, step), step, majorEvery: 4, defaultValue: 60, allowNegative: false },
      chips: { mode: "add", values: [15, 30, 60, 120] },
    };
  }

  const baseMax = Math.max(180, goal ? ceilToMultiple(goal * 1.5, 30) : 0, anchor ? ceilToMultiple(anchor, 30) : 0);
  const step = baseMax > 480 ? fitStep(baseMax, 96) : 5;
  return {
    kind: "ruler",
    ruler: { min: 0, max: ceilToMultiple(baseMax, step), step, majorEvery: 6, defaultValue: 30, allowNegative: false },
    chips: { mode: "add", values: [5, 15, 30, 60] },
  };
}

/** Schema-driven map from measurement type to logging input specification. */
export const ENTRY_CONTROL_BUILDERS: Record<
  Metric["type"],
  (metric: Pick<Metric, "unit" | "goal" | "aggregation">, anchorValue: number | null) => EntryControlSchema
> = {
  quantity: quantityControl,
  duration: durationControl,
  count: () => ({
    kind: "stepper",
    min: 0,
    step: 1,
    defaultValue: 1,
    chips: { mode: "add", values: [1, 2, 3, 5] },
  }),
  event: () => ({
    kind: "stepper",
    min: 0,
    step: 1,
    defaultValue: 1,
    chips: { mode: "set", values: [1, 2, 3, 5] },
  }),
  score: (metric) => {
    const max = Math.min(10, Math.max(5, metric.goal ? Math.round(metric.goal) : 8));
    return {
      kind: "score",
      min: 1,
      max,
      defaultValue: Math.min(max, Math.max(1, metric.goal ? Math.round(metric.goal) : 7)),
    };
  },
  yes_no: () => ({
    kind: "yes_no",
    defaultValue: 1,
  }),
  time_interval: () => ({
    kind: "time_interval",
  }),
};

export function entryControlForMetric(
  metric: Pick<Metric, "type" | "unit" | "goal" | "aggregation">,
  anchorValue: number | null = null,
): EntryControlSchema {
  return ENTRY_CONTROL_BUILDERS[metric.type](metric, anchorValue);
}
