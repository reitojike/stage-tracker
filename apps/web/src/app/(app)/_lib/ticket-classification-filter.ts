import type { SupabaseClient } from "@supabase/supabase-js";
import type { EventClassification, EventId } from "@stage-tracker/domain";
import type { Database } from "@/lib/data/database.types";
import { listEventClassificationsByIds, toReadErrorVariant } from "@/lib/data";
import {
  isCatalogFilterSelectionActive,
  matchesCatalogFilter,
  type CatalogFilterOptions,
  type CatalogFilterSelection,
  type CatalogFilterSubject,
} from "../catalog/_lib/catalog-filters";
import { loadCatalogFilterOptions } from "../catalog/_lib/catalog-loader";

/**
 * `/tickets` とホームの申し込み期限に、`/catalog` と同じ Spec 011 の分類
 * 絞り込みを適用するための読み込みと照合（Issue #1140）。
 *
 * 選択肢（option universe）は `/catalog` と同じ `loadCatalogFilterOptions`
 * で catalog 全体から読み、各受付の行は親 Event の explicit な分類と
 * Event-level の venue で `matchesCatalogFilter` に照合する。
 *
 * `/catalog` と同じく「絞り込みの読み取り失敗は絞り込み UI だけを劣化させ、
 * 一覧自体は表示する」。そのため一覧の `BlockState` とは混ぜず、別の結果型
 * として返す。
 */
export type TicketClassificationFilterResult =
  | {
      readonly ok: true;
      readonly options: CatalogFilterOptions;
      /** event id -> explicit classification。plain object なので Server
       * Component から Client Component へそのまま渡せる。 */
      readonly classificationByEventId: Readonly<
        Record<string, TicketEventClassification>
      >;
    }
  | { readonly ok: false; readonly variant: "unavailable" | "error" };

export type TicketEventClassification = Pick<
  EventClassification,
  "genre" | "groupIds"
>;

export async function loadTicketClassificationFilter(
  supabase: SupabaseClient<Database>,
  eventIds: readonly EventId[],
): Promise<TicketClassificationFilterResult> {
  const uniqueEventIds = [...new Set(eventIds)];
  const [optionsResult, classificationsResult] = await Promise.all([
    loadCatalogFilterOptions(supabase),
    listEventClassificationsByIds(supabase, uniqueEventIds),
  ]);
  if (!optionsResult.ok) {
    return { ok: false, variant: optionsResult.variant };
  }
  if (!classificationsResult.ok) {
    return {
      ok: false,
      variant: toReadErrorVariant(classificationsResult.error.kind),
    };
  }
  const classificationByEventId: Record<string, TicketEventClassification> = {};
  for (const classification of classificationsResult.value) {
    classificationByEventId[classification.eventId] = {
      genre: classification.genre,
      groupIds: classification.groupIds,
    };
  }
  return {
    ok: true,
    options: optionsResult.options,
    classificationByEventId,
  };
}

/** 分類の読み取り結果に無い Event は「分類なし」として扱う（Spec 011
 * CF-005/CF-010: 推測で hit させない）。 */
const UNCLASSIFIED: TicketEventClassification = { genre: null, groupIds: [] };

export interface TicketFilterRowKey {
  readonly eventId: string;
  readonly eventVenue: string | null;
}

function ticketFilterSubject(
  row: TicketFilterRowKey,
  classificationByEventId: Readonly<Record<string, TicketEventClassification>>,
): CatalogFilterSubject {
  return {
    event: { venue: row.eventVenue },
    classification: classificationByEventId[row.eventId] ?? UNCLASSIFIED,
  };
}

/**
 * 受付の行を適用中の条件で絞り込む。絞り込みを読めなかった場合
 * （`ok: false`）や条件が未選択の場合は、そのまま全行を返す。
 */
export function filterTicketRowsByClassification<T>(
  rows: readonly T[],
  rowKey: (row: T) => TicketFilterRowKey,
  selection: CatalogFilterSelection,
  filter: TicketClassificationFilterResult,
): readonly T[] {
  if (!filter.ok || !isCatalogFilterSelectionActive(selection)) {
    return rows;
  }
  return rows.filter((row) =>
    matchesCatalogFilter(
      ticketFilterSubject(rowKey(row), filter.classificationByEventId),
      selection,
      filter.options,
    ),
  );
}
