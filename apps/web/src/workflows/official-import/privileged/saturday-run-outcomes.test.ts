import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/data/database.types";
import { server } from "@/test/msw/server";
import { loadSaturdayRunOutcomes } from "./saturday-run-outcomes";

vi.mock("server-only", () => ({}));
vi.mock("./supabase", () => ({
  createPrivilegedIngestionClient: () => {
    throw new Error("tests pass an explicit client");
  },
}));

const REST_URL = "https://example-project.supabase.test/rest/v1";

function client(): SupabaseClient<Database> {
  return createClient<Database>(
    "https://example-project.supabase.test",
    "service-key",
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}

describe("Saturday run outcomes for the weekly retry (Issue #1136)", () => {
  it("reads only runs started on the Tokyo Saturday and keeps each source's latest", async () => {
    let query: URLSearchParams | undefined;
    server.use(
      http.get(`${REST_URL}/official_import_runs`, ({ request }) => {
        query = new URL(request.url).searchParams;
        return HttpResponse.json([
          {
            source_id: "event.kabuki-bito.schedule",
            status: "failed",
            failure_classification: "source_fetch",
            started_at: "2026-10-17T05:00:00+00:00",
          },
          {
            source_id: "event.kabuki-bito.schedule",
            status: "completed",
            failure_classification: null,
            started_at: "2026-10-16T22:00:00+00:00",
          },
          {
            source_id: "ticket.shochiku.schedule",
            status: "failed",
            failure_classification: "source_parse",
            started_at: "2026-10-16T22:05:00+00:00",
          },
        ]);
      }),
    );
    const outcomes = await loadSaturdayRunOutcomes(
      ["event.kabuki-bito.schedule", "ticket.shochiku.schedule"],
      "2026-10-17",
      client(),
    );
    expect(query?.get("source_id")).toBe(
      "in.(event.kabuki-bito.schedule,ticket.shochiku.schedule)",
    );
    expect(query?.getAll("started_at")).toEqual([
      "gte.2026-10-16T15:00:00.000Z",
      "lt.2026-10-17T15:00:00.000Z",
    ]);
    expect(query?.get("order")).toBe("started_at.desc");
    expect(outcomes).toEqual(
      new Map([
        [
          "event.kabuki-bito.schedule",
          { status: "failed", failureClassification: "source_fetch" },
        ],
        [
          "ticket.shochiku.schedule",
          { status: "failed", failureClassification: "source_parse" },
        ],
      ]),
    );
  });

  it("fails instead of guessing when the read fails or a row is invalid", async () => {
    server.use(
      http.get(
        `${REST_URL}/official_import_runs`,
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    await expect(
      loadSaturdayRunOutcomes(
        ["event.kabuki-bito.schedule"],
        "2026-10-17",
        client(),
      ),
    ).rejects.toThrow();

    server.use(
      http.get(`${REST_URL}/official_import_runs`, () =>
        HttpResponse.json([
          {
            source_id: "event.kabuki-bito.schedule",
            status: "failed",
            failure_classification: "network",
            started_at: "2026-10-17T05:00:00+00:00",
          },
        ]),
      ),
    );
    await expect(
      loadSaturdayRunOutcomes(
        ["event.kabuki-bito.schedule"],
        "2026-10-17",
        client(),
      ),
    ).rejects.toThrow("invalid state");
    await expect(
      loadSaturdayRunOutcomes(["event.kabuki-bito.schedule"], "x", client()),
    ).rejects.toThrow("Saturday schedule date is invalid");
  });
});
