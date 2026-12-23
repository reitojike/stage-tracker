import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  eventIdSchema,
  eventSchema,
  genreSchema,
  groupSchema,
  instantSchema,
  occurrenceSchema,
  ticketOpportunityIdSchema,
  ticketOpportunityMilestoneIdSchema,
  ticketOpportunityMilestoneSchema,
  ticketOpportunitySchema,
  userIdSchema,
  type CatalogFreshnessFacts,
} from "@stage-tracker/domain";
import { readError, type TicketOpportunityDetail } from "@/lib/data";
import EventDetailPage from "./page";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn<(...args: unknown[]) => unknown>(),
  getEventWithOccurrences: vi.fn<(...args: unknown[]) => unknown>(),
  listTicketOpportunitiesByEventId: vi.fn<(...args: unknown[]) => unknown>(),
}));

vi.mock("@/lib/actions/registerCalendar", () => ({
  registerCalendar: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => ({
    auth: { getUser: mocks.getUser },
  })),
}));

vi.mock("@/lib/data", async () => ({
  ...(await vi.importActual<typeof import("@/lib/data")>("@/lib/data")),
  getEventWithOccurrences: (...args: unknown[]) =>
    mocks.getEventWithOccurrences(...args),
  listTicketOpportunitiesByEventId: (...args: unknown[]) =>
    mocks.listTicketOpportunitiesByEventId(...args),
}));

const EVENT_ID = eventIdSchema.parse("11111111-1111-4111-8111-111111111111");
const USER_ID = userIdSchema.parse("22222222-2222-4222-8222-222222222222");

describe("EventDetailPage not-found states", () => {
  beforeEach(() => {
    mocks.getUser.mockReset();
    mocks.getEventWithOccurrences.mockReset();
    mocks.listTicketOpportunitiesByEventId.mockReset();
  });

  it("keeps the not-found copy for a malformed event id", async () => {
    const ui = await EventDetailPage({
      params: Promise.resolve({ eventId: "malformed" }),
      searchParams: Promise.resolve({}),
    });
    render(ui);

    expect(
      screen.getByText("指定されたイベントが見つかりません"),
    ).toBeInTheDocument();
    expect(mocks.getEventWithOccurrences).not.toHaveBeenCalled();
    expect(mocks.listTicketOpportunitiesByEventId).not.toHaveBeenCalled();
  });

  it("keeps the not-found copy when a valid id has no row", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: USER_ID } } });
    mocks.getEventWithOccurrences.mockResolvedValue({ ok: true, value: [] });
    mocks.listTicketOpportunitiesByEventId.mockResolvedValue({
      ok: true,
      value: [],
    });

    const ui = await EventDetailPage({
      params: Promise.resolve({ eventId: EVENT_ID }),
      searchParams: Promise.resolve({}),
    });
    render(ui);

    expect(
      screen.getByText("指定されたイベントが見つかりません"),
    ).toBeInTheDocument();
  });
});

