import {
  eventIdSchema,
  genreIdSchema,
  genreSchema,
  groupIdSchema,
  type Genre,
  type Group,
} from "@stage-tracker/domain";
import type { TicketClassificationFilterResult } from "../ticket-classification-filter";

/**
 * `/tickets` とホームの申し込み期限の分類絞り込み（Issue #1140）の
 * テスト用データ。選択肢は catalog の Gate-A の3ジャンルと、ジャンルに
 * 応じたグループ／会場。
 */

/** 読み取りは成功したが、選択肢が1つも無い絞り込み（既存の表示テスト用）。 */
export const NO_FILTER_SELECTION_OPTIONS: TicketClassificationFilterResult = {
  ok: true,
  options: { genres: [], groupsByGenreKey: {}, venuesByGenreKey: {} },
  classificationByEventId: {},
};

function genre(
  id: string,
  key: string,
  displayName: string,
  sortOrder: number,
) {
  return genreSchema.parse({
    id: genreIdSchema.parse(id),
    key,
    displayName,
    sortOrder,
  });
}

const TAKARAZUKA: Genre = genre(
  "77777777-7777-4777-8777-777777777771",
  "takarazuka",
  "宝塚",
  1,
);
const KABUKI: Genre = genre(
  "77777777-7777-4777-8777-777777777772",
  "kabuki",
  "歌舞伎",
  2,
);
const IDOL: Genre = genre(
  "77777777-7777-4777-8777-777777777773",
  "idol",
  "アイドル",
  3,
);

export const HANA_GROUP: Group = {
  id: groupIdSchema.parse("88888888-8888-4888-8888-888888888881"),
  key: "hana",
  displayName: "花組",
};
export const TSUKI_GROUP: Group = {
  id: groupIdSchema.parse("88888888-8888-4888-8888-888888888882"),
  key: "tsuki",
  displayName: "月組",
};
const IDOL_GROUP: Group = {
  id: groupIdSchema.parse("88888888-8888-4888-8888-888888888883"),
  key: "idol-a",
  displayName: "グループA",
};

export const FIXTURE_EVENT_IDS = {
  hana: eventIdSchema.parse("99999999-9999-4999-8999-999999999991"),
  tsuki: eventIdSchema.parse("99999999-9999-4999-8999-999999999992"),
  kabukiza: eventIdSchema.parse("99999999-9999-4999-8999-999999999993"),
  idol: eventIdSchema.parse("99999999-9999-4999-8999-999999999994"),
  unclassified: eventIdSchema.parse("99999999-9999-4999-8999-999999999995"),
} as const;

/** 各 Event の venue（行の `eventVenue` に使う）。 */
export const FIXTURE_EVENT_VENUES: Readonly<
  Record<keyof typeof FIXTURE_EVENT_IDS, string | null>
> = {
  hana: "宝塚大劇場",
  tsuki: "東京宝塚劇場",
  kabukiza: "歌舞伎座",
  idol: "日本武道館",
  unclassified: "歌舞伎座",
};

export const CLASSIFICATION_FILTER: TicketClassificationFilterResult = {
  ok: true,
  options: {
    genres: [TAKARAZUKA, KABUKI, IDOL],
    groupsByGenreKey: {
      takarazuka: [HANA_GROUP, TSUKI_GROUP],
      idol: [IDOL_GROUP],
    },
    venuesByGenreKey: { kabuki: ["新橋演舞場", "歌舞伎座"] },
  },
  classificationByEventId: {
    [FIXTURE_EVENT_IDS.hana]: { genre: TAKARAZUKA, groupIds: [HANA_GROUP.id] },
    [FIXTURE_EVENT_IDS.tsuki]: {
      genre: TAKARAZUKA,
      groupIds: [TSUKI_GROUP.id],
    },
    [FIXTURE_EVENT_IDS.kabukiza]: { genre: KABUKI, groupIds: [] },
    [FIXTURE_EVENT_IDS.idol]: { genre: IDOL, groupIds: [IDOL_GROUP.id] },
    // 分類なしの Event は classificationByEventId に載らない場合もあるが、
    // ここでは明示的に「genre なし」の行として持つ。
    [FIXTURE_EVENT_IDS.unclassified]: { genre: null, groupIds: [] },
  },
};
