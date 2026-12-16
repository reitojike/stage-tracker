import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { updateTicketOpportunityStateAction } from "@/lib/actions/ticketOpportunityState.actions";
import { formatMilestoneTypeJa } from "@/app/_lib/ticket-milestone-format";
import {
  eventIdSchema,
  instantSchema,
  ticketOpportunityIdSchema,
  ticketOpportunityMilestoneIdSchema,
  ticketOpportunityMilestoneSchema,
  tokyoCalendarDateSchema,
  type TicketOpportunityMilestone,
} from "@stage-tracker/domain";
import type { OptionalPartBlockState } from "@/app/_lib/read-state";
import type { TicketsTimelineState } from "../_lib/tickets-loader";
import { TicketsView } from "./TicketsView";

const TODAY = tokyoCalendarDateSchema.parse("2026-03-01");

// `TicketOpportunityStateControls` (rendered per row) imports the
// `"use server"` action, which transitively pulls in `src/env.ts` - not
// available/valid in this unit test's environment. Mock it out the same way
// `ParticipationControls.test.tsx` mocks `participation.actions`.
vi.mock("@/lib/actions/ticketOpportunityState.actions", () => ({
  updateTicketOpportunityStateAction: vi.fn(),
}));

function row(
  overrides: Partial<{
    myState: "planned" | "applied" | null;
    isPostFinalRetainedHistory: boolean;
    displayName: string;
    opportunityId: string;
    milestoneId: string;
    milestoneType: TicketOpportunityMilestone["milestoneType"];
    isFirstRowForOpportunity: boolean;
    isEffectivelyCanceled: boolean;
    sourceUrl: string | null;
  }> = {},
) {
  const {
    myState = null,
    isPostFinalRetainedHistory = false,
    displayName = "一般発売",
    isFirstRowForOpportunity = true,
    isEffectivelyCanceled = false,
    sourceUrl = "https://example.com/tickets",
    milestoneType = "sale_start",
  } = overrides;
  return {
    opportunityId: ticketOpportunityIdSchema.parse(
      overrides.opportunityId ?? "44444444-4444-4444-8444-444444444444",
    ),
    displayName,
    eventId: eventIdSchema.parse("22222222-2222-4222-8222-222222222222"),
    milestone: ticketOpportunityMilestoneSchema.parse({
      id: ticketOpportunityMilestoneIdSchema.parse(
        overrides.milestoneId ?? "55555555-5555-4555-8555-555555555555",
      ),
      opportunityId: ticketOpportunityIdSchema.parse(
        overrides.opportunityId ?? "44444444-4444-4444-8444-444444444444",
      ),
      milestoneType,
      temporalPrecision: "datetime",
      at: instantSchema.parse("2026-03-10T10:00:00.000Z"),
      createdAt: instantSchema.parse("2026-01-01T00:00:00.000Z"),
      updatedAt: instantSchema.parse("2026-01-01T00:00:00.000Z"),
    }),
    sortInstant: instantSchema.parse("2026-03-10T10:00:00.000Z"),
    myState,
    isFirstRowForOpportunity,
    isPostFinalRetainedHistory,
    isEffectivelyCanceled,
    eventTitle: "テスト公演",
    eventVenue: "テスト劇場",
    targetScope: "event_wide",
    targetOccurrences: [],
    sourceUrl,
  } satisfies import("../_lib/tickets-loader").TicketsTimelineRow;
}

const POPULATED: OptionalPartBlockState<TicketsTimelineState> = {
  block: {
    variant: "populated",
    data: {
      groups: [{ monthKey: "2026-03", rows: [row({ myState: "applied" })] }],
    },
  },
  optional: { ok: true },
};

