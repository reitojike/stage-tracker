import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  eventClassificationSchema,
  eventIdSchema,
  eventSchema,
  genreIdSchema,
  genreSchema,
  groupIdSchema,
  instantSchema,
  tokyoCalendarDateSchema,
  userIdSchema,
  type GroupId,
} from "@stage-tracker/domain";
import type { EventCatalogEntry } from "@/lib/data";
import { UpcomingEventList } from "./UpcomingEventList";

const HANA_GROUP_ID = groupIdSchema.parse(
  "55555555-5555-4555-8555-555555555555",
);

function makeEntry(
  overrides: Partial<{
    id: string;
    title: string;
    venue: string | null;
    startsOn: string;
    endsOn: string;
    canceledAt: string | null;
    genreKey: string | null;
    groupIds: readonly GroupId[];
  }> = {},
): EventCatalogEntry {
  const {
    id = "22222222-2222-4222-8222-222222222222",
    title = "テスト公演",
    venue = null,
    startsOn = "2026-03-20",
    endsOn = "2026-03-25",
    canceledAt = null,
    genreKey = null,
    groupIds = [],
  } = overrides;
  const eventId = eventIdSchema.parse(id);
  return {
    event: eventSchema.parse({
      id: eventId,
      ownerId: userIdSchema.parse("11111111-1111-4111-8111-111111111111"),
      title,
      venue,
      sourceUrl: null,
      memo: null,
      startsOn: tokyoCalendarDateSchema.parse(startsOn),
      endsOn: tokyoCalendarDateSchema.parse(endsOn),
      canceledAt: canceledAt === null ? null : instantSchema.parse(canceledAt),
      createdAt: instantSchema.parse("2026-01-01T00:00:00.000Z"),
      updatedAt: instantSchema.parse("2026-01-01T00:00:00.000Z"),
    }),
    occurrences: [],
    classification: eventClassificationSchema.parse({
      eventId,
      genre:
        genreKey === null
          ? null
          : genreSchema.parse({
              id: genreIdSchema.parse("44444444-4444-4444-8444-444444444444"),
              key: genreKey,
              displayName: "宝塚",
              sortOrder: 1,
            }),
      groupIds,
    }),
  };
}

describe("UpcomingEventList", () => {
  it("renders event titles, date ranges (single-day, same-year, cross-year), venue, badges, and list-context links", () => {
    const entries = [
      makeEntry({
        id: "22222222-2222-4222-8222-222222222221",
        title: "花組大劇場公演",
        venue: "東京宝塚劇場",
        startsOn: "2026-03-20",
        endsOn: "2026-03-25",
        genreKey: "takarazuka",
        groupIds: [HANA_GROUP_ID],
      }),
      makeEntry({
        id: "22222222-2222-4222-8222-222222222222",
        title: "単日ライブ",
        startsOn: "2026-04-01",
        endsOn: "2026-04-01",
      }),
      makeEntry({
        id: "22222222-2222-4222-8222-222222222223",
        title: "年越し公演",
        startsOn: "2026-12-28",
        endsOn: "2027-01-05",
        canceledAt: "2026-02-01T00:00:00.000Z",
      }),
    ];

    render(
      <UpcomingEventList
        entries={entries}
        groupNameById={new Map([[HANA_GROUP_ID, "花組"]])}
        query="花組"
      />,
    );

    expect(
      screen.getByRole("region", { name: "今後の公演一覧" }),
    ).toBeInTheDocument();
    expect(screen.getByText("3件")).toBeInTheDocument();
    expect(screen.getByText("花組大劇場公演")).toBeInTheDocument();
    expect(
      screen.getByText("2026年3月20日(金) 〜 3月25日(水) ・ 東京宝塚劇場"),
    ).toBeInTheDocument();
    expect(screen.getByText("宝塚")).toBeInTheDocument();
    expect(screen.getByText("花組")).toBeInTheDocument();

    expect(screen.getByText("2026年4月1日(水)")).toBeInTheDocument();
    expect(
      screen.getByText("2026年12月28日(月) 〜 2027年1月5日(火)"),
    ).toBeInTheDocument();
    expect(screen.getByText("中止")).toBeInTheDocument();

    const firstLink = screen.getByRole("link", { name: /花組大劇場公演/ });
    expect(firstLink).toHaveAttribute(
      "href",
      "/catalog/events/22222222-2222-4222-8222-222222222221?mode=list&q=%E8%8A%B1%E7%B5%84",
    );
  });
});
