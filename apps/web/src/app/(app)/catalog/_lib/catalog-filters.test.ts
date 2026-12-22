import { describe, expect, it } from "vitest";
import {
  eventClassificationSchema,
  eventIdSchema,
  eventSchema,
  genreSchema,
  groupIdSchema,
  instantSchema,
  tokyoCalendarDateSchema,
  userIdSchema,
} from "@stage-tracker/domain";
import type { EventCatalogEntry } from "@/lib/data";
import {
  activeFacetForGenre,
  filterCatalogEntries,
  filterCatalogEntriesByKeyword,
  isCatalogFilterSelectionActive,
  matchesCatalogKeyword,
  sortUpcomingCatalogEntries,
  type CatalogFilterOptions,
} from "./catalog-filters";

const GROUP_A = groupIdSchema.parse("11111111-1111-4111-8111-111111111111");
const GROUP_B = groupIdSchema.parse("22222222-2222-4222-8222-222222222222");
const GROUP_C = groupIdSchema.parse("33333333-3333-4333-8333-333333333333");
const GROUP_D = groupIdSchema.parse("44444444-4444-4444-8444-444444444444");

function entry(
  overrides: Partial<{
    id: string;
    title: string;
    genreKey: string | null;
    groupIds: readonly string[];
    venue: string | null;
    startsOn: string;
    endsOn: string;
  }> = {},
): EventCatalogEntry {
  const {
    id = "55555555-5555-4555-8555-555555555555",
    title = "テスト公演",
    genreKey = null,
    groupIds = [],
    venue = null,
    startsOn = "2026-03-01",
    endsOn = "2026-03-31",
  } = overrides;
  const parsedId = eventIdSchema.parse(id);
  return {
    event: eventSchema.parse({
      id: parsedId,
      ownerId: userIdSchema.parse("66666666-6666-4666-8666-666666666666"),
      title,
      venue,
      sourceUrl: null,
      memo: null,
      startsOn: tokyoCalendarDateSchema.parse(startsOn),
      endsOn: tokyoCalendarDateSchema.parse(endsOn),
      canceledAt: null,
      createdAt: instantSchema.parse("2026-01-01T00:00:00.000Z"),
      updatedAt: instantSchema.parse("2026-01-01T00:00:00.000Z"),
    }),
    occurrences: [],
    classification: eventClassificationSchema.parse({
      eventId: parsedId,
      genre:
        genreKey === null
          ? null
          : genreSchema.parse({
              id: "77777777-7777-4777-8777-777777777777",
              key: genreKey,
              displayName: genreKey,
              sortOrder: 1,
            }),
      groupIds: groupIds.map((id) =>
        id === "group-a"
          ? GROUP_A
          : id === "group-b"
            ? GROUP_B
            : id === "group-c"
              ? GROUP_C
              : GROUP_D,
      ),
    }),
  };
}

const OPTIONS: CatalogFilterOptions = {
  genres: [],
  groupsByGenreKey: {
    takarazuka: [
      { id: GROUP_A, key: "a", displayName: "星組" },
      { id: GROUP_B, key: "b", displayName: "月組" },
      { id: GROUP_C, key: "c", displayName: "花組" },
    ],
    // 別 genre (アイドル) の group. 宝塚選択時の option universe に混ざって
    // はならない (下記「genre ごとに group をスコープする」テスト参照)。
    idol: [{ id: GROUP_D, key: "d", displayName: "テストグループ" }],
  },
  venuesByGenreKey: {
    kabuki: ["東京宝塚劇場", "南座"],
  },
};

describe("activeFacetForGenre", () => {
  it("maps 宝塚/アイドル to group, 歌舞伎 to venue, and すべて to no facet", () => {
    expect(activeFacetForGenre("takarazuka")).toBe("group");
    expect(activeFacetForGenre("idol")).toBe("group");
    expect(activeFacetForGenre("kabuki")).toBe("venue");
    expect(activeFacetForGenre(null)).toBeNull();
  });
});

