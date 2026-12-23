import type { SupabaseClient } from "@supabase/supabase-js";
import {
  err,
  eventIdSchema,
  groupIdSchema,
  ok,
  type Event,
  type EventClassification,
  type EventId,
  type Genre,
  type Group,
  type GroupId,
  type Occurrence,
  type Result,
  type TokyoCalendarDate,
} from "@stage-tracker/domain";
import type { Database } from "../database.types";
import {
  mapEventRow,
  mapOccurrenceRow,
  type EventRow,
  type OccurrenceRow,
} from "../mappers/eventRow";
import {
  mapGenreRow,
  mapGroupRow,
  type GenreRow,
  type GroupRow,
} from "../mappers/classificationRow";
import { mapRows } from "../row-mapping";
import { readError } from "../read-error";
import type { ReadResult } from "../read-result";
import { runSupabaseSelect } from "../supabase-select";
import { runPagedSupabaseSelect } from "../paged-select";

/**
 * PR #381 review finding 1: 各 read はここで `client` を
 * `SupabaseClient<Database>` として受け取ることで、`.from(table)`/
 * `.select(query)` の table 名・column 名・embed 先の relationship を
 * 生成済み `Database` 型（`../database.types.ts`）に対して検査させる。
 * 個々の query はもう手書き `XxxRow` interface へ `overrideTypes()` で
 * 型を強制しない（詳細はこの Task の報告を参照）。`EventRow`/
 * `OccurrenceRow`/`GenreRow`/`GroupRow` 自体は変更していないが、
 * 実際に流れてくる行はこの select の実型（`Database` 由来で
 * migration 変更を検知できる）であり、それらの hand-written interface は
 * 「読み取る最小限の列」を表す下限 shape として引き続き機能する
 * （実際の行がその列を含まなくなった場合は、この関数の戻り値の型
 * 自体が壊れて typecheck が失敗する）。
 */

export interface EventCatalogSummaryRow extends EventRow {
  readonly genres: GenreRow | null;
  readonly event_groups: readonly { readonly group_id: string }[];
}

export interface EventCatalogRow extends EventCatalogSummaryRow {
  readonly event_occurrences: readonly OccurrenceRow[];
}

export interface EventCatalogEntry {
  readonly event: Event;
  readonly occurrences: readonly Occurrence[];
  readonly classification: EventClassification;
}

interface EventClassificationEmbedRow {
  readonly id: string;
  readonly genres: GenreRow | null;
  readonly event_groups: readonly { readonly group_id: string }[];
}

function mapEventClassificationFacets(
  row: EventClassificationEmbedRow,
): Result<Pick<EventClassification, "genre" | "groupIds">, string> {
  let genre: Genre | null = null;
  if (row.genres !== null) {
    const genreResult = mapGenreRow(row.genres);
    if (!genreResult.ok) {
      return genreResult;
    }
    genre = genreResult.value;
  }

  const groupIds: GroupId[] = [];
  for (const eventGroupRow of row.event_groups) {
    const parsed = groupIdSchema.safeParse(eventGroupRow.group_id);
    if (!parsed.success) {
      return err(
        `Invalid event_groups row (event_id=${row.id}): ${parsed.error.message}`,
      );
    }
    groupIds.push(parsed.data);
  }

  return ok({ genre, groupIds });
}

function mapEventCatalogSummaryRow(
  row: EventCatalogSummaryRow,
): Result<EventCatalogEntry, string> {
  const eventResult = mapEventRow(row);
  if (!eventResult.ok) {
    return eventResult;
  }

  const facetsResult = mapEventClassificationFacets(row);
  if (!facetsResult.ok) {
    return facetsResult;
  }

  return ok({
    event: eventResult.value,
    occurrences: [],
    classification: { eventId: eventResult.value.id, ...facetsResult.value },
  });
}

function mapEventCatalogRow(
  row: EventCatalogRow,
): Result<EventCatalogEntry, string> {
  const summaryResult = mapEventCatalogSummaryRow(row);
  if (!summaryResult.ok) {
    return summaryResult;
  }

  const occurrences: Occurrence[] = [];
  for (const occurrenceRow of row.event_occurrences) {
    const occurrenceResult = mapOccurrenceRow(occurrenceRow);
    if (!occurrenceResult.ok) {
      return occurrenceResult;
    }
    occurrences.push(occurrenceResult.value);
  }

  return ok({
    ...summaryResult.value,
    occurrences,
  });
}

