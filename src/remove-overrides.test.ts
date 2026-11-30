/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "./component/_generated/api.js";
import schema from "./component/schema.js";

const modules = import.meta.glob("./component/**/*.ts");

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

test("remove() deletes a flag with more overrides than one transaction can write", async () => {
  // transactionLimits: convex-test enforces Convex's read/write limits (16k writes), so
  // deleting all 18000 overrides in the remove transaction would fail.
  const t = convexTest({ schema, modules, transactionLimits: true });
  await t.mutation(api.mutations.define, { key: "beta", value: false });
  for (let batch = 0; batch < 9; batch++) {
    await t.run(async (ctx) => {
      for (let i = 0; i < 2000; i++) {
        await ctx.db.insert("overrides", {
          key: "beta",
          subjectRef: `user-${batch}-${i}`,
          value: true,
          createdAt: 0,
        });
      }
    });
  }
  await t.mutation(api.mutations.remove, { key: "beta" });
  expect(await t.query(api.queries.get, { key: "beta" })).toBeNull();

  // Re-defined before the follow-up batches run: overrides set on the new flag are
  // kept, including one for a subject whose old override is not deleted yet.
  await t.mutation(api.mutations.define, { key: "beta", value: false });
  await t.mutation(api.mutations.setOverride, { key: "beta", subjectRef: "user-new", value: true });
  await t.mutation(api.mutations.setOverride, { key: "beta", subjectRef: "user-8-1999", value: true });

  // Before cleanup finishes, the old flag's overrides (still stored) never apply.
  const stale = { key: "beta", context: { subjectRef: "user-5-5" } };
  expect(await t.query(api.queries.evaluate, stale)).toEqual({ value: false, reason: "flag" });
  expect((await t.query(api.queries.all, { context: stale.context })).beta).toEqual({
    value: false,
    reason: "flag",
  });
  expect(await t.run(async (ctx) => (await ctx.db.query("overrides").collect()).length)).toBeGreaterThan(4000);

  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const left = await t.run(async (ctx) =>
    (await ctx.db.query("overrides").collect()).map((o) => o.subjectRef).sort(),
  );
  expect(left).toEqual(["user-8-1999", "user-new"]);
  const context = (subjectRef: string) => ({ key: "beta", context: { subjectRef } });
  expect(await t.query(api.queries.evaluate, context("user-0-0"))).toEqual({ value: false, reason: "flag" });
  expect(await t.query(api.queries.evaluate, context("user-8-1999"))).toEqual({
    value: true,
    reason: "override",
  });
}, 120_000);

test("an override stored before its flag exists is ignored until setOverride sets it again", async () => {
  // As after a data import that loads overrides before flags, or a hand-inserted row.
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    await ctx.db.insert("overrides", { key: "beta", subjectRef: "u", value: true, createdAt: 0 });
  });
  await t.mutation(api.mutations.define, { key: "beta", value: false });
  const args = { key: "beta", context: { subjectRef: "u" } };
  expect(await t.query(api.queries.evaluate, args)).toEqual({ value: false, reason: "flag" });
  expect((await t.query(api.queries.all, { context: args.context })).beta).toEqual({
    value: false,
    reason: "flag",
  });

  await t.mutation(api.mutations.setOverride, { key: "beta", subjectRef: "u", value: true });
  expect(await t.query(api.queries.evaluate, args)).toEqual({ value: true, reason: "override" });
  expect(await t.run(async (ctx) => (await ctx.db.query("overrides").collect()).length)).toBe(1);
});

test("remove() deletes large overrides without hitting the read limit", async () => {
  // 4,000 overrides of about 5 KB hold about 20 MB, more than Convex's 16 MiB read limit
  // for one transaction, but no more rows than one remove transaction takes.
  const t = convexTest({ schema, modules, transactionLimits: true });
  await t.mutation(api.mutations.define, { key: "beta", value: "" });
  const value = "x".repeat(5_000);
  for (let batch = 0; batch < 4; batch++) {
    await t.run(async (ctx) => {
      for (let i = 0; i < 1000; i++) {
        await ctx.db.insert("overrides", {
          key: "beta",
          subjectRef: `user-${batch}-${i}`,
          value,
          createdAt: 0,
        });
      }
    });
  }
  await t.mutation(api.mutations.remove, { key: "beta" });
  expect(await t.query(api.queries.get, { key: "beta" })).toBeNull();
  // The first transaction stopped at its byte budget; follow-ups delete the rest.
  expect(await t.run(async (ctx) => await ctx.db.query("overrides").first())).not.toBeNull();
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await t.run(async (ctx) => await ctx.db.query("overrides").first())).toBeNull();
}, 120_000);
