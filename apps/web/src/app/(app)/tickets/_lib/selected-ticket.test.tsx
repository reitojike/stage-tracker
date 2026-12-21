import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import {
  err,
  instantSchema,
  ok,
  ticketOpportunityIdSchema,
  ticketOpportunityWithTargetsSchema,
  ticketOpportunityMilestoneSchema,
} from "@stage-tracker/domain";
import type { Database } from "@/lib/data/database.types";
import type { TicketOpportunityDetail } from "@/lib/data";
import { resolveScreenNow } from "@/app/_lib/now";
import {
  loadSelectedTicket,
  parseTicketSelection,
  type SelectedTicket,
} from "./selected-ticket";
import { SelectedTicketView } from "../_components/SelectedTicketView";

const reads = vi.hoisted(() => ({ public: vi.fn() }));
vi.mock("@/lib/data", async (original) => ({
  ...(await original<typeof import("@/lib/data")>()),
  listTicketOpportunities: reads.public,
}));

const A = ticketOpportunityIdSchema.parse(
  "44444444-4444-4444-8444-444444444444",
);
const B = ticketOpportunityIdSchema.parse(
  "44444444-4444-4444-8444-444444444445",
);
const now = resolveScreenNow(Date.parse("2026-03-01T00:00:00Z"));
const client = createClient<Database>("https://example.supabase.test", "anon", {
  auth: { persistSession: false },
});
const stamp = "2026-01-01T00:00:00Z";

function detail(id = A): TicketOpportunityDetail {
  return {
    opportunityWithTargets: ticketOpportunityWithTargetsSchema.parse({
      opportunity: {
        id,
        eventId: "22222222-2222-4222-8222-222222222222",
        targetScope: "event_wide",
        displayName: "同名の受付",
        sourceKey: id,
        sourceUrl: "https://official.example.test/event",
        memo: null,
        createdAt: stamp,
        updatedAt: stamp,
      },
      targetOccurrenceIds: [],
    }),
    milestones: [
      ticketOpportunityMilestoneSchema.parse({
        id: "55555555-5555-4555-8555-555555555555",
        opportunityId: id,
        milestoneType: "application_close",
        temporalPrecision: "date",
        dateValue: "2026-03-01",
        createdAt: stamp,
        updatedAt: stamp,
      }),
    ],
    cancellationScope: {
      eventCanceled: false,
      targetScope: "event_wide",
      targetOccurrenceIdCount: 0,
      resolvedTargetOccurrences: [],
    },
    isEffectivelyCanceled: false,
    eventTitle: "テスト公演",
    eventVenue: null,
    officialUrl: "https://official.example.test/event",
    targetOccurrences: [],
    freshness: {
      createdAt: instantSchema.parse(stamp),
      contentChangedAt: null,
      sourceCheck: null,
    },
  };
}

const failure = err({ kind: "failure" as const, message: "test read failure" });

beforeEach(() => {
  reads.public.mockReset().mockResolvedValue(ok([detail(), detail(B)]));
});

describe("ticket selection", () => {
  it("accepts only one public UUID", () => {
    expect(parseTicketSelection(undefined)).toEqual({ kind: "list" });
    expect(parseTicketSelection(A)).toEqual({ kind: "selected", id: A });
    for (const invalid of ["", "bad", `${A}#x`, [A], [A, B]])
      expect(parseTicketSelection(invalid)).toEqual({ kind: "invalid" });
  });
  it("joins same-name/same-date records only by exact public ID", async () => {
    const result = await loadSelectedTicket(client, B, now);
    expect(result.variant).toBe("populated");
    if (result.variant === "populated")
      expect(result.data).toMatchObject({
        detail: { opportunityWithTargets: { opportunity: { id: B } } },
      });
  });
  it("distinguishes missing from required read failure", async () => {
    reads.public.mockResolvedValueOnce(ok([]));
    expect((await loadSelectedTicket(client, A, now)).variant).toBe("empty");
    reads.public.mockResolvedValueOnce(failure);
    expect((await loadSelectedTicket(client, A, now)).variant).toBe("error");
  });
  it("retains a public record beyond timeline retention", async () => {
    const base = detail();
    const old = {
      ...base,
      milestones: [
        ticketOpportunityMilestoneSchema.parse({
          ...base.milestones[0],
          dateValue: "2026-01-01",
        }),
      ],
    };
    reads.public.mockResolvedValueOnce(ok([old]));
    const result = await loadSelectedTicket(client, A, now);
    expect(result.variant).toBe("populated");
    if (result.variant === "populated")
      expect(result.data).toMatchObject({
        pastMilestoneIds: [old.milestones[0]?.id],
      });
  });
  it("keeps date-only today current but exact past instants ended", async () => {
    const first = await loadSelectedTicket(client, A, now);
    if (first.variant !== "populated")
      throw new Error("expected selected record");
    expect(first.data?.pastMilestoneIds).toEqual([]);
    const base = detail();
    const entry = {
      ...base,
      milestones: [
        ticketOpportunityMilestoneSchema.parse({
          ...base.milestones[0],
          temporalPrecision: "datetime",
          dateValue: undefined,
          at: "2026-02-28T23:59:59Z",
        }),
      ],
    };
    reads.public.mockResolvedValueOnce(ok([entry]));
    const second = await loadSelectedTicket(client, A, now);
    if (second.variant !== "populated")
      throw new Error("expected selected record");
    expect(second.data?.pastMilestoneIds).toHaveLength(1);
  });
});

