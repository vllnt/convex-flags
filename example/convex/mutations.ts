import { v } from "convex/values";

import {
  rollout,
  rule,
  variant,
  variantValue,
} from "../../src/component/validators.js";

import { mutation } from "./_generated/server.js";
import { flags } from "./clients";

export const define = mutation({
  args: {
    description: v.optional(v.string()),
    key: v.string(),
    rollout: v.optional(rollout),
    rules: v.optional(v.array(rule)),
    value: variantValue,
    variants: v.optional(v.array(variant)),
  },
  handler: (ctx, args) => flags.define(ctx, args),
  returns: v.string(),
});

export const update = mutation({
  args: {
    description: v.optional(v.string()),
    key: v.string(),
    rollout: v.optional(rollout),
    rules: v.optional(v.array(rule)),
    value: v.optional(variantValue),
    variants: v.optional(v.array(variant)),
  },
  handler: (ctx, { key, ...patch }) => flags.update(ctx, key, patch),
  returns: v.null(),
});

export const enable = mutation({
  args: { key: v.string() },
  handler: (ctx, args) => flags.enable(ctx, args.key),
  returns: v.null(),
});

export const disable = mutation({
  args: { key: v.string() },
  handler: (ctx, args) => flags.disable(ctx, args.key),
  returns: v.null(),
});

export const archive = mutation({
  args: { key: v.string() },
  handler: (ctx, args) => flags.archive(ctx, args.key),
  returns: v.null(),
});

export const restore = mutation({
  args: { key: v.string() },
  handler: (ctx, args) => flags.restore(ctx, args.key),
  returns: v.null(),
});

export const remove = mutation({
  args: { key: v.string() },
  handler: (ctx, args) => flags.remove(ctx, args.key),
  returns: v.null(),
});

export const setOverride = mutation({
  args: { key: v.string(), subjectRef: v.string(), value: variantValue },
  handler: (ctx, args) =>
    flags.setOverride(ctx, args.key, args.subjectRef, args.value),
  returns: v.null(),
});

export const clearOverride = mutation({
  args: { key: v.string(), subjectRef: v.string() },
  handler: (ctx, args) => flags.clearOverride(ctx, args.key, args.subjectRef),
  returns: v.null(),
});
