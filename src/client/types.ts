import type {
  EvalContext,
  Rollout,
  Rule,
  Variant,
  VariantValue,
} from "../shared.js";

/** A flag document as returned by the component queries. */
// eslint-disable-next-line unicorn/prevent-abbreviations, @typescript-eslint/consistent-type-definitions -- published name and interface form; changing either would break consumers
export interface FlagDoc {
  _creationTime: number;
  _id: string;
  createdAt: number;
  description?: string;
  key: string;
  rollout?: Rollout;
  rules?: Rule[];
  status: "active" | "archived";
  updatedAt: number;
  value: VariantValue;
  variants?: Variant[];
}

/** A flag definition passed to {@link Flags.define}. */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- interface vs type alias is part of the published .d.ts; changing it waits for the next major
export interface FlagDefinition {
  description?: string;
  key: string;
  rollout?: Rollout;
  rules?: Rule[];
  value: VariantValue;
  variants?: Variant[];
}

/**
 * A partial patch passed to {@link Flags.update}. Only the supplied fields are
 * changed; omitted fields are left untouched (unlike {@link FlagDefinition},
 * which fully replaces the definition). The key is passed separately.
 */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- interface vs type alias is part of the published .d.ts; changing it waits for the next major
export interface FlagUpdate {
  description?: string;
  rollout?: Rollout;
  rules?: Rule[];
  value?: VariantValue;
  variants?: Variant[];
}

// eslint-disable-next-line write-good-comments/write-good-comments -- the flagged word is the method name in a {@link}; this TSDoc ships in the published .d.ts
/** Options for {@link Flags.evaluate} / {@link Flags.variant}. */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- interface vs type alias is part of the published .d.ts; changing it waits for the next major
export interface EvalOptions {
  /** Host-supplied targeting/bucketing context. */
  context?: EvalContext;
  /** Value to serve when the key is unknown (reason `default`). */
  default?: VariantValue;
}

export {
  type EvalContext,
  type EvalReason,
  type FlagEvaluation,
  type Rollout,
  type Rule,
  type Variant,
  type VariantValue,
} from "../shared.js";