describe("filterCatalogEntries", () => {
  it("returns everything when no filter is selected", () => {
    const entries = [entry(), entry({ genreKey: "takarazuka" })];
    expect(
      filterCatalogEntries(
        entries,
        { genreKey: null, groupIds: [], venues: [] },
        OPTIONS,
      ),
    ).toHaveLength(2);
  });

  it("excludes an unclassified event when a specific genre is selected", () => {
    const entries = [entry(), entry({ genreKey: "takarazuka" })];
    const result = filterCatalogEntries(
      entries,
      { genreKey: "takarazuka", groupIds: [], venues: [] },
      OPTIONS,
    );
    expect(result).toHaveLength(1);
  });

  it("applies OR semantics within the group facet", () => {
    const entries = [
      entry({ genreKey: "takarazuka", groupIds: ["group-a"] }),
      entry({ genreKey: "takarazuka", groupIds: ["group-b"] }),
      entry({ genreKey: "takarazuka", groupIds: [] }),
    ];
    const result = filterCatalogEntries(
      entries,
      {
        genreKey: "takarazuka",
        groupIds: [GROUP_A, GROUP_B],
        venues: [],
      },
      OPTIONS,
    );
    expect(result).toHaveLength(2);
  });

  it("treats selecting every known group as not filtering by group", () => {
    const entries = [
      entry({ genreKey: "takarazuka", groupIds: ["group-a"] }),
      entry({ genreKey: "takarazuka", groupIds: [] }),
    ];
    const result = filterCatalogEntries(
      entries,
      {
        genreKey: "takarazuka",
        groupIds: [GROUP_A, GROUP_B, GROUP_C],
        venues: [],
      },
      OPTIONS,
    );
    // group-a, group-b, and group-c (= every known group) all selected ->
    // group facet does not filter, so the group-less event still matches.
    expect(result).toHaveLength(2);
  });

  it("scopes group options to the selected genre (does not count another genre's groups as still-unselected)", () => {
    // M8 で確定した v2 の不具合の regression test: 宝塚の3 group 全部を
    // 選択した場合、アイドルの group が別に存在していても「宝塚 facet では
    // 絞り込まない」(= 全選択) と判定されなければならない。旧実装は全
    // genre の group を1つの flat list として数えていたため、宝塚の3件を
    // 選んでも idol の1件が未選択のままとなり、誤って絞り込みが継続した。
    const entries = [
      entry({ genreKey: "takarazuka", groupIds: ["group-a"] }),
      entry({ genreKey: "takarazuka", groupIds: [] }),
    ];
    const result = filterCatalogEntries(
      entries,
      {
        genreKey: "takarazuka",
        groupIds: [GROUP_A, GROUP_B, GROUP_C],
        venues: [],
      },
      OPTIONS,
    );
    expect(result).toHaveLength(2);
  });

  it("does not let a stale (e.g. localStorage-persisted, cross-genre) selected id count toward 'every known option selected'", () => {
    // PR #402 review finding 2 の regression test: pre-fix build が保存した
    // localStorage の選択には、別 genre 由来の group id が混ざり得る
    // (`group-d` は OPTIONS 上 idol の group)。宝塚の既知3件中2件だけを
    // 選んでいるのに、この無関係な id が同じ配列に残っていると、素朴な
    // 「選択数 >= 既知数」比較では 3 >= 3 となり誤って「全選択 (=絞り込み
    // 解除)」と判定されてしまう。stale id を除いた実際の選択数 (2) で
    // 判定しなければならない。
    const entries = [
      entry({ genreKey: "takarazuka", groupIds: ["group-a"] }),
      entry({ genreKey: "takarazuka", groupIds: ["group-c"] }),
    ];
    const result = filterCatalogEntries(
      entries,
      {
        genreKey: "takarazuka",
        groupIds: [GROUP_A, GROUP_D],
        venues: [],
      },
      OPTIONS,
    );
    // 絞り込みは有効なままのはず: group-a を持つ event だけがヒットする。
    expect(result).toHaveLength(1);
    expect(result[0]?.classification.groupIds).toEqual([GROUP_A]);
  });

  it("applies the venue facet only for the genre whose active facet is venue", () => {
    const entries = [
      entry({ genreKey: "kabuki", venue: "南座" }),
      entry({ genreKey: "kabuki", venue: "東京宝塚劇場" }),
    ];
    const result = filterCatalogEntries(
      entries,
      { genreKey: "kabuki", groupIds: [], venues: ["南座"] },
      OPTIONS,
    );
    expect(result).toHaveLength(1);
    expect(result[0]?.event.venue).toBe("南座");
  });

  it("never guesses a classification an event does not have (no match by inference)", () => {
    const entries = [entry({ genreKey: null, groupIds: [] })];
    const result = filterCatalogEntries(
      entries,
      { genreKey: "takarazuka", groupIds: [], venues: [] },
      OPTIONS,
    );
    expect(result).toHaveLength(0);
  });
});

