// 2026-12-19 の本番確認で、年末週（12/24〜12/30）に重なる未取消イベントは26件だった。
export const EVENT_MATCH_LIMIT = 100;

export class EventMatchWindowExceededFailure extends Error {
  constructor() {
    super("Bounded Event match window exceeded");
    this.name = "EventMatchWindowExceededFailure";
  }
}

export function requireCompleteEventMatchWindow<T>(
  rows: readonly T[],
): readonly T[] {
  if (rows.length > EVENT_MATCH_LIMIT) {
    throw new EventMatchWindowExceededFailure();
  }
  return rows;
}
