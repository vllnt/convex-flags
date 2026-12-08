import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
} from "convex/server";

import type {
  EvalContext,
  EvalOptions,
  FlagDefinition,
  // eslint-disable-next-line unicorn/prevent-abbreviations -- published type name; the emitted .d.ts keeps importing it under this name
  FlagDoc,
  FlagEvaluation,
  FlagUpdate,
  Rollout,
  Rule,
  Variant,
  VariantValue,
} from "./types.js";

/**
 * The component's function references, as exposed on the host via
 * `components.flags`.
 */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- interface vs type alias is part of the published .d.ts; changing it waits for the next major
export interface FlagsComponent {
  mutations: {
    archive: FunctionReference<"mutation", "internal", { key: string }, null>;
    clearOverride: FunctionReference<
      "mutation",
      "internal",
      { key: string; subjectRef: string },
      null
    >;
    define: FunctionReference<
      "mutation",
      "internal",
      {
        description?: string;
        key: string;
        rollout?: Rollout;
        rules?: Rule[];
        value: VariantValue;
        variants?: Variant[];
      },
      string
    >;
    disable: FunctionReference<"mutation", "internal", { key: string }, null>;
    enable: FunctionReference<"mutation", "internal", { key: string }, null>;
    remove: FunctionReference<"mutation", "internal", { key: string }, null>;
    restore: FunctionReference<"mutation", "internal", { key: string }, null>;
    setOverride: FunctionReference<
      "mutation",
      "internal",
      { key: string; subjectRef: string; value: VariantValue },
      null
    >;
    update: FunctionReference<
      "mutation",
      "internal",
      {
        description?: string;
        key: string;
        rollout?: Rollout;
        rules?: Rule[];
        value?: VariantValue;
        variants?: Variant[];
      },
      null
    >;
  };
  queries: {
    all: FunctionReference<
      "query",
      "internal",
      { context?: EvalContext },
      Record<string, FlagEvaluation>
    >;
    evaluate: FunctionReference<
      "query",
      "internal",
      { context?: EvalContext; default?: VariantValue; key: string },
      FlagEvaluation
    >;
    get: FunctionReference<
      "query",
      "internal",
      { key: string },
      FlagDoc | null
    >;
    list: FunctionReference<
      "query",
      "internal",
      Record<string, never>,
      FlagDoc[]
    >;
  };
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- interface vs type alias is part of the published .d.ts; changing it waits for the next major
interface RunQueryCtx {
  // eslint-disable-next-line @typescript-eslint/naming-convention -- type parameter name is emitted into the published .d.ts
  runQuery<Q extends FunctionReference<"query", "internal">>(
    reference: Q,
    args: FunctionArgs<Q>,
  ): Promise<FunctionReturnType<Q>>;
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- interface vs type alias is part of the published .d.ts; changing it waits for the next major
interface RunMutationCtx {
  // eslint-disable-next-line @typescript-eslint/naming-convention -- type parameter name is emitted into the published .d.ts
  runMutation<M extends FunctionReference<"mutation", "internal">>(
    reference: M,
    args: FunctionArgs<M>,
  ): Promise<FunctionReturnType<M>>;
}

/**
 * Consumer-facing client for `@vllnt/convex-flags`. Construct with the mounted
 * component ref, then call from host queries/mutations/actions. The host owns
 * auth: gate the management methods (`define`, `update`, `enable`, `disable`,
 * `archive`, `restore`, `remove`, `setOverride`, `clearOverride`) behind your
 * own authorized mutations.
 *
 * @example
 * ```ts
 * const flags = new Flags(components.flags);
 * if (await flags.isEnabled(ctx, "new-checkout", { subjectRef: userId })) { ... }
 * ```
 *
 * @see https://oss.vllnt.com/packages/convex-flags
 */
export class Flags {
  constructor(private readonly component: FlagsComponent) {}

  /** Create a flag, or replace its definition if the key already exists. */
  define(ctx: RunMutationCtx, definition: FlagDefinition): Promise<string> {
    return ctx.runMutation(this.component.mutations.define, definition);
  }

  /**
   * Partially update a flag: only the supplied fields change, the rest are left
   * untouched (unlike `define`, which fully replaces). Throws `FLAG_NOT_FOUND`.
   */
  update(ctx: RunMutationCtx, key: string, patch: FlagUpdate): Promise<null> {
    return ctx.runMutation(this.component.mutations.update, { key, ...patch });
  }

