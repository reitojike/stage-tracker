import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { formatMilestoneTypeJa } from "@/app/_lib/ticket-milestone-format";
import {
  eventIdSchema,
  instantSchema,
  ticketOpportunityIdSchema,
  ticketOpportunityMilestoneIdSchema,
  ticketOpportunityMilestoneSchema,
  tokyoCalendarDateSchema,
  type CatalogFreshness,
  type TicketOpportunityMilestone,
} from "@stage-tracker/domain";
import type { BlockState } from "@/app/_lib/read-state";
import type { TicketsTimelineState } from "../_lib/tickets-loader";
import { TicketsView } from "./TicketsView";
import {
  CLASSIFICATION_FILTER,
  FIXTURE_EVENT_IDS,
  FIXTURE_EVENT_VENUES,
  NO_FILTER_SELECTION_OPTIONS,
} from "../../_lib/__fixtures__/classification-filter";

const TODAY = tokyoCalendarDateSchema.parse("2026-03-01");

function row(
  overrides: Partial<{
    isPostFinalRetainedHistory: boolean;
    displayName: string;
    opportunityId: string;
    milestoneId: string;
    milestoneType: TicketOpportunityMilestone["milestoneType"];
    isEffectivelyCanceled: boolean;
    sourceUrl: string | null;
    freshness: CatalogFreshness;
    eventId: string;
    eventTitle: string;
    eventVenue: string | null;
  }> = {},
) {
  const {
    isPostFinalRetainedHistory = false,
    displayName = "一般発売",
    isEffectivelyCanceled = false,
    sourceUrl = "https://example.com/tickets",
    milestoneType = "sale_start",
    freshness = { mark: null, sourceCheck: null },
  } = overrides;
  return {
    opportunityId: ticketOpportunityIdSchema.parse(
      overrides.opportunityId ?? "44444444-4444-4444-8444-444444444444",
    ),
    displayName,
    eventId: eventIdSchema.parse(
      overrides.eventId ?? "22222222-2222-4222-8222-222222222222",
    ),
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
    isPostFinalRetainedHistory,
    isEffectivelyCanceled,
    eventTitle: overrides.eventTitle ?? "テスト公演",
    eventVenue:
      overrides.eventVenue === undefined ? "テスト劇場" : overrides.eventVenue,
    targetScope: "event_wide",
    targetOccurrences: [],
    sourceUrl,
    freshness,
  } satisfies import("../_lib/tickets-loader").TicketsTimelineRow;
}

const POPULATED: BlockState<TicketsTimelineState> = {
  variant: "populated",
  data: {
    groups: [{ monthKey: "2026-03", rows: [row()] }],
  },
};

