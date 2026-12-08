// eslint-disable-next-line write-good-comments/write-good-comments -- this module comment ships in the published .d.ts, which this change keeps identical
/**
 * Optional React layer for `@vllnt/convex-flags`.
 *
 * Thin, tree-shakeable hooks over `convex/react`'s `useQuery`. They wrap the
 * host's own re-exported `evaluate` / `all` query refs — the component never
 * owns the host's `api`. `react` and `convex/react` are optional peer deps: a
 * backend-only consumer never imports this entry and pulls in zero React.
 *
 * @example
 * ```tsx
 * // convex/flags.ts (host) re-exports the query refs from its wrappers, then:
 * const evaluation = useFlag(api.flags.evaluate, "new-checkout", { context: { subjectRef } });
 * if (evaluation?.value === true) { ... }
 * ```
 */
import { useQuery } from "convex/react";
import type { FunctionReference } from "convex/server";

import type { EvalContext, FlagEvaluation, VariantValue } from "../shared.js";

// eslint-disable-next-line write-good-comments/write-good-comments -- this TSDoc ships in the published .d.ts, which this change keeps identical
/** The host's re-exported `evaluate` query reference. */
export type EvaluateRef = FunctionReference<
  "query",
  "public",
  { context?: EvalContext; default?: VariantValue; key: string },
  FlagEvaluation
>;

/** The host's re-exported `all` query reference. */
export type AllRef = FunctionReference<
  "query",
  "public",
  { context?: EvalContext },
  Record<string, FlagEvaluation>
>;

/** Options for {@link useFlag}. */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- interface vs type alias is part of the published .d.ts; changing it waits for the next major
export interface UseFlagOptions {
  context?: EvalContext;
  default?: VariantValue;
}

// eslint-disable-next-line write-good-comments/write-good-comments -- this TSDoc ships in the published .d.ts, which this change keeps identical
/**
 * Reactively evaluate a single flag. Returns `undefined` while the query loads,
 * then the {@link FlagEvaluation}. Re-renders whenever the flag changes.
 */
export function useFlag(
  query: EvaluateRef,
  key: string,
  options?: UseFlagOptions,
): FlagEvaluation | undefined {
  return useQuery(query, {
    ...(options?.context === undefined ? {} : { context: options.context }),
    ...(options?.default === undefined ? {} : { default: options.default }),
    key,
  });
}

// eslint-disable-next-line write-good-comments/write-good-comments -- this TSDoc ships in the published .d.ts, which this change keeps identical
/**
 * Reactively evaluate every flag against optional context. Returns `undefined`
 * while loading, then a map of flag key → {@link FlagEvaluation}.
 */
export function useFlags(
  query: AllRef,
  context?: EvalContext,
): Record<string, FlagEvaluation> | undefined {
  return useQuery(query, context === undefined ? {} : { context });
}

export {
  type EvalContext,
  type FlagEvaluation,
  type VariantValue,
} from "../shared.js";
