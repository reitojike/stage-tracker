import { err, ok } from "@stage-tracker/domain";
import { describe, expect, it } from "vitest";
import { classifyBlock1, classifyMergedListBlock2 } from "./read-state";

describe("classifyBlock1", () => {
  it("is populated when the read succeeds with non-empty built data", () => {
    const state = classifyBlock1(
      ok([1, 2, 3]),
      (a) => a.map((n) => n * 2),
      (data) => data.length === 0,
    );
    expect(state).toEqual({ variant: "populated", data: [2, 4, 6] });
  });

  it("is empty when the read succeeds but the built data is empty", () => {
    const state = classifyBlock1(
      ok<number[]>([]),
      (a) => a,
      (data) => data.length === 0,
    );
    expect(state).toEqual({ variant: "empty" });
  });

  it("maps permission-denied to unavailable, not error, without a message field", () => {
    const state = classifyBlock1(
      err({ kind: "permission-denied", message: "denied" } satisfies {
        kind: "permission-denied";
        message: string;
      }),
      (a: number[]) => a,
      (data) => data.length === 0,
    );
    expect(state).toEqual({ variant: "unavailable" });
  });

  it("maps failure to error, without a message field", () => {
    const state = classifyBlock1(
      err({ kind: "failure", message: "boom" } satisfies {
        kind: "failure";
        message: string;
      }),
      (a: number[]) => a,
      (data) => data.length === 0,
    );
    expect(state).toEqual({ variant: "error" });
  });
});

/**
 * A failed read must not hide the other list.
 *
 * PR #381 P4 follow-up review finding 1 (this Task): a single failed read
 * must also not be silently reported as `"empty"` merely because the
 * *surviving* read happens to have 0 rows of its own - that is still a real,
 * unresolved failure, not confirmed emptiness. `classifyMergedListBlock2`
 * reports that combination as `"partial"` (carrying both reads' `PartState`s
 * and whatever data the surviving read produced), never `"empty"`.
 */
describe("classifyMergedListBlock2", () => {
  it("is populated from both lists merged when both succeed", () => {
    const state = classifyMergedListBlock2(
      ok(["a"]),
      ok(["b"]),
      (a, b) => [...a, ...b],
      (data) => data.length === 0,
    );
    expect(state).toEqual({ variant: "populated", data: ["a", "b"] });
  });

  it("reports partial (not populated/empty) with the surviving read's data when the first read fails alone", () => {
    let buildCalled = false;
    const state = classifyMergedListBlock2(
      err({ kind: "unauthenticated", message: "no session" } satisfies {
        kind: "unauthenticated";
        message: string;
      }),
      ok(["b"]),
      (a: readonly string[], b: readonly string[]) => {
        buildCalled = true;
        return [...a, ...b];
      },
      (data) => data.length === 0,
    );
    expect(state).toEqual({
      variant: "partial",
      data: ["b"],
      a: { ok: false, variant: "unavailable" },
      b: { ok: true },
    });
    expect(buildCalled).toBe(true);
  });

  it("reports partial (not populated/empty) with the surviving read's data when the second read fails alone", () => {
    const state = classifyMergedListBlock2(
      ok(["a"]),
      err({ kind: "failure", message: "boom" } satisfies {
        kind: "failure";
        message: string;
      }),
      (a: readonly string[], b: readonly string[]) => [...a, ...b],
      (data) => data.length === 0,
    );
    expect(state).toEqual({
      variant: "partial",
      data: ["a"],
      a: { ok: true },
      b: { ok: false, variant: "error" },
    });
  });

  it("is empty (not a failure) when both reads succeed with 0 rows", () => {
    const state = classifyMergedListBlock2(
      ok<string[]>([]),
      ok<string[]>([]),
      (a, b) => [...a, ...b],
      (data) => data.length === 0,
    );
    expect(state).toEqual({ variant: "empty" });
  });

  it("is partial, never empty, when the surviving read succeeds with 0 rows and the other read fails - a real failure must not disappear into the same panel as a confirmed 0-row empty state", () => {
    const state = classifyMergedListBlock2(
      ok<string[]>([]),
      err({ kind: "failure", message: "boom" } satisfies {
        kind: "failure";
        message: string;
      }),
      (a, b) => [...a, ...b],
      (data) => data.length === 0,
    );
    expect(state.variant).not.toBe("empty");
    expect(state).toEqual({
      variant: "partial",
      data: [],
      a: { ok: true },
      b: { ok: false, variant: "error" },
    });
  });

  it("reports a failure only when both reads fail", () => {
    const state = classifyMergedListBlock2(
      err({ kind: "permission-denied", message: "denied" } satisfies {
        kind: "permission-denied";
        message: string;
      }),
      err({ kind: "failure", message: "boom" } satisfies {
        kind: "failure";
        message: string;
      }),
      (a: readonly string[], b: readonly string[]) => [...a, ...b],
      (data) => data.length === 0,
    );
    expect(state).toEqual({ variant: "unavailable" });
  });
});