describe("TicketsView", () => {
  it("gives each current Opportunity row a stable Home deep-link target", () => {
    render(<TicketsView today={TODAY} state={POPULATED} />);

    expect(
      document.getElementById(
        "ticket-opportunity-44444444-4444-4444-8444-444444444444",
      ),
    ).toBeInTheDocument();
  });

  it("exposes URL-backed filters and marks the current view", () => {
    render(<TicketsView today={TODAY} state={POPULATED} />);

    expect(screen.getByRole("link", { name: "今後" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "過去（7日）" })).toHaveAttribute(
      "href",
      "/tickets?view=past",
    );
  });

  it("activates planned and applied filters by keyboard without changing personal state", async () => {
    const user = userEvent.setup();
    const before = structuredClone(POPULATED);
    const updateStateAction = vi.mocked(updateTicketOpportunityStateAction);
    updateStateAction.mockClear();

    render(<TicketsView today={TODAY} state={POPULATED} />);

    const upcoming = screen.getByRole("link", { name: "今後" });
    const planned = screen.getByRole("link", { name: "自分の申込予定" });
    const applied = screen.getByRole("link", { name: "自分の申込済み" });

    await user.tab();
    expect(upcoming).toHaveFocus();
    await user.tab();
    expect(planned).toHaveFocus();
    expect(planned).toHaveAttribute("href", "/tickets?view=planned");
    planned.addEventListener("click", (event) => event.preventDefault(), {
      once: true,
    });
    await user.keyboard("{Enter}");

    await user.tab();
    expect(applied).toHaveFocus();
    expect(applied).toHaveAttribute("href", "/tickets?view=applied");
    applied.addEventListener("click", (event) => event.preventDefault(), {
      once: true,
    });
    await user.keyboard("{Enter}");

    expect(POPULATED).toEqual(before);
    expect(updateStateAction).not.toHaveBeenCalled();
  });

  it.each([
    { view: "planned" as const, filterLabel: "自分の申込予定" },
    { view: "applied" as const, filterLabel: "自分の申込済み" },
  ])(
    "shows shared upcoming rows when $view state is unknown, without applying the personal filter",
    ({ view, filterLabel }) => {
      render(
        <TicketsView
          today={TODAY}
          view={view}
          state={{
            block: POPULATED.block,
            optional: { ok: false, variant: "error" },
          }}
        />,
      );

      expect(screen.getByRole("link", { name: "今後" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      expect(
        screen.getByText("自分の申込予定").closest("span"),
      ).toHaveAttribute("aria-disabled", "true");
      expect(screen.getByText("テスト公演")).toBeInTheDocument();
      expect(screen.getByText("不明")).toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent(
        `「${filterLabel}」では絞り込めないため、フィルターを「今後」に切り替えました。申込状態は不明です。`,
      );
      expect(screen.queryByText("自分：申込済み")).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /申込/u }),
      ).not.toBeInTheDocument();
    },
  );

  it("does not claim a personal-filtered list is empty when its state is unknown", () => {
    render(
      <TicketsView
        today={TODAY}
        view="planned"
        state={{
          block: { variant: "empty" },
          optional: { ok: false, variant: "error" },
        }}
      />,
    );

    expect(screen.getByRole("link", { name: "今後" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      screen.queryByText("自分の申込予定はありません"),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("自分の申込予定");
  });
  it("renders the empty state copy", () => {
    render(
      <TicketsView
        today={TODAY}
        state={{ block: { variant: "empty" }, optional: { ok: true } }}
      />,
    );
    expect(
      screen.getByText("今後の抽選・販売スケジュールはありません"),
    ).toBeInTheDocument();
  });

  it.each([
    {
      view: "planned" as const,
      filterLabel: "自分の申込予定",
      emptyCopy: "自分の申込予定はありません",
      otherEmptyCopy: "自分の申込済みの受付はありません",
    },
    {
      view: "applied" as const,
      filterLabel: "自分の申込済み",
      emptyCopy: "自分の申込済みの受付はありません",
      otherEmptyCopy: "自分の申込予定はありません",
    },
  ])(
    "shows the specific empty message for the $view filter",
    ({ view, filterLabel, emptyCopy, otherEmptyCopy }) => {
      render(
        <TicketsView
          today={TODAY}
          view={view}
          state={{ block: { variant: "empty" }, optional: { ok: true } }}
        />,
      );

      expect(screen.getByRole("link", { name: filterLabel })).toHaveAttribute(
        "aria-current",
        "page",
      );
      expect(screen.getByText(emptyCopy, { exact: true })).toBeInTheDocument();
      expect(
        screen.queryByText(otherEmptyCopy, { exact: true }),
      ).not.toBeInTheDocument();
    },
  );

  it("uses neutral date wording for an empty past view", () => {
    render(
      <TicketsView
        today={TODAY}
        view="past"
        state={{ block: { variant: "empty" }, optional: { ok: true } }}
      />,
    );

    expect(
      screen.getByText("直近7日以内に表示できる過去の日程はありません"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/受付はありません/u)).not.toBeInTheDocument();
  });

  it("renders the error state as an alert with a generic retry hint (never a raw message)", () => {
    render(
      <TicketsView
        today={TODAY}
        state={{ block: { variant: "error" }, optional: { ok: true } }}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "チケット情報を読み込めませんでした",
    );
    expect(
      screen.getByText("しばらくしてから再度お試しください。"),
    ).toBeInTheDocument();
  });

  it("renders the unavailable state distinctly from error", () => {
    render(
      <TicketsView
        today={TODAY}
        state={{ block: { variant: "unavailable" }, optional: { ok: true } }}
      />,
    );
    expect(
      screen.getByText("チケット情報を確認できません"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("groups populated rows by month and shows the 申し込み済み badge", () => {
    render(<TicketsView today={TODAY} state={POPULATED} />);
    expect(screen.getByText("2026年3月")).toBeInTheDocument();
    expect(screen.getByText("自分：申込済み")).toBeInTheDocument();
    expect(screen.getByText("販売開始")).toBeInTheDocument();
  });

  it("provides official-source access for a renderable source URL", () => {
    render(<TicketsView today={TODAY} state={POPULATED} />);

    expect(screen.getByRole("link", { name: "公式情報" })).toHaveAttribute(
      "href",
      "https://example.com/tickets",
    );
    expect(screen.getByText("公式サイト：example.com")).toBeInTheDocument();
  });

  it("keeps the supplied personal state unchanged while rendering a result row", () => {
    const state: OptionalPartBlockState<TicketsTimelineState> = {
      block: {
        variant: "populated",
        data: {
          groups: [
            {
              monthKey: "2026-03",
              rows: [
                row({
                  myState: "applied",
                  milestoneType: "result_announcement",
                  sourceUrl: null,
                }),
              ],
            },
          ],
        },
      },
      optional: { ok: true },
    };
    const before = structuredClone(state);
    const updateStateAction = vi.mocked(updateTicketOpportunityStateAction);
    updateStateAction.mockClear();

    render(<TicketsView today={TODAY} state={state} />);

    expect(
      screen.getByText(formatMilestoneTypeJa("result_announcement")),
    ).toBeInTheDocument();
    expect(screen.getByText("自分：申込済み")).toBeInTheDocument();
    expect(screen.queryByText(/^公式サイト：/u)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "公式情報" }),
    ).not.toBeInTheDocument();
    expect(state).toEqual(before);
    expect(updateStateAction).not.toHaveBeenCalled();
  });

  it("wraps a maximum-length valid source hostname", () => {
    const host = `${"a".repeat(63)}.example.com`;
    render(
      <TicketsView
        today={TODAY}
        state={{
          block: {
            variant: "populated",
            data: {
              groups: [
                {
                  monthKey: "2026-03",
                  rows: [row({ sourceUrl: `https://${host}/tickets` })],
                },
              ],
            },
          },
          optional: { ok: true },
        }}
      />,
    );

    expect(screen.getByText(host, { exact: false })).toHaveClass("break-words");
  });

  it("does not render a source hostname for an unrenderable URL", () => {
    render(
      <TicketsView
        today={TODAY}
        state={{
          block: {
            variant: "populated",
            data: {
              groups: [
                {
                  monthKey: "2026-03",
                  rows: [row({ sourceUrl: "javascript:alert(1)" })],
                },
              ],
            },
          },
          optional: { ok: true },
        }}
      />,
    );

    expect(screen.queryByText(/^公式サイト：/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "公式情報" }),
    ).not.toBeInTheDocument();
  });

  it("keeps similarly named same-day opportunities distinct and shows each source host", () => {
    render(
      <TicketsView
        today={TODAY}
        state={{
          block: {
            variant: "populated",
            data: {
              groups: [
                {
                  monthKey: "2026-03",
                  rows: [
                    row({
                      displayName: "月組 第2抽選",
                      opportunityId: "66666666-6666-4666-8666-666666666666",
                      milestoneId: "77777777-7777-4777-8777-777777777777",
                      sourceUrl: "https://ticket-a.example/apply",
                    }),
                    row({
                      displayName: "月組 第2抽選",
                      opportunityId: "88888888-8888-4888-8888-888888888888",
                      milestoneId: "99999999-9999-4999-8999-999999999999",
                      sourceUrl: "https://ticket-b.example/apply",
                    }),
                  ],
                },
              ],
            },
          },
          optional: { ok: true },
        }}
      />,
    );

    // 半券では受付名を受付種別の行に、会場を3行目に分けて出す（Issue #1061
    // 手順4）。2 行とも両方が描画されていることを確認する。
    expect(screen.getAllByText("月組 第2抽選")).toHaveLength(2);
    expect(screen.getAllByText("テスト劇場")).toHaveLength(2);
    expect(
      screen.getByText("公式サイト：ticket-a.example"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("公式サイト：ticket-b.example"),
    ).toBeInTheDocument();
  });

  it.each([
    ["missing", null],
    ["non-renderable", "javascript:alert(1)"],
  ] as const)(
    "does not fabricate official-source access for a %s source URL",
    (_caseName, sourceUrl) => {
      render(
        <TicketsView
          today={TODAY}
          state={{
            block: {
              variant: "populated",
              data: {
                groups: [{ monthKey: "2026-03", rows: [row({ sourceUrl })] }],
              },
            },
            optional: { ok: true },
          }}
        />,
      );

      expect(
        screen.queryByRole("link", { name: "公式情報" }),
      ).not.toBeInTheDocument();
      expect(screen.queryByText(/^公式サイト：/u)).not.toBeInTheDocument();
    },
  );

  it("keeps non-contiguous same-month sections distinct without duplicate-key warnings", () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    try {
      render(
        <TicketsView
          today={TODAY}
          state={{
            block: {
              variant: "populated",
              data: {
                groups: [
                  {
                    monthKey: "2026-10",
                    rows: [
                      row({
                        opportunityId: "44444444-4444-4444-8444-444444444444",
                        milestoneId: "55555555-5555-4555-8555-555555555555",
                      }),
                    ],
                  },
                  {
                    monthKey: "2026-09",
                    rows: [
                      row({
                        opportunityId: "66666666-6666-4666-8666-666666666666",
                        milestoneId: "77777777-7777-4777-8777-777777777777",
                      }),
                    ],
                  },
                  {
                    monthKey: "2026-10",
                    rows: [
                      row({
                        opportunityId: "88888888-8888-4888-8888-888888888888",
                        milestoneId: "99999999-9999-4999-8999-999999999999",
                      }),
                    ],
                  },
                ],
              },
            },
            optional: { ok: true },
          }}
        />,
      );

      expect(
        screen
          .getAllByRole("region")
          .map((section) => section.getAttribute("aria-label")),
      ).toEqual(["2026年10月", "2026年9月", "2026年10月"]);
      expect(
        consoleError.mock.calls.some((args) =>
          args.some(
            (argument) =>
              typeof argument === "string" && argument.includes("same key"),
          ),
        ),
      ).toBe(false);
    } finally {
      consoleError.mockRestore();
    }
  });

  it("labels a retained application-close row 受付終了 over the personal planning-state badge", () => {
    render(
      <TicketsView
        today={TODAY}
        view="past"
        state={{
          block: {
            variant: "populated",
            data: {
              groups: [
                {
                  monthKey: "2026-03",
                  rows: [
                    row({
                      myState: "applied",
                      isPostFinalRetainedHistory: true,
                      milestoneType: "application_close",
                    }),
                  ],
                },
              ],
            },
          },
          optional: { ok: true },
        }}
      />,
    );
    expect(screen.getByText("受付終了")).toBeInTheDocument();
    expect(screen.queryByText("自分：申込済み")).not.toBeInTheDocument();
  });

  it("prioritizes 中止 over retained history, applied, and 不明", () => {
    render(
      <TicketsView
        today={TODAY}
        view="past"
        state={{
          block: {
            variant: "populated",
            data: {
              groups: [
                {
                  monthKey: "2026-03",
                  rows: [
                    row({
                      myState: "applied",
                      isPostFinalRetainedHistory: true,
                      isEffectivelyCanceled: true,
                      milestoneType: "application_close",
                    }),
                  ],
                },
              ],
            },
          },
          optional: { ok: false, variant: "error" },
        }}
      />,
    );

    expect(screen.getAllByText("中止")).toHaveLength(1);
    expect(screen.queryByText("受付終了")).not.toBeInTheDocument();
    expect(screen.queryByText("自分：申込済み")).not.toBeInTheDocument();
    expect(screen.queryByText("不明")).not.toBeInTheDocument();
    expect(
      screen.getByText("申し込み状態を取得できませんでした"),
    ).toBeInTheDocument();
  });

  it("prioritizes 中止 over 申し込む予定", () => {
    render(
      <TicketsView
        today={TODAY}
        state={{
          block: {
            variant: "populated",
            data: {
              groups: [
                {
                  monthKey: "2026-03",
                  rows: [
                    row({
                      myState: "planned",
                      isEffectivelyCanceled: true,
                    }),
                  ],
                },
              ],
            },
          },
          optional: { ok: true },
        }}
      />,
    );

    expect(screen.getByText("中止")).toBeInTheDocument();
    expect(screen.queryByText("自分：申込予定")).not.toBeInTheDocument();
  });

  it("labels a retained sale-start row 過去 instead of 受付終了", () => {
    render(
      <TicketsView
        today={TODAY}
        view="past"
        state={{
          block: {
            variant: "populated",
            data: {
              groups: [
                {
                  monthKey: "2026-03",
                  rows: [row({ isPostFinalRetainedHistory: true })],
                },
              ],
            },
          },
          optional: { ok: true },
        }}
      />,
    );

    expect(screen.getByText("過去")).toBeInTheDocument();
    expect(screen.queryByText("受付終了")).not.toBeInTheDocument();
  });

  it("keeps the active planning-state badge when cancellation is false", () => {
    render(
      <TicketsView
        today={TODAY}
        state={{
          block: {
            variant: "populated",
            data: {
              groups: [
                {
                  monthKey: "2026-03",
                  rows: [row({ myState: "planned" })],
                },
              ],
            },
          },
          optional: { ok: true },
        }}
      />,
    );

    expect(screen.getByText("自分：申込予定")).toBeInTheDocument();
    expect(screen.queryByText("中止")).not.toBeInTheDocument();
  });

  it.each([
    { myState: "planned" as const, label: "自分：申込予定" },
    { myState: "applied" as const, label: "自分：申込済み" },
  ])(
    "keeps $myState as personal state on a result-announcement row",
    ({ myState, label }) => {
      render(
        <TicketsView
          today={TODAY}
          state={{
            block: {
              variant: "populated",
              data: {
                groups: [
                  {
                    monthKey: "2026-03",
                    rows: [
                      row({ myState, milestoneType: "result_announcement" }),
                    ],
                  },
                ],
              },
            },
            optional: { ok: true },
          }}
        />,
      );

      expect(
        screen.getByText(formatMilestoneTypeJa("result_announcement")),
      ).toBeInTheDocument();
      expect(screen.getByText(label)).toBeInTheDocument();
    },
  );

  /**
   * PR #381 P4 follow-up review finding 2: the shared timeline (`block`)
   * must keep rendering even when the personal-state read (`optional`)
   * failed, and the per-row badge must say "不明" rather than silently
   * disappearing - "不明" and "no personal state for this row" must not be
   * the same rendered output.
   */
  it("renders every badge as 不明, not omitted, when the personal-state read fails, while the shared timeline still renders", () => {
    render(
      <TicketsView
        today={TODAY}
        state={{
          block: {
            variant: "populated",
            data: {
              groups: [
                {
                  monthKey: "2026-03",
                  rows: [row({ myState: "applied" })],
                },
              ],
            },
          },
          optional: { ok: false, variant: "error" },
        }}
      />,
    );

    expect(screen.getByText("2026年3月")).toBeInTheDocument();
    expect(screen.getByText("販売開始")).toBeInTheDocument();
    expect(screen.getByText("不明")).toBeInTheDocument();
    expect(screen.queryByText("自分：申込済み")).not.toBeInTheDocument();
    expect(
      screen.getByText("申し込み状態を取得できませんでした"),
    ).toBeInTheDocument();
  });

  it("still shows 受付終了 (not 不明) for post-final rows even when the personal-state read fails", () => {
    render(
      <TicketsView
        today={TODAY}
        view="past"
        state={{
          block: {
            variant: "populated",
            data: {
              groups: [
                {
                  monthKey: "2026-03",
                  rows: [
                    row({
                      myState: "applied",
                      isPostFinalRetainedHistory: true,
                      milestoneType: "application_close",
                    }),
                  ],
                },
              ],
            },
          },
          optional: { ok: false, variant: "unavailable" },
        }}
      />,
    );

    expect(screen.getByText("受付終了")).toBeInTheDocument();
    expect(screen.queryByText("不明")).not.toBeInTheDocument();
    expect(
      screen.getByText("申し込み状態を確認できません"),
    ).toBeInTheDocument();
  });

  it("does not show the personal-state failure note when the optional read succeeds", () => {
    render(<TicketsView today={TODAY} state={POPULATED} />);
    expect(
      screen.queryByText("申し込み状態を取得できませんでした"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("申し込み状態を確認できません"),
    ).not.toBeInTheDocument();
  });

  // M8 で確定した v2 の不具合（この write UI 自体が未実装だった）の修正。
  it("renders the planning-state controls once, for the opportunity's first row, when the personal-state read succeeds", () => {
    render(<TicketsView today={TODAY} state={POPULATED} />);
    expect(
      screen.getByRole("button", { name: "申し込む予定に戻す" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "登録を解除" }),
    ).toBeInTheDocument();
  });

  it("does not render the planning-state controls on a non-first row of the same Opportunity", () => {
    render(
      <TicketsView
        today={TODAY}
        state={{
          block: {
            variant: "populated",
            data: {
              groups: [
                {
                  monthKey: "2026-03",
                  rows: [
                    row({
                      myState: "applied",
                      isFirstRowForOpportunity: false,
                    }),
                  ],
                },
              ],
            },
          },
          optional: { ok: true },
        }}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "申し込む予定に戻す" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "登録を解除" }),
    ).not.toBeInTheDocument();
  });

  it("does not render the planning-state controls when the personal-state read failed (state unknown)", () => {
    render(
      <TicketsView
        today={TODAY}
        state={{
          block: {
            variant: "populated",
            data: {
              groups: [
                { monthKey: "2026-03", rows: [row({ myState: "applied" })] },
              ],
            },
          },
          optional: { ok: false, variant: "error" },
        }}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "申し込む予定に戻す" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "登録を解除" }),
    ).not.toBeInTheDocument();
  });

  // A post-final（受付終了確定後）行は、personal-state read が成功していても
  // planning-state controls 自体を非表示にする。
  it("does not render the planning-state controls on a post-final (受付終了) row", () => {
    render(
      <TicketsView
        today={TODAY}
        view="past"
        state={{
          block: {
            variant: "populated",
            data: {
              groups: [
                {
                  monthKey: "2026-03",
                  rows: [
                    row({
                      myState: "applied",
                      isPostFinalRetainedHistory: true,
                    }),
                  ],
                },
              ],
            },
          },
          optional: { ok: true },
        }}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "申し込む予定に戻す" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "登録を解除" }),
    ).not.toBeInTheDocument();
  });
});

