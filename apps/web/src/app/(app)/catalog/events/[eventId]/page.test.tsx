import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  eventIdSchema,
  eventSchema,
  instantSchema,
  userIdSchema,
  type CatalogFreshnessFacts,
} from "@stage-tracker/domain";
import EventDetailPage from "./page";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn<(...args: unknown[]) => unknown>(),
  getEventWithOccurrences: vi.fn<(...args: unknown[]) => unknown>(),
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
}));

const EVENT_ID = eventIdSchema.parse("11111111-1111-4111-8111-111111111111");
const USER_ID = userIdSchema.parse("22222222-2222-4222-8222-222222222222");

describe("EventDetailPage not-found states", () => {
  beforeEach(() => {
    mocks.getUser.mockReset();
    mocks.getEventWithOccurrences.mockReset();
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
  });

  it("keeps the not-found copy when a valid id has no row", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: USER_ID } } });
    mocks.getEventWithOccurrences.mockResolvedValue({ ok: true, value: [] });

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
    };
  }

  async function renderWith(freshness: CatalogFreshnessFacts) {
    mocks.getUser.mockResolvedValue({ data: { user: { id: USER_ID } } });
    mocks.getEventWithOccurrences.mockResolvedValue({
      ok: true,
      value: [eventDetail(freshness)],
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
