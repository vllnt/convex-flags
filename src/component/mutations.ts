import { ConvexError, type Infer, v } from "convex/values";

import { isStaleOverride } from "../shared.js";

import { internal } from "./_generated/api.js";
import type { Doc } from "./_generated/dataModel.js";
import type { MutationCtx } from "./_generated/server.js";
import { internalMutation, mutation } from "./_generated/server.js";
import { rollout, rule, variant, variantValue } from "./validators.js";

type Rollout = Infer<typeof rollout>;
type Rule = Infer<typeof rule>;

async function findByKey(
  ctx: MutationCtx,
  key: string,
): Promise<Doc<"flags"> | null> {
  return await ctx.db
    .query("flags")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
}

function invalidArgument(message: string): never {
  throw new ConvexError({ code: "INVALID_ARGUMENT", message });
}

/** Reject empty identifiers: an empty key or subject ref can never be targeted
 * meaningfully and would store an unreachable row. */
function assertNonEmpty(fields: Record<string, string>): void {
  for (const [name, value] of Object.entries(fields)) {
    if (value === "") {
      invalidArgument(`${name} must be non-empty`);
    }
  }
}

/** Longest flag key `all` can return: Convex's object field-name limit. */
const MAX_KEY_LENGTH = 1024;

/** Reject a new flag key that Convex cannot use as a field name. `all` returns
 * a record keyed by flag key, so one such key would make every `all` call (and
 * `useFlags`) fail. Mirrors Convex's field-name check: at most 1024 characters,
 * no leading `$`, printable ASCII (0x20-0x7E) only. A leading `_` is accepted
 * by that check and is allowed. */
function assertValidKey(key: string): void {
  if (key.length > MAX_KEY_LENGTH) {
    invalidArgument(`key must be at most ${MAX_KEY_LENGTH} characters`);
  }
  if (key.startsWith("$")) {
    invalidArgument("key must not start with '$'");
  }
  if (!/^[\u0020-\u007E]*$/.test(key)) {
    invalidArgument("key must contain only printable ASCII characters");
  }
}

/** Reject rollout weights that cannot bucket: NaN, infinite, or negative. Zero
 * is allowed (it excludes a split). */
function assertRollouts(
  rollouts: (Rollout | undefined)[],
  rules: Rule[] | undefined,
): void {
  const all = [...rollouts, ...(rules ?? []).map((r) => r.rollout)];
  for (const r of all) {
    for (const { weight } of r?.splits ?? []) {
      if (!Number.isFinite(weight) || weight < 0) {
        invalidArgument("rollout weights must be finite and non-negative");
      }
    }
  }
}

function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return (
      a.length === b.length &&
      a.every((item, index) => sameValue(item, b[index]))
    );
  }
  if (isRecord(a) && isRecord(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].every((k) => sameValue(a[k], b[k]));
  }
  return Object.is(a, b);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const FLAG_FIELDS = [
  "value",
  "description",
  "variants",
  "rules",
  "rollout",
] as const;

type FlagField = (typeof FLAG_FIELDS)[number];

/**
 * The patch that moves `flag` to `fields`, compared on `names`: by default the
 * fields present in `fields`. A name whose value is absent from `fields` is
 * patched to `undefined`, which clears the stored field.
 */
function changedFields(
  flag: Doc<"flags">,
  fields: Partial<Pick<Doc<"flags">, FlagField>>,
  names: readonly FlagField[] = FLAG_FIELDS.filter((name) => name in fields),
): Partial<Doc<"flags">> {
  const patch: Partial<Doc<"flags">> = {};
  for (const name of names) {
    if (!sameValue(flag[name], fields[name])) {
      Object.assign(patch, { [name]: fields[name] });
    }
  }
  return patch;
}

async function patchIfChanged(
  ctx: MutationCtx,
  flag: Doc<"flags">,
  patch: Partial<Doc<"flags">>,
): Promise<void> {
  if (Object.keys(patch).length > 0) {
    await ctx.db.patch("flags", flag._id, { ...patch, updatedAt: Date.now() });
  }
}

/** Throws the component's single code-tagged error. Returns `never` so callers
 * narrow the flag to non-null after the guard. */
