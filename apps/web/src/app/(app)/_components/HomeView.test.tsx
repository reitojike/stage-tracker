import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  eventIdSchema,
  instantSchema,
  ticketOpportunityIdSchema,
  ticketOpportunityMilestoneIdSchema,
  ticketOpportunityMilestoneSchema,
  tokyoCalendarDateSchema,
} from "@stage-tracker/domain";
import type { BlockState } from "@/app/_lib/read-state";
import type { HomeTicketDeadlineRow } from "../_lib/home-loader";
import { HomeView } from "./HomeView";

const TODAY = tokyoCalendarDateSchema.parse("2026-03-01");

const EMPTY_TICKET: BlockState<readonly HomeTicketDeadlineRow[]> = {
  variant: "empty",
};

const POPULATED_TICKET_ROWS: readonly HomeTicketDeadlineRow[] = [
  {
    eventTitle: "テスト公演",
    eventVenue: "テスト劇場",
    isEffectivelyCanceled: false,
    targetScope: "event_wide",
    row: {
      opportunityId: ticketOpportunityIdSchema.parse(
        "44444444-4444-4444-8444-444444444444",
      ),
      eventId: eventIdSchema.parse("22222222-2222-4222-8222-222222222222"),
      displayName: "一般発売",
      milestone: {
        id: ticketOpportunityMilestoneIdSchema.parse(
          "55555555-5555-4555-8555-555555555555",
        ),
        opportunityId: ticketOpportunityIdSchema.parse(
          "44444444-4444-4444-8444-444444444444",
        ),
        milestoneType: "application_close",
        temporalPrecision: "datetime",
        at: instantSchema.parse("2026-03-10T10:00:00Z"),
        createdAt: instantSchema.parse("2026-01-01T00:00:00Z"),
        updatedAt: instantSchema.parse("2026-01-01T00:00:00Z"),
      },
      sortInstant: instantSchema.parse("2026-03-10T10:00:00Z"),
      isPostFinalRetainedHistory: false,
    },
  },
];

const POPULATED_TICKET: BlockState<readonly HomeTicketDeadlineRow[]> = {
  variant: "populated",
  data: POPULATED_TICKET_ROWS,
};