describe("TicketsView", () => {
  it("gives each current Opportunity row a stable Home deep-link target", () => {
    render(
      <TicketsView
        filter={NO_FILTER_SELECTION_OPTIONS}
        today={TODAY}
        state={POPULATED}
      />,
    );

    expect(
      document.getElementById(
        "ticket-opportunity-44444444-4444-4444-8444-444444444444",
      ),
    ).toBeInTheDocument();
  });

  it("exposes URL-backed filters and marks the current view", () => {
    render(
      <TicketsView
        filter={NO_FILTER_SELECTION_OPTIONS}
        today={TODAY}
        state={POPULATED}
      />,
    );

    expect(screen.getByRole("link", { name: "今後" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "過去（7日）" })).toHaveAttribute(
      "href",
      "/tickets?view=past",
    );
  });

  it("renders the empty state copy", () => {
    render(
      <TicketsView
        filter={NO_FILTER_SELECTION_OPTIONS}
        today={TODAY}
        state={{ variant: "empty" }}
      />,
    );
    expect(
      screen.getByText("今後の抽選・販売スケジュールはありません"),
    ).toBeInTheDocument();
  });

  it("uses neutral date wording for an empty past view", () => {
    render(
      <TicketsView
        filter={NO_FILTER_SELECTION_OPTIONS}
        today={TODAY}
        view="past"
        state={{ variant: "empty" }}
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
        filter={NO_FILTER_SELECTION_OPTIONS}
        today={TODAY}
        state={{ variant: "error" }}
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
        filter={NO_FILTER_SELECTION_OPTIONS}
        today={TODAY}
        state={{ variant: "unavailable" }}
      />,
    );
    expect(
      screen.getByText("チケット情報を確認できません"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("groups populated rows by month", () => {
    render(
      <TicketsView
        filter={NO_FILTER_SELECTION_OPTIONS}
        today={TODAY}
        state={POPULATED}
      />,
    );
    expect(screen.getByText("2026年3月")).toBeInTheDocument();
    expect(screen.getByText("販売開始")).toBeInTheDocument();
  });

  it("provides official-source access for a renderable source URL", () => {
    render(
      <TicketsView
        filter={NO_FILTER_SELECTION_OPTIONS}
        today={TODAY}
        state={POPULATED}
      />,
    );

    expect(screen.getByRole("link", { name: "公式情報" })).toHaveAttribute(
      "href",
      "https://example.com/tickets",
    );
    expect(screen.getByText("公式サイト：example.com")).toBeInTheDocument();
  });

  it("keeps the supplied data unchanged while rendering a result row", () => {
    const state: BlockState<TicketsTimelineState> = {
      variant: "populated",
      data: {
        groups: [
          {
            monthKey: "2026-03",
            rows: [
              row({
                milestoneType: "result_announcement",
                sourceUrl: null,
              }),
            ],
          },
        ],
      },
    };
    const before = structuredClone(state);

    render(
      <TicketsView
        filter={NO_FILTER_SELECTION_OPTIONS}
        today={TODAY}
        state={state}
      />,
    );

    expect(
      screen.getByText(formatMilestoneTypeJa("result_announcement")),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^公式サイト：/u)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "公式情報" }),
    ).not.toBeInTheDocument();
    expect(state).toEqual(before);
  });

  it("wraps a maximum-length valid source hostname", () => {
    const host = `${"a".repeat(63)}.example.com`;
    render(
      <TicketsView
        filter={NO_FILTER_SELECTION_OPTIONS}
        today={TODAY}
        state={{
          variant: "populated",
          data: {
            groups: [
              {
                monthKey: "2026-03",
                rows: [row({ sourceUrl: `https://${host}/tickets` })],
              },
            ],
          },
        }}
      />,
    );

    expect(screen.getByText(host, { exact: false })).toHaveClass("break-words");
  });

  it("does not render a source hostname for an unrenderable URL", () => {
    render(
      <TicketsView
        filter={NO_FILTER_SELECTION_OPTIONS}
        today={TODAY}
        state={{
          variant: "populated",
          data: {
            groups: [
              {
                monthKey: "2026-03",
                rows: [row({ sourceUrl: "javascript:alert(1)" })],
              },
            ],
          },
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
        filter={NO_FILTER_SELECTION_OPTIONS}
        today={TODAY}
        state={{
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
          filter={NO_FILTER_SELECTION_OPTIONS}
          today={TODAY}
          state={{
            variant: "populated",
            data: {
              groups: [{ monthKey: "2026-03", rows: [row({ sourceUrl })] }],
            },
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
          filter={NO_FILTER_SELECTION_OPTIONS}
          today={TODAY}
          state={{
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

  it("labels a retained application-close row 受付終了", () => {
    render(
      <TicketsView
        filter={NO_FILTER_SELECTION_OPTIONS}
        today={TODAY}
        view="past"
        state={{
          variant: "populated",
          data: {
            groups: [
              {
                monthKey: "2026-03",
                rows: [
                  row({
                    isPostFinalRetainedHistory: true,
                    milestoneType: "application_close",
                  }),
                ],
              },
            ],
          },
        }}
      />,
    );
    expect(screen.getByText("受付終了")).toBeInTheDocument();
  });

  it("prioritizes 中止 over retained history", () => {
    render(
      <TicketsView
        filter={NO_FILTER_SELECTION_OPTIONS}
        today={TODAY}
        view="past"
        state={{
          variant: "populated",
          data: {
            groups: [
              {
                monthKey: "2026-03",
                rows: [
                  row({
                    isPostFinalRetainedHistory: true,
                    isEffectivelyCanceled: true,
                    milestoneType: "application_close",
                  }),
                ],
              },
            ],
          },
        }}
      />,
    );

    expect(screen.getAllByText("中止")).toHaveLength(1);
    expect(screen.queryByText("受付終了")).not.toBeInTheDocument();
  });

  it("shows 中止 on a canceled row", () => {
    render(
      <TicketsView
        filter={NO_FILTER_SELECTION_OPTIONS}
        today={TODAY}
        state={{
          variant: "populated",
          data: {
            groups: [
              {
                monthKey: "2026-03",
                rows: [
                  row({
                    isEffectivelyCanceled: true,
                  }),
                ],
              },
            ],
          },
        }}
      />,
    );

    expect(screen.getByText("中止")).toBeInTheDocument();
  });

  it("labels a retained sale-start row 過去 instead of 受付終了", () => {
    render(
      <TicketsView
        filter={NO_FILTER_SELECTION_OPTIONS}
        today={TODAY}
        view="past"
        state={{
          variant: "populated",
          data: {
            groups: [
              {
                monthKey: "2026-03",
                rows: [row({ isPostFinalRetainedHistory: true })],
              },
            ],
          },
        }}
      />,
    );

    expect(screen.getByText("過去")).toBeInTheDocument();
    expect(screen.queryByText("受付終了")).not.toBeInTheDocument();
  });
});

describe("販売機会名の表示（PR #381 review）", () => {
  it("同種 milestone・同日時の 2 行を販売機会名で区別できる", () => {
    const state: BlockState<TicketsTimelineState> = {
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
    };

    render(
      <TicketsView
        filter={NO_FILTER_SELECTION_OPTIONS}
        today={TODAY}
        state={state}
      />,
    );

    // 種別と日時だけでは 2 行が同一に見える。販売機会名がその唯一の
    // 判別材料なので、両方が実際に描画されていることを確認する。
    expect(screen.getByText(/FC先行$/)).toBeInTheDocument();
    expect(screen.getByText(/一般発売$/)).toBeInTheDocument();
  });
  describe("半券", () => {
    function renderRows(rows: ReturnType<typeof row>[], today = TODAY) {
      render(
        <TicketsView
          filter={NO_FILTER_SELECTION_OPTIONS}
          today={today}
          state={{
            variant: "populated",
            data: { groups: [{ monthKey: "2026-03", rows }] },
          }}
        />,
      );
      return Array.from(
        document.querySelectorAll<HTMLElement>('[data-slot="ticket-stub"]'),
      );
    }

    it("renders every timeline row as a ticket stub in the list size", () => {
      const stubs = renderRows([row()]);
      expect(stubs).toHaveLength(1);
      const stub = stubs[0];
      if (stub === undefined) throw new Error("Expected a ticket stub");
      expect(stub).toHaveClass("min-h-[84px]");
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
    });

    it("shows a deadline within 3 days in 紅 with あと◯日 and keeps the time on the kind line", () => {
      const stubs = renderRows(
        [row({ milestoneType: "application_close" })],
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

    it("shows today's deadline as 今日 and its deadline time only in the stub", () => {
      const stubs = renderRows(
        [row({ milestoneType: "application_close" })],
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

    it("shows a later deadline as 墨の数字", () => {
      const stubs = renderRows([row({ milestoneType: "application_close" })]);
      const stub = stubs[0];
      if (stub === undefined) throw new Error("Expected a ticket stub");
      expect(stub).toHaveAttribute("data-state", "later");
      const face = stub.querySelector('[data-slot="ticket-stub-face"]');
      expect(face).toHaveClass("text-foreground");
      expect(face).toHaveTextContent("あと9日3/10");
    });

    it("shows 中止 on a 鼠 fill and strikes through the title", () => {
      const stubs = renderRows([row({ isEffectivelyCanceled: true })]);
      const stub = stubs[0];
      if (stub === undefined) throw new Error("Expected a ticket stub");
      expect(stub).toHaveAttribute("data-state", "terminal");
      expect(stub).toHaveClass("text-muted-foreground");
      const face = stub.querySelector('[data-slot="ticket-stub-face"]');
      expect(face).toHaveClass("bg-terminal", "text-terminal-on");
      expect(face).toHaveTextContent("中止3/10");
      expect(within(stub).getByText("テスト公演")).toHaveClass("line-through");
    });

    it("keeps official-source outside the row link", () => {
      const stubs = renderRows([row()]);
      const stub = stubs[0];
      if (stub === undefined) throw new Error("Expected a ticket stub");
      const rowLink = within(stub).getByText("テスト公演").closest("a");
      const official = within(stub).getByRole("link", { name: "公式情報" });
      expect(rowLink).not.toContainElement(official);
      expect(official.parentElement).toHaveClass("relative", "z-10");
    });
  });
});

describe("TicketsView freshness (Issue #1142)", () => {
  function populated(freshness: CatalogFreshness) {
    return {
      variant: "populated",
      data: { groups: [{ monthKey: "2026-03", rows: [row({ freshness })] }] },
    } satisfies BlockState<TicketsTimelineState>;
  }

  it.each([
    ["new", "新着"],
    ["updated", "更新"],
  ] as const)("shows the %s mark on the receipt row", (mark, label) => {
    render(
      <TicketsView
        filter={NO_FILTER_SELECTION_OPTIONS}
        state={populated({ mark, sourceCheck: null })}
        today={TODAY}
      />,
    );
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it("shows no mark and no check line without freshness signals", () => {
    render(
      <TicketsView
        filter={NO_FILTER_SELECTION_OPTIONS}
        state={populated({ mark: null, sourceCheck: null })}
        today={TODAY}
      />,
    );
    expect(screen.queryByText("新着")).not.toBeInTheDocument();
    expect(screen.queryByText("更新")).not.toBeInTheDocument();
    expect(screen.queryByText(/最終確認日/)).not.toBeInTheDocument();
  });

  it("labels the last check as the official comparison day", () => {
    render(
      <TicketsView
        filter={NO_FILTER_SELECTION_OPTIONS}
        state={populated({
          mark: null,
          sourceCheck: {
            sourceUrl:
              "https://www1.ticket-web-shochiku.com/t/info/schedule.html",
            checkedAt: instantSchema.parse("2026-02-27T15:30:00.000Z"),
          },
        })}
        today={TODAY}
      />,
    );
    // 2026-02-27T15:30Z is 2026-02-28 00:30 in Tokyo.
    expect(
      screen.getByText(
        "出典：www1.ticket-web-shochiku.com・最終確認日（公式と照合した日）：2026年2月28日(土)",
      ),
    ).toBeInTheDocument();
  });
});

describe("TicketsView classification filter (Issue #1140)", () => {
  const FILTER_STORAGE_KEY = "stage-tracker:tickets-filter:v1";

  beforeEach(() => {
    window.localStorage.clear();
  });

  function fixtureRow(
    key: keyof typeof FIXTURE_EVENT_IDS,
    index: number,
    overrides: { isPostFinalRetainedHistory?: boolean } = {},
  ) {
    return row({
      ...overrides,
      opportunityId: `44444444-4444-4444-8444-44444444444${index}`,
      milestoneId: `55555555-5555-4555-8555-55555555555${index}`,
      eventId: FIXTURE_EVENT_IDS[key],
      eventTitle: `${key}公演`,
      eventVenue: FIXTURE_EVENT_VENUES[key],
    });
  }

  const STATE: BlockState<TicketsTimelineState> = {
    variant: "populated",
    data: {
      groups: [
        {
          monthKey: "2026-03",
          rows: [
            fixtureRow("hana", 1),
            fixtureRow("tsuki", 2),
            fixtureRow("kabukiza", 3),
            fixtureRow("idol", 4),
            fixtureRow("unclassified", 5),
          ],
        },
      ],
    },
  };

  async function applyFilter(
    user: ReturnType<typeof userEvent.setup>,
    choose: (sheet: HTMLElement) => Promise<void>,
  ) {
    await user.click(
      screen.getByRole("button", {
        name: /^絞り込み(（適用中）)?$/,
      }),
    );
    const sheet = await screen.findByRole("dialog", { name: "絞り込み" });
    await choose(sheet);
    await user.click(
      within(sheet).getByRole("button", { name: "この条件で絞り込む" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "絞り込み" }),
      ).not.toBeInTheDocument(),
    );
  }

  function visibleTitles(): string[] {
    return screen
      .getAllByRole("listitem")
      .map((item) => item.textContent ?? "")
      .flatMap((text) =>
        ["hana", "tsuki", "kabukiza", "idol", "unclassified"].filter((key) =>
          text.includes(`${key}公演`),
        ),
      );
  }

  it("offers the catalog's genre choices and narrows rows by genre", async () => {
    const user = userEvent.setup();
    render(
      <TicketsView
        today={TODAY}
        state={STATE}
        filter={CLASSIFICATION_FILTER}
      />,
    );
    expect(visibleTitles()).toEqual([
      "hana",
      "tsuki",
      "kabukiza",
      "idol",
      "unclassified",
    ]);

    await applyFilter(user, async (sheet) => {
      expect(
        within(sheet)
          .getAllByRole("radio")
          .map((radio) => radio.textContent),
      ).toEqual(["すべて", "宝塚", "歌舞伎", "アイドル"]);
      await user.click(within(sheet).getByRole("radio", { name: "宝塚" }));
    });

    expect(visibleTitles()).toEqual(["hana", "tsuki"]);
    expect(screen.getByText("絞り込み中:")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "絞り込み（適用中）" }),
    ).toBeInTheDocument();
    expect(
      JSON.parse(window.localStorage.getItem(FILTER_STORAGE_KEY) ?? "{}"),
    ).toMatchObject({ genreKey: "takarazuka" });
  });

  it("narrows by the genre's group facet (組)", async () => {
    const user = userEvent.setup();
    render(
      <TicketsView
        today={TODAY}
        state={STATE}
        filter={CLASSIFICATION_FILTER}
      />,
    );

    await applyFilter(user, async (sheet) => {
      await user.click(within(sheet).getByRole("radio", { name: "宝塚" }));
      expect(
        within(sheet).getByRole("group", { name: "組（複数選べます）" }),
      ).toBeInTheDocument();
      await user.click(within(sheet).getByRole("checkbox", { name: "月組" }));
    });

    expect(visibleTitles()).toEqual(["tsuki"]);
    expect(screen.getByText("宝塚 / 月組")).toBeInTheDocument();
  });

  it("narrows by the genre's venue facet with exact venue match", async () => {
    const user = userEvent.setup();
    render(
      <TicketsView
        today={TODAY}
        state={STATE}
        filter={CLASSIFICATION_FILTER}
      />,
    );

    await applyFilter(user, async (sheet) => {
      await user.click(within(sheet).getByRole("radio", { name: "歌舞伎" }));
      await user.click(
        within(sheet).getByRole("checkbox", { name: "歌舞伎座" }),
      );
    });

    // 同じ会場でも genre が無い Event は hit しない（Spec 011 CF-010）。
    expect(visibleTitles()).toEqual(["kabukiza"]);
  });

  it("shows a zero-result message with a way to clear the filter", async () => {
    const user = userEvent.setup();
    render(
      <TicketsView
        today={TODAY}
        state={STATE}
        filter={CLASSIFICATION_FILTER}
      />,
    );

    await applyFilter(user, async (sheet) => {
      await user.click(within(sheet).getByRole("radio", { name: "歌舞伎" }));
      await user.click(
        within(sheet).getByRole("checkbox", { name: "新橋演舞場" }),
      );
    });

    expect(
      screen.getByText("条件に合うチケット情報がありません"),
    ).toBeInTheDocument();
    expect(visibleTitles()).toEqual([]);

    await user.click(screen.getByRole("button", { name: "条件を解除する" }));

    expect(
      screen.queryByText("条件に合うチケット情報がありません"),
    ).not.toBeInTheDocument();
    expect(visibleTitles()).toHaveLength(5);
    expect(
      JSON.parse(window.localStorage.getItem(FILTER_STORAGE_KEY) ?? "{}"),
    ).toMatchObject({ genreKey: null, groupIds: [], venues: [] });
  });

  it("clears the applied filter from the summary row", async () => {
    const user = userEvent.setup();
    render(
      <TicketsView
        today={TODAY}
        state={STATE}
        filter={CLASSIFICATION_FILTER}
      />,
    );
    await applyFilter(user, async (sheet) => {
      await user.click(within(sheet).getByRole("radio", { name: "アイドル" }));
    });
    expect(visibleTitles()).toEqual(["idol"]);

    await user.click(screen.getByRole("button", { name: "絞り込みを解除" }));

    expect(visibleTitles()).toHaveLength(5);
    expect(screen.queryByText("絞り込み中:")).not.toBeInTheDocument();
  });

  it("applies the filter on top of the 今後 / 過去 view and keeps the view's own empty state", () => {
    window.localStorage.setItem(
      FILTER_STORAGE_KEY,
      JSON.stringify({ genreKey: "kabuki", groupIds: [], venues: [] }),
    );
    render(
      <TicketsView
        today={TODAY}
        view="past"
        state={{
          variant: "populated",
          data: {
            groups: [
              {
                monthKey: "2026-03",
                rows: [
                  fixtureRow("hana", 1, { isPostFinalRetainedHistory: true }),
                  fixtureRow("kabukiza", 3),
                ],
              },
            ],
          },
        }}
        filter={CLASSIFICATION_FILTER}
      />,
    );

    // 過去の行（宝塚）は 歌舞伎 の条件で消え、今後の行（歌舞伎）は view で
    // そもそも出ない - 絞り込み0件の表示になる。
    expect(
      screen.getByText("条件に合うチケット情報がありません"),
    ).toBeInTheDocument();
  });

  it("keeps the list visible and disables only the filter when its read fails", () => {
    render(
      <TicketsView
        today={TODAY}
        state={STATE}
        filter={{ ok: false, variant: "error" }}
      />,
    );
    expect(
      screen.getByRole("button", { name: "絞り込み（利用不可）" }),
    ).toBeDisabled();
    expect(screen.getByText("絞り込みを利用できません")).toBeInTheDocument();
    expect(visibleTitles()).toHaveLength(5);
  });

  it("ignores a stored filter while its read is unavailable", () => {
    window.localStorage.setItem(
      FILTER_STORAGE_KEY,
      JSON.stringify({ genreKey: "takarazuka", groupIds: [], venues: [] }),
    );
    render(
      <TicketsView
        today={TODAY}
        state={STATE}
        filter={{ ok: false, variant: "unavailable" }}
      />,
    );
    expect(visibleTitles()).toHaveLength(5);
  });
});