function flagNotFound(): never {
  throw new Error("FLAG_NOT_FOUND");
}

/**
 * Create a flag, or fully replace its definition if the key already exists
 * (value, description, variants, rules, rollout). Status is preserved on update.
 */
export const define = mutation({
  args: {
    description: v.optional(v.string()),
    key: v.string(),
    rollout: v.optional(rollout),
    rules: v.optional(v.array(rule)),
    value: variantValue,
    variants: v.optional(v.array(variant)),
  },
  handler: async (ctx, args) => {
    assertNonEmpty({ key: args.key });
    assertValidKey(args.key);
    assertRollouts([args.rollout], args.rules);
    const { key, ...definition } = args;
    const existing = await findByKey(ctx, key);
    if (existing !== null) {
      // Compare every definition field, so a redefinition clears the omitted ones.
      await patchIfChanged(
        ctx,
        existing,
        changedFields(existing, definition, FLAG_FIELDS),
      );
      return existing._id;
    }
    const now = Date.now();
    return await ctx.db.insert("flags", {
      ...definition,
      createdAt: now,
      key,
      status: "active",
      updatedAt: now,
    });
  },
  returns: v.id("flags"),
});

/**
 * Partially update a flag: patch the supplied fields alone (the opposite of
 * `define`, which fully replaces). Omitted fields are left untouched, so
 * re-sending one field never wipes rules/rollout/variants.
 */
export const update = mutation({
  args: {
    description: v.optional(v.string()),
    key: v.string(),
    rollout: v.optional(rollout),
    rules: v.optional(v.array(rule)),
    value: v.optional(variantValue),
    variants: v.optional(v.array(variant)),
  },
  handler: async (ctx, args) => {
    assertNonEmpty({ key: args.key });
    assertRollouts([args.rollout], args.rules);
    const flag = await findByKey(ctx, args.key);
    if (flag === null) {
      flagNotFound();
    }
    const fields: Parameters<typeof changedFields>[1] = {};
    for (const name of FLAG_FIELDS) {
      if (args[name] !== undefined) {
        Object.assign(fields, { [name]: args[name] });
      }
    }
    await patchIfChanged(ctx, flag, changedFields(flag, fields));
    return null;
  },
  returns: v.null(),
});

async function setValue(
  ctx: MutationCtx,
  key: string,
  value: boolean,
): Promise<void> {
  assertNonEmpty({ key });
  const flag = await findByKey(ctx, key);
  if (flag === null) {
    flagNotFound();
  }
  await patchIfChanged(ctx, flag, changedFields(flag, { value }));
}

/** Turn a boolean flag on (set its value to `true`). */
export const enable = mutation({
  args: { key: v.string() },
  handler: async (ctx, args) => {
    await setValue(ctx, args.key, true);
    return null;
  },
  returns: v.null(),
});

/** Turn a boolean flag off (set its value to `false`). */
export const disable = mutation({
  args: { key: v.string() },
  handler: async (ctx, args) => {
    await setValue(ctx, args.key, false);
    return null;
  },
  returns: v.null(),
});

async function setStatus(
  ctx: MutationCtx,
  key: string,
  status: "active" | "archived",
): Promise<void> {
  assertNonEmpty({ key });
  const flag = await findByKey(ctx, key);
  if (flag === null) {
    flagNotFound();
  }
  if (flag.status !== status) {
    await ctx.db.patch("flags", flag._id, { status, updatedAt: Date.now() });
  }
}

/** Archive a flag: reversible retirement. Evaluation skips targeting and serves
 * the flag's base value with reason `disabled`. */
export const archive = mutation({
  args: { key: v.string() },
  handler: async (ctx, args) => {
    await setStatus(ctx, args.key, "archived");
    return null;
  },
  returns: v.null(),
});

/** Restore an archived flag to active. */
export const restore = mutation({
  args: { key: v.string() },
  handler: async (ctx, args) => {
    await setStatus(ctx, args.key, "active");
    return null;
  },
  returns: v.null(),
});

/** Most overrides read per transaction, well inside Convex's per-function
 * document read and write counts. */
const OVERRIDE_BATCH = 4000;