describe("EventDetailPage freshness (Issue #1142)", () => {
  const at = (value: string) => instantSchema.parse(value);

  function eventDetail(freshness: CatalogFreshnessFacts) {
    return {
      event: eventSchema.parse({
        id: EVENT_ID,
        ownerId: USER_ID,
        title: "宝塚公演",
        venue: null,
        sourceUrl: null,
        memo: null,
        startsOn: "2027-01-05",
        endsOn: "2027-01-20",
        canceledAt: null,
        createdAt: freshness.createdAt,
        updatedAt: freshness.createdAt,
      }),
      occurrences: [],
      freshness,
      genre: null,
      groups: [],
    };
  }

  async function renderWith(freshness: CatalogFreshnessFacts) {
    mocks.getUser.mockResolvedValue({ data: { user: { id: USER_ID } } });
    mocks.getEventWithOccurrences.mockResolvedValue({
      ok: true,
      value: [eventDetail(freshness)],
    });
    mocks.listTicketOpportunitiesByEventId.mockResolvedValue({
      ok: true,
      value: [],
    });
    const ui = await EventDetailPage({
      params: Promise.resolve({ eventId: EVENT_ID }),
      searchParams: Promise.resolve({}),
    });
    render(ui);
  }

  beforeEach(() => {
    mocks.getUser.mockReset();
    mocks.getEventWithOccurrences.mockReset();
    mocks.listTicketOpportunitiesByEventId.mockReset();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-20T03:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("marks a recently added Event as new and shows the official check day", async () => {
    await renderWith({
      createdAt: at("2026-12-19T00:00:00Z"),
      contentChangedAt: null,
      sourceCheck: {
        sourceUrl: "https://kageki.hankyu.co.jp/revue/2027/example/index.html",
        checkedAt: at("2026-12-19T12:00:00Z"),
      },
    });

    expect(screen.getByText("新着")).toBeInTheDocument();
    expect(screen.queryByText("更新")).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "kageki.hankyu.co.jp" }),
    ).toHaveAttribute(
      "href",
      "https://kageki.hankyu.co.jp/revue/2027/example/index.html",
    );
    expect(
      screen.getByText("最終確認日（公式と照合した日）"),
    ).toBeInTheDocument();
    // 2026-12-19T12:00Z is 2026-12-19 21:00 in Tokyo.
    expect(screen.getByText("2026年12月19日(土)")).toBeInTheDocument();
    expect(
      screen.getByText(/内容が変わった日ではありません/),
    ).toBeInTheDocument();
  });

  it("marks an older Event whose main content changed recently as updated", async () => {
    await renderWith({
      createdAt: at("2026-10-01T00:00:00Z"),
      contentChangedAt: at("2026-12-18T00:00:00Z"),
      sourceCheck: null,
    });

    expect(screen.getByText("更新")).toBeInTheDocument();
    expect(screen.queryByText("新着")).not.toBeInTheDocument();
    expect(screen.queryByText("出典")).not.toBeInTheDocument();
  });

  it("shows no mark for an unchanged older Event", async () => {
    await renderWith({
      createdAt: at("2026-10-01T00:00:00Z"),
      contentChangedAt: null,
      sourceCheck: {
        sourceUrl: "https://kageki.hankyu.co.jp/revue/2027/example/index.html",
        checkedAt: at("2026-12-19T12:00:00Z"),
      },
    });

    expect(screen.queryByText("新着")).not.toBeInTheDocument();
    expect(screen.queryByText("更新")).not.toBeInTheDocument();
    expect(screen.getByText("出典")).toBeInTheDocument();
  });
});

