import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import HomePage from "./page";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  deadlines: vi.fn(),
  filter: vi.fn(),
  view: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({}),
}));
vi.mock("@/app/_lib/require-authenticated-user-id", () => ({
  requireAuthenticatedUserId: mocks.auth,
}));
vi.mock("./_lib/home-loader", () => ({
  loadHomeTicketDeadlines: mocks.deadlines,
}));
vi.mock("./_lib/ticket-classification-filter", () => ({
  loadTicketClassificationFilter: mocks.filter,
}));
vi.mock("./_components/HomeView", () => ({
  HomeView: (props: unknown) => {
    mocks.view(props);
    return <div>ホーム表示</div>;
  },
}));

const USER = "11111111-1111-4111-8111-111111111111";
const EVENT_A = "22222222-2222-4222-8222-222222222222";
const EVENT_B = "33333333-3333-4333-8333-333333333333";
const FILTER = {
  ok: true,
  options: { genres: [], groupsByGenreKey: {}, venuesByGenreKey: {} },
  classificationByEventId: {},
};

beforeEach(() => {
  mocks.auth.mockReset().mockResolvedValue({ ok: true, value: USER });
  mocks.deadlines.mockReset();
  mocks.filter.mockReset().mockResolvedValue(FILTER);
  mocks.view.mockReset();
});

describe("HomePage 申し込み期限の分類絞り込み (Issue #1140)", () => {
  it("loads the filter for the shown deadlines' Events and passes it to the view", async () => {
    mocks.deadlines.mockResolvedValue({
      variant: "populated",
      data: [{ row: { eventId: EVENT_A } }, { row: { eventId: EVENT_B } }],
    });
    render(await HomePage());
    expect(screen.getByText("ホーム表示")).toBeInTheDocument();
    expect(mocks.filter).toHaveBeenCalledWith(expect.anything(), [
      EVENT_A,
      EVENT_B,
    ]);
    expect(mocks.view).toHaveBeenCalledWith(
      expect.objectContaining({ filter: FILTER }),
    );
  });

  it("loads only the options when there are no deadlines", async () => {
    mocks.deadlines.mockResolvedValue({ variant: "empty" });
    render(await HomePage());
    expect(mocks.filter).toHaveBeenCalledWith(expect.anything(), []);
  });

  it("does not read the filter before authentication succeeds", async () => {
    mocks.auth.mockResolvedValueOnce({
      ok: false,
      error: { kind: "unauthenticated" },
    });
    render(await HomePage());
    expect(screen.getByText("サインインが必要です")).toBeInTheDocument();
    expect(mocks.deadlines).not.toHaveBeenCalled();
    expect(mocks.filter).not.toHaveBeenCalled();
  });
});
