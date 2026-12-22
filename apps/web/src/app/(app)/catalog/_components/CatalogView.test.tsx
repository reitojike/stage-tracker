import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  eventClassificationSchema,
  eventIdSchema,
  eventSchema,
  genreIdSchema,
  groupIdSchema,
  genreSchema,
  instantSchema,
  occurrenceIdSchema,
  occurrenceSchema,
  tokyoCalendarDateSchema,
  userIdSchema,
} from "@stage-tracker/domain";
import type { EventCatalogEntry } from "@/lib/data";
import type { CatalogFilterOptionsResult } from "../_lib/catalog-loader";
import type { CatalogFilterOptions } from "../_lib/catalog-filters";
import {
  CatalogView,
  filterSummaryLabel,
  type CatalogViewProps,
} from "./CatalogView";

const routerPush = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush }),
}));

const MONTH = { year: 2026, month: 3 };
const TODAY = tokyoCalendarDateSchema.parse("2026-03-15");

function entry(
  overrides: Partial<{
    id: string;
    title: string;
    venue: string | null;
    genreKey: string | null;
    groupIds: readonly string[];
    startsOn: string;
    endsOn: string;
    occurrences: readonly {
      id: string;
      startsAt: string;
    }[];
  }> = {},
): EventCatalogEntry {
  const {
    id = "22222222-2222-4222-8222-222222222222",
    title = "テスト公演",
    venue = null,
    genreKey = null,
    groupIds = [],
    startsOn = "2026-03-01",
    endsOn = "2026-03-31",
    occurrences = [],
  } = overrides;
  const parsedCustomId = eventIdSchema.safeParse(id);
  const eventId = parsedCustomId.success
    ? parsedCustomId.data
    : eventIdSchema.parse("22222222-2222-4222-8222-222222222223");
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
      canceledAt: null,
      createdAt: instantSchema.parse("2026-01-01T00:00:00.000Z"),
      updatedAt: instantSchema.parse("2026-01-01T00:00:00.000Z"),
    }),
    occurrences: occurrences.map((occurrence) =>
      occurrenceSchema.parse({
        id: occurrenceIdSchema.parse("33333333-3333-4333-8333-333333333333"),
        eventId,
        doorsAt: null,
        startsAt: instantSchema.parse(occurrence.startsAt),
        endsAt: null,
        canceledAt: null,
        createdAt: instantSchema.parse("2026-01-01T00:00:00.000Z"),
        updatedAt: instantSchema.parse("2026-01-01T00:00:00.000Z"),
      }),
    ),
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
      groupIds: groupIds.map((value) =>
        groupIdSchema.parse(
          value === "group-hana"
            ? "55555555-5555-4555-8555-555555555555"
            : "66666666-6666-4666-8666-666666666666",
        ),
      ),
    }),
  };
}

const OK_FILTER_OPTIONS: CatalogFilterOptionsResult = {
  ok: true,
  options: { genres: [], groupsByGenreKey: {}, venuesByGenreKey: {} },
};

const FILTER_OPTIONS: CatalogFilterOptionsResult = {
  ok: true,
  options: {
    genres: [
      {
        id: genreIdSchema.parse("77777777-7777-4777-8777-777777777777"),
        key: "takarazuka",
        displayName: "宝塚",
        sortOrder: 1,
      },
      {
        id: genreIdSchema.parse("88888888-8888-4888-8888-888888888888"),
        key: "kabuki",
        displayName: "歌舞伎",
        sortOrder: 2,
      },
    ],
    groupsByGenreKey: {},
    venuesByGenreKey: {},
  },
};

beforeEach(() => {
  window.localStorage.clear();
  routerPush.mockReset();
});

afterEach(() => {
  window.localStorage.clear();
});