function selected(entry = detail()): SelectedTicket {
  return {
    detail: entry,
    pastMilestoneIds: [],
    freshness: { mark: null, sourceCheck: null },
  };
}
function state(entry: SelectedTicket) {
  return { variant: "populated" as const, data: entry };
}

describe("selected receipt display", () => {
  it("keeps identity, dates, a prominent honest source link and separate event/list links", () => {
    render(<SelectedTicketView state={state(selected())} />);
    expect(
      screen.getByRole("heading", { name: "同名の受付" }),
    ).toBeInTheDocument();
    expect(screen.getByText("受付締切")).toBeInTheDocument();
    const external = screen.getByRole("link", { name: "公式情報を開く" });
    expect(external).toHaveAttribute("target", "_blank");
    expect(external).toHaveAttribute("rel", "noopener noreferrer");
    expect(
      screen.getByText("公式サイト：official.example.test"),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "公演情報" })).toHaveAttribute(
      "href",
      "/catalog/events/22222222-2222-4222-8222-222222222222",
    );
    expect(screen.getByRole("link", { name: "受付一覧" })).toHaveAttribute(
      "href",
      "/tickets",
    );
  });
  it.each([null, "javascript:alert(1)", "/relative", "ftp://example.com"])(
    "does not fabricate or render unsafe source %s",
    (sourceUrl) => {
      const entry = detail();
      const safe = {
        ...entry,
        opportunityWithTargets: {
          ...entry.opportunityWithTargets,
          opportunity: {
            ...entry.opportunityWithTargets.opportunity,
            sourceUrl,
          },
        },
      };
      render(<SelectedTicketView state={state(selected(safe))} />);
      expect(
        screen.queryByRole("link", { name: "公式情報を開く" }),
      ).not.toBeInTheDocument();
    },
  );
  it("shows close-specific terminal wording", () => {
    const entry = selected();
    render(
      <SelectedTicketView
        state={state({
          ...entry,
          pastMilestoneIds: entry.detail.milestones.map((x) => x.id),
        })}
      />,
    );
    expect(screen.getByText("受付終了")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
  it("does not turn missing or load failure into an empty timeline", () => {
    const view = render(<SelectedTicketView state={{ variant: "empty" }} />);
    expect(screen.getByText("受付が見つかりません")).toBeInTheDocument();
    view.rerender(<SelectedTicketView state={{ variant: "error" }} />);
    expect(
      screen.getByText("チケット受付を読み込めませんでした"),
    ).toBeInTheDocument();
  });
});

describe("selected receipt freshness (Issue #1142)", () => {
  it("derives the mark and the official check at the screen's now", async () => {
    const base = detail();
    reads.public.mockResolvedValueOnce(
      ok([
        {
          ...base,
          freshness: {
            createdAt: instantSchema.parse(stamp),
            contentChangedAt: instantSchema.parse("2026-02-25T00:00:00Z"),
            sourceCheck: {
              sourceUrl: "https://official.example.test/schedule",
              checkedAt: instantSchema.parse("2026-02-28T00:00:00Z"),
            },
          },
        },
      ]),
    );
    const result = await loadSelectedTicket(client, A, now);
    if (result.variant !== "populated" || result.data === null)
      throw new Error("expected selected record");
    expect(result.data.freshness).toEqual({
      mark: "updated",
      sourceCheck: {
        sourceUrl: "https://official.example.test/schedule",
        checkedAt: instantSchema.parse("2026-02-28T00:00:00Z"),
      },
    });
  });

  it("shows the mark, the source link and the comparison-day wording", () => {
    render(
      <SelectedTicketView
        state={state({
          ...selected(),
          freshness: {
            mark: "new",
            sourceCheck: {
              sourceUrl: "https://official.example.test/schedule",
              checkedAt: instantSchema.parse("2026-02-28T00:00:00Z"),
            },
          },
        })}
      />,
    );
    expect(screen.getByText("新着")).toBeInTheDocument();
    expect(screen.getByText("出典")).toBeInTheDocument();
    expect(
      screen.getByText("最終確認日（公式と照合した日）"),
    ).toBeInTheDocument();
    expect(screen.getByText("2026年2月28日(土)")).toBeInTheDocument();
    expect(
      screen.getByText(/内容が変わった日ではありません/),
    ).toBeInTheDocument();
  });

  it("omits the check rows when no official check is recorded", () => {
    render(<SelectedTicketView state={state(selected())} />);
    expect(screen.queryByText("出典")).not.toBeInTheDocument();
    expect(screen.queryByText(/最終確認日/)).not.toBeInTheDocument();
  });
});