function mapEventClassificationRow(
  row: EventClassificationEmbedRow,
): Result<EventClassification, string> {
  const eventId = eventIdSchema.safeParse(row.id);
  if (!eventId.success) {
    return err(`Invalid events row (id=${row.id}): ${eventId.error.message}`);
  }
  const facetsResult = mapEventClassificationFacets(row);
  if (!facetsResult.ok) {
    return facetsResult;
  }
  return ok({ eventId: eventId.data, ...facetsResult.value });
}

export interface TokyoCalendarDateRange {
  readonly startsOn: TokyoCalendarDate;
  readonly endsOn: TokyoCalendarDate;
}

/**
 * `/catalog` の月表示が必要とする read
 * Event range semantics follow Spec 005; `listEventCatalogInRange` and the
 * query/read mechanics are data-layer owned。
 *
 * Spec 005's Event-range catalog visibility semantics have two consequences—
 * (a) 期間内に公演回が
 * ある event を引ける、(b) 期間と Event range が重なる event を公演回の
 * 有無にかかわらず引ける——を、単一の Event range overlap フィルタ
 * (`starts_on <= endsOn AND ends_on >= startsOn`) だけで両方満たす。これは
 * 推測ではなく DB invariant から導ける: occurrence の `starts_at` の
 * Asia/Tokyo calendar date は常に親 event の `[starts_on, ends_on]` に
 * 収まる（current schema invariant）ため、「期間内に
 * occurrence がある event」は必然的に「その event の range が期間と
 * 重なる」の部分集合であり、後者のフィルタ一発で両方をカバーできる。
 *
 * `events`/`event_occurrences`/`genres`/`event_groups` はいずれも
 * `using (true)` の shared catalog（current schema/RLS contract）
 * なので、authenticated である限り0件は常に「本当に0件」——unavailable が
 * empty へ化ける余地はない。 *
 * 統合済みの Event（`merged_into_event_id` が設定された統合元、Issue #1166）は
 * 利用者に「中止」として見せないため（Spec 005 EV-027）、この一覧を含む
 * catalog の利用者向け read（一覧・グループ／会場の option・詳細）はすべて
 * `merged_into_event_id is null` に絞る。通常の取消 Event は従来どおり含める。
 */
export async function listEventCatalogInRange(
  client: SupabaseClient<Database>,
  range: TokyoCalendarDateRange,
): Promise<ReadResult<readonly EventCatalogEntry[]>> {
  const query = client
    .from("events")
    .select("*, event_occurrences(*), genres(*), event_groups(group_id)")
    .is("merged_into_event_id", null)
    .lte("starts_on", range.endsOn)
    .gte("ends_on", range.startsOn);

  const rowsResult = await runSupabaseSelect(query);
  if (!rowsResult.ok) {
    return rowsResult;
  }
  return mapRows(rowsResult.value, mapEventCatalogRow);
}

/**
 * `/catalog` の一覧表示（「今後の公演一覧」）が必要とする read。
 * Spec 005 の Event range による visibility と Spec 011 の一覧表示仕様に従い、
 * `ends_on >= today` で今日以降に開催期間が重なる Event（開催中および
 * 0-occurrence Event を含む）を `starts_on` 昇順（同日は `ends_on` 昇順・
 * `id` 昇順で決定的に固定）で全件読む。
 *
 * 一覧表示は Event 単位で、個別 Occurrence は詳細画面で確認するため
 * `event_occurrences` は embed しない。PostgREST の `api.max_rows` による
 * silent truncation を防ぐため `runPagedSupabaseSelect` を使う。
 */
export async function listUpcomingEventCatalog(
  client: SupabaseClient<Database>,
  today: TokyoCalendarDate,
): Promise<ReadResult<readonly EventCatalogEntry[]>> {
  const rowsResult = await runPagedSupabaseSelect((from, to) =>
    client
      .from("events")
      .select("*, genres(*), event_groups(group_id)", { count: "exact" })
      .is("merged_into_event_id", null)
      .gte("ends_on", today)
      .order("starts_on", { ascending: true })
      .order("ends_on", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to),
  );
  if (!rowsResult.ok) {
    return rowsResult;
  }
  return mapRows(rowsResult.value, mapEventCatalogSummaryRow);
}