describe("isCatalogFilterSelectionActive", () => {
  it("is false for the default selection and true once any facet is set", () => {
    expect(
      isCatalogFilterSelectionActive({
        genreKey: null,
        groupIds: [],
        venues: [],
      }),
    ).toBe(false);
    expect(
      isCatalogFilterSelectionActive({
        genreKey: "takarazuka",
        groupIds: [],
        venues: [],
      }),
    ).toBe(true);
  });
});

describe("matchesCatalogKeyword / filterCatalogEntriesByKeyword", () => {
  const groupNames = new Map([
    [GROUP_A, "星組"],
    [GROUP_B, "月組"],
    [GROUP_C, "花組"],
  ]);

  it("matches against title, venue, and associated group names", () => {
    const target = entry({
      title: "エリザベート 2026",
      venue: "東京宝塚劇場",
      genreKey: "takarazuka",
      groupIds: ["group-c"],
    });

    expect(matchesCatalogKeyword(target, "エリザベート", groupNames)).toBe(
      true,
    );
    expect(matchesCatalogKeyword(target, "東京宝塚", groupNames)).toBe(true);
    expect(matchesCatalogKeyword(target, "花組", groupNames)).toBe(true);
    expect(matchesCatalogKeyword(target, "南座", groupNames)).toBe(false);
    expect(matchesCatalogKeyword(target, "星組", groupNames)).toBe(false);
  });

  it("normalizes case and width (NFKC) and AND-matches whitespace-separated terms", () => {
    const target = entry({
      title: "ＬＩＶＥ　ＴＯＵＲ ２０２６",
      venue: "日本武道館",
      genreKey: "idol",
      groupIds: ["group-a"],
    });

    expect(matchesCatalogKeyword(target, "live 2026", groupNames)).toBe(true);
    expect(matchesCatalogKeyword(target, "星組　武道館", groupNames)).toBe(
      true,
    );
    expect(matchesCatalogKeyword(target, "星組　大阪", groupNames)).toBe(false);
  });

  it("combines with genre/group/venue filters using AND semantics", () => {
    const entries = [
      entry({
        id: "55555555-5555-4555-8555-555555555551",
        title: "春の公演",
        venue: "東京宝塚劇場",
        genreKey: "takarazuka",
        groupIds: ["group-a"],
      }),
      entry({
        id: "55555555-5555-4555-8555-555555555552",
        title: "春の公演",
        venue: "南座",
        genreKey: "kabuki",
      }),
    ];

    const byFilter = filterCatalogEntries(
      entries,
      { genreKey: "takarazuka", groupIds: [GROUP_A], venues: [] },
      OPTIONS,
    );
    const combined = filterCatalogEntriesByKeyword(
      byFilter,
      "春の公演",
      groupNames,
    );

    expect(combined).toHaveLength(1);
    expect(combined[0]?.event.venue).toBe("東京宝塚劇場");
  });
});

describe("sortUpcomingCatalogEntries", () => {
  it("sorts by startsOn ascending, then endsOn ascending, then id ascending", () => {
    const late = entry({
      id: "55555555-5555-4555-8555-555555555553",
      title: "後の公演",
      startsOn: "2026-05-01",
      endsOn: "2026-05-10",
    });
    const earlyLong = entry({
      id: "55555555-5555-4555-8555-555555555552",
      title: "長期公演",
      startsOn: "2026-03-20",
      endsOn: "2026-04-10",
    });
    const earlyShort = entry({
      id: "55555555-5555-4555-8555-555555555551",
      title: "短期公演",
      startsOn: "2026-03-20",
      endsOn: "2026-03-25",
    });

    const sorted = sortUpcomingCatalogEntries([late, earlyLong, earlyShort]);

    expect(sorted.map((item) => item.event.title)).toEqual([
      "短期公演",
      "長期公演",
      "後の公演",
    ]);
  });
});
