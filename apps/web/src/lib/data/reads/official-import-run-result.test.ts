import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/data/database.types";
import { server } from "@/test/msw/server";
import {
  deriveOfficialImportScheduledRetryRunId,
  deriveOfficialImportScheduledRunId,
} from "@/workflows/official-import/run-identity";
import {
  loadLatestOfficialImportRunResult,
  loadLatestOfficialImportRunResults,
} from "./official-import-run-result";

vi.mock("server-only", () => ({}));

const REST_URL = "https://example-project.supabase.test/rest/v1";
const RUN_ID = "00000000-0000-4000-8000-000000000001";
const LATEST_RUN_SELECT =
  "id,source_id,started_at,finished_at,status,failure_classification,failure_phase,failure_reason";

function client(): SupabaseClient<Database> {
  return createClient<Database>(
    "https://example-project.supabase.test",
    "anon-key",
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}

function runRow(overrides: Record<string, unknown>) {
  return {
    id: RUN_ID,
    started_at: "2026-12-14T01:00:00.123456+00:00",
    finished_at: "2026-12-14T01:05:00+00:00",
    status: "completed",
    failure_classification: null,
    failure_phase: null,
    failure_reason: null,
    ...overrides,
  };
}

function countHandler(table: string, total: number) {
  return http.head(`${REST_URL}/${table}`, ({ request }) => {
    expect(new URL(request.url).searchParams.get("run_id")).toBe(
      `eq.${RUN_ID}`,
    );
    return new HttpResponse(null, {
      status: 200,
      headers: { "Content-Range": `*/${total}` },
    });
  });
}

describe("latest official import run result", () => {
  it.each([
    "event.kabuki-bito.schedule",
    "ticket.shochiku.schedule",
    "event.takarazuka.revue",
    "ticket.takarazuka.revue-general-sale",
    "ticket.takarazuka-friends.schedule-pdf",
    "event.meme-tokyo.calendar",
    "event.arcana-project.calendar",
    "event.sayostay.schedule",
    "event.cynhn.calendar",
    "event.pupa.schedule",
    "event.kyurushite.schedule",
    "event.chumtoto.schedule",
    "ticket.vpass.takarazuka-east",
    "ticket.vpass.takarazuka-west",
  ] as const)(
    "reads the latest %s run with candidate and held-page counts",
    async (sourceId) => {
      server.use(
        http.get(`${REST_URL}/official_import_latest_runs`, ({ request }) => {
          const query = new URL(request.url).searchParams;
          expect(query.get("source_id")).toBe(`eq.${sourceId}`);
          expect(query.get("select")).toBe(LATEST_RUN_SELECT);
          // Any status: failed and running runs are the latest result too.
          expect(query.get("status")).toBeNull();
          // The view already keeps only the latest run of each source.
          expect(query.get("order")).toBeNull();
          expect(query.get("limit")).toBeNull();
          return HttpResponse.json([runRow({})]);
        }),
        countHandler("official_import_candidates", 3),
        countHandler("official_import_held_pages", 2),
      );
      const result = await loadLatestOfficialImportRunResult(
        client(),
        sourceId,
      );
      expect(result).toEqual({
        ok: true,
        value: {
          sourceId,
          runId: RUN_ID,
          startedAt: "2026-12-14T01:00:00.123456+00:00",
          finishedAt: "2026-12-14T01:05:00+00:00",
          status: "completed",
          candidateCount: 3,
          heldPageCount: 2,
        },
      });
    },
  );

  describe("weekly next-day retry runs (Issue #1136)", () => {
    const sourceId = "event.kabuki-bito.schedule";
    // 2026-10-17T22:00Z is the Tokyo Sunday 2026-10-18 07:00 slot.
    const retryId = deriveOfficialImportScheduledRetryRunId(
      sourceId,
      "2026-10-18",
    );

    function serveRun(row: Record<string, unknown>) {
      server.use(
        http.get(`${REST_URL}/official_import_latest_runs`, () =>
          HttpResponse.json([runRow(row)]),
        ),
        http.head(
          `${REST_URL}/official_import_candidates`,
          () =>
            new HttpResponse(null, {
              status: 200,
              headers: { "Content-Range": "*/0" },
            }),
        ),
        http.head(
          `${REST_URL}/official_import_held_pages`,
          () =>
            new HttpResponse(null, {
              status: 200,
              headers: { "Content-Range": "*/0" },
            }),
        ),
      );
    }

    it.each([
      ["completed", {}],
      ["running", { status: "running", finished_at: null }],
      [
        "failed",
        {
          status: "failed",
          failure_classification: "source_fetch",
          failure_phase: "acquisition",
          failure_reason: "source_fetch",
        },
      ],
    ] as const)("marks a %s retry run as the retry", async (status, row) => {
      serveRun({
        id: retryId,
        started_at: "2026-10-17T22:00:01+00:00",
        ...row,
      });
      const result = await loadLatestOfficialImportRunResult(
        client(),
        sourceId,
      );
      expect(result).toMatchObject({
        ok: true,
        value: { runId: retryId, status, retry: true },
      });
    });

    it("still marks a retry run whose delivery started on the next Tokyo day", async () => {
      serveRun({ id: retryId, started_at: "2026-10-18T16:00:00+00:00" });
      const result = await loadLatestOfficialImportRunResult(
        client(),
        sourceId,
      );
      expect(result).toMatchObject({ ok: true, value: { retry: true } });
    });

    it("does not mark the normal slot run or another source's retry identity", async () => {
      serveRun({
        id: deriveOfficialImportScheduledRunId(sourceId, "2026-10-18"),
        started_at: "2026-10-17T22:00:01+00:00",
      });
      const normal = await loadLatestOfficialImportRunResult(
        client(),
        sourceId,
      );
      expect(normal.ok && normal.value).not.toHaveProperty("retry");

      serveRun({
        id: deriveOfficialImportScheduledRetryRunId(
          "ticket.shochiku.schedule",
          "2026-10-18",
        ),
        started_at: "2026-10-17T22:00:01+00:00",
      });
      const other = await loadLatestOfficialImportRunResult(client(), sourceId);
      expect(other.ok && other.value).not.toHaveProperty("retry");
    });
  });

  it("keeps a completed run without candidates distinct from a failure", async () => {
    server.use(
      http.get(`${REST_URL}/official_import_latest_runs`, () =>
        HttpResponse.json([runRow({})]),
      ),
      countHandler("official_import_candidates", 0),
      countHandler("official_import_held_pages", 0),
    );
    const result = await loadLatestOfficialImportRunResult(
      client(),
      "event.kabuki-bito.schedule",
    );
    expect(result).toMatchObject({
      ok: true,
      value: { status: "completed", candidateCount: 0, heldPageCount: 0 },
    });
  });

  it("returns failure clues of a failed run without counting rows", async () => {
    const counted = vi.fn();
    server.use(
      http.get(`${REST_URL}/official_import_latest_runs`, () =>
        HttpResponse.json([
          runRow({
            status: "failed",
            failure_classification: "source_parse",
            failure_phase: "acquisition",
            failure_reason: "unsupported_format",
          }),
        ]),
      ),
      http.head(`${REST_URL}/official_import_candidates`, () => {
        counted();
        return new HttpResponse(null, { status: 500 });
      }),
    );
    const result = await loadLatestOfficialImportRunResult(
      client(),
      "ticket.shochiku.schedule",
    );
    expect(result).toEqual({
      ok: true,
      value: {
        sourceId: "ticket.shochiku.schedule",
        runId: RUN_ID,
        startedAt: "2026-12-14T01:00:00.123456+00:00",
        finishedAt: "2026-12-14T01:05:00+00:00",
        status: "failed",
        failureClassification: "source_parse",
        failurePhase: "acquisition",
        failureReason: "unsupported_format",
      },
    });
    expect(counted).not.toHaveBeenCalled();
  });

  it("keeps a failed run whose optional clues were not recorded", async () => {
    server.use(
      http.get(`${REST_URL}/official_import_latest_runs`, () =>
        HttpResponse.json([
          runRow({ status: "failed", failure_classification: "unexpected" }),
        ]),
      ),
    );
    const result = await loadLatestOfficialImportRunResult(
      client(),
      "event.takarazuka.revue",
    );
    expect(result).toMatchObject({
      ok: true,
      value: {
        status: "failed",
        failureClassification: "unexpected",
        failurePhase: null,
        failureReason: null,
      },
    });
  });

  it("reports a running run without counts", async () => {
    server.use(
      http.get(`${REST_URL}/official_import_latest_runs`, () =>
        HttpResponse.json([runRow({ status: "running", finished_at: null })]),
      ),
    );
    const result = await loadLatestOfficialImportRunResult(
      client(),
      "event.kabuki-bito.schedule",
    );
    expect(result).toEqual({
      ok: true,
      value: {
        sourceId: "event.kabuki-bito.schedule",
        runId: RUN_ID,
        startedAt: "2026-12-14T01:00:00.123456+00:00",
        finishedAt: null,
        status: "running",
      },
    });
  });

  it("returns null when the source has no run", async () => {
    server.use(
      http.get(`${REST_URL}/official_import_latest_runs`, () =>
        HttpResponse.json([]),
      ),
    );
    await expect(
      loadLatestOfficialImportRunResult(client(), "event.kabuki-bito.schedule"),
    ).resolves.toEqual({ ok: true, value: null });
  });

  it("does not turn a failed run read into an empty history", async () => {
    server.use(
      http.get(`${REST_URL}/official_import_latest_runs`, () =>
        HttpResponse.json(
          { code: "42501", message: "private database detail" },
          { status: 403 },
        ),
      ),
    );
    const result = await loadLatestOfficialImportRunResult(
      client(),
      "event.kabuki-bito.schedule",
    );
    expect(result).toMatchObject({
      ok: false,
      error: { kind: "permission-denied" },
    });
  });

  it("does not report zero candidates when the count read fails", async () => {
    server.use(
      http.get(`${REST_URL}/official_import_latest_runs`, () =>
        HttpResponse.json([runRow({})]),
      ),
      http.head(
        `${REST_URL}/official_import_candidates`,
        () => new HttpResponse(null, { status: 500 }),
      ),
      countHandler("official_import_held_pages", 0),
    );
    const result = await loadLatestOfficialImportRunResult(
      client(),
      "event.kabuki-bito.schedule",
    );
    expect(result.ok).toBe(false);
  });

  it("does not pick a latest run when the view returns more than one row", async () => {
    server.use(
      http.get(`${REST_URL}/official_import_latest_runs`, () =>
        HttpResponse.json([runRow({}), runRow({})]),
      ),
    );
    const result = await loadLatestOfficialImportRunResult(
      client(),
      "event.kabuki-bito.schedule",
    );
    expect(result).toMatchObject({ ok: false, error: { kind: "failure" } });
  });

  it("rejects an unknown failure reason instead of displaying it", async () => {
    server.use(
      http.get(`${REST_URL}/official_import_latest_runs`, () =>
        HttpResponse.json([
          runRow({
            status: "failed",
            failure_classification: "unexpected",
            failure_phase: "acquisition",
            failure_reason: "raw exception text",
          }),
        ]),
      ),
    );
    const result = await loadLatestOfficialImportRunResult(
      client(),
      "event.kabuki-bito.schedule",
    );
    expect(result).toMatchObject({
      ok: false,
      error: { kind: "failure" },
    });
  });
});

describe("latest official import run results of the import screen", () => {
  const KABUKI_RUN = "00000000-0000-4000-8000-0000000000a1";
  const SHOCHIKU_RUN = "00000000-0000-4000-8000-0000000000a2";
  const TAKARAZUKA_RUN = "00000000-0000-4000-8000-0000000000a3";
  const EAST_RUN = "00000000-0000-4000-8000-0000000000a4";

  function countsByRun(
    table: string,
    totals: Readonly<Record<string, number>>,
    requested: string[],
  ) {
    return http.head(`${REST_URL}/${table}`, ({ request }) => {
      const runId = (
        new URL(request.url).searchParams.get("run_id") ?? ""
      ).replace(/^eq\./, "");
      requested.push(runId);
      const total = totals[runId];
      return total === undefined
        ? new HttpResponse(null, { status: 500 })
        : new HttpResponse(null, {
            status: 200,
            headers: { "Content-Range": `*/${total}` },
          });
    });
  }

  it("reads every source's latest run with one view request", async () => {
    const viewRequests: URLSearchParams[] = [];
    const candidateRuns: string[] = [];
    const heldPageRuns: string[] = [];
    server.use(
      http.get(`${REST_URL}/official_import_runs`, () => {
        throw new Error("the batched read must not query runs per source");
      }),
      http.get(`${REST_URL}/official_import_latest_runs`, ({ request }) => {
        viewRequests.push(new URL(request.url).searchParams);
        return HttpResponse.json([
          runRow({ id: KABUKI_RUN, source_id: "event.kabuki-bito.schedule" }),
          runRow({
            id: SHOCHIKU_RUN,
            source_id: "ticket.shochiku.schedule",
            status: "failed",
            failure_classification: "source_fetch",
            failure_phase: "acquisition",
            failure_reason: "source_fetch",
          }),
          runRow({
            id: TAKARAZUKA_RUN,
            source_id: "event.takarazuka.revue",
            status: "running",
            finished_at: null,
          }),
          runRow({ id: EAST_RUN, source_id: "ticket.vpass.takarazuka-east" }),
          // A source the screen did not ask for is ignored.
          runRow({ source_id: "event.meme-tokyo.calendar" }),
        ]);
      }),
      countsByRun(
        "official_import_candidates",
        { [KABUKI_RUN]: 3, [EAST_RUN]: 0 },
        candidateRuns,
      ),
      countsByRun(
        "official_import_held_pages",
        { [KABUKI_RUN]: 2, [EAST_RUN]: 1 },
        heldPageRuns,
      ),
    );
    const states = await loadLatestOfficialImportRunResults(client(), [
      "event.kabuki-bito.schedule",
      "ticket.shochiku.schedule",
      "event.takarazuka.revue",
      "ticket.vpass.takarazuka-east",
      "event.chumtoto.schedule",
    ]);

    expect(viewRequests).toHaveLength(1);
    const [query] = viewRequests;
    expect(query?.get("source_id")).toBe(
      "in.(event.kabuki-bito.schedule,ticket.shochiku.schedule,event.takarazuka.revue,ticket.vpass.takarazuka-east,event.chumtoto.schedule)",
    );
    expect(query?.get("select")).toBe(LATEST_RUN_SELECT);
    expect(query?.get("order")).toBeNull();
    expect(query?.get("limit")).toBeNull();
    // Counts are still read per completed run only.
    expect(candidateRuns.sort()).toEqual([KABUKI_RUN, EAST_RUN].sort());
    expect(heldPageRuns.sort()).toEqual([KABUKI_RUN, EAST_RUN].sort());

    expect([...states]).toEqual([
      [
        "event.kabuki-bito.schedule",
        {
          kind: "loaded",
          run: {
            sourceId: "event.kabuki-bito.schedule",
            runId: KABUKI_RUN,
            startedAt: "2026-12-14T01:00:00.123456+00:00",
            finishedAt: "2026-12-14T01:05:00+00:00",
            status: "completed",
            candidateCount: 3,
            heldPageCount: 2,
          },
        },
      ],
      [
        "ticket.shochiku.schedule",
        {
          kind: "loaded",
          run: {
            sourceId: "ticket.shochiku.schedule",
            runId: SHOCHIKU_RUN,
            startedAt: "2026-12-14T01:00:00.123456+00:00",
            finishedAt: "2026-12-14T01:05:00+00:00",
            status: "failed",
            failureClassification: "source_fetch",
            failurePhase: "acquisition",
            failureReason: "source_fetch",
          },
        },
      ],
      [
        "event.takarazuka.revue",
        {
          kind: "loaded",
          run: {
            sourceId: "event.takarazuka.revue",
            runId: TAKARAZUKA_RUN,
            startedAt: "2026-12-14T01:00:00.123456+00:00",
            finishedAt: null,
            status: "running",
          },
        },
      ],
      [
        "ticket.vpass.takarazuka-east",
        {
          kind: "loaded",
          run: {
            sourceId: "ticket.vpass.takarazuka-east",
            runId: EAST_RUN,
            startedAt: "2026-12-14T01:00:00.123456+00:00",
            finishedAt: "2026-12-14T01:05:00+00:00",
            status: "completed",
            candidateCount: 0,
            heldPageCount: 1,
          },
        },
      ],
      ["event.chumtoto.schedule", { kind: "loaded", run: null }],
    ]);
  });

  it("marks a retry run in the batched read", async () => {
    const sourceId = "event.kabuki-bito.schedule";
    const retryId = deriveOfficialImportScheduledRetryRunId(
      sourceId,
      "2026-10-18",
    );
    server.use(
      http.get(`${REST_URL}/official_import_latest_runs`, () =>
        HttpResponse.json([
          runRow({
            id: retryId,
            source_id: sourceId,
            started_at: "2026-10-17T22:00:01+00:00",
            status: "running",
            finished_at: null,
          }),
        ]),
      ),
    );
    const states = await loadLatestOfficialImportRunResults(client(), [
      sourceId,
    ]);
    expect(states.get(sourceId)).toMatchObject({
      kind: "loaded",
      run: { runId: retryId, retry: true },
    });
  });

  it("makes every source unavailable when the one view read fails", async () => {
    let viewRequests = 0;
    server.use(
      http.get(`${REST_URL}/official_import_latest_runs`, () => {
        viewRequests += 1;
        return HttpResponse.json(
          { code: "42501", message: "private database detail" },
          { status: 403 },
        );
      }),
    );
    const states = await loadLatestOfficialImportRunResults(client(), [
      "event.kabuki-bito.schedule",
      "ticket.shochiku.schedule",
      "ticket.vpass.takarazuka-east",
    ]);
    expect(viewRequests).toBe(1);
    expect([...states]).toEqual([
      ["event.kabuki-bito.schedule", { kind: "unavailable" }],
      ["ticket.shochiku.schedule", { kind: "unavailable" }],
      ["ticket.vpass.takarazuka-east", { kind: "unavailable" }],
    ]);
  });

  it("keeps each source's state, so one unreadable row or count hides no other", async () => {
    server.use(
      http.get(`${REST_URL}/official_import_latest_runs`, () =>
        HttpResponse.json([
          // Unknown failure reason: this source alone is unavailable.
          runRow({
            id: SHOCHIKU_RUN,
            source_id: "ticket.shochiku.schedule",
            status: "failed",
            failure_classification: "unexpected",
            failure_reason: "raw exception text",
          }),
          // Its candidate count fails: this source alone is unavailable.
          runRow({ id: EAST_RUN, source_id: "ticket.vpass.takarazuka-east" }),
          // Two rows for one source: no latest run is picked for it.
          runRow({ id: KABUKI_RUN, source_id: "event.takarazuka.revue" }),
          runRow({ id: TAKARAZUKA_RUN, source_id: "event.takarazuka.revue" }),
        ]),
      ),
      countsByRun("official_import_candidates", {}, []),
      countsByRun("official_import_held_pages", { [EAST_RUN]: 0 }, []),
    );
    const states = await loadLatestOfficialImportRunResults(client(), [
      "event.kabuki-bito.schedule",
      "ticket.shochiku.schedule",
      "ticket.vpass.takarazuka-east",
      "event.takarazuka.revue",
    ]);
    expect([...states]).toEqual([
      ["event.kabuki-bito.schedule", { kind: "loaded", run: null }],
      ["ticket.shochiku.schedule", { kind: "unavailable" }],
      ["ticket.vpass.takarazuka-east", { kind: "unavailable" }],
      ["event.takarazuka.revue", { kind: "unavailable" }],
    ]);
  });

  it("does not query the view when no source is listed", async () => {
    const viewRead = vi.fn();
    server.use(
      http.get(`${REST_URL}/official_import_latest_runs`, () => {
        viewRead();
        return HttpResponse.json([]);
      }),
    );
    const states = await loadLatestOfficialImportRunResults(client(), []);
    expect(states.size).toBe(0);
    expect(viewRead).not.toHaveBeenCalled();
  });
});