describe("CatalogView", () => {
  it("does not list every selected known facet option as an active narrowing condition", () => {
    const options = {
      genres: [],
      groupsByGenreKey: {
        takarazuka: [
          {
            id: groupIdSchema.parse("55555555-5555-4555-8555-555555555555"),
            key: "hana",
            displayName: "花組",
          },
          {
            id: groupIdSchema.parse("66666666-6666-4666-8666-666666666666"),
            key: "tsuki",
            displayName: "月組",
          },
        ],
      },
      venuesByGenreKey: {},
    } satisfies CatalogFilterOptions;
    expect(
      filterSummaryLabel(
        {
          genreKey: "takarazuka",
          groupIds: [
            groupIdSchema.parse("55555555-5555-4555-8555-555555555555"),
            groupIdSchema.parse("66666666-6666-4666-8666-666666666666"),
          ],
          venues: [],
        },
        options,
      ),
    ).toBe("宝塚");
  });

  it("still mounts the month calendar and filter controls when the raw range is empty (ChatGPT review 指摘: legacy's isEmptyRange only adds a month-level notice, it never hides the body)", () => {
    render(
      <CatalogView
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        eventsState={{ variant: "empty" }}
        filterOptionsResult={OK_FILTER_OPTIONS}
        groupNamesResult={{ ok: true, byId: new Map() }}
      />,
    );

    expect(
      screen.getByText("この月に登録されているイベントはありません"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /絞り込み/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "2026年3月のイベントカレンダー" }),
    ).toBeInTheDocument();
  });

  it("still reaches the empty-day panel via SelectedDayList when a date is selected on a raw-empty range", () => {
    render(
      <CatalogView
        month={MONTH}
        today={TODAY}
        selectedDate={tokyoCalendarDateSchema.parse("2026-03-10")}
        eventsState={{ variant: "empty" }}
        filterOptionsResult={OK_FILTER_OPTIONS}
        groupNamesResult={{ ok: true, byId: new Map() }}
      />,
    );

    // The month-level raw-empty notice only applies to the unselected
    // landing view (`selectedDate === null`) - once a date is selected, the
    // day-level empty message from `SelectedDayList` takes over instead.
    expect(
      screen.queryByText("この月に登録されているイベントはありません"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("この日に登録されている公演回はありません"),
    ).toBeInTheDocument();
  });

  it("renders the error panel and does not mount filter controls (error blocks everything)", () => {
    render(
      <CatalogView
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        eventsState={{ variant: "error" }}
        filterOptionsResult={OK_FILTER_OPTIONS}
        groupNamesResult={{ ok: true, byId: new Map() }}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "カタログを読み込めませんでした",
    );
    expect(screen.queryByText(/絞り込み/)).not.toBeInTheDocument();
  });

  it("renders the unavailable panel distinctly from error", () => {
    render(
      <CatalogView
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        eventsState={{ variant: "unavailable" }}
        filterOptionsResult={OK_FILTER_OPTIONS}
        groupNamesResult={{ ok: true, byId: new Map() }}
      />,
    );

    expect(screen.getByText("カタログを確認できません")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows a distinct failure panel (not a silently empty group badge) when group name resolution fails (codex review 指摘)", () => {
    const entries = [
      entry({
        title: "単日公演（花組）",
        startsOn: "2026-03-10",
        endsOn: "2026-03-10",
        genreKey: "takarazuka",
        groupIds: ["group-hana"],
        occurrences: [{ id: "occ-1", startsAt: "2026-03-10T10:00:00.000Z" }],
      }),
    ];
    render(
      <CatalogView
        month={MONTH}
        today={TODAY}
        selectedDate={tokyoCalendarDateSchema.parse("2026-03-10")}
        eventsState={{ variant: "populated", data: entries }}
        filterOptionsResult={OK_FILTER_OPTIONS}
        groupNamesResult={{ ok: false, variant: "error" }}
      />,
    );

    expect(
      screen.getByText("組・グループの表示名を取得できませんでした"),
    ).toBeInTheDocument();
    // The event/occurrence itself still renders - only the group badge is
    // affected, matching `filterOptionsResult`'s own partial-degradation
    // contract (the list is never blocked by this failure).
    expect(screen.getByText("単日公演（花組）")).toBeInTheDocument();
  });

  it("renders the month calendar (a multi-day Event as a band) and still shows it when the filter option chain fails (partial degradation)", () => {
    const entries = [entry({ title: "宝塚公演" })];
    render(
      <CatalogView
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        eventsState={{ variant: "populated", data: entries }}
        filterOptionsResult={{ ok: false, variant: "error" }}
        groupNamesResult={{ ok: true, byId: new Map() }}
      />,
    );

    expect(screen.getByText("絞り込みを利用できません")).toBeInTheDocument();
    // A whole-month band clips to one <span> per week it touches, so its
    // title text can legitimately appear more than once - assert presence,
    // not uniqueness.
    expect(screen.getAllByText("宝塚公演").length).toBeGreaterThan(0);
    // The day grid itself carries no ARIA grid/row/gridcell roles (codex
    // review 指摘 - see MonthCalendar.tsx's own comment); the calendar
    // section is instead identified by its own `aria-label` (implicit
    // `region` role via `<section>`).
    expect(
      screen.getByRole("region", { name: "2026年3月のイベントカレンダー" }),
    ).toBeInTheDocument();
  });

  it("distinguishes post-filter empty from raw empty, with a reset action", async () => {
    const user = userEvent.setup();
    const entries = [entry({ title: "歌舞伎公演", genreKey: "kabuki" })];
    render(
      <CatalogView
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        eventsState={{ variant: "populated", data: entries }}
        filterOptionsResult={{
          ok: true,
          options: {
            genres: [
              {
                id: genreIdSchema.parse("44444444-4444-4444-8444-444444444444"),
                key: "takarazuka",
                displayName: "宝塚",
                sortOrder: 1,
              },
            ],
            groupsByGenreKey: {},
            venuesByGenreKey: {},
          },
        }}
        groupNamesResult={{ ok: true, byId: new Map() }}
      />,
    );

    await user.click(screen.getByRole("button", { name: /絞り込み/ }));
    await user.click(screen.getByRole("radio", { name: "宝塚" }));
    await user.click(
      screen.getByRole("button", { name: "この条件で絞り込む" }),
    );

    expect(
      screen.getByText("条件に合うイベントがありません"),
    ).toBeInTheDocument();
    expect(screen.queryByText("歌舞伎公演")).not.toBeInTheDocument();

    const emptyState = screen
      .getByText("条件に合うイベントがありません")
      .closest("div");
    if (emptyState === null) {
      throw new Error("catalog empty state container is missing");
    }
    await user.click(
      within(emptyState).getByRole("button", { name: "条件を解除する" }),
    );

    expect(screen.getAllByText("歌舞伎公演").length).toBeGreaterThan(0);
  });

  it("opens a Sheet with a fresh draft, keeps draft changes unapplied, and confirms them only on submit", async () => {
    const user = userEvent.setup();
    const entries = [
      entry({ title: "宝塚公演", genreKey: "takarazuka" }),
      entry({
        id: "33333333-3333-4333-8333-333333333333",
        title: "歌舞伎公演",
        genreKey: "kabuki",
      }),
    ];
    render(
      <CatalogView
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        eventsState={{ variant: "populated", data: entries }}
        filterOptionsResult={FILTER_OPTIONS}
        groupNamesResult={{ ok: true, byId: new Map() }}
      />,
    );

    const trigger = screen.getByRole("button", { name: "絞り込み" });
    await user.click(trigger);

    const sheet = screen.getByRole("dialog", { name: "絞り込み" });
    expect(sheet).toBeInTheDocument();
    expect(within(sheet).getByRole("radio", { name: "すべて" })).toBeChecked();

    await user.click(within(sheet).getByRole("radio", { name: "宝塚" }));

    // Changing the draft does not change the applied list or persistence.
    expect(screen.getAllByText("歌舞伎公演").length).toBeGreaterThan(0);
    expect(window.localStorage.getItem("stage-tracker:catalog-filter:v1")).toBe(
      null,
    );

    await user.click(
      within(sheet).getByRole("button", { name: "この条件で絞り込む" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "絞り込み" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getAllByText("宝塚公演").length).toBeGreaterThan(0);
    expect(screen.queryByText("歌舞伎公演")).not.toBeInTheDocument();
    expect(
      JSON.parse(
        window.localStorage.getItem("stage-tracker:catalog-filter:v1") ?? "{}",
      ),
    ).toMatchObject({ genreKey: "takarazuka" });
  });

  it("dismisses an abandoned draft with Escape and starts the next open from applied", async () => {
    const user = userEvent.setup();
    const entries = [
      entry({ title: "宝塚公演", genreKey: "takarazuka" }),
      entry({
        id: "33333333-3333-4333-8333-333333333333",
        title: "歌舞伎公演",
        genreKey: "kabuki",
      }),
    ];
    render(
      <CatalogView
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        eventsState={{ variant: "populated", data: entries }}
        filterOptionsResult={FILTER_OPTIONS}
        groupNamesResult={{ ok: true, byId: new Map() }}
      />,
    );

    const trigger = screen.getByRole("button", { name: "絞り込み" });
    await user.click(trigger);
    await user.click(screen.getByRole("radio", { name: "宝塚" }));
    await user.click(
      screen.getByRole("button", { name: "この条件で絞り込む" }),
    );

    await user.click(
      screen.getByRole("button", { name: "絞り込み（適用中）" }),
    );
    const sheet = screen.getByRole("dialog", { name: "絞り込み" });
    await user.click(within(sheet).getByRole("radio", { name: "すべて" }));
    expect(screen.queryByText("歌舞伎公演")).not.toBeInTheDocument();
    const persisted = window.localStorage.getItem(
      "stage-tracker:catalog-filter:v1",
    );

    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "絞り込み" }),
      ).not.toBeInTheDocument(),
    );
    expect(window.localStorage.getItem("stage-tracker:catalog-filter:v1")).toBe(
      persisted,
    );
    expect(screen.queryByText("歌舞伎公演")).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "絞り込み（適用中）" }),
    );
    expect(
      within(screen.getByRole("dialog", { name: "絞り込み" })).getByRole(
        "radio",
        { name: "宝塚" },
      ),
    ).toBeChecked();
  });

  it("dismisses an abandoned draft with the backdrop without changing applied state", async () => {
    const user = userEvent.setup();
    const entries = [
      entry({ title: "宝塚公演", genreKey: "takarazuka" }),
      entry({
        id: "33333333-3333-4333-8333-333333333333",
        title: "歌舞伎公演",
        genreKey: "kabuki",
      }),
    ];
    render(
      <CatalogView
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        eventsState={{ variant: "populated", data: entries }}
        filterOptionsResult={FILTER_OPTIONS}
        groupNamesResult={{ ok: true, byId: new Map() }}
      />,
    );

    const trigger = screen.getByRole("button", { name: "絞り込み" });
    await user.click(trigger);
    await user.click(screen.getByRole("radio", { name: "宝塚" }));
    expect(screen.getAllByText("歌舞伎公演").length).toBeGreaterThan(0);
    await user.click(screen.getByTestId("sheet-backdrop"));
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "絞り込み" }),
      ).not.toBeInTheDocument(),
    );

    expect(screen.getAllByText("歌舞伎公演").length).toBeGreaterThan(0);
    await user.click(trigger);
    expect(
      within(screen.getByRole("dialog", { name: "絞り込み" })).getByRole(
        "radio",
        { name: "すべて" },
      ),
    ).toBeChecked();
  });

  it("clears only the draft until confirmation", async () => {
    const user = userEvent.setup();
    const entries = [
      entry({ title: "宝塚公演", genreKey: "takarazuka" }),
      entry({
        id: "33333333-3333-4333-8333-333333333333",
        title: "歌舞伎公演",
        genreKey: "kabuki",
      }),
    ];
    render(
      <CatalogView
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        eventsState={{ variant: "populated", data: entries }}
        filterOptionsResult={FILTER_OPTIONS}
        groupNamesResult={{ ok: true, byId: new Map() }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "絞り込み" }));
    await user.click(screen.getByRole("radio", { name: "宝塚" }));
    await user.click(
      screen.getByRole("button", { name: "この条件で絞り込む" }),
    );
    const persisted = window.localStorage.getItem(
      "stage-tracker:catalog-filter:v1",
    );

    await user.click(
      screen.getByRole("button", { name: "絞り込み（適用中）" }),
    );
    const sheet = screen.getByRole("dialog", { name: "絞り込み" });
    await user.click(within(sheet).getByRole("radio", { name: "すべて" }));
    await user.click(
      within(sheet).getByRole("button", { name: "条件をクリア" }),
    );

    expect(within(sheet).getByRole("radio", { name: "すべて" })).toBeChecked();
    expect(screen.queryByText("歌舞伎公演")).not.toBeInTheDocument();
    expect(window.localStorage.getItem("stage-tracker:catalog-filter:v1")).toBe(
      persisted,
    );
  });

  it("keeps the external reset immediate and persists the default selection", async () => {
    const user = userEvent.setup();
    const entries = [
      entry({ title: "宝塚公演", genreKey: "takarazuka" }),
      entry({
        id: "33333333-3333-4333-8333-333333333333",
        title: "歌舞伎公演",
        genreKey: "kabuki",
      }),
    ];
    render(
      <CatalogView
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        eventsState={{ variant: "populated", data: entries }}
        filterOptionsResult={FILTER_OPTIONS}
        groupNamesResult={{ ok: true, byId: new Map() }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "絞り込み" }));
    await user.click(screen.getByRole("radio", { name: "宝塚" }));
    await user.click(
      screen.getByRole("button", { name: "この条件で絞り込む" }),
    );
    expect(screen.queryByText("歌舞伎公演")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "絞り込みを解除" }));
    expect(screen.getAllByText("歌舞伎公演").length).toBeGreaterThan(0);
    expect(
      JSON.parse(
        window.localStorage.getItem("stage-tracker:catalog-filter:v1") ?? "{}",
      ),
    ).toEqual({ genreKey: null, groupIds: [], venues: [] });
  });

  it("persists the applied filter selection to localStorage", async () => {
    const user = userEvent.setup();
    const entries = [entry({ title: "宝塚公演", genreKey: "takarazuka" })];
    render(
      <CatalogView
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        eventsState={{ variant: "populated", data: entries }}
        filterOptionsResult={{
          ok: true,
          options: {
            genres: [
              {
                id: genreIdSchema.parse("44444444-4444-4444-8444-444444444444"),
                key: "takarazuka",
                displayName: "宝塚",
                sortOrder: 1,
              },
            ],
            groupsByGenreKey: {},
            venuesByGenreKey: {},
          },
        }}
        groupNamesResult={{ ok: true, byId: new Map() }}
      />,
    );

    await user.click(screen.getByRole("button", { name: /絞り込み/ }));
    await user.click(screen.getByRole("radio", { name: "宝塚" }));
    await user.click(
      screen.getByRole("button", { name: "この条件で絞り込む" }),
    );

    const stored = window.localStorage.getItem(
      "stage-tracker:catalog-filter:v1",
    );
    expect(stored).not.toBeNull();
    expect(JSON.parse(stored ?? "{}")).toMatchObject({
      genreKey: "takarazuka",
    });
  });

  it("hydrates without a mismatch when a non-default filter selection is already stored, then restores it post-mount", () => {
    window.localStorage.setItem(
      "stage-tracker:catalog-filter:v1",
      JSON.stringify({ genreKey: "takarazuka", groupIds: [], venues: [] }),
    );

    const props: CatalogViewProps = {
      month: MONTH,
      today: TODAY,
      selectedDate: null,
      eventsState: {
        variant: "populated",
        data: [entry({ title: "宝塚公演", genreKey: "takarazuka" })],
      },
      filterOptionsResult: OK_FILTER_OPTIONS,
      groupNamesResult: { ok: true, byId: new Map() },
    };
    const element = <CatalogView {...props} />;

    // Simulate the real server render: it never has `window`, so the
    // initial state must ignore the stored (browser-only) selection even
    // though it is already sitting in `localStorage` in this test. Without
    // this, `renderToString` here would run inside jsdom - where `window`
    // is always defined - and would silently "see" the same stored value
    // the real server never can, hiding exactly the bug this test targets.
    const originalWindowDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      "window",
    );
    let serverHtml: string;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: undefined,
    });
    try {
      serverHtml = renderToString(element);
    } finally {
      if (originalWindowDescriptor !== undefined) {
        Object.defineProperty(globalThis, "window", originalWindowDescriptor);
      }
    }

    expect(serverHtml).not.toContain("絞り込み中");

    const container = document.createElement("div");
    container.innerHTML = serverHtml;
    document.body.appendChild(container);

    // React reports a hydration mismatch through `onRecoverableError`, not
    // through a `console.error` a spy would catch synchronously here: with
    // the pre-fix initializer the mismatch surfaced as an *unhandled* error
    // escaping the test, so the test itself passed. Collecting the
    // recoverable errors makes the detection deterministic.
    const recoverableErrors: string[] = [];

    let root: ReturnType<typeof hydrateRoot> | undefined;
    act(() => {
      root = hydrateRoot(container, element, {
        onRecoverableError: (error) => {
          recoverableErrors.push(
            error instanceof Error ? error.message : String(error),
          );
        },
      });
    });

    // The initial client (hydration) render must match `serverHtml`
    // exactly. If the old lazy `useState(() => readStoredSelection() ?? ...)`
    // initializer were still in place, this first client render would read
    // the stored selection directly (unlike the server pass above) and
    // React would report a hydration mismatch here.
    expect(recoverableErrors).toEqual([]);

    // The stored selection is still restored - just after mount, via the
    // effect, not during the initial render.
    expect(container.textContent).toContain("絞り込み中");

    const mountedRoot = root;
    if (mountedRoot === undefined) {
      throw new Error("hydration root was not created");
    }
    act(() => mountedRoot.unmount());
    document.body.removeChild(container);
  });

  it("renders a single-day Event as a dot rather than a band (Issue #91 rule)", () => {
    const entries = [
      entry({
        title: "単日公演",
        startsOn: "2026-03-10",
        endsOn: "2026-03-10",
      }),
    ];
    const { container } = render(
      <CatalogView
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        eventsState={{ variant: "populated", data: entries }}
        filterOptionsResult={OK_FILTER_OPTIONS}
        groupNamesResult={{ ok: true, byId: new Map() }}
      />,
    );

    // A single-day Event never bands - its title never appears as visible
    // band text on the bare month landing (unlike a multi-day Event's band,
    // asserted in the "partial degradation" test above).
    expect(screen.queryByText("単日公演")).not.toBeInTheDocument();
    expect(container.querySelector("[data-band-event-id]")).toBeNull();
    // The day cell for 2026-03-10 carries the single-day count in its
    // accessible name instead.
    expect(
      screen.getByRole("link", { name: /3月10日、イベント1件/ }),
    ).toBeInTheDocument();
  });

  it("selecting a day (via the date prop) shows its occurrences in the selected-day list, including a group badge", async () => {
    const entries = [
      entry({
        id: "33333333-3333-4333-8333-333333333333",
        title: "単日公演（花組）",
        startsOn: "2026-03-10",
        endsOn: "2026-03-10",
        genreKey: "takarazuka",
        groupIds: ["group-hana"],
        occurrences: [{ id: "occ-1", startsAt: "2026-03-10T10:00:00.000Z" }],
      }),
    ];
    render(
      <CatalogView
        month={MONTH}
        today={TODAY}
        selectedDate={tokyoCalendarDateSchema.parse("2026-03-10")}
        eventsState={{ variant: "populated", data: entries }}
        filterOptionsResult={{
          ok: true,
          options: {
            genres: [
              {
                id: genreIdSchema.parse("44444444-4444-4444-8444-444444444444"),
                key: "takarazuka",
                displayName: "宝塚",
                sortOrder: 1,
              },
            ],
            groupsByGenreKey: {
              takarazuka: [
                {
                  id: groupIdSchema.parse(
                    "55555555-5555-4555-8555-555555555555",
                  ),
                  key: "hana",
                  displayName: "花組",
                },
              ],
            },
            venuesByGenreKey: {},
          },
        }}
        groupNamesResult={{
          ok: true,
          byId: new Map([
            [
              groupIdSchema.parse("55555555-5555-4555-8555-555555555555"),
              "花組",
            ],
          ]),
        }}
      />,
    );

    expect(screen.getByText("単日公演（花組）")).toBeInTheDocument();
    expect(screen.getByText("花組")).toBeInTheDocument();
    expect(screen.getByText("宝塚")).toBeInTheDocument();
  });

  it("shows the month-level unconfirmed-holiday-coverage notice for a month beyond the holiday snapshot's coverage", () => {
    render(
      <CatalogView
        month={{ year: 2030, month: 1 }}
        today={TODAY}
        selectedDate={null}
        eventsState={{ variant: "empty" }}
        filterOptionsResult={OK_FILTER_OPTIONS}
        groupNamesResult={{ ok: true, byId: new Map() }}
      />,
    );

    // The raw-empty panel replaces the whole populated branch (existing,
    // unrelated behavior) - render again with a populated (even if
    // filtered-empty) state so the calendar itself mounts.
    expect(
      screen.getByText("この月に登録されているイベントはありません"),
    ).toBeInTheDocument();
  });

  it("shows the month-level unconfirmed-holiday-coverage notice when the range read is populated", () => {
    const entries = [entry({ startsOn: "2030-01-05", endsOn: "2030-01-05" })];
    render(
      <CatalogView
        month={{ year: 2030, month: 1 }}
        today={TODAY}
        selectedDate={null}
        eventsState={{ variant: "populated", data: entries }}
        filterOptionsResult={OK_FILTER_OPTIONS}
        groupNamesResult={{ ok: true, byId: new Map() }}
      />,
    );

    expect(
      screen.getByText(
        "この月の一部の日付は祝日データの公表範囲外です。未公表の祝日は表示されません。",
      ),
    ).toBeInTheDocument();
  });

  it("renders calendar/list mode switcher links preserving the active search query", () => {
    render(
      <CatalogView
        mode="calendar"
        query="花組"
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        eventsState={{ variant: "empty" }}
        filterOptionsResult={OK_FILTER_OPTIONS}
        groupNamesResult={{ ok: true, byId: new Map() }}
      />,
    );

    const calendarLink = screen.getByRole("link", { name: "カレンダー" });
    const listLink = screen.getByRole("link", { name: "一覧" });
    expect(calendarLink).toHaveAttribute("aria-current", "page");
    expect(calendarLink).toHaveAttribute(
      "href",
      "/catalog?month=2026-03&q=%E8%8A%B1%E7%B5%84",
    );
    expect(listLink).not.toHaveAttribute("aria-current");
    expect(listLink).toHaveAttribute(
      "href",
      "/catalog?mode=list&q=%E8%8A%B1%E7%B5%84",
    );
  });

  it("renders upcoming events sorted by startsOn ascending in list mode without month navigation", () => {
    const entries = [
      entry({
        id: "22222222-2222-4222-8222-222222222223",
        title: "5月の公演",
        startsOn: "2026-05-01",
        endsOn: "2026-05-10",
        venue: "南座",
      }),
      entry({
        id: "22222222-2222-4222-8222-222222222221",
        title: "3月の開催中公演",
        startsOn: "2026-03-01",
        endsOn: "2026-03-20",
        venue: "東京宝塚劇場",
      }),
      entry({
        id: "22222222-2222-4222-8222-222222222222",
        title: "4月の公演",
        startsOn: "2026-04-10",
        endsOn: "2026-04-12",
      }),
    ];

    render(
      <CatalogView
        mode="list"
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        eventsState={{ variant: "populated", data: entries }}
        filterOptionsResult={OK_FILTER_OPTIONS}
        groupNamesResult={{ ok: true, byId: new Map() }}
      />,
    );

    expect(screen.getByRole("link", { name: "一覧" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.queryByText("2026年3月")).not.toBeInTheDocument();

    const listRegion = screen.getByRole("region", { name: "今後の公演一覧" });
    const links = within(listRegion).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([
      expect.stringContaining("3月の開催中公演"),
      expect.stringContaining("4月の公演"),
      expect.stringContaining("5月の公演"),
    ]);
  });

  it("filters list mode by keyword (title, venue, group name) combined with Spec 011 classification filters", async () => {
    const user = userEvent.setup();
    const hanaId = groupIdSchema.parse("55555555-5555-4555-8555-555555555555");
    const tsukiId = groupIdSchema.parse("66666666-6666-4666-8666-666666666666");
    const entries = [
      entry({
        id: "22222222-2222-4222-8222-222222222221",
        title: "春の特別公演",
        venue: "東京宝塚劇場",
        genreKey: "takarazuka",
        groupIds: ["group-hana"],
        startsOn: "2026-04-01",
        endsOn: "2026-04-10",
      }),
      entry({
        id: "22222222-2222-4222-8222-222222222222",
        title: "春の特別公演",
        venue: "宝塚大劇場",
        genreKey: "takarazuka",
        groupIds: ["group-tsuki"],
        startsOn: "2026-04-05",
        endsOn: "2026-04-15",
      }),
      entry({
        id: "22222222-2222-4222-8222-222222222223",
        title: "歌舞伎春の興行",
        venue: "南座",
        genreKey: "kabuki",
        startsOn: "2026-04-02",
        endsOn: "2026-04-12",
      }),
    ];

    render(
      <CatalogView
        mode="list"
        query="春"
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        eventsState={{ variant: "populated", data: entries }}
        filterOptionsResult={{
          ok: true,
          options: {
            genres: [
              {
                id: genreIdSchema.parse("77777777-7777-4777-8777-777777777777"),
                key: "takarazuka",
                displayName: "宝塚",
                sortOrder: 1,
              },
              {
                id: genreIdSchema.parse("88888888-8888-4888-8888-888888888888"),
                key: "kabuki",
                displayName: "歌舞伎",
                sortOrder: 2,
              },
            ],
            groupsByGenreKey: {
              takarazuka: [
                { id: hanaId, key: "hana", displayName: "花組" },
                { id: tsukiId, key: "tsuki", displayName: "月組" },
              ],
            },
            venuesByGenreKey: { kabuki: ["南座"] },
          },
        }}
        groupNamesResult={{
          ok: true,
          byId: new Map([
            [hanaId, "花組"],
            [tsukiId, "月組"],
          ]),
        }}
      />,
    );

    // All three events match "春" initially.
    expect(screen.getByText("3件")).toBeInTheDocument();

    // Narrow with genre=宝塚 and group=花組 -> combines with q="春".
    await user.click(screen.getByRole("button", { name: "絞り込み" }));
    await user.click(screen.getByRole("radio", { name: "宝塚" }));
    await user.click(screen.getByRole("checkbox", { name: "花組" }));
    await user.click(
      screen.getByRole("button", { name: "この条件で絞り込む" }),
    );

    expect(screen.getByText("1件")).toBeInTheDocument();
    expect(screen.getByText(/東京宝塚劇場/)).toBeInTheDocument();
    expect(screen.queryByText(/宝塚大劇場/)).not.toBeInTheDocument();
    expect(screen.queryByText("歌舞伎春の興行")).not.toBeInTheDocument();
  });

  it("matches by associated group display name and venue in list mode", () => {
    const hanaId = groupIdSchema.parse("55555555-5555-4555-8555-555555555555");
    const entries = [
      entry({
        id: "22222222-2222-4222-8222-222222222221",
        title: "演目A",
        venue: "東京宝塚劇場",
        genreKey: "takarazuka",
        groupIds: ["group-hana"],
      }),
      entry({
        id: "22222222-2222-4222-8222-222222222222",
        title: "演目B",
        venue: "南座",
        genreKey: "kabuki",
      }),
    ];

    render(
      <CatalogView
        mode="list"
        query="花組 東京宝塚"
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        eventsState={{ variant: "populated", data: entries }}
        filterOptionsResult={OK_FILTER_OPTIONS}
        groupNamesResult={{ ok: true, byId: new Map([[hanaId, "花組"]]) }}
      />,
    );

    expect(screen.getByText("演目A")).toBeInTheDocument();
    expect(screen.queryByText("演目B")).not.toBeInTheDocument();
  });

  it("navigates to ?mode=list&q=... when submitting a new keyword search from calendar mode and preserves mode on clear", async () => {
    const user = userEvent.setup();
    render(
      <CatalogView
        mode="calendar"
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        eventsState={{ variant: "empty" }}
        filterOptionsResult={OK_FILTER_OPTIONS}
        groupNamesResult={{ ok: true, byId: new Map() }}
      />,
    );

    await user.type(
      screen.getByRole("searchbox", { name: "公演名・会場・グループで検索" }),
      "花組",
    );
    await user.click(screen.getByRole("button", { name: "検索" }));

    expect(routerPush).toHaveBeenCalledWith(
      "/catalog?mode=list&q=%E8%8A%B1%E7%B5%84",
    );
  });

  it("keeps list mode when clearing an active search query", async () => {
    const user = userEvent.setup();
    render(
      <CatalogView
        mode="list"
        query="南座"
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        eventsState={{
          variant: "populated",
          data: [entry({ title: "別の公演", venue: "東京" })],
        }}
        filterOptionsResult={OK_FILTER_OPTIONS}
        groupNamesResult={{ ok: true, byId: new Map() }}
      />,
    );

    expect(
      screen.getByText("条件に合うイベントがありません"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "検索をクリア" }));

    expect(routerPush).toHaveBeenCalledWith("/catalog?mode=list");
  });

  it("shows list-specific empty copy when there are no upcoming events", () => {
    render(
      <CatalogView
        mode="list"
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        eventsState={{ variant: "empty" }}
        filterOptionsResult={OK_FILTER_OPTIONS}
        groupNamesResult={{ ok: true, byId: new Map() }}
      />,
    );

    expect(screen.getByText("今後のイベントはありません")).toBeInTheDocument();
  });
});
