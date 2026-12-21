import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  instantSchema,
  tokyoCalendarDateSchema,
} from "@stage-tracker/domain";
import CatalogPage from "./page";
import type { CatalogViewProps } from "./_components/CatalogView";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  loadCalendar: vi.fn(),
  loadUpcoming: vi.fn(),
  loadFilterOptions: vi.fn(),
  loadGroupNames: vi.fn(),
  catalogView: vi.fn<(props: CatalogViewProps) => void>(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({}),
}));
vi.mock("@/app/_lib/require-authenticated-user-id", () => ({
  requireAuthenticatedUserId: mocks.auth,
}));
vi.mock("@/app/_lib/now", () => ({
  resolveScreenNow: () => ({
    nowInstant: instantSchema.parse("2026-03-15T03:00:00.000Z"),
    todayTokyoDate: tokyoCalendarDateSchema.parse("2026-03-15"),
  }),
}));
vi.mock("./_lib/catalog-loader", () => ({
  loadCatalogEvents: mocks.loadCalendar,
  loadCatalogUpcomingEvents: mocks.loadUpcoming,
  loadCatalogFilterOptions: mocks.loadFilterOptions,
  loadCatalogEntryGroupNames: mocks.loadGroupNames,
}));
vi.mock("./_components/CatalogView", () => ({
  CatalogView: (props: CatalogViewProps) => {
    mocks.catalogView(props);
    return (
      <div data-testid="catalog-view">
        {props.mode}:{props.query}
      </div>
    );
  },
}));

const USER = "11111111-1111-4111-8111-111111111111";
const OK_OPTIONS = {
  ok: true,
  options: { genres: [], groupsByGenreKey: {}, venuesByGenreKey: {} },
};

beforeEach(() => {
  mocks.catalogView.mockReset();
  mocks.auth.mockReset().mockResolvedValue({ ok: true, value: USER });
  mocks.loadCalendar.mockReset().mockResolvedValue({ variant: "empty" });
  mocks.loadUpcoming.mockReset().mockResolvedValue({ variant: "empty" });
  mocks.loadFilterOptions.mockReset().mockResolvedValue(OK_OPTIONS);
  mocks.loadGroupNames.mockReset().mockResolvedValue({
    ok: true,
    byId: new Map(),
  });
});

describe("CatalogPage route mode and search query", () => {
  it("loads the month calendar range by default and forwards q when present", async () => {
    render(
      await CatalogPage({
        searchParams: Promise.resolve({ month: "2026-04", q: "  南座 " }),
      }),
    );

    expect(mocks.loadCalendar).toHaveBeenCalledOnce();
    expect(mocks.loadUpcoming).not.toHaveBeenCalled();
    expect(screen.getByTestId("catalog-view")).toHaveTextContent(
      "calendar:南座",
    );
    expect(mocks.catalogView).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "calendar",
        query: "南座",
        month: { year: 2026, month: 4 },
      }),
    );
  });

  it("loads upcoming events from today in list mode and reproduces mode and q from URL searchParams", async () => {
    render(
      await CatalogPage({
        searchParams: Promise.resolve({ mode: "list", q: "花組" }),
      }),
    );

    expect(mocks.loadUpcoming).toHaveBeenCalledWith(
      expect.anything(),
      "2026-03-15",
    );
    expect(mocks.loadCalendar).not.toHaveBeenCalled();
    expect(screen.getByTestId("catalog-view")).toHaveTextContent("list:花組");
  });

  it("falls back to calendar mode for an unrecognized mode param", async () => {
    render(
      await CatalogPage({
        searchParams: Promise.resolve({ mode: "invalid" }),
      }),
    );

    expect(mocks.loadCalendar).toHaveBeenCalledOnce();
    expect(mocks.loadUpcoming).not.toHaveBeenCalled();
    expect(mocks.catalogView).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "calendar" }),
    );
  });
});
