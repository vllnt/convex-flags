/**
 * Shared constants, types, and the pure evaluation engine used by both
 * `client/` and `component/`.
 *
 * The engine is intentionally pure — no `ctx`, no database — so it can be
 * reused by the component queries and exercised exhaustively end-to-end. Per-
 * subject overrides and unknown-key handling live in the query layer (they need
 * a database read); everything from a flag document downward lives here.
 */

/**
 * Why an evaluation returned the value it did. Stable string codes so hosts can
 * branch on the reason without parsing prose.
 */
export const EVAL_REASON = {
  /** Unknown key; the caller-supplied default was served. */
  default: "default",
  /** The flag is archived; targeting was skipped and its base value served. */
  disabled: "disabled",
  /** Served the flag's fallthrough value — no rule or rollout matched. */
  flag: "flag",
  /** A per-subject override forced the value. */
  override: "override",
  /** A percentage rollout deterministically assigned the value. */
  rollout: "rollout",
  /** A targeting rule matched and served a fixed value. */
  rule: "rule",
  /** Unknown key and no caller default; the safe default (`false`) was served. */
  unknown: "unknown",
} as const;

/** The set of evaluation reason codes. */
export type EvalReason = (typeof EVAL_REASON)[keyof typeof EVAL_REASON];

/**
 * A flag/variant value. Typed primitives only — never `v.any()`. JSON-object
 * variants are a documented future last resort (tracked in the roadmap).
 */
export type VariantValue = boolean | number | string;

/** An attribute value usable in a targeting comparison. */
export type AttributeValue = boolean | number | string;

/**
 * Host-supplied, per-evaluation context. Opaque to the component: the host owns
 * what `subjectRef` and the attribute names/values mean.
 */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- interface vs type alias is part of the published .d.ts; changing it waits for the next major
export interface EvalContext {
  /** Targeting attributes, keyed by host-chosen names. */
  attributes?: Record<string, AttributeValue>;
  /** Stable identifier used for rollout bucketing (e.g. a user or session ref). */
  subjectRef?: string;
}

/** Result of evaluating a single flag. */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- interface vs type alias is part of the published .d.ts; changing it waits for the next major
export interface FlagEvaluation {
  reason: EvalReason;
  value: VariantValue;
}

/** Comparison operators available to a targeting condition. */
export type ConditionOp =
  "contains" | "eq" | "gt" | "gte" | "in" | "lt" | "lte" | "neq" | "nin";

/** One targeting condition: `<attribute> <op> <values>`. */
export type Condition = {
  attribute: string;
  op: ConditionOp;
  values: AttributeValue[];
};

/** One weighted entry in a rollout's distribution. */
export type Split = {
  value: VariantValue;
  /** Relative weight; normalized across the rollout's splits. */
  weight: number;
};

/** A deterministic weighted distribution across variant values. */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- interface vs type alias is part of the published .d.ts; changing it waits for the next major
export interface Rollout {
  /** Context attribute to bucket by; defaults to `subjectRef` when omitted. */
  by?: string;
  splits: Split[];
}

/** A declared variant (metadata for tooling / labels). */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- interface vs type alias is part of the published .d.ts; changing it waits for the next major
export interface Variant {
  label?: string;
  value: VariantValue;
}

/**
 * A targeting rule. All `conditions` must match (AND); rules are evaluated in
 * order and the first match wins. The outcome is a fixed `value` or a `rollout`.
 */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- interface vs type alias is part of the published .d.ts; changing it waits for the next major
export interface Rule {
  conditions: Condition[];
  rollout?: Rollout;
  value?: VariantValue;
}

/** The evaluatable shape of a stored flag (the engine's input). */
export type EvaluableFlag = {
  rollout?: Rollout;
  rules?: Rule[];
  status?: "active" | "archived";
  value: VariantValue;
};

/** Operator implementations. A table (not a switch) so there is no unreachable
 * default branch — every operator resolves to one of these. */
const OPERATORS: Record<
  ConditionOp,
  (actual: AttributeValue, values: AttributeValue[]) => boolean
> = {
  contains: (actual, values) =>
    typeof actual === "string" &&
    typeof values[0] === "string" &&
    actual.includes(values[0]),
  eq: (actual, values) => actual === values[0],
  gt: (actual, values) =>
    typeof actual === "number" &&
    typeof values[0] === "number" &&
    actual > values[0],
  gte: (actual, values) =>
    typeof actual === "number" &&
    typeof values[0] === "number" &&
    actual >= values[0],
  in: (actual, values) => values.includes(actual),
  lt: (actual, values) =>
    typeof actual === "number" &&
    typeof values[0] === "number" &&
    actual < values[0],
  lte: (actual, values) =>
    typeof actual === "number" &&
    typeof values[0] === "number" &&
    actual <= values[0],
  neq: (actual, values) => actual !== values[0],
  nin: (actual, values) => !values.includes(actual),
};

/** Read an attribute the context itself carries. An inherited name such as
 * `constructor` or `toString` is missing, not an `Object.prototype` member. */
function attributeOf(
  context: EvalContext,
  name: string,
): AttributeValue | undefined {
  const attributes = context.attributes;
  return attributes !== undefined && Object.hasOwn(attributes, name)
    ? attributes[name]
    : undefined;
}

/** Does a single condition hold for the given context? A missing attribute never
 * matches (mirrors how mainstream flag SDKs treat absent targeting data). */
function matchesCondition(condition: Condition, context: EvalContext): boolean {
  const actual = attributeOf(context, condition.attribute);
  if (actual === undefined) {
    return false;
  }
  return OPERATORS[condition.op](actual, condition.values);
}

