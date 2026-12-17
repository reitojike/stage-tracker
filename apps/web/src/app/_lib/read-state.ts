import {
  classifyReadResult,
  toReadErrorVariant,
  type ReadResult,
  type ReadState,
} from "@/lib/data";
import { UNKNOWN_RETRY_HINT_JA } from "@/lib/user-facing-copy";

export type BlockState<T> = ReadState<T>;
export const READ_FAILURE_RETRY_HINT_JA = UNKNOWN_RETRY_HINT_JA;
export type PartState =
  | { readonly ok: true }
  | { readonly ok: false; readonly variant: "unavailable" | "error" };

function classifyPart<A>(result: ReadResult<A>): PartState {
  return result.ok
    ? { ok: true }
    : { ok: false, variant: toReadErrorVariant(result.error.kind) };
}

/**
 * Classifies a block backed by exactly 1 read - `T` need not be an array
 * (unlike `@/lib/data`'s `classifyListReadResult`), so this also covers a
 * block whose display shape is a transform of the raw read (e.g. a filtered/
 * sorted subset). A thin wrapper over `@/lib/data`'s `classifyReadResult` -
 * the single canonical classification primitive (PR #381 review finding 3).
 */
export function classifyBlock1<A, T>(
  a: ReadResult<A>,
  build: (a: A) => T,
  isEmpty: (data: T) => boolean,
): BlockState<T> {
  return classifyReadResult(a, build, isEmpty);
}

/**
 * The result of classifying a block that merges 2 independent **list**
 * reads (`classifyMergedListBlock2`). Extends the usual `unavailable`/
 * `error`/`empty`/`populated` 4-way split with a 5th `partial` variant for
 * exactly 1 read failing: `data` is still built from whichever read(s)
 * succeeded (so the surviving read's items keep rendering), but the variant
 * is deliberately **not** `empty`, even when the surviving read's own data
 * happens to be empty - see `classifyMergedListBlock2`'s docstring for why
 * collapsing that case into `empty` is exactly the bug this type exists to
 * prevent. `a`/`b` are the 2 reads' own `PartState`s (in the same order as
 * the arguments passed to `classifyMergedListBlock2`), so a screen can tell
 * *which* side failed and render that side's own failure copy next to the
 * surviving side's real data.
 */
export type MergedListBlockState<T> =
  | { readonly variant: "unavailable" }
  | { readonly variant: "error" }
  | { readonly variant: "empty" }
  | { readonly variant: "populated"; readonly data: T }
  | {
      readonly variant: "partial";
      readonly data: T;
      readonly a: PartState;
      readonly b: PartState;
    };

/**
 * Classifies a block that merges 2 independent **list** reads into one
 * displayed list.
 *
 * P4 applied at read granularity here means: if exactly 1 of the 2 reads
 * fails, the block still renders using the surviving read's items alone
 * (`build` is called with the failed side's fallback treated as `[]`) rather
 * than hiding everything because of an unrelated read's failure - this is
 * the concrete fix for PR #381 review finding 1 (the block previously
 * failed outright whenever *either* read failed, contradicting both this
 * combinator's own callers' doc comments).
 *
 * When exactly 1 read fails, this reports `variant: "partial"` -
 * deliberately never `"empty"`, even if the surviving read's own data is an
 * empty array (PR #381 P4 follow-up review finding: the previous version
 * called `isEmpty` on the merged data regardless of whether both reads
 * actually succeeded, so "1 read failed + the other read genuinely returned
 * 0 rows" was indistinguishable from "both reads returned 0 rows" - a real
 * read failure disappeared into the exact same `empty` StatePanel a
 * caller would see with no failure at all). `isEmpty` is only ever called
 * when **both** reads succeed, which is the only case where "empty" is an
 * honestly-earned claim. Only when *both* reads fail does the block report a
 * failure - arbitrarily but deterministically classified from `a`'s error
 * kind, since there is no data to show at all in that case.
 */
export function classifyMergedListBlock2<A, B, T>(
  a: ReadResult<readonly A[]>,
  b: ReadResult<readonly B[]>,
  build: (a: readonly A[], b: readonly B[]) => T,
  isEmpty: (data: T) => boolean,
): MergedListBlockState<T> {
  if (!a.ok && !b.ok) {
    return { variant: toReadErrorVariant(a.error.kind) };
  }
  if (!a.ok || !b.ok) {
    const data = build(a.ok ? a.value : [], b.ok ? b.value : []);
    return {
      variant: "partial",
      data,
      a: classifyPart(a),
      b: classifyPart(b),
    };
  }
  const data = build(a.value, b.value);
  return isEmpty(data) ? { variant: "empty" } : { variant: "populated", data };
}
