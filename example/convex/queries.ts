import { v } from "convex/values";

import {
  evalContext,
  evaluation,
  flagFields,
  flagStatus,
  variantValue,
} from "../../src/component/validators.js";

import { query } from "./_generated/server.js";
import { flags } from "./clients";

/**
 * A flag document as the client returns it to the host: the component's id is
 * an opaque string here, since the host has no `flags` table.
 */
const flagView = v.object({
  _creationTime: v.number(),
  _id: v.string(),
  ...flagFields,
  status: flagStatus,
});

export const get = query({
  args: { key: v.string() },
  handler: (ctx, args) => flags.get(ctx, args.key),
  returns: v.union(flagView, v.null()),
});

export const list = query({
  args: {},
  handler: (ctx) => flags.list(ctx),
  returns: v.array(flagView),
});

export const evaluate = query({
  args: {
    context: v.optional(evalContext),
    default: v.optional(variantValue),
    key: v.string(),
  },
  handler: (ctx, { key, ...options }) => flags.evaluate(ctx, key, options),
  returns: evaluation,
});

export const variantOf = query({
  args: { context: v.optional(evalContext), key: v.string() },
  handler: (ctx, { key, ...options }) => flags.variant(ctx, key, options),
  returns: variantValue,
});

export const isEnabled = query({
  args: { context: v.optional(evalContext), key: v.string() },
  handler: (ctx, args) => flags.isEnabled(ctx, args.key, args.context),
  returns: v.boolean(),
});

export const all = query({
  args: { context: v.optional(evalContext) },
  handler: (ctx, args) => flags.all(ctx, args.context),
  returns: v.record(v.string(), evaluation),
});
