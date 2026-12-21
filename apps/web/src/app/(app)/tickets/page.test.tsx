import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import TicketsPage from "./page";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  list: vi.fn(),
  selected: vi.fn(),
  filter: vi.fn(),
  view: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({}),
}));
vi.mock("@/app/_lib/require-authenticated-user-id", () => ({
  requireAuthenticatedUserId: mocks.auth,
}));
vi.mock("./_lib/tickets-loader", () => ({ loadTicketsTimeline: mocks.list }));
vi.mock("./_lib/selected-ticket", async (original) => ({
  ...(await original<typeof import("./_lib/selected-ticket")>()),
  loadSelectedTicket: mocks.selected,
}));
vi.mock("../_lib/ticket-classification-filter", () => ({
  loadTicketClassificationFilter: mocks.filter,
}));
vi.mock("./_components/TicketsView", () => ({
  TicketsView: (props: unknown) => {
    mocks.view(props);
    return <div>一覧表示</div>;
  },
}));
vi.mock("./_components/SelectedTicketView", () => ({
  SelectedTicketView: () => <div>受付表示</div>,
}));
const ID = "44444444-4444-4444-8444-444444444444";
const USER = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  mocks.auth.mockReset().mockResolvedValue({ ok: true, value: USER });
  mocks.list.mockReset().mockResolvedValue({ variant: "empty" });
  mocks.selected.mockReset();
  mocks.filter.mockReset().mockResolvedValue(FILTER);
  mocks.view.mockReset();
});

const FILTER = {
  ok: true,
  options: { genres: [], groupsByGenreKey: {}, venuesByGenreKey: {} },
  classificationByEventId: {},
};
const EVENT_A = "22222222-2222-4222-8222-222222222222";
const EVENT_B = "33333333-3333-4333-8333-333333333333";

describe("TicketsPage route mode", () => {
  it("uses the existing list without selection", async () => {
    render(
      await TicketsPage({
        searchParams: Promise.resolve({ view: "upcoming" }),
      }),
    );
    expect(screen.getByText("一覧表示")).toBeInTheDocument();
    expect(mocks.list).toHaveBeenCalledOnce();
    expect(mocks.selected).not.toHaveBeenCalled();
  });
  it("loads the classification filter for the listed rows' Events and passes it to the list", async () => {
    mocks.list.mockResolvedValue({
      variant: "populated",
      data: {
        groups: [
          { monthKey: "2026-03", rows: [{ eventId: EVENT_A }] },
          {
            monthKey: "2026-04",
            rows: [{ eventId: EVENT_B }, { eventId: EVENT_A }],
          },
        ],
      },
    });
    render(await TicketsPage({ searchParams: Promise.resolve({}) }));
    expect(mocks.filter).toHaveBeenCalledWith(expect.anything(), [
      EVENT_A,
      EVENT_B,
      EVENT_A,
    ]);
    expect(mocks.view).toHaveBeenCalledWith(
      expect.objectContaining({ filter: FILTER }),
    );
  });
  it("still loads the filter options when the list is not populated", async () => {
    mocks.list.mockResolvedValue({ variant: "error" });
    render(await TicketsPage({ searchParams: Promise.resolve({}) }));
    expect(mocks.filter).toHaveBeenCalledWith(expect.anything(), []);
  });
  it("selection precedes the list view and passes only public ID", async () => {
    render(
      await TicketsPage({
        searchParams: Promise.resolve({ opportunity: ID, view: "past" }),
      }),
    );
    expect(screen.getByText("受付表示")).toBeInTheDocument();
    expect(mocks.selected).toHaveBeenCalledWith(
      expect.anything(),
      ID,
      expect.anything(),
    );
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.filter).not.toHaveBeenCalled();
  });
  it.each(["bad", [ID], [ID, ID]])(
    "rejects invalid or repeated selection %s before reading",
    async (opportunity) => {
      render(
        await TicketsPage({
          searchParams: Promise.resolve({ opportunity, view: "upcoming" }),
        }),
      );
      expect(
        screen.getByText("受付の指定が正しくありません"),
      ).toBeInTheDocument();
      expect(mocks.list).not.toHaveBeenCalled();
      expect(mocks.selected).not.toHaveBeenCalled();
    },
  );
  it("keeps unauthenticated access gated before selection reads", async () => {
    mocks.auth.mockResolvedValueOnce({
      ok: false,
      error: { kind: "unauthenticated" },
    });
    render(
      await TicketsPage({ searchParams: Promise.resolve({ opportunity: ID }) }),
    );
    expect(screen.getByText("サインインが必要です")).toBeInTheDocument();
    expect(mocks.selected).not.toHaveBeenCalled();
  });
  it("keeps auth read failure distinct from logged out", async () => {
    mocks.auth.mockResolvedValueOnce({ ok: false, error: { kind: "failure" } });
    render(
      await TicketsPage({ searchParams: Promise.resolve({ opportunity: ID }) }),
    );
    expect(
      screen.getByText("チケット情報を読み込めませんでした"),
    ).toBeInTheDocument();
    expect(mocks.selected).not.toHaveBeenCalled();
  });
});