describe("HomeView", () => {
  it("renders an empty deadline panel", () => {
    render(<HomeView today={TODAY} ticketState={EMPTY_TICKET} />);

    expect(
      screen.getByText("近日中の申し込み期限はありません"),
    ).toBeInTheDocument();
  });

  it("renders the catalog error panel", () => {
    render(<HomeView today={TODAY} ticketState={{ variant: "error" }} />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "申し込み期限を読み込めませんでした",
    );
  });

  it("renders the unavailable variant distinctly from error", () => {
    render(<HomeView today={TODAY} ticketState={{ variant: "unavailable" }} />);

    expect(
      screen.getByText("申し込み期限を確認できません"),
    ).toBeInTheDocument();
    // unavailable is not an alert role (only `error` is, per StatePanel).
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("renders populated ticket rows", () => {
    render(<HomeView today={TODAY} ticketState={POPULATED_TICKET} />);

    // Fixture は当日以外の datetime 締切（2026-03-10 19:00 JST）なので、
    // 締切時刻は受付種別の行に出る（PR #1075 の Codex レビュー P2 指摘）。
    expect(screen.getByText(/^受付締切 19:00・/)).toBeInTheDocument();
    expect(screen.getByText("一般発売").closest("a")).toHaveAttribute(
      "href",
      "/tickets?opportunity=44444444-4444-4444-8444-444444444444",
    );
    expect(screen.getByRole("link", { name: "公演情報" })).toHaveAttribute(
      "href",
      "/catalog/events/22222222-2222-4222-8222-222222222222",
    );
  });

  it("keeps every deadline as a ticket stub in a vertical list", () => {
    const source = POPULATED_TICKET_ROWS[0];
    if (source === undefined)
      throw new Error("Home deadline fixture is missing");
    const deadlines = Array.from({ length: 7 }, (_, index) => {
      const opportunityId = ticketOpportunityIdSchema.parse(
        `44444444-4444-4444-8444-${String(index + 1).padStart(12, "0")}`,
      );
      const milestoneId = ticketOpportunityMilestoneIdSchema.parse(
        `55555555-5555-4555-8555-${String(index + 1).padStart(12, "0")}`,
      );
      return {
        ...source,
        eventTitle: `テスト公演${index + 1}`,
        row: {
          ...source.row,
          opportunityId,
          displayName: `一般発売${index + 1}`,
          milestone: {
            ...source.row.milestone,
            id: milestoneId,
            opportunityId,
          },
        },
      };
    });

    render(
      <HomeView
        today={TODAY}
        ticketState={{ variant: "populated", data: deadlines }}
      />,
    );

    // Issue #1061 手順4: モック（01-home.html）どおり、半券を縦に並べる。
    // 横スクロールの帯（#813）は半券の一覧に置き換えた。
    const strip = screen.getByRole("list", { name: "申込期限一覧" });
    expect(strip).not.toHaveAttribute("tabindex");
    expect(strip).not.toHaveClass("overflow-x-auto");
    expect(strip).toHaveClass("flex-col");
    const cards = within(strip).getAllByRole("listitem");
    expect(cards).toHaveLength(7);
    for (const card of cards) {
      expect(
        card.querySelector('[data-slot="ticket-stub"]'),
      ).toBeInTheDocument();
    }
    expect(
      screen.queryByText("横にスクロールできます"),
    ).not.toBeInTheDocument();
    expect(
      within(strip)
        .getAllByRole("link")
        .filter((link) =>
          link.getAttribute("href")?.startsWith("/tickets?opportunity="),
        ),
    ).toHaveLength(7);
    expect(
      within(strip).getAllByRole("link", { name: "公演情報" }),
    ).toHaveLength(7);
  });

  it("renders the complete long Event and Opportunity names in the Home preview", () => {
    const source = POPULATED_TICKET_ROWS[0];
    if (source === undefined)
      throw new Error("Home deadline fixture is missing");
    const eventTitle = "長い公演名の確認用テキスト".repeat(12);
    const opportunityName = "長い申込機会名の確認用テキスト".repeat(12);
    const ticketState: typeof POPULATED_TICKET = {
      variant: "populated",
      data: [
        {
          ...source,
          eventTitle,
          row: { ...source.row, displayName: opportunityName },
        },
      ],
    };

    render(<HomeView today={TODAY} ticketState={ticketState} />);

    expect(screen.getByText(eventTitle, { exact: true })).toBeInTheDocument();
    expect(screen.getByText(opportunityName, { exact: true })).toHaveClass(
      "break-words",
    );
  });

  it("申し込み期限の行に販売機会名を表示する", () => {
    render(<HomeView today={TODAY} ticketState={POPULATED_TICKET} />);

    expect(screen.getByText("一般発売")).toBeInTheDocument();
  });
  describe("申し込み期限の半券", () => {
    function renderDeadline(at: string) {
      const source = POPULATED_TICKET_ROWS[0];
      if (source === undefined)
        throw new Error("Home deadline fixture is missing");
      const milestone = ticketOpportunityMilestoneSchema.parse({
        ...source.row.milestone,
        at,
      });
      render(
        <HomeView
          today={TODAY}
          ticketState={{
            variant: "populated",
            data: [{ ...source, row: { ...source.row, milestone } }],
          }}
        />,
      );
      const stub = document.querySelector('[data-slot="ticket-stub"]');
      if (!(stub instanceof HTMLElement))
        throw new Error("Expected a rendered ticket stub");
      return stub;
    }

    it("shows a later deadline as 墨の数字 with the remaining days and date", () => {
      // 2026-03-01 → 2026-03-10: 9 days, the same basis as 残り9日.
      const stub = renderDeadline("2026-03-10T10:00:00Z");
      expect(stub).toHaveAttribute("data-state", "later");
      const face = within(stub).getByText("あと").parentElement;
      expect(face).toHaveClass("w-[68px]", "text-foreground", "border-dashed");
      expect(face).toHaveTextContent("あと9日3/10");
      expect(within(stub).getByText("テスト劇場")).toBeInTheDocument();
      expect(within(stub).getByText("テスト公演").closest("a")).toHaveAttribute(
        "aria-describedby",
        face?.id,
      );
    });

    it("shows a deadline within 3 days in 紅 with あと◯日", () => {
      const stub = renderDeadline("2026-03-04T10:00:00Z");
      expect(stub).toHaveAttribute("data-state", "soon");
      const face = within(stub).getByText("あと").parentElement;
      expect(face).toHaveClass("text-destructive");
      expect(face).toHaveTextContent("あと3日3/4");
    });

    it("shows today's deadline as 今日 with the deadline time on a 紅 fill", () => {
      const stub = renderDeadline("2026-03-01T14:59:00Z");
      expect(stub).toHaveAttribute("data-state", "today");
      const face = within(stub).getByText("今日").parentElement;
      expect(face).toHaveClass("bg-destructive", "text-danger-on");
      expect(face).toHaveTextContent("今日23:59");
      // 締切時刻は半券にだけ出し、受付種別の行には重ねない。
      expect(within(stub).getByText(/^受付締切・/)).toBeInTheDocument();
    });

    it("keeps a non-today datetime deadline's time on the kind line", () => {
      // 半券には残り日数と日付だけが出るため、締切時刻はチケット一覧と
      // 同じく受付種別の行に残す（PR #1075 の Codex レビュー P2 指摘）。
      const stub = renderDeadline("2026-03-10T10:00:00Z");
      expect(within(stub).getByText(/^受付締切 19:00・/)).toBeInTheDocument();
    });

    it("keeps a window deadline's period on the kind line", () => {
      const source = POPULATED_TICKET_ROWS[0];
      if (source === undefined)
        throw new Error("Home deadline fixture is missing");
      const milestone = ticketOpportunityMilestoneSchema.parse({
        id: source.row.milestone.id,
        opportunityId: source.row.opportunityId,
        milestoneType: "application_close",
        temporalPrecision: "window",
        startsAt: "2026-03-05T03:00:00Z",
        endsAt: "2026-03-10T14:59:00Z",
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      });
      render(
        <HomeView
          today={TODAY}
          ticketState={{
            variant: "populated",
            data: [{ ...source, row: { ...source.row, milestone } }],
          }}
        />,
      );
      const stub = document.querySelector('[data-slot="ticket-stub"]');
      if (!(stub instanceof HTMLElement))
        throw new Error("Expected a rendered ticket stub");
      expect(
        within(stub).getByText(
          /^受付締切 3月5日\(木\) 12:00〜3月10日\(火\) 23:59・/,
        ),
      ).toBeInTheDocument();
    });

    it("keeps the whole row one link of at least 44px", () => {
      const stub = renderDeadline("2026-03-10T10:00:00Z");
      expect(stub).toHaveClass("min-h-[92px]");
      const links = within(stub)
        .getAllByRole("link")
        .filter((link) => link.getAttribute("href")?.startsWith("/tickets"));
      expect(links).toHaveLength(1);
      expect(links[0]).toHaveClass("after:absolute", "after:inset-0");
    });
  });
});