describe("EventDetailPage summary: classification, period, and ticket opportunities (Issue #1132)", () => {
  const OPP_ID = ticketOpportunityIdSchema.parse(
    "44444444-4444-4444-8444-444444444444",
  );
  const OPP_2_ID = ticketOpportunityIdSchema.parse(
    "55555555-5555-4555-8555-555555555555",
  );

  function buildEventDetail(
    overrides: Partial<{
      readonly startsOn: string;
      readonly endsOn: string;
      readonly occurrences: readonly ReturnType<
        typeof occurrenceSchema.parse
      >[];
      readonly genre: ReturnType<typeof genreSchema.parse> | null;
      readonly groups: readonly ReturnType<typeof groupSchema.parse>[];
    }> = {},
  ) {
    const createdAt = instantSchema.parse("2026-10-01T00:00:00Z");
    return {
      event: eventSchema.parse({
        id: EVENT_ID,
        ownerId: USER_ID,
        title: "月組大劇場公演",
        venue: "宝塚大劇場",
        sourceUrl: "https://kageki.hankyu.co.jp/revue/2027/example/index.html",
        memo: null,
        startsOn: overrides.startsOn ?? "2027-01-05",
        endsOn: overrides.endsOn ?? "2027-01-20",
        canceledAt: null,
        createdAt,
        updatedAt: createdAt,
      }),
      occurrences: overrides.occurrences ?? [],
      freshness: {
        createdAt,
        contentChangedAt: null,
        sourceCheck: null,
      },
      genre:
        overrides.genre === undefined
          ? genreSchema.parse({
              id: "66666666-6666-4666-8666-666666666666",
              key: "takarazuka",
              displayName: "宝塚",
              sortOrder: 1,
            })
          : overrides.genre,
      groups: overrides.groups ?? [
        groupSchema.parse({
          id: "77777777-7777-4777-8777-777777777777",
          key: "tsuki",
          displayName: "月組",
        }),
      ],
    };
  }

  function buildTicketOpportunity(
    overrides: Partial<TicketOpportunityDetail> = {},
  ): TicketOpportunityDetail {
    const createdAt = instantSchema.parse("2026-10-01T00:00:00Z");
    return {
      opportunityWithTargets: {
        opportunity: ticketOpportunitySchema.parse({
          id: OPP_ID,
          eventId: EVENT_ID,
          targetScope: "event_wide",
          displayName: "友の会 2次抽選",
          sourceKey: "tomonokai-2",
          sourceUrl: "https://ticket.example.test/second",
          memo: null,
          createdAt,
          updatedAt: createdAt,
        }),
        targetOccurrenceIds: [],
      },
      milestones: [
        ticketOpportunityMilestoneSchema.parse({
          id: ticketOpportunityMilestoneIdSchema.parse(
            "88888888-8888-4888-8888-888888888888",
          ),
          opportunityId: OPP_ID,
          milestoneType: "application_close",
          temporalPrecision: "datetime",
          at: "2026-12-22T14:59:00Z",
          createdAt,
          updatedAt: createdAt,
        }),
      ],
      cancellationScope: {
        eventCanceled: false,
        targetScope: "event_wide",
        resolvedTargetOccurrences: [],
        targetOccurrenceIdCount: 0,
      },
      isEffectivelyCanceled: false,
      eventTitle: "月組大劇場公演",
      eventVenue: "宝塚大劇場",
      officialUrl: "https://ticket.example.test/second",
      targetOccurrences: [],
      freshness: {
        createdAt,
        contentChangedAt: null,
        sourceCheck: null,
      },
      ...overrides,
    };
  }

  beforeEach(() => {
    mocks.getUser.mockReset();
    mocks.getEventWithOccurrences.mockReset();
    mocks.listTicketOpportunitiesByEventId.mockReset();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-20T03:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows genre/group badges, event period even with 0 occurrences, and ticket opportunities linking to /tickets?opportunity=<id>", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: USER_ID } } });
    mocks.getEventWithOccurrences.mockResolvedValue({
      ok: true,
      value: [buildEventDetail({ occurrences: [] })],
    });
    mocks.listTicketOpportunitiesByEventId.mockResolvedValue({
      ok: true,
      value: [
        buildTicketOpportunity(),
        buildTicketOpportunity({
          opportunityWithTargets: {
            opportunity: ticketOpportunitySchema.parse({
              id: OPP_2_ID,
              eventId: EVENT_ID,
              targetScope: "event_wide",
              displayName: "一般前売",
              sourceKey: "general",
              sourceUrl: null,
              memo: null,
              createdAt: "2026-10-01T00:00:00Z",
              updatedAt: "2026-10-01T00:00:00Z",
            }),
            targetOccurrenceIds: [],
          },
          milestones: [
            ticketOpportunityMilestoneSchema.parse({
              id: ticketOpportunityMilestoneIdSchema.parse(
                "99999999-9999-4999-8999-999999999999",
              ),
              opportunityId: OPP_2_ID,
              milestoneType: "sale_start",
              temporalPrecision: "date",
              dateValue: "2026-12-28",
              createdAt: "2026-10-01T00:00:00Z",
              updatedAt: "2026-10-01T00:00:00Z",
            }),
          ],
          officialUrl:
            "https://kageki.hankyu.co.jp/revue/2027/example/index.html",
        }),
      ],
    });

    const ui = await EventDetailPage({
      params: Promise.resolve({ eventId: EVENT_ID }),
      searchParams: Promise.resolve({}),
    });
    render(ui);

    // Classification badges
    expect(screen.getByText("宝塚")).toBeInTheDocument();
    expect(screen.getByText("月組")).toBeInTheDocument();

    // Event period shown even when occurrences is 0
    expect(screen.getByText("開催期間")).toBeInTheDocument();
    expect(
      screen.getByText("2027年1月5日(火) 〜 1月20日(水)"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("公演回はまだ登録されていません"),
    ).toBeInTheDocument();

    // Ticket opportunities section
    const ticketSection = screen.getByRole("region", {
      name: /チケット販売情報/,
    });
    expect(within(ticketSection).getByText("2件")).toBeInTheDocument();
    expect(
      within(ticketSection).getByText("友の会 2次抽選"),
    ).toBeInTheDocument();
    expect(within(ticketSection).getByText("残り2日")).toBeInTheDocument();
    expect(
      within(ticketSection).getByText("受付締切 12月22日(火) 23:59"),
    ).toBeInTheDocument();
    expect(
      within(ticketSection).getByRole("link", {
        name: "友の会 2次抽選のチケット受付詳細",
      }),
    ).toHaveAttribute("href", `/tickets?opportunity=${OPP_ID}`);
    expect(
      within(ticketSection).getByRole("link", {
        name: "一般前売のチケット受付詳細",
      }),
    ).toHaveAttribute("href", `/tickets?opportunity=${OPP_2_ID}`);
    expect(
      within(ticketSection).getByText("販売開始 12月28日(月)"),
    ).toBeInTheDocument();

    const officialLinks = within(ticketSection).getAllByRole("link", {
      name: "公式情報",
    });
    expect(officialLinks).toHaveLength(2);
    expect(officialLinks[0]).toHaveAttribute(
      "href",
      "https://ticket.example.test/second",
    );
    expect(officialLinks[1]).toHaveAttribute(
      "href",
      "https://kageki.hankyu.co.jp/revue/2027/example/index.html",
    );
  });

  it("keeps rendering the event, classification, period, and occurrences when the ticket read fails", async () => {
    const occurrence = occurrenceSchema.parse({
      id: "33333333-3333-4333-8333-333333333333",
      eventId: EVENT_ID,
      doorsAt: "2027-01-10T01:30:00Z",
      startsAt: "2027-01-10T02:00:00Z",
      endsAt: "2027-01-10T05:00:00Z",
      canceledAt: null,
      createdAt: "2026-10-01T00:00:00Z",
      updatedAt: "2026-10-01T00:00:00Z",
    });
    mocks.getUser.mockResolvedValue({ data: { user: { id: USER_ID } } });
    mocks.getEventWithOccurrences.mockResolvedValue({
      ok: true,
      value: [buildEventDetail({ occurrences: [occurrence] })],
    });
    mocks.listTicketOpportunitiesByEventId.mockResolvedValue({
      ok: false,
      error: readError("failure"),
    });

    const ui = await EventDetailPage({
      params: Promise.resolve({ eventId: EVENT_ID }),
      searchParams: Promise.resolve({}),
    });
    render(ui);

    // Event and occurrences remain visible
    expect(screen.getByRole("button", { name: "参加する" })).toBeEnabled();
    expect(
      screen.getByRole("heading", { level: 1, name: "月組大劇場公演" }),
    ).toBeInTheDocument();
    expect(screen.getByText("宝塚")).toBeInTheDocument();
    expect(screen.getByText("月組")).toBeInTheDocument();
    expect(
      screen.getByText("2027年1月5日(火) 〜 1月20日(水)"),
    ).toBeInTheDocument();
    expect(screen.getByText("2027年1月10日(日) 11:00")).toBeInTheDocument();

    // Ticket section shows error state without collapsing to empty or 0件
    const ticketSection = screen.getByRole("region", {
      name: /チケット販売情報/,
    });
    expect(within(ticketSection).getByRole("alert")).toBeInTheDocument();
    expect(
      within(ticketSection).getByText("チケット販売情報を読み込めませんでした"),
    ).toBeInTheDocument();
    expect(within(ticketSection).queryByText("0件")).not.toBeInTheDocument();
    expect(
      within(ticketSection).queryByText(
        "チケット販売情報はまだ登録されていません",
      ),
    ).not.toBeInTheDocument();
  });

  it("shows unavailable state in the ticket section on permission-denied while keeping event and occurrences visible", async () => {
    const occurrence = occurrenceSchema.parse({
      id: "33333333-3333-4333-8333-333333333333",
      eventId: EVENT_ID,
      doorsAt: null,
      startsAt: "2027-01-10T02:00:00Z",
      endsAt: null,
      canceledAt: null,
      createdAt: "2026-10-01T00:00:00Z",
      updatedAt: "2026-10-01T00:00:00Z",
    });
    mocks.getUser.mockResolvedValue({ data: { user: { id: USER_ID } } });
    mocks.getEventWithOccurrences.mockResolvedValue({
      ok: true,
      value: [buildEventDetail({ occurrences: [occurrence] })],
    });
    mocks.listTicketOpportunitiesByEventId.mockResolvedValue({
      ok: false,
      error: readError("permission-denied"),
    });

    const ui = await EventDetailPage({
      params: Promise.resolve({ eventId: EVENT_ID }),
      searchParams: Promise.resolve({}),
    });
    render(ui);

    expect(
      screen.getByRole("heading", { level: 1, name: "月組大劇場公演" }),
    ).toBeInTheDocument();
    expect(screen.getByText("2027年1月10日(日) 11:00")).toBeInTheDocument();

    const ticketSection = screen.getByRole("region", {
      name: /チケット販売情報/,
    });
    expect(
      within(ticketSection).getByText("チケット販売情報を確認できません"),
    ).toBeInTheDocument();
    expect(within(ticketSection).queryByText("0件")).not.toBeInTheDocument();
  });

  it("shows effective cancellation on a ticket opportunity row without hiding it", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: USER_ID } } });
    mocks.getEventWithOccurrences.mockResolvedValue({
      ok: true,
      value: [buildEventDetail({ genre: null, groups: [] })],
    });
    mocks.listTicketOpportunitiesByEventId.mockResolvedValue({
      ok: true,
      value: [
        buildTicketOpportunity({
          isEffectivelyCanceled: true,
        }),
      ],
    });

    const ui = await EventDetailPage({
      params: Promise.resolve({ eventId: EVENT_ID }),
      searchParams: Promise.resolve({}),
    });
    render(ui);

    const ticketSection = screen.getByRole("region", {
      name: /チケット販売情報/,
    });
    expect(within(ticketSection).getByText("中止")).toBeInTheDocument();
    expect(
      within(ticketSection).queryByText("残り2日"),
    ).not.toBeInTheDocument();
  });
});
