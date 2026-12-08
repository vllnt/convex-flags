import { createElement } from "react";

import { makeFunctionReference } from "convex/server";
import { renderToString } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";

import { type AllRef, type EvaluateRef, useFlag, useFlags } from "./index.js";

/** Renders `hook` once inside a real React component and returns what it returned. */
function renderHook<T>(hook: () => T): { result: { current: T } } {
  const result = {} as { current: T };
  function probe(): null {
    result.current = hook();
    // eslint-disable-next-line unicorn/no-null -- a React component renders nothing by returning null
    return null;
  }
  renderToString(createElement(probe));
  return { result };
}

const { useQuerySpy } = vi.hoisted(() => ({ useQuerySpy: vi.fn() }));
vi.mock("convex/react", () => ({ useQuery: useQuerySpy }));

const evalRef: EvaluateRef = makeFunctionReference<"query">("flags:evaluate");
const allRef: AllRef = makeFunctionReference<"query">("flags:all");

beforeEach(() => {
  useQuerySpy.mockReset();
  useQuerySpy.mockReturnValue({ reason: "flag", value: true });
});

test("useFlag forwards key + context + default and returns the query result", () => {
  const { result } = renderHook(() =>
    useFlag(evalRef, "new-checkout", {
      context: { attributes: { plan: "pro" }, subjectRef: "u1" },
      default: "off",
    }),
  );
  expect(useQuerySpy).toHaveBeenCalledWith(evalRef, {
    context: { attributes: { plan: "pro" }, subjectRef: "u1" },
    default: "off",
    key: "new-checkout",
  });
  expect(result.current).toEqual({ reason: "flag", value: true });
});

test("useFlag works with no options", () => {
  renderHook(() => useFlag(evalRef, "k"));
  expect(useQuerySpy).toHaveBeenCalledWith(evalRef, {
    context: undefined,
    default: undefined,
    key: "k",
  });
});

test("useFlags forwards context", () => {
  useQuerySpy.mockReturnValue({ k: { reason: "flag", value: true } });
  const { result } = renderHook(() => useFlags(allRef, { subjectRef: "u1" }));
  expect(useQuerySpy).toHaveBeenCalledWith(allRef, {
    context: { subjectRef: "u1" },
  });
  expect(result.current).toEqual({ k: { reason: "flag", value: true } });
});

test("useFlags works with no context", () => {
  renderHook(() => useFlags(allRef));
  expect(useQuerySpy).toHaveBeenCalledWith(allRef, { context: undefined });
});
