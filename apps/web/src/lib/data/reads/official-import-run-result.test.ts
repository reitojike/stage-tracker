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
        http.get(`${REST_URL}/official_import_runs`, ({ request }) => {
          const query = new URL(request.url).searchParams;
          expect(query.get("source_id")).toBe(`eq.${sourceId}`);
          // Any status: failed and running runs are the latest result too.
          expect(query.get("status")).toBeNull();
          expect(query.get("order")).toBe("started_at.desc");
          expect(query.get("limit")).toBe("1");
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
        http.get(`${REST_URL}/official_import_runs`, () =>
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
      http.get(`${REST_URL}/official_import_runs`, () =>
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
      http.get(`${REST_URL}/official_import_runs`, () =>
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
      http.get(`${REST_URL}/official_import_runs`, () =>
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
      http.get(`${REST_URL}/official_import_runs`, () =>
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
      http.get(`${REST_URL}/official_import_runs`, () => HttpResponse.json([])),
    );
    await expect(
      loadLatestOfficialImportRunResult(client(), "event.kabuki-bito.schedule"),
    ).resolves.toEqual({ ok: true, value: null });
  });

  it("does not turn a failed run read into an empty history", async () => {
    server.use(
      http.get(`${REST_URL}/official_import_runs`, () =>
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
      http.get(`${REST_URL}/official_import_runs`, () =>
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

  it("rejects an unknown failure reason instead of displaying it", async () => {
    server.use(
      http.get(`${REST_URL}/official_import_runs`, () =>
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
  it("keeps each source's state, so one unreadable source hides no other", async () => {
    server.use(
      http.get(`${REST_URL}/official_import_runs`, ({ request }) =>
        new URL(request.url).searchParams.get("source_id") ===
        "eq.ticket.shochiku.schedule"
          ? HttpResponse.json(
              { code: "42501", message: "private database detail" },
              { status: 403 },
            )
          : HttpResponse.json([]),
      ),
    );
    const states = await loadLatestOfficialImportRunResults(client(), [
      "event.kabuki-bito.schedule",
      "ticket.shochiku.schedule",
      "ticket.vpass.takarazuka-east",
    ]);
    expect([...states]).toEqual([
      ["event.kabuki-bito.schedule", { kind: "loaded", run: null }],
      ["ticket.shochiku.schedule", { kind: "unavailable" }],
      ["ticket.vpass.takarazuka-east", { kind: "loaded", run: null }],
    ]);
  });
});