/**
 * Most bytes of overrides one page reads. Override values and subject refs have
 * no size cap, so the page also ends once it has read this much: Convex then
 * returns at most this plus one row (at most 1 MiB, its document limit),
 * whatever it prefetches. Deleting a row reads it again, so a transaction reads
 * at most about 10 MiB and writes about 5 MiB, under Convex's 16 MiB limits.
 */
const OVERRIDE_PAGE_BYTES = 4 * 1024 * 1024;

/**
 * Delete one page of a removed flag's overrides, and schedule the next page if
 * there is one. If the key was defined again meanwhile, overrides set on the
 * new flag are kept.
 */
async function deleteOverridesPage(
  ctx: MutationCtx,
  key: string,
  cursor: null | string,
): Promise<void> {
  const flag = await findByKey(ctx, key);
  const page = await ctx.db
    .query("overrides")
    .withIndex("by_key_subject", (q) => q.eq("key", key))
    .paginate({
      cursor,
      maximumBytesRead: OVERRIDE_PAGE_BYTES,
      numItems: OVERRIDE_BATCH,
    });
  for (const override of page.page) {
    if (isStaleOverride(override, flag)) {
      await ctx.db.delete("overrides", override._id);
    }
  }
  if (!page.isDone) {
    await ctx.scheduler.runAfter(0, internal.mutations.removeOverrides, {
      cursor: page.continueCursor,
      key,
    });
  }
}

/** Follow-up to `remove`: deletes the next page of a removed flag's overrides. */
export const removeOverrides = internalMutation({
  args: { cursor: v.string(), key: v.string() },
  handler: async (ctx, args) => {
    await deleteOverridesPage(ctx, args.key, args.cursor);
    return null;
  },
  returns: v.null(),
});

/** Permanently delete a flag and any per-subject overrides it owns. An empty
 * key is accepted (unlike every other mutation) so a row stored with key `""`
 * before keys were validated can still be deleted. The flag row and the first
 * `OVERRIDE_BATCH` overrides, or `OVERRIDE_PAGE_BYTES` of them if that comes
 * first, go at once; any more are deleted by scheduled follow-up mutations, so
 * a flag with any number of overrides, of any size, can be removed. */
export const remove = mutation({
  args: { key: v.string() },
  handler: async (ctx, args) => {
    const flag = await findByKey(ctx, args.key);
    if (flag === null) {
      flagNotFound();
    }
    await ctx.db.delete("flags", flag._id);
    await deleteOverridesPage(ctx, args.key, null);
    return null;
  },
  returns: v.null(),
});

/** Force a flag's value for one subject. The flag must exist. */
export const setOverride = mutation({
  args: { key: v.string(), subjectRef: v.string(), value: variantValue },
  handler: async (ctx, args) => {
    assertNonEmpty({ key: args.key, subjectRef: args.subjectRef });
    const flag = await findByKey(ctx, args.key);
    if (flag === null) {
      flagNotFound();
    }
    const existing = await ctx.db
      .query("overrides")
      .withIndex("by_key_subject", (q) =>
        q.eq("key", args.key).eq("subjectRef", args.subjectRef),
      )
      .unique();
    if (existing !== null && !isStaleOverride(existing, flag)) {
      if (!Object.is(existing.value, args.value)) {
        await ctx.db.patch("overrides", existing._id, { value: args.value });
      }
    } else {
      if (existing !== null) {
        // Left by a removed flag of this key and not yet cleaned up.
        await ctx.db.delete("overrides", existing._id);
      }
      await ctx.db.insert("overrides", {
        createdAt: Date.now(),
        key: args.key,
        subjectRef: args.subjectRef,
        value: args.value,
      });
    }
    return null;
  },
  returns: v.null(),
});

/** Clear a subject's override for a flag. No-op if none exists. */
export const clearOverride = mutation({
  args: { key: v.string(), subjectRef: v.string() },
  handler: async (ctx, args) => {
    assertNonEmpty({ key: args.key, subjectRef: args.subjectRef });
    const existing = await ctx.db
      .query("overrides")
      .withIndex("by_key_subject", (q) =>
        q.eq("key", args.key).eq("subjectRef", args.subjectRef),
      )
      .unique();
    if (existing !== null) {
      await ctx.db.delete("overrides", existing._id);
    }
    return null;
  },
  returns: v.null(),
});
