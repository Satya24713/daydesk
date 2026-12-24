import type { Metric, MetricInput } from "./tracking.ts";

const units: [string, number, string[]][] = [
  ["time", 1, ["s", "sec", "secs", "second", "seconds"]],
  ["time", 60, ["min", "mins", "minute", "minutes"]],
  ["time", 3600, ["h", "hr", "hrs", "hour", "hours"]],
  [
    "volume",
    1,
    ["ml", "milliliter", "milliliters", "millilitre", "millilitres"],
  ],
  ["volume", 1000, ["l", "liter", "liters", "litre", "litres"]],
  ["mass", 1, ["mg", "milligram", "milligrams"]],
  ["mass", 1000, ["g", "gram", "grams"]],
  ["mass", 1000000, ["kg", "kilogram", "kilograms"]],
  [
    "length",
    1,
    ["mm", "millimeter", "millimeters", "millimetre", "millimetres"],
  ],
  [
    "length",
    10,
    ["cm", "centimeter", "centimeters", "centimetre", "centimetres"],
  ],
  ["length", 1000, ["m", "meter", "meters", "metre", "metres"]],
  [
    "length",
    1000000,
    ["km", "kilometer", "kilometers", "kilometre", "kilometres"],
  ],
];

export function unitScales(
  from: string,
  to: string,
  type: Metric["type"],
): [number, number] | null {
  const normalize = (unit: string) => {
    const value = unit.trim().toLowerCase();
    return value === "m" && ["duration", "time_interval"].includes(type)
      ? "min"
      : value;
  };
  const a = normalize(from),
    b = normalize(to);
  if (a === b) return [1, 1];
  const source = units.find(([, , names]) => names.includes(a));
  const target = units.find(([, , names]) => names.includes(b));
  // Custom quantity/count labels have no physical scale: changing the label
  // preserves the recorded amounts, including history outside the current view.
  if (!source && !target && ["quantity", "count", "event", "score"].includes(type))
    return [1, 1];
  return source && target && source[0] === target[0]
    ? [source[1], target[1]]
    : null;
}

export function unitConversionFactor(
  from: string,
  to: string,
  type: Metric["type"],
): number | null {
  const scales = unitScales(from, to, type);
  return scales ? scales[0] / scales[1] : null;
}

export function usesValueUnit(aggregation: Metric["aggregation"]) {
  return ["sum", "average", "latest", "max"].includes(aggregation);
}

export function validateMetricValue(type: Metric["type"], value: number) {
  if (!Number.isFinite(value)) throw new Error("Enter a valid number.");
  if (
    ["count", "event"].includes(type) &&
    (!Number.isInteger(value) || value < 0)
  )
    throw new Error("Counts must be nonnegative whole numbers.");
  if (type === "yes_no" && value !== 0 && value !== 1)
    throw new Error("Yes/no entries must be 0 or 1.");
  if (["duration", "time_interval"].includes(type) && value < 0)
    throw new Error("Duration cannot be negative.");
}

function scaleValue(
  value: number,
  factor: number | readonly [number, number],
  scales?: readonly [number, number] | null,
) {
  if (scales) return scales[0] === scales[1] ? value : (value * scales[0]) / scales[1];
  if (Array.isArray(factor)) {
    return factor[0] === factor[1] ? value : (value * factor[0]) / factor[1];
  }
  const scalar = factor as number;
  if (scalar === 1) return value;
  if (scalar > 0 && scalar < 1) {
    const divisor = Math.round(1 / scalar);
    if (divisor > 0 && 1 / divisor === scalar) return value / divisor;
  }
  return value * scalar;
}

export function reconfiguredEntryValue(
  entry: { value: number; recorded_at: string; end_at: string | null },
  metric: MetricInput,
  factor: number | readonly [number, number],
  fromUnit?: string,
) {
  let value: number;
  if (metric.type === "time_interval") {
    const scales = unitScales("seconds", metric.unit, metric.type);
    const durationMs =
      Date.parse(entry.end_at || "") - Date.parse(entry.recorded_at);
    value = scales ? (durationMs * scales[0]) / (1000 * scales[1]) : NaN;
  } else {
    const scales =
      fromUnit !== undefined
        ? unitScales(fromUnit, metric.unit, metric.type)
        : null;
    value = scaleValue(entry.value, factor, scales);
  }
  if (metric.type === "time_interval" && !(value > 0))
    throw new Error("An interval must end after it starts.");
  validateMetricValue(metric.type, value);
  return value;
}

/** Keep goals in the same dimension as the selected measurement and combination. */
function resolveUpdatedGoal(
  current: MetricInput,
  next: MetricInput,
  typeChanged: boolean,
  unitChanged: boolean,
  scales: [number, number] | null,
): number | null {
  if (typeChanged || next.aggregation !== current.aggregation) {
    return next.type === "yes_no" && next.aggregation === "percentage" ? 100 : null;
  }
  if (!unitChanged || !usesValueUnit(next.aggregation)) return next.goal;
  if (current.goal === null || scales === null) return null;
  if (scales[0] === scales[1]) return current.goal;
  return Number(((current.goal * scales[0]) / scales[1]).toPrecision(12));
}

export function resolveMetricUpdate(
  current: MetricInput,
  update: Partial<MetricInput>,
  hasEntries = false,
) {
  const next = { ...current, ...update };
  const typeChanged = next.type !== current.type;
  const unitChanged = next.unit.trim() !== current.unit.trim();
  const scales = unitScales(current.unit, next.unit, next.type);
  const factor = scales ? scales[0] / scales[1] : null;
  if (hasEntries && typeChanged)
    throw new Error(
      "This tracker has entries. Create a new tracker or remove its entries before changing its measurement type.",
    );
  if (hasEntries && unitChanged && factor === null)
    throw new Error(
      "These units cannot be converted for existing entries. Create a new tracker or remove its entries before changing the unit.",
    );
  if (!Object.hasOwn(update, "goal")) {
    next.goal = resolveUpdatedGoal(current, next, typeChanged, unitChanged, scales);
  }
  return { metric: next, entryFactor: typeChanged ? null : factor };
}

export function changeMetricType(current: MetricInput, type: Metric["type"]) {
  if (current.type === type) return current;
  return resolveMetricUpdate(current, {
    type,
    unit: ["duration", "time_interval"].includes(type) ? "min" : "",
    aggregation:
      type === "yes_no"
        ? "percentage"
        : type === "score"
          ? "average"
          : type === "event"
            ? "count"
            : "sum",
  }).metric;
}

/** An entered goal is explicit; untouched goals follow compatible unit conversion. */
export function resolveMetricUnitEdit(
  current: MetricInput,
  unit: string,
  hasEntries: boolean,
  goalEdited = false,
) {
  return resolveMetricUpdate(current, {
    unit,
    ...(goalEdited ? { goal: current.goal } : {}),
  }, hasEntries).metric;
}
