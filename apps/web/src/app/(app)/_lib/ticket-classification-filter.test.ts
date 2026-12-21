import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/data/database.types";
import { DEFAULT_CATALOG_FILTER_SELECTION } from "../catalog/_lib/catalog-filters";
import {
  CLASSIFICATION_FILTER,
  FIXTURE_EVENT_IDS,
  FIXTURE_EVENT_VENUES,
  HANA_GROUP,
} from "./__fixtures__/classification-filter";
import {
  filterTicketRowsByClassification,
  loadTicketClassificationFilter,
} from "./ticket-classification-filter";

const mocks = vi.hoisted(() => ({
  options: vi.fn(),
  classifications: vi.fn(),
}));
vi.mock("../catalog/_lib/catalog-loader", () => ({
  loadCatalogFilterOptions: mocks.options,
}));
vi.mock("@/lib/data", async (original) => ({
  ...(await original<typeof import("@/lib/data")>()),
  listEventClassificationsByIds: mocks.classifications,
}));

const SUPABASE: SupabaseClient<Database> = createClient<Database>(
  "https://example-project.supabase.test",
  "anon-key",
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const FIXTURE_KEYS = [
  "hana",
  "tsuki",
  "kabukiza",
  "idol",
  "unclassified",
] as const;

const ROWS = FIXTURE_KEYS.map((key) => ({
  key,
  eventId: FIXTURE_EVENT_IDS[key],
  eventVenue: FIXTURE_EVENT_VENUES[key],
}));

function keys(rows: readonly { readonly key: string }[]): string[] {
  return rows.map((row) => row.key);
}

describe("filterTicketRowsByClassification", () => {
  const rowKey = (row: (typeof ROWS)[number]) => row;

  it("returns every row when no condition is selected", () => {
    expect(
      keys(
        filterTicketRowsByClassification(
          ROWS,
          rowKey,
          DEFAULT_CATALOG_FILTER_SELECTION,
          CLASSIFICATION_FILTER,
        ),
      ),
    ).toEqual(["hana", "tsuki", "kabukiza", "idol", "unclassified"]);
  });

  it("matches genre with the catalog's semantics (unclassified never hits a genre)", () => {
    expect(
      keys(
        filterTicketRowsByClassification(
          ROWS,
          rowKey,
          { genreKey: "takarazuka", groupIds: [], venues: [] },
          CLASSIFICATION_FILTER,
        ),
      ),
    ).toEqual(["hana", "tsuki"]);
  });

  it("matches the active group facet and treats all-known selection as no narrowing", () => {
    expect(
      keys(
        filterTicketRowsByClassification(
          ROWS,
          rowKey,
          { genreKey: "takarazuka", groupIds: [HANA_GROUP.id], venues: [] },
          CLASSIFICATION_FILTER,
        ),
      ),
    ).toEqual(["hana"]);
    const allTakarazukaGroups = (
      CLASSIFICATION_FILTER.ok
        ? (CLASSIFICATION_FILTER.options.groupsByGenreKey.takarazuka ?? [])
        : []
    ).map((group) => group.id);
    expect(
      keys(
        filterTicketRowsByClassification(
          ROWS,
          rowKey,
          { genreKey: "takarazuka", groupIds: allTakarazukaGroups, venues: [] },
          CLASSIFICATION_FILTER,
        ),
      ),
    ).toEqual(["hana", "tsuki"]);
  });

  it("matches the venue facet by exact Event venue text within the genre", () => {
    expect(
      keys(
        filterTicketRowsByClassification(
          ROWS,
          rowKey,
          { genreKey: "kabuki", groupIds: [], venues: ["歌舞伎座"] },
          CLASSIFICATION_FILTER,
        ),
      ),
    ).toEqual(["kabukiza"]);
  });

  it("treats an Event missing from the classification read as unclassified", () => {
    const filter = CLASSIFICATION_FILTER.ok
      ? { ...CLASSIFICATION_FILTER, classificationByEventId: {} }
      : CLASSIFICATION_FILTER;
    expect(
      filterTicketRowsByClassification(
        ROWS,
        rowKey,
        { genreKey: "takarazuka", groupIds: [], venues: [] },
        filter,
      ),
    ).toEqual([]);
  });

  it("does not narrow when the filter could not be read", () => {
    expect(
      filterTicketRowsByClassification(
        ROWS,
        rowKey,
        { genreKey: "takarazuka", groupIds: [], venues: [] },
        { ok: false, variant: "error" },
      ),
    ).toHaveLength(ROWS.length);
  });
});

describe("loadTicketClassificationFilter", () => {
  beforeEach(() => {
    mocks.options.mockReset();
    mocks.classifications.mockReset();
  });

  it("reads the catalog-wide options and only the listed Events' classification", async () => {
    const options = CLASSIFICATION_FILTER.ok
      ? CLASSIFICATION_FILTER.options
      : null;
    mocks.options.mockResolvedValue({ ok: true, options });
    mocks.classifications.mockResolvedValue({
      ok: true,
      value: [
        {
          eventId: FIXTURE_EVENT_IDS.hana,
          genre: null,
          groupIds: [HANA_GROUP.id],
        },
      ],
    });

    const result = await loadTicketClassificationFilter(SUPABASE, [
      FIXTURE_EVENT_IDS.hana,
      FIXTURE_EVENT_IDS.hana,
    ]);

    expect(mocks.options).toHaveBeenCalledWith(SUPABASE);
    expect(mocks.classifications).toHaveBeenCalledWith(SUPABASE, [
      FIXTURE_EVENT_IDS.hana,
    ]);
    expect(result).toEqual({
      ok: true,
      options,
      classificationByEventId: {
        [FIXTURE_EVENT_IDS.hana]: { genre: null, groupIds: [HANA_GROUP.id] },
      },
    });
  });

  it("reports an options read failure as the filter's own failure", async () => {
    mocks.options.mockResolvedValue({ ok: false, variant: "unavailable" });
    mocks.classifications.mockResolvedValue({ ok: true, value: [] });

    expect(await loadTicketClassificationFilter(SUPABASE, [])).toEqual({
      ok: false,
      variant: "unavailable",
    });
  });

  it("reports a classification read failure instead of treating rows as unclassified", async () => {
    mocks.options.mockResolvedValue({
      ok: true,
      options: { genres: [], groupsByGenreKey: {}, venuesByGenreKey: {} },
    });
    mocks.classifications.mockResolvedValue({
      ok: false,
      error: { kind: "failure" },
    });

    expect(
      await loadTicketClassificationFilter(SUPABASE, [FIXTURE_EVENT_IDS.hana]),
    ).toEqual({ ok: false, variant: "error" });
  });
});
