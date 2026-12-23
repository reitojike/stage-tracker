import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/data/database.types";
import { server } from "@/test/msw/server";
import { loadOfficialImportReviewQueue } from "./official-import-review";

vi.mock("server-only", () => ({}));

const SUPABASE_URL = "https://example-project.supabase.test";
const REST_URL = `${SUPABASE_URL}/rest/v1`;

function createTestClient(): SupabaseClient<Database> {
  return createClient<Database>(SUPABASE_URL, "anon-key", {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function candidateRow(index: number, currentEvent: object | null = null) {
  const suffix = String(index).padStart(12, "0");
  return {
    id: `00000000-0000-4000-8000-${suffix}`,
    candidate_kind: "event",
    source_id: "event.test",
    canonical_url: `https://example.test/events/${index}`,
    observed_at: "2026-09-23T00:00:00Z",
    official_external_id: `event-${index}`,
    recovery_review_required: false,
    recovery_hold_run_id: null,
    proposal_version: "event.v1",
    proposal: {
      sourceKey: `test:${index}`,
      title: `候補 ${index}`,
      venue: null,
      memo: null,
      sourceUrl: `https://example.test/events/${index}`,
      startsOn: "2026-10-01",
      endsOn: "2026-10-01",
      occurrences: [],
    },
    evidence_locator: { rowLabel: `候補 ${index}` },
    plan_summary: {
      version: "event_plan.v1",
      action: currentEvent === null ? "create" : "update",
      detailsChanged: currentEvent !== null,
      rangeChanged: false,
      newOccurrenceCount: 0,
      endsAtFixCount: 0,
      doorsAtFixCount: 0,
      keptOccurrenceCount: 0,
      genreChanged: false,
      groupsChanged: false,
    },
    deterministic_match_status: currentEvent === null ? "unmatched" : "matched",
    semantic_match_status: "not_used",
    resolved_event_id:
      currentEvent === null ? null : "11111111-1111-4111-8111-111111111111",
    resolved_ticket_opportunity_id: null,
    jev_decision_evidence: null,
    review_status: "pending",
    apply_status: "not_started",
    failure_classification: null,
    run_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    active_apply_lease_expires_at: null,
    official_import_runs: { status: "completed" },
    current_event: currentEvent,
    current_ticket_opportunity: null,
  };
}

function ticketCandidateRow() {
  const ticketId = "33333333-3333-4333-8333-333333333333";
  return {
    id: "00000000-0000-4000-8000-000000000001",
    candidate_kind: "ticket_opportunity",
    source_id: "ticket.test",
    canonical_url: "https://example.test/tickets/1",
    observed_at: "2026-09-23T00:00:00Z",
    official_external_id: "ticket-1",
    recovery_review_required: false,
    recovery_hold_run_id: null,
    proposal_version: "ticket_opportunity.v1",
    proposal: {
      eventSourceKey: "test:event",
      sourceKey: "test:ticket",
      displayName: "提案販売情報",
      sourceUrl: "https://example.test/tickets/1",
      memo: null,
      targetScope: "selected_occurrences",
      targetOccurrences: ["2026-10-02T01:00:00Z"],
      milestones: [],
    },
    evidence_locator: { rowLabel: "販売情報" },
    plan_summary: {
      version: "ticket_opportunity_plan.v1",
      action: "update",
      eventChanged: false,
      detailsChanged: false,
      occurrencesChanged: true,
      milestonesChanged: true,
      targetOccurrenceCount: 1,
      milestoneCount: 1,
    },
    deterministic_match_status: "matched",
    semantic_match_status: "not_used",
    resolved_event_id: null,
    resolved_ticket_opportunity_id: ticketId,
    jev_decision_evidence: null,
    review_status: "pending",
    apply_status: "not_started",
    failure_classification: null,
    run_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    active_apply_lease_expires_at: null,
    official_import_runs: { status: "completed" },
    current_event: null,
    current_ticket_opportunity: {
      id: ticketId,
      event_id: "11111111-1111-4111-8111-111111111111",
      source_key: "test:ticket",
      display_name: "現在の販売情報",
      source_url: "https://example.test/tickets/1",
      memo: null,
      target_scope: "selected_occurrences",
      current_event: {
        id: "11111111-1111-4111-8111-111111111111",
        source_key: "test:old-event",
        title: "現在の対象公演",
      },
    },
  };
}

afterEach(() => server.resetHandlers());

describe("loadOfficialImportReviewQueue", () => {
  it("keeps the active queue filters while selecting the publication run FK", async () => {
    const row = candidateRow(1);
    server.use(
      http.get(`${REST_URL}/official_import_candidates`, ({ request }) => {
        const params = new URL(request.url).searchParams;
        expect(params.get("select")).toContain(
          "official_import_runs!official_import_candidates_run_id_fkey!inner(status)",
        );
        expect(params.get("official_import_runs.status")).toBe("eq.completed");
        expect(params.get("review_status")).toBe(
          "in.(pending,approved,blocked_for_identity_review)",
        );
        expect(params.get("apply_status")).toBe("neq.applied");
        expect(params.get("dismissed_at")).toBe("is.null");
        return HttpResponse.json([row], {
          headers: { "content-range": "0-0/1" },
        });
      }),
    );

    await expect(
      loadOfficialImportReviewQueue(createTestClient()),
    ).resolves.toMatchObject({
      ok: true,
      value: [
        { id: row.id, proposal: { kind: "event", title: row.proposal.title } },
      ],
    });
  });

  it.each([
    {
      name: "false with no hold run",
      sourceId: "event.test",
      required: false,
      holdRunId: null,
    },
    {
      name: "true with unknown hold history",
      sourceId: "event.kabuki-bito.schedule",
      required: true,
      holdRunId: null,
    },
    {
      name: "true with a known hold run",
      sourceId: "event.kabuki-bito.schedule",
      required: true,
      holdRunId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    },
  ])(
    "maps the $name recovery marker without another run lookup",
    async (marker) => {
      const row = {
        ...candidateRow(12),
        source_id: marker.sourceId,
        recovery_review_required: marker.required,
        recovery_hold_run_id: marker.holdRunId,
      };
      let candidateRequests = 0;
      server.use(
        http.get(REST_URL + "/official_import_candidates", ({ request }) => {
          candidateRequests += 1;
          const params = new URL(request.url).searchParams;
          expect(params.get("select")).toContain(
            "official_import_runs!official_import_candidates_run_id_fkey!inner(status)",
          );
          expect(params.get("official_import_runs.status")).toBe(
            "eq.completed",
          );
          return HttpResponse.json([row], {
            headers: { "content-range": "0-0/1" },
          });
        }),
      );

      const result = await loadOfficialImportReviewQueue(createTestClient());

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value[0]).toMatchObject({
          recoveryReviewRequired: marker.required,
          recoveryHoldRunId: marker.holdRunId,
        });
      }
      expect(candidateRequests).toBe(1);
    },
  );

  const invalidRecoveryRows: {
    readonly name: string;
    readonly makeRow: () => Record<string, unknown>;
  }[] = [
    {
      name: "missing required recovery flag",
      makeRow: () => {
        const row: Record<string, unknown> = { ...candidateRow(13) };
        delete row.recovery_review_required;
        return row;
      },
    },
    {
      name: "missing nullable hold id",
      makeRow: () => {
        const row: Record<string, unknown> = { ...candidateRow(14) };
        delete row.recovery_hold_run_id;
        return row;
      },
    },
    {
      name: "false marker with a hold id",
      makeRow: () => ({
        ...candidateRow(15),
        recovery_review_required: false,
        recovery_hold_run_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      }),
    },
    {
      name: "malformed hold id",
      makeRow: () => ({
        ...candidateRow(16),
        source_id: "event.kabuki-bito.schedule",
        recovery_review_required: true,
        recovery_hold_run_id: "not-a-uuid",
      }),
    },
    {
      name: "true marker on another Event source",
      makeRow: () => ({
        ...candidateRow(17),
        recovery_review_required: true,
        recovery_hold_run_id: null,
      }),
    },
    {
      name: "true marker on a Ticket candidate",
      makeRow: () => ({
        ...ticketCandidateRow(),
        recovery_review_required: true,
        recovery_hold_run_id: null,
      }),
    },
  ];

  it.each(invalidRecoveryRows)(
    "fails closed for $name recovery metadata",
    async ({ makeRow }) => {
      server.use(
        http.get(REST_URL + "/official_import_candidates", () =>
          HttpResponse.json([makeRow()], {
            headers: { "content-range": "0-0/1" },
          }),
        ),
      );

      await expect(
        loadOfficialImportReviewQueue(createTestClient()),
      ).resolves.toMatchObject({ ok: false });
    },
  );

  it("excludes dismissed failures at the database query boundary", async () => {
    server.use(
      http.get(`${REST_URL}/official_import_candidates`, ({ request }) => {
        expect(new URL(request.url).searchParams.get("dismissed_at")).toBe(
          "is.null",
        );
        return HttpResponse.json([], {
          headers: { "content-range": "*/0" },
        });
      }),
    );
    await expect(
      loadOfficialImportReviewQueue(createTestClient()),
    ).resolves.toMatchObject({ ok: true, value: [] });
  });

  it("suggests the observed Hakataza Event despite a changed published period", async () => {
    const ticket = {
      ...ticketCandidateRow(),
      source_id: "ticket.shochiku.schedule",
      official_external_id: "2026:hakataza:play:general",
      evidence_locator: {
        sectionLabel: "博多座 / 九月博多座特別公演 坂東玉三郎 出演",
      },
      review_status: "blocked_for_identity_review",
      deterministic_match_status: "unresolved",
      semantic_match_status: "low_confidence",
      resolved_ticket_opportunity_id: null,
      current_ticket_opportunity: null,
    };
    const eventId = "22222222-2222-4222-8222-222222222222";
    server.use(
      http.get(`${REST_URL}/official_import_candidates`, () =>
        HttpResponse.json([ticket], {
          headers: { "content-range": "0-0/1" },
        }),
      ),
      http.get(`${REST_URL}/events`, () =>
        HttpResponse.json([
          {
            id: eventId,
            title: "九月博多座特別公演",
            venue: "博多座",
            starts_on: "2026-09-03",
            ends_on: "2026-09-14",
          },
          {
            id: "33333333-3333-4333-8333-333333333333",
            title: "無関係な公演",
            venue: "南座",
            starts_on: "2026-09-04",
            ends_on: "2026-09-14",
          },
        ]),
      ),
    );
    const result = await loadOfficialImportReviewQueue(createTestClient());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value[0]?.suggestedEvents).toEqual([
        {
          id: eventId,
          title: "九月博多座特別公演",
          venue: "博多座",
          startsOn: "2026-09-03",
          endsOn: "2026-09-14",
        },
      ]);
    }
  });

  it("ranks up to five same-venue events using a nested performance year outside Shochiku", async () => {
    const ticket = {
      ...ticketCandidateRow(),
      source_id: "ticket.takarazuka.friends",
      official_external_id: "takarazuka:tomonokai:2027:snow:tokyo:first",
      evidence_locator: { sectionLabel: "東京宝塚劇場 / 雪組公演" },
      review_status: "blocked_for_identity_review",
      resolved_ticket_opportunity_id: null,
      current_ticket_opportunity: null,
    };
    server.use(
      http.get(`${REST_URL}/official_import_candidates`, () =>
        HttpResponse.json([ticket], { headers: { "content-range": "0-0/1" } }),
      ),
      http.get(`${REST_URL}/events`, ({ request }) => {
        expect(new URL(request.url).searchParams.getAll("starts_on")).toEqual([
          "gte.2027-01-01",
          "lte.2027-12-31",
        ]);
        return HttpResponse.json(
          Array.from({ length: 7 }, (_, index) => ({
            id: String(index),
            title: index === 6 ? "雪組公演" : "別公演",
            venue: "東京宝塚劇場",
            starts_on: "2027-02-01",
            ends_on: "2027-03-01",
          })),
        );
      }),
    );
    const result = await loadOfficialImportReviewQueue(createTestClient());
    expect(result.ok && result.value[0]?.runId).toBe(ticket.run_id);
    expect(
      result.ok && result.value[0]?.suggestedEvents?.map((item) => item.id),
    ).toEqual(["6", "0", "1", "2", "3"]);
  });
  it("blocks legacy pending Jev-dependent Event and Ticket candidates in the review UI", async () => {
    const matchedEvent = {
      ...candidateRow(1),
      deterministic_match_status: "unresolved",
      semantic_match_status: "matched",
    };
    const unmatchedEvent = {
      ...candidateRow(2),
      deterministic_match_status: "unresolved",
      semantic_match_status: "unmatched",
    };
    const matchedTicket = {
      ...ticketCandidateRow(),
      id: "00000000-0000-4000-8000-000000000003",
      semantic_match_status: "matched",
      resolved_ticket_opportunity_id: null,
      current_ticket_opportunity: null,
    };
    server.use(
      http.get(`${REST_URL}/official_import_candidates`, () =>
        HttpResponse.json([matchedEvent, unmatchedEvent, matchedTicket], {
          headers: { "content-range": "0-2/3" },
        }),
      ),
    );

    const result = await loadOfficialImportReviewQueue(createTestClient());

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toHaveLength(3);
      for (const candidate of result.value) {
        expect(candidate.reviewStatus).toBe("blocked_for_identity_review");
        expect(candidate.blockedReason).toContain(
          candidate.kind === "ticket_opportunity"
            ? "既存Eventを指定して承認できます"
            : "Jevの照合結果だけでは",
        );
      }
    }
  });

  it("keyset-pages a queue larger than one API page without skipping candidates", async () => {
    const rows = Array.from({ length: 501 }, (_, index) =>
      candidateRow(index + 1),
    );
    let requestCount = 0;
    server.use(
      http.get(`${REST_URL}/official_import_candidates`, ({ request }) => {
        requestCount += 1;
        const url = new URL(request.url);
        expect(url.searchParams.get("order")).toBe("id.asc");
        expect(url.searchParams.get("limit")).toBe("500");
        const idFilter = url.searchParams.get("id");
        const cursor = idFilter?.startsWith("gt.")
          ? idFilter.slice("gt.".length)
          : null;
        const remaining =
          cursor === null ? rows : rows.filter((row) => row.id > cursor);
        const page = remaining.slice(0, 500);
        return HttpResponse.json(page, {
          headers: {
            "content-range": `0-${page.length - 1}/${remaining.length}`,
          },
        });
      }),
    );

    const result = await loadOfficialImportReviewQueue(createTestClient());

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toHaveLength(501);
      expect(new Set(result.value.map((candidate) => candidate.id)).size).toBe(
        501,
      );
    }
    expect(requestCount).toBe(2);
  });

  it("offers the planned merge target of an identity-held Event candidate (Issue #1166)", async () => {
    const eventId = "11111111-1111-4111-8111-111111111111";
    const target = {
      id: eventId,
      source_key: "bitfan:sayostay:legend",
      title: "良イ音シヲ！LEGEND SONGS 2026",
      venue: "KANDA SQUARE HALL",
      memo: null,
      source_url: null,
      starts_on: "2026-12-29",
      ends_on: "2026-12-29",
    };
    const held = {
      ...candidateRow(1, target),
      deterministic_match_status: "unresolved",
      semantic_match_status: "low_confidence",
    };
    const resolved = {
      ...candidateRow(2, target),
      id: "00000000-0000-4000-8000-000000000099",
    };
    server.use(
      http.get(`${REST_URL}/official_import_candidates`, () =>
        HttpResponse.json([held, resolved], {
          headers: { "content-range": "0-1/2" },
        }),
      ),
      http.get(`${REST_URL}/event_occurrences`, () =>
        HttpResponse.json([], { headers: { "content-range": "*/0" } }),
      ),
    );

    const result = await loadOfficialImportReviewQueue(createTestClient());

    expect(result.ok).toBe(true);
    if (result.ok) {
      const byId = new Map(result.value.map((item) => [item.id, item]));
      expect(byId.get(held.id)?.reviewStatus).toBe(
        "blocked_for_identity_review",
      );
      expect(byId.get(held.id)?.suggestedEvents).toEqual([
        {
          id: eventId,
          title: "良イ音シヲ！LEGEND SONGS 2026",
          venue: "KANDA SQUARE HALL",
          startsOn: "2026-12-29",
          endsOn: "2026-12-29",
        },
      ]);
      expect(byId.get(resolved.id)?.suggestedEvents).toEqual([]);
    }
  });

  it("loads current occurrence values separately for an update review", async () => {
    const eventId = "11111111-1111-4111-8111-111111111111";
    server.use(
      http.get(`${REST_URL}/official_import_candidates`, () =>
        HttpResponse.json(
          [
            candidateRow(1, {
              id: eventId,
              source_key: "test:existing",
              title: "現在の公演",
              venue: "現在の会場",
              memo: null,
              source_url: null,
              starts_on: "2026-10-01",
              ends_on: "2026-10-01",
            }),
          ],
          { headers: { "content-range": "0-0/1" } },
        ),
      ),
      http.get(`${REST_URL}/event_occurrences`, ({ request }) => {
        const url = new URL(request.url);
        expect(url.searchParams.get("event_id")).toContain(eventId);
        expect(url.searchParams.get("canceled_at")).toBe("is.null");
        return HttpResponse.json(
          [
            {
              id: "22222222-2222-4222-8222-222222222222",
              event_id: eventId,
              doors_at: "2026-10-01T00:30:00Z",
              starts_at: "2026-10-01T01:00:00Z",
              ends_at: "2026-10-01T03:30:00Z",
            },
          ],
          { headers: { "content-range": "0-0/1" } },
        );
      }),
    );

    const result = await loadOfficialImportReviewQueue(createTestClient());

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value[0]?.currentEvent?.occurrences).toEqual([
        {
          id: "22222222-2222-4222-8222-222222222222",
          doorsAt: "2026-10-01T00:30:00Z",
          startsAt: "2026-10-01T01:00:00Z",
          endsAt: "2026-10-01T03:30:00Z",
        },
      ]);
      expect(result.value[0]?.plan.hasChanges).toBe(true);
    }
  });

  it("does not mistake an unchanged Event action with a group update for a no-op", async () => {
    const row = candidateRow(1);
    server.use(
      http.get(`${REST_URL}/official_import_candidates`, () =>
        HttpResponse.json(
          [
            {
              ...row,
              plan_summary: {
                ...row.plan_summary,
                action: "unchanged",
                groupsChanged: true,
              },
            },
          ],
          { headers: { "content-range": "0-0/1" } },
        ),
      ),
    );

    const result = await loadOfficialImportReviewQueue(createTestClient());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value[0]?.plan).toEqual({
        action: "unchanged",
        hasChanges: true,
        changes: ["グループを更新"],
      });
    }
  });

  it("loads current ticket details only for opportunities in the review queue", async () => {
    const ticketId = "33333333-3333-4333-8333-333333333333";
    let unscopedParentReads = 0;
    server.use(
      http.get(`${REST_URL}/official_import_candidates`, () =>
        HttpResponse.json([ticketCandidateRow()], {
          headers: { "content-range": "0-0/1" },
        }),
      ),
      http.get(
        `${REST_URL}/ticket_opportunity_target_occurrences`,
        ({ request }) => {
          const url = new URL(request.url);
          expect(url.searchParams.get("opportunity_id")).toContain(ticketId);
          return HttpResponse.json(
            [
              {
                opportunity_id: ticketId,
                occurrence_id: "22222222-2222-4222-8222-222222222222",
                event_occurrences: { starts_at: "2026-10-01T01:00:00Z" },
              },
            ],
            { headers: { "content-range": "0-0/1" } },
          );
        },
      ),
      http.get(`${REST_URL}/ticket_opportunity_milestones`, ({ request }) => {
        const url = new URL(request.url);
        expect(url.searchParams.get("opportunity_id")).toContain(ticketId);
        return HttpResponse.json(
          [
            {
              id: "44444444-4444-4444-8444-444444444444",
              opportunity_id: ticketId,
              milestone_type: "sale_start",
              temporal_precision: "datetime",
              date_value: null,
              at: "2026-09-01T01:00:00Z",
              starts_at: null,
              ends_at: null,
              created_at: "2026-08-01T00:00:00Z",
              updated_at: "2026-08-01T00:00:00Z",
            },
          ],
          { headers: { "content-range": "0-0/1" } },
        );
      }),
      http.get(`${REST_URL}/ticket_opportunities`, () => {
        unscopedParentReads += 1;
        return HttpResponse.json([], {
          headers: { "content-range": "*/0" },
        });
      }),
    );

    const result = await loadOfficialImportReviewQueue(createTestClient());

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value[0]?.currentTicketOpportunity).toMatchObject({
        currentEvent: {
          id: "11111111-1111-4111-8111-111111111111",
          sourceKey: "test:old-event",
          title: "現在の対象公演",
        },
        targetOccurrences: ["2026-10-01T01:00:00Z"],
        milestones: [
          {
            type: "sale_start",
            precision: "datetime",
            at: "2026-09-01T01:00:00.000Z",
          },
        ],
      });
    }
    expect(unscopedParentReads).toBe(0);
  });
});