/** Does every condition of a rule hold? An empty condition list always matches
 * (a catch-all rule). */
function matchesRule(rule: Rule, context: EvalContext): boolean {
  return rule.conditions.every((condition) =>
    matchesCondition(condition, context),
  );
}

/** FNV-1a 32-bit offset basis, 0x811C9DC5. */
const FNV_OFFSET_BASIS = 2_166_136_261;

/** Deterministic 32-bit FNV-1a hash of a string → uint32. */
export function hashString(input: string): number {
  const units = Array.from({ length: input.length }, (_, index) =>
    // eslint-disable-next-line unicorn/prefer-code-point -- the hash runs over UTF-16 code units; code points would move existing rollout assignments
    input.charCodeAt(index),
  );
  return (
    units.reduce(
      (hash, unit) => Math.imul(hash ^ unit, 0x01_00_01_93),
      FNV_OFFSET_BASIS,
    ) >>> 0
  );
}

/** Bucket count used when a rollout has a fractional weight, or whole-number
 * weights summing above `MODULO_MAX_TOTAL`. */
const FRACTIONAL_RESOLUTION = 1_000_000;

/** Largest whole-number weight sum still bucketed by `hash % total`: up to here
 * the uint32 hash wraps unevenly by less than 1% (`total / 2 ** 32`), so those
 * assignments stay as they were. */
const MODULO_MAX_TOTAL = 2 ** 32 / 100;

/**
 * Deterministically pick a split's value by hashing `flagKey:subject` across the
 * cumulative weights. Returns `undefined` when no split has positive weight.
 *
 * All-integer weights summing to at most `MODULO_MAX_TOTAL` bucket by
 * `hash % total` (the original scheme, kept so existing assignments never move).
 * An infinite total, from a legacy `Infinity` weight stored before weights were
 * validated, also takes that path, even beside a decimal weight, so it keeps its
 * 0.1.0 result. Otherwise the hash maps to one of `FRACTIONAL_RESOLUTION` slots
 * scaled into `[0, total)` instead: `hash % total` would send every subject to
 * the first split when, say, `0.5 + 0.5` sums to `1`, and skews (by 1% or more)
 * or ignores the later splits when whole-number weights sum near or above
 * `2 ** 32` (the hash range).
 * A modulo (not `hash / 2 ** 32`) keeps subjects that differ only in their last
 * characters spread out, as FNV-1a's high bits change little for them.
 */
export function pickSplit(
  flagKey: string,
  subject: string,
  splits: Split[],
): undefined | VariantValue {
  const positive = splits.filter((split) => split.weight > 0);
  const total = positive.reduce((sum, split) => sum + split.weight, 0);
  if (total === 0) {
    return undefined;
  }
  const hash = hashString(`${flagKey}:${subject}`);
  const integral =
    !Number.isFinite(total) ||
    (total <= MODULO_MAX_TOTAL &&
      positive.every((split) => Number.isInteger(split.weight)));
  const point = integral
    ? hash % total
    : ((hash % FRACTIONAL_RESOLUTION) / FRACTIONAL_RESOLUTION) * total;
  let cumulative = 0;
  return positive.find((split) => {
    cumulative += split.weight;
    return point < cumulative;
  })?.value;
}

/** Resolve a rollout to a value, or `undefined` if it cannot bucket (no rollout, no
 * bucketing subject, or no positive-weight split). */
function resolveRollout(
  flagKey: string,
  rollout: Rollout | undefined,
  context: EvalContext,
): undefined | VariantValue {
  if (rollout === undefined) {
    return undefined;
  }
  const subject =
    rollout.by === undefined
      ? context.subjectRef
      : attributeOf(context, rollout.by);
  if (subject === undefined) {
    return undefined;
  }
  return pickSplit(flagKey, String(subject), rollout.splits);
}

/**
 * Resolve a flag's value and reason for a context. Pure — given the same flag document and
 * context it always returns the same result.
 */
export function evaluateFlag(
  flagKey: string,
  flag: EvaluableFlag,
  context: EvalContext,
): FlagEvaluation {
  if (flag.status === "archived") {
    return { reason: EVAL_REASON.disabled, value: flag.value };
  }
  const rule = flag.rules?.find((candidate) => matchesRule(candidate, context));
  if (rule?.value !== undefined) {
    return { reason: EVAL_REASON.rule, value: rule.value };
  }
  const picked = resolveRollout(
    flagKey,
    rule === undefined ? flag.rollout : rule.rollout,
    context,
  );
  if (picked !== undefined) {
    return { reason: EVAL_REASON.rollout, value: picked };
  }
  return { reason: EVAL_REASON.flag, value: flag.value };
}

/**
 * Is this override left over from a removed flag of the same key? `setOverride`
 * needs the flag to exist, so an override created before the current flag
 * belongs to a flag that `remove` deleted and whose overrides are still being
 * cleaned up. Such an override never applies; with no flag, every override of
 * the key is stale.
 */
export function isStaleOverride(
  override: { _creationTime: number },
  flag: null | { _creationTime: number },
): boolean {
  return flag === null || override._creationTime < flag._creationTime;
}

/**
 * Materialize a flag's lifecycle status for return to callers: a legacy row
 * written before `status` existed has none and reads as `"active"`. Keeps the
 * stored column optional (deploy-safe) while the public shape stays concrete.
 */
export function withStatus<T extends { status?: "active" | "archived" }>(
  flag: T,
): T & { status: "active" | "archived" } {
  return { ...flag, status: flag.status ?? "active" };
}