/**
 * `/catalog` のフィルタ option chain（genre）。catalog 全体で known な
 * values を返す（Spec 011's option-universe semantics: 表示中の月には
 * 限定しない）。`genres` は shared catalog なので0件は常に「本当に0件」。
 */
export async function listCatalogGenres(
  client: SupabaseClient<Database>,
): Promise<ReadResult<readonly Genre[]>> {
  const query = client
    .from("genres")
    .select("*")
    .order("sort_order", { ascending: true });

  const rowsResult = await runSupabaseSelect(query);
  if (!rowsResult.ok) {
    return rowsResult;
  }
  return mapRows(rowsResult.value, mapGenreRow);
}

interface EventGroupGroupRow {
  readonly groups: GroupRow;
}

/**
 * `/catalog` のフィルタ option chain（genre ごとの group）。group の
 * canonical identity は genre へ hard-bind されないが（Spec 011の
 * classification semantics）、「この genre に関連する group」は、その genre
 * の Event に実際に associate されている group から動的に導出する
 * とおり、この読み方は `genreId` にスコープする（M8 で確定した v2 の
 * 不具合の修正 - 旧実装は genre を無視して全 group を返していた）。
 * catalog 全体が対象で、表示中の月には限定しない
 * （Spec 011's option-universe semantics）。
 *
 * `event_groups` の該当行数（group 数ではなく Event-group 関連の延べ数）が
 * `supabase/config.toml` の `api.max_rows` を超えると PostgREST は silently
 * truncate するため、`runPagedSupabaseSelect` で全件読む（レビュー指摘:
 * group 数自体より先にこの延べ数が上限へ達し得る）。
 */
export async function listCatalogGroups(
  client: SupabaseClient<Database>,
  genreId: string,
): Promise<ReadResult<readonly Group[]>> {
  const rowsResult = await runPagedSupabaseSelect<EventGroupGroupRow>(
    (from, to) =>
      client
        .from("event_groups")
        .select("groups(*), events!inner(genre_id)", { count: "exact" })
        .eq("events.genre_id", genreId)
        .is("events.merged_into_event_id", null)
        .order("event_id", { ascending: true })
        .order("group_id", { ascending: true })
        .range(from, to),
  );
  if (!rowsResult.ok) {
    return rowsResult;
  }

  const byId = new Map<string, Group>();
  for (const row of rowsResult.value) {
    const groupResult = mapGroupRow(row.groups);
    if (!groupResult.ok) {
      console.error("[read] row mapping failed", groupResult.error);
      return err(readError("failure"));
    }
    byId.set(groupResult.value.id, groupResult.value);
  }
  return ok(
    [...byId.values()].sort((a, b) =>
      a.displayName.localeCompare(b.displayName, "ja"),
    ),
  );
}

/**
 * カード上の group バッジ表示用（`listCatalogGroups` とは別の目的 - M8
 * journey 比較で確定した分類2の修正、codex review 指摘）。
 * `listCatalogGroups` は genre の group facet が active な genre だけを
 * 対象にスコープするため（Gate A facet 表: 宝塚/アイドルのみ）、venue
 * facet の genre（歌舞伎）に属しつつ `group` association も持つ Event が
 * あった場合、その group はフィルタ option chain 経由では一切解決されず
 * バッジが黙って欠落する。group の canonical identity は genre へ
 * hard-bind されないため、この読み方は genre に
 * 一切スコープせず、呼び出し元が実際にロード済みの Event 群から集めた
 * `groupIds` をそのまま `id IN (...)` で引く - catalog 全体を舐めるより
 * 安価かつ、facet の有無に依存しない。
 *
 * `groupIds` の件数（1 event に associate される group 数の上限が無い -
 * Spec 011のgroup-association semantics（0..N）が `supabase/config.toml` の `api.max_rows`
 * を超えると PostgREST は silently truncate するため、`listCatalogGroups`
 * / `listCatalogVenues` と同じく `runPagedSupabaseSelect` で全件読む
 * （codex review 指摘）。
 *
 * `groupIds` はここでは呼び出し元が集めた **unique な canonical group
 * identity 数**（表示中の1ヶ月分に登場する Event の延べ group 関連数では
 * ない）で、Gate A の canonical group 数自体が小規模（宝塚の組・アイドル
 * グループとも数十件規模）だという現状の dataset scale、`.in("id", groupIds)` の
 * URL 長、query strategy は local data-layer assumptions/mechanics であり、問題になる規模には
 * 現状達しない - `listCatalogVenues` の「catalog 全体の event 数が M6a
 * 時点で大きくない想定」と同じ技術判断（codex review 指摘: ID 自体の
 * chunk 化。将来 group 数が現実的にこの規模を超えた場合に対応する）。
 */