describe("販売機会名の表示（PR #381 review）", () => {
  it("同種 milestone・同日時の 2 行を販売機会名で区別できる", () => {
    const state: OptionalPartBlockState<TicketsTimelineState> = {
      block: {
        variant: "populated",
        data: {
          groups: [
            {
              monthKey: "2026-03",
              rows: [
                row({
                  displayName: "FC先行",
                  opportunityId: "44444444-4444-4444-8444-444444444444",
                  milestoneId: "55555555-5555-4555-8555-555555555555",
                }),
                row({
                  displayName: "一般発売",
                  opportunityId: "66666666-6666-4666-8666-666666666666",
                  milestoneId: "77777777-7777-4777-8777-777777777777",
                }),
              ],
            },
          ],
        },
      },
      optional: { ok: true },
    };

    render(<TicketsView today={TODAY} state={state} />);

    // 種別と日時だけでは 2 行が同一に見える。販売機会名がその唯一の
    // 判別材料なので、両方が実際に描画されていることを確認する。
    expect(screen.getByText(/FC先行$/)).toBeInTheDocument();
    expect(screen.getByText(/一般発売$/)).toBeInTheDocument();
  });
  describe("半券", () => {
    function renderRows(rows: ReturnType<typeof row>[], today = TODAY) {
      render(
        <TicketsView
          today={today}
          state={{
            block: {
              variant: "populated",
              data: { groups: [{ monthKey: "2026-03", rows }] },
            },
            optional: { ok: true },
          }}
        />,
      );
      return Array.from(
        document.querySelectorAll<HTMLElement>('[data-slot="ticket-stub"]'),
      );
    }

    it("renders every timeline row as a ticket stub in the list size", () => {
      const stubs = renderRows([row({ myState: "applied" })]);
      expect(stubs).toHaveLength(1);
      const stub = stubs[0];
      if (stub === undefined) throw new Error("Expected a ticket stub");
      expect(stub).toHaveClass("min-h-[84px]");
      // 申込済みの行は残り日数の対象外（現行の基準どおり）なので、日付を墨で出す。
      expect(stub).toHaveAttribute("data-state", "date");
      const face = stub.querySelector('[data-slot="ticket-stub-face"]');
      expect(face).toHaveClass("w-[68px]", "text-foreground");
      expect(face).toHaveTextContent("3月10日(火)");
      // 締切以外の時刻は半券に入れず、受付種別の行に書く。
      expect(
        within(stub).getByText("販売開始").parentElement,
      ).toHaveTextContent("販売開始 19:00・一般発売");
      expect(within(stub).getByText("テスト公演").closest("a")).toHaveAttribute(
        "href",
        "/catalog/events/22222222-2222-4222-8222-222222222222",
      );
      // 個人の申込状態のバッジは現行どおり残す。
      expect(within(stub).getByText("自分：申込済み")).toBeInTheDocument();
    });

    it("shows a planned deadline within 3 days in 紅 with あと◯日 and keeps the time on the kind line", () => {
      const stubs = renderRows(
        [row({ myState: "planned", milestoneType: "application_close" })],
        tokyoCalendarDateSchema.parse("2026-03-08"),
      );
      const stub = stubs[0];
      if (stub === undefined) throw new Error("Expected a ticket stub");
      expect(stub).toHaveAttribute("data-state", "soon");
      const face = stub.querySelector('[data-slot="ticket-stub-face"]');
      expect(face).toHaveClass("text-destructive");
      expect(face).toHaveTextContent("あと2日3/10");
      expect(
        within(stub).getByText("受付締切").parentElement,
      ).toHaveTextContent("受付締切 19:00・一般発売");
    });

    it("shows today's planned deadline as 今日 and its deadline time only in the stub", () => {
      const stubs = renderRows(
        [row({ myState: "planned", milestoneType: "application_close" })],
        tokyoCalendarDateSchema.parse("2026-03-10"),
      );
      const stub = stubs[0];
      if (stub === undefined) throw new Error("Expected a ticket stub");
      expect(stub).toHaveAttribute("data-state", "today");
      const face = stub.querySelector('[data-slot="ticket-stub-face"]');
      expect(face).toHaveClass("bg-destructive", "text-danger-on");
      expect(face).toHaveTextContent("今日19:00");
      expect(
        within(stub).getByText("受付締切").parentElement?.textContent,
      ).toBe("受付締切・一般発売");
    });

    it("shows a later planned deadline as 墨の数字", () => {
      const stubs = renderRows([
        row({ myState: "planned", milestoneType: "application_close" }),
      ]);
      const stub = stubs[0];
      if (stub === undefined) throw new Error("Expected a ticket stub");
      expect(stub).toHaveAttribute("data-state", "later");
      const face = stub.querySelector('[data-slot="ticket-stub-face"]');
      expect(face).toHaveClass("text-foreground");
      expect(face).toHaveTextContent("あと9日3/10");
    });

    it("shows 中止 on a 鼠 fill and strikes through the title", () => {
      const stubs = renderRows([
        row({ myState: "applied", isEffectivelyCanceled: true }),
      ]);
      const stub = stubs[0];
      if (stub === undefined) throw new Error("Expected a ticket stub");
      expect(stub).toHaveAttribute("data-state", "terminal");
      expect(stub).toHaveClass("text-muted-foreground");
      const face = stub.querySelector('[data-slot="ticket-stub-face"]');
      expect(face).toHaveClass("bg-terminal", "text-terminal-on");
      expect(face).toHaveTextContent("中止3/10");
      expect(within(stub).getByText("テスト公演")).toHaveClass("line-through");
    });

    it("keeps official-source and planning controls outside the row link", () => {
      const stubs = renderRows([row({ myState: "applied" })]);
      const stub = stubs[0];
      if (stub === undefined) throw new Error("Expected a ticket stub");
      const rowLink = within(stub).getByText("テスト公演").closest("a");
      const official = within(stub).getByRole("link", { name: "公式情報" });
      expect(rowLink).not.toContainElement(official);
      expect(official.parentElement).toHaveClass("relative", "z-10");
    });
  });
});
