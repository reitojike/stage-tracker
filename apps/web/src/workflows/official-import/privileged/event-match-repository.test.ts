import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/data/database.types";
import { EventMatchWindowExceededFailure } from "../event-match-window";

vi.mock("server-only", () => ({}));
vi.mock("./supabase", () => ({ createPrivilegedIngestionClient: vi.fn() }));

const { createEventMatchRepository } = await import("./event-match-repository");

describe("Event match repository", () => {
  function findYearEndMatches(count: number) {
    const events = Array.from({ length: count }, (_, index) => ({
      id: `event-${index}`,
      title: `公演${index}`,
      venue: "梅田芸術劇場メインホール",
      starts_on: "2026-12-24",
      ends_on: "2026-12-30",
      source_key: null,
      source_url: null,
      memo: null,
      genre_id: null,
      current_genre: null,
    }));
    const client = createClient<Database>(
      "https://example.test",
      "public-test-key",
      {
        global: {
          fetch: async (input) => {
            const url = new URL(String(input));
            if (url.pathname === "/rest/v1/events") {
              expect(url.searchParams.get("limit")).toBe("101");
              return Response.json(events);
            }
            if (
              url.pathname === "/rest/v1/event_occurrences" ||
              url.pathname === "/rest/v1/event_groups"
            )
              return Response.json([]);
            throw new Error(`Unexpected catalog request: ${url.pathname}`);
          },
        },
      },
    );
    return createEventMatchRepository(client).findPotentialMatches(
      "2026-12-24",
      "2026-12-30",
    );
  }

  it.each([26, 100])(
    "returns all %i overlapping year-end Events",
    async (count) => {
      const matches = await findYearEndMatches(count);
      expect(matches.map((match) => match.id)).toEqual(
        Array.from({ length: count }, (_, index) => `event-${index}`),
      );
    },
  );

  it("fails closed when 101 Events overlap", async () => {
    await expect(findYearEndMatches(101)).rejects.toThrow(
      EventMatchWindowExceededFailure,
    );
  });

  it("filters a 42-Event ticket window before hydrating the one matching Event", async () => {
    const requestedUrls: URL[] = [];
    const summaries = Array.from({ length: 42 }, (_, index) => ({
      id: `event-${index}`,
      title: index === 41 ? "秀山祭九月大歌舞伎" : `別公演${index}`,
      venue: index === 41 ? "歌舞伎座" : "別会場",
    }));
    const client = createClient<Database>(
      "https://example.test",
      "public-test-key",
      {
        global: {
          fetch: async (input) => {
            const url = new URL(String(input));
            requestedUrls.push(url);
            if (url.pathname === "/rest/v1/events") {
              if (url.searchParams.get("select") === "id,title,venue")
                return Response.json(summaries);
              expect(url.searchParams.get("id")).toBe("in.(event-41)");
              return Response.json([
                {
                  ...summaries[41],
                  source_key: "kabuki-bito:kabukiza:play:123",
                  source_url:
                    "https://www.kabuki-bito.jp/theaters/kabukiza/play/123",
                  memo: null,
                  genre_id: null,
                  starts_on: "2026-09-02",
                  ends_on: "2026-09-26",
                  current_genre: null,
                },
              ]);
            }
            if (
              url.pathname === "/rest/v1/event_occurrences" ||
              url.pathname === "/rest/v1/event_groups"
            )
              return Response.json([]);
            throw new Error(`Unexpected catalog request: ${url.pathname}`);
          },
        },
      },
    );

    const matches = await createEventMatchRepository(
      client,
    ).findPotentialMatches(
      "2026-09-02",
      "2026-09-26",
      (event) =>
        event.title === "秀山祭九月大歌舞伎" && event.venue === "歌舞伎座",
    );

    expect(matches.map((match) => match.id)).toEqual(["event-41"]);
    expect(
      requestedUrls.filter((url) => url.pathname === "/rest/v1/events"),
    ).toHaveLength(3);
    expect(
      requestedUrls.filter(
        (url) => url.pathname === "/rest/v1/event_occurrences",
      ),
    ).toHaveLength(1);
  });

  it("fails closed when another matching Event appears during hydration", async () => {
    let summaryReads = 0;
    const client = createClient<Database>(
      "https://example.test",
      "public-test-key",
      {
        global: {
          fetch: async (input) => {
            const url = new URL(String(input));
            if (url.pathname === "/rest/v1/events") {
              if (url.searchParams.get("select") === "id,title,venue") {
                summaryReads += 1;
                return Response.json(
                  summaryReads === 1
                    ? [{ id: "event-1", title: "公演", venue: "歌舞伎座" }]
                    : [
                        { id: "event-1", title: "公演", venue: "歌舞伎座" },
                        { id: "event-2", title: "公演", venue: "歌舞伎座" },
                      ],
                );
              }
              return Response.json([
                {
                  id: "event-1",
                  title: "公演",
                  venue: "歌舞伎座",
                  source_key: null,
                  source_url: null,
                  memo: null,
                  genre_id: null,
                  starts_on: "2026-09-02",
                  ends_on: "2026-09-26",
                  current_genre: null,
                },
              ]);
            }
            if (
              url.pathname === "/rest/v1/event_occurrences" ||
              url.pathname === "/rest/v1/event_groups"
            )
              return Response.json([]);
            throw new Error(`Unexpected catalog request: ${url.pathname}`);
          },
        },
      },
    );

    await expect(
      createEventMatchRepository(client).findPotentialMatches(
        "2026-09-02",
        "2026-09-26",
        (event) => event.title === "公演" && event.venue === "歌舞伎座",
      ),
    ).rejects.toThrow("Ticket Event match set changed during hydration");
    expect(summaryReads).toBe(2);
  });

  it("includes canceled occurrences when resolving current Event facts", async () => {
    const requestedUrls: URL[] = [];
    const client = createClient<Database>(
      "https://example.test",
      "public-test-key",
      {
        global: {
          fetch: async (input) => {
            const url = new URL(String(input));
            requestedUrls.push(url);
            switch (url.pathname) {
              case "/rest/v1/events":
                return Response.json({
                  id: "event-1",
                  source_key: "official:event-1",
                  title: "Event",
                  venue: "Hall",
                  source_url: "https://example.test/event-1",
                  memo: null,
                  genre_id: null,
                  starts_on: "2026-10-01",
                  ends_on: "2026-10-01",
                  current_genre: null,
                });
              case "/rest/v1/event_occurrences":
                return Response.json([
                  {
                    starts_at: "2026-10-01T09:00:00Z",
                    doors_at: null,
                    ends_at: null,
                  },
                  {
                    starts_at: "2026-10-01T12:00:00Z",
                    doors_at: null,
                    ends_at: null,
                  },
                ]);
              case "/rest/v1/event_groups":
                return Response.json([]);
              default:
                throw new Error(`Unexpected catalog request: ${url.pathname}`);
            }
          },
        },
      },
    );

    const event =
      await createEventMatchRepository(client).findExactBySourceKey(
        "official:event-1",
      );

    expect(event?.occurrences).toHaveLength(2);
    expect(
      requestedUrls
        .find((url) => url.pathname === "/rest/v1/events")
        ?.searchParams.get("canceled_at"),
    ).toBe("is.null");
    expect(
      requestedUrls
        .find((url) => url.pathname === "/rest/v1/event_occurrences")
        ?.searchParams.has("canceled_at"),
    ).toBe(false);
  });

  it("finds an active manual Event by id", async () => {
    const requestedUrls: URL[] = [];
    const client = createClient<Database>(
      "https://example.test",
      "public-test-key",
      {
        global: {
          fetch: async (input) => {
            const url = new URL(String(input));
            requestedUrls.push(url);
            if (url.pathname === "/rest/v1/events")
              return Response.json({
                id: "manual-event-1",
                source_key: null,
                title: "俳優祭",
                venue: "歌舞伎座",
                source_url: "https://actors.or.jp/wp/news/340/",
                memo: null,
                genre_id: null,
                starts_on: "2026-10-26",
                ends_on: "2026-10-26",
                current_genre: null,
              });
            if (
              url.pathname === "/rest/v1/event_occurrences" ||
              url.pathname === "/rest/v1/event_groups"
            )
              return Response.json([]);
            throw new Error(`Unexpected catalog request: ${url.pathname}`);
          },
        },
      },
    );

    const event =
      await createEventMatchRepository(client).findById("manual-event-1");
    expect(event?.sourceKey).toBeNull();
    const eventRequest = requestedUrls.find(
      (url) => url.pathname === "/rest/v1/events",
    );
    expect(eventRequest?.searchParams.get("id")).toBe("eq.manual-event-1");
    expect(eventRequest?.searchParams.get("canceled_at")).toBe("is.null");
  });

  it("pages past 1,000 occurrence and group match facts without truncating the review fingerprint", async () => {
    const requestedOffsets: number[] = [];
    const occurrences = Array.from({ length: 1_001 }, (_, index) => ({
      starts_at: new Date(
        Date.parse("2026-10-01T09:00:00Z") + index * 60_000,
      ).toISOString(),
      doors_at: null,
      ends_at: null,
    }));
    const groups = Array.from({ length: 1_001 }, (_, index) => ({
      groups: { key: `group-${index}`, display_name: `Group ${index}` },
    }));
    const client = createClient<Database>(
      "https://example.test",
      "public-test-key",
      {
        global: {
          fetch: async (input) => {
            const url = new URL(String(input));
            if (url.pathname === "/rest/v1/events")
              return Response.json({
                id: "event-1",
                source_key: "official:event-1",
                title: "Event",
                venue: "Hall",
                source_url: null,
                memo: null,
                genre_id: null,
                starts_on: "2026-10-01",
                ends_on: "2026-10-01",
                current_genre: null,
              });
            const offset = Number(url.searchParams.get("offset") ?? "0");
            const limit = Number(url.searchParams.get("limit") ?? "1000");
            requestedOffsets.push(offset);
            if (url.pathname === "/rest/v1/event_occurrences")
              return Response.json(occurrences.slice(offset, offset + limit));
            if (url.pathname === "/rest/v1/event_groups")
              return Response.json(groups.slice(offset, offset + limit));
            throw new Error(`Unexpected catalog request: ${url.pathname}`);
          },
        },
      },
    );

    const event =
      await createEventMatchRepository(client).findExactBySourceKey(
        "official:event-1",
      );
    expect(event?.occurrences).toHaveLength(1_001);
    expect(event?.groups).toHaveLength(1_001);
    expect(requestedOffsets).toContain(1_000);
  });

  describe("source key aliases (Issue #1166)", () => {
    const target = {
      id: "event-target",
      source_key: "bitfan:sayostay:legend",
      title: "良イ音シヲ！LEGEND SONGS 2026",
      venue: "KANDA SQUARE HALL",
      source_url: null,
      memo: null,
      genre_id: null,
      starts_on: "2026-12-29",
      ends_on: "2026-12-29",
      current_genre: null,
    };

    function repositoryWith(options: {
      readonly owner: typeof target | null;
      readonly alias: { readonly event_id: string } | null;
      readonly aliasTarget: typeof target | null;
      readonly requests: string[];
    }) {
      const client = createClient<Database>(
        "https://example.test",
        "public-test-key",
        {
          global: {
            fetch: async (input) => {
              const url = new URL(String(input));
              options.requests.push(`${url.pathname}?${url.searchParams}`);
              if (url.pathname === "/rest/v1/events") {
                const row = url.searchParams.has("source_key")
                  ? options.owner
                  : options.aliasTarget;
                return Response.json(row === null ? [] : [row]);
              }
              if (url.pathname === "/rest/v1/event_source_key_aliases")
                return Response.json(
                  options.alias === null ? [] : [options.alias],
                );
              if (
                url.pathname === "/rest/v1/event_occurrences" ||
                url.pathname === "/rest/v1/event_groups"
              )
                return Response.json([]);
              throw new Error(`Unexpected catalog request: ${url.pathname}`);
            },
          },
        },
      );
      return createEventMatchRepository(client);
    }

    it("reads merge aliases by target without confusing source-key lookup", async () => {
      const keys = ["skiyaki:first:1", "bitfan:second:2"];
      const client = createClient<Database>(
        "https://example.test",
        "public-test-key",
        {
          global: {
            fetch: async (input) => {
              const url = new URL(String(input));
              expect(url.pathname).toBe("/rest/v1/event_source_key_aliases");
              expect(url.searchParams.get("event_id")).toBe("eq.event-target");
              return Response.json(keys.map((source_key) => ({ source_key })));
            },
          },
        },
      );
      expect(
        await createEventMatchRepository(client).findMergeAliasKeys(
          "event-target",
        ),
      ).toEqual(keys);
    });

    it("resolves a merged route's source key to the merge target", async () => {
      const requests: string[] = [];
      const event = await repositoryWith({
        owner: null,
        alias: { event_id: "event-target" },
        aliasTarget: target,
        requests,
      }).findExactBySourceKey("skiyaki:memetokyo.jp:legend");
      expect(event?.id).toBe("event-target");
      expect(event?.sourceKey).toBe("bitfan:sayostay:legend");
      expect(
        requests.some(
          (request) =>
            request.startsWith("/rest/v1/event_source_key_aliases") &&
            request.includes("source_key=eq.skiyaki%3Amemetokyo.jp%3Alegend"),
        ),
      ).toBe(true);
      expect(
        requests.some(
          (request) =>
            request.startsWith("/rest/v1/events") &&
            request.includes("id=eq.event-target") &&
            request.includes("canceled_at=is.null"),
        ),
      ).toBe(true);
    });

    it("prefers an active Event that owns the source key over an alias", async () => {
      const requests: string[] = [];
      const event = await repositoryWith({
        owner: { ...target, id: "event-owner", source_key: "skiyaki:x:1" },
        alias: { event_id: "event-target" },
        aliasTarget: target,
        requests,
      }).findExactBySourceKey("skiyaki:x:1");
      expect(event?.id).toBe("event-owner");
      expect(
        requests.some((request) =>
          request.startsWith("/rest/v1/event_source_key_aliases"),
        ),
      ).toBe(false);
    });

    it("returns null when the alias target is canceled or absent", async () => {
      const event = await repositoryWith({
        owner: null,
        alias: { event_id: "event-target" },
        aliasTarget: null,
        requests: [],
      }).findExactBySourceKey("skiyaki:memetokyo.jp:legend");
      expect(event).toBeNull();
    });

    describe("after an existing-Event merge (stage 4)", () => {
      // The merge source keeps its source_key but is canceled, and the same
      // key is an alias of the merge target. The fake applies the PostgREST
      // filters the repository sends, so the canceled owner is really
      // filtered out rather than omitted by the fixture.
      const mergeSource = {
        ...target,
        id: "event-merge-source",
        source_key: "bitfan:sayostay:131190",
        canceled_at: "2026-12-24T00:00:00.000Z",
      };
      const mergeTarget = {
        ...target,
        id: "event-merge-target",
        source_key: "skiyaki:arcana-project.jp:legend",
        canceled_at: null,
      };

      function matchesFilters(
        row: Readonly<Record<string, unknown>>,
        params: URLSearchParams,
      ) {
        for (const [column, filter] of params) {
          if (column === "select") continue;
          if (filter === "is.null") {
            if (row[column] !== null) return false;
          } else if (filter.startsWith("eq.")) {
            if (String(row[column]) !== filter.slice("eq.".length))
              return false;
          } else {
            throw new Error(`Unexpected filter ${column}=${filter}`);
          }
        }
        return true;
      }

      function repositoryAfterMerge(
        aliases: readonly { source_key: string; event_id: string }[],
        requests: string[],
      ) {
        const client = createClient<Database>(
          "https://example.test",
          "public-test-key",
          {
            global: {
              fetch: async (input) => {
                const url = new URL(String(input));
                requests.push(`${url.pathname}?${url.searchParams}`);
                if (url.pathname === "/rest/v1/events")
                  return Response.json(
                    [mergeSource, mergeTarget].filter((row) =>
                      matchesFilters(row, url.searchParams),
                    ),
                  );
                if (url.pathname === "/rest/v1/event_source_key_aliases")
                  return Response.json(
                    aliases.filter((row) =>
                      matchesFilters(row, url.searchParams),
                    ),
                  );
                if (
                  url.pathname === "/rest/v1/event_occurrences" ||
                  url.pathname === "/rest/v1/event_groups"
                )
                  return Response.json([]);
                throw new Error(`Unexpected catalog request: ${url.pathname}`);
              },
            },
          },
        );
        return createEventMatchRepository(client);
      }

      it("resolves the canceled source's own source key to the merge target", async () => {
        const requests: string[] = [];
        const event = await repositoryAfterMerge(
          [
            {
              source_key: "bitfan:sayostay:131190",
              event_id: "event-merge-target",
            },
          ],
          requests,
        ).findExactBySourceKey("bitfan:sayostay:131190");
        expect(event?.id).toBe("event-merge-target");
        expect(event?.sourceKey).toBe("skiyaki:arcana-project.jp:legend");
        // The canceled source is looked up by its key first and skipped.
        expect(requests[0]).toContain(
          "source_key=eq.bitfan%3Asayostay%3A131190",
        );
        expect(requests[0]).toContain("canceled_at=is.null");
        expect(
          requests.some((request) =>
            request.startsWith("/rest/v1/event_source_key_aliases"),
          ),
        ).toBe(true);
      });

      it("does not resolve the canceled source itself when no alias exists", async () => {
        const event = await repositoryAfterMerge([], []).findExactBySourceKey(
          "bitfan:sayostay:131190",
        );
        expect(event).toBeNull();
      });
    });

    it("returns null when neither an Event nor an alias owns the key", async () => {
      const event = await repositoryWith({
        owner: null,
        alias: null,
        aliasTarget: null,
        requests: [],
      }).findExactBySourceKey("skiyaki:memetokyo.jp:new");
      expect(event).toBeNull();
    });
  });
});