export async function listGroupsByIds(
  client: SupabaseClient<Database>,
  groupIds: readonly GroupId[],
): Promise<ReadResult<readonly Group[]>> {
  if (groupIds.length === 0) {
    return ok([]);
  }
  const rowsResult = await runPagedSupabaseSelect<GroupRow>((from, to) =>
    client
      .from("groups")
      .select("*", { count: "exact" })
      .in("id", groupIds)
      .order("id", { ascending: true })
      .range(from, to),
  );
  if (!rowsResult.ok) {
    return rowsResult;
  }
  return mapRows(rowsResult.value, mapGroupRow);
}

/**
 * `/catalog` のフィルタ option chain（genre ごとの venue）。`events.venue`
 * は canonical master を持たない生 text（Spec 011のvenue semantics）なので、
 * `genreId` の Event が持つ既存 venue 値を distinct に列挙する（M8 で確定
 * した v2 の不具合の修正 - 旧実装は genre を無視して catalog 全体の venue
 * を返していた）。PostgREST に `DISTINCT` を直接指定する手段が無いため、
 * 非 null な venue を全件読んでから JS 側で de-duplicate する（catalog
 * 全体の event 数が M6a 時点で大きくない想定 - 将来 event 数が増えた場合は
 * RPC 化を検討する、AGENT-level 技術判断）。`listCatalogGroups` と同じ
 * truncation hazard があるため `runPagedSupabaseSelect` で全件読む。
 */
export async function listCatalogVenues(
  client: SupabaseClient<Database>,
  genreId: string,
): Promise<ReadResult<readonly string[]>> {
  const rowsResult = await runPagedSupabaseSelect((from, to) =>
    client
      .from("events")
      .select("venue", { count: "exact" })
      .eq("genre_id", genreId)
      .is("merged_into_event_id", null)
      .not("venue", "is", null)
      .order("id", { ascending: true })
      .range(from, to),
  );
  if (!rowsResult.ok) {
    return rowsResult;
  }

  const venues = new Set<string>();
  for (const row of rowsResult.value) {
    if (row.venue !== null) {
      venues.add(row.venue);
    }
  }
  return ok([...venues].sort((a, b) => a.localeCompare(b, "ja")));
}

/**
 * `/tickets` と ホームの申し込み期限の分類絞り込み（Issue #1140）用。
 * TicketOpportunity の read（`./tickets.ts`）は親 Event の title/venue/
 * cancellation だけを embed しており、genre / group association は持たない。
 * そちらの read は import generation 検証付きの keyset paging で固めてあるため
 * 触らず、呼び出し元が集めた親 Event の id だけを対象に、`/catalog` と同じ
 * `genres(*)` / `event_groups(group_id)` から explicit な classification を
 * 引く（Spec 011: 推測で補完しない）。
 *
 * 呼び出し元の Event 数が `api.max_rows` を超えても truncate されないよう、
 * `listGroupsByIds` と同じく `runPagedSupabaseSelect` で全件読む。
 */
export async function listEventClassificationsByIds(
  client: SupabaseClient<Database>,
  eventIds: readonly EventId[],
): Promise<ReadResult<readonly EventClassification[]>> {
  if (eventIds.length === 0) {
    return ok([]);
  }
  const rowsResult = await runPagedSupabaseSelect((from, to) =>
    client
      .from("events")
      .select("id, genres(*), event_groups(group_id)", { count: "exact" })
      .in("id", eventIds)
      .order("id", { ascending: true })
      .range(from, to),
  );
  if (!rowsResult.ok) {
    return rowsResult;
  }
  return mapRows(rowsResult.value, mapEventClassificationRow);
}