  /** Turn a boolean flag on. Throws `FLAG_NOT_FOUND` if the key is undefined. */
  enable(ctx: RunMutationCtx, key: string): Promise<null> {
    return ctx.runMutation(this.component.mutations.enable, { key });
  }

  /** Turn a boolean flag off. Throws `FLAG_NOT_FOUND` if the key is undefined. */
  disable(ctx: RunMutationCtx, key: string): Promise<null> {
    return ctx.runMutation(this.component.mutations.disable, { key });
  }

  /** Archive a flag (reversible). Throws `FLAG_NOT_FOUND` if the key is undefined. */
  archive(ctx: RunMutationCtx, key: string): Promise<null> {
    return ctx.runMutation(this.component.mutations.archive, { key });
  }

  /** Restore an archived flag. Throws `FLAG_NOT_FOUND` if the key is undefined. */
  restore(ctx: RunMutationCtx, key: string): Promise<null> {
    return ctx.runMutation(this.component.mutations.restore, { key });
  }

  /** Permanently delete a flag and its overrides. Throws `FLAG_NOT_FOUND`. */
  remove(ctx: RunMutationCtx, key: string): Promise<null> {
    return ctx.runMutation(this.component.mutations.remove, { key });
  }

  /** Force a flag's value for one subject. Throws `FLAG_NOT_FOUND`. */
  // eslint-disable-next-line max-params -- published positional signature; an options object waits for the next major
  setOverride(
    ctx: RunMutationCtx,
    key: string,
    subjectRef: string,
    value: VariantValue,
  ): Promise<null> {
    return ctx.runMutation(this.component.mutations.setOverride, {
      key,
      subjectRef,
      value,
    });
  }

  /** Clear a subject's override for a flag. No-op if none exists. */
  clearOverride(
    ctx: RunMutationCtx,
    key: string,
    subjectRef: string,
  ): Promise<null> {
    return ctx.runMutation(this.component.mutations.clearOverride, {
      key,
      subjectRef,
    });
  }

  /** Fetch a single flag definition, or `null` if undefined. */
  get(ctx: RunQueryCtx, key: string): Promise<FlagDoc | null> {
    return ctx.runQuery(this.component.queries.get, { key });
  }

  /** List every flag definition. */
  list(ctx: RunQueryCtx): Promise<FlagDoc[]> {
    return ctx.runQuery(this.component.queries.list, {});
  }

  // eslint-disable-next-line write-good-comments/write-good-comments -- this TSDoc ships in the published .d.ts, which this change keeps identical
  /** Evaluate a flag, returning its value and the reason it was served. */
  evaluate(
    ctx: RunQueryCtx,
    key: string,
    options?: EvalOptions,
  ): Promise<FlagEvaluation> {
    return ctx.runQuery(this.component.queries.evaluate, {
      ...(options?.context === undefined ? {} : { context: options.context }),
      ...(options?.default === undefined ? {} : { default: options.default }),
      key,
    });
  }

  // eslint-disable-next-line write-good-comments/write-good-comments -- this TSDoc ships in the published .d.ts, which this change keeps identical
  /** Evaluate a flag and return just its value. */
  async variant(
    ctx: RunQueryCtx,
    key: string,
    options?: EvalOptions,
  ): Promise<VariantValue> {
    const evaluation = await this.evaluate(ctx, key, options);
    return evaluation.value;
  }

  // eslint-disable-next-line write-good-comments/write-good-comments -- this TSDoc ships in the published .d.ts, which this change keeps identical
  /** Evaluate a boolean flag and return whether it is on (value `=== true`). */
  async isEnabled(
    ctx: RunQueryCtx,
    key: string,
    context?: EvalContext,
  ): Promise<boolean> {
    const evaluation = await this.evaluate(
      ctx,
      key,
      context === undefined ? {} : { context },
    );
    return evaluation.value === true;
  }

  // eslint-disable-next-line write-good-comments/write-good-comments -- this TSDoc ships in the published .d.ts, which this change keeps identical
  /** Evaluate every flag against optional context — the reactive bootstrap. */
  all(
    ctx: RunQueryCtx,
    context?: EvalContext,
  ): Promise<Record<string, FlagEvaluation>> {
    return ctx.runQuery(
      this.component.queries.all,
      context === undefined ? {} : { context },
    );
  }
}

export {
  type EvalContext,
  type EvalOptions,
  type FlagDefinition,
  type FlagDoc,
  type FlagEvaluation,
  type FlagUpdate,
  type Rollout,
  type Rule,
  type Variant,
  type VariantValue,
} from "./types.js";
