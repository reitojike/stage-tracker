import { render, screen } from "@testing-library/react";
import { cloneElement, isValidElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  personalScheduleEntrySchema,
  tokyoCalendarDateSchema,
  userIdSchema,
} from "@stage-tracker/domain";
import {
  getVisiblePersonalScheduleEntry,
  listScheduleShareRecipientEmails,
} from "@/lib/data";
import { SCHEDULE_SHARE_CREATION_STOPPED_JA } from "@/lib/actions/schedule/schedule-creation-stopped";
import { getScheduleContactRegistrationEnabled } from "@/lib/data/reads/scheduleContact";
import Page from "./page";

const OWNER = "22222222-2222-4222-8222-222222222222";
const ENTRY = "11111111-1111-4111-8111-111111111111";
const auth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser: auth } }),
}));
vi.mock("@/lib/data", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/data")>()),
  getVisiblePersonalScheduleEntry: vi.fn(),
  listScheduleShareRecipientEmails: vi.fn(),
}));
vi.mock("@/lib/data/reads/scheduleContact", () => ({
  getScheduleContactRegistrationEnabled: vi.fn(),
  listScheduleContacts: vi.fn(),
}));
vi.mock("../_components/ScheduleEntryDetailView", () => ({
  ScheduleEntryDetailView: () => <div>entry detail</div>,
}));
vi.mock("../_components/RecipientList", () => ({
  RecipientList: () => <div>existing recipients</div>,
}));
vi.mock("../_components/DeleteEntryButton", () => ({
  DeleteEntryButton: () => <button type="button">削除する</button>,
}));
vi.mock("../_components/SharedScheduleDetail", () => ({
  SharedScheduleDetail: () => <div>shared detail</div>,
}));

const entry = personalScheduleEntrySchema.parse({
  id: ENTRY,
  ownerId: userIdSchema.parse(OWNER),
  title: "旅行",
  memo: null,
  blocking: true,
  temporal: {
    kind: "all-day",
    startsOn: tokyoCalendarDateSchema.parse("2026-03-05"),
    endsOn: tokyoCalendarDateSchema.parse("2026-03-05"),
  },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

function isAsyncServerComponent(
  type: unknown,
): type is (props: unknown) => Promise<ReactNode> {
  return (
    typeof type === "function" && type.constructor.name === "AsyncFunction"
  );
}

/** The page nests async Server Components, which the DOM renderer cannot
 * await. Resolve them depth-first before rendering the static tree. */
async function resolveServerTree(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node))
    return Promise.all(
      node.map((child: ReactNode) => resolveServerTree(child)),
    );
  if (!isValidElement<{ children?: ReactNode }>(node)) return node;
  if (isAsyncServerComponent(node.type))
    return resolveServerTree(await node.type(node.props));
  if (node.props.children === undefined) return node;
  return cloneElement(node, {
    children: await resolveServerTree(node.props.children),
  });
}

async function renderPage() {
  const tree = await Page({
    params: Promise.resolve({ entryId: ENTRY }),
    searchParams: Promise.resolve({}),
  });
  render(<>{await resolveServerTree(tree)}</>);
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.mockResolvedValue({ data: { user: { id: OWNER } }, error: null });
  vi.mocked(getVisiblePersonalScheduleEntry).mockResolvedValue({
    ok: true,
    value: entry,
  });
  vi.mocked(listScheduleShareRecipientEmails).mockResolvedValue({
    ok: true,
    value: [],
  });
  vi.mocked(getScheduleContactRegistrationEnabled).mockResolvedValue({
    ok: true,
    value: true,
  });
});

describe("schedule entry detail after share creation stopped (Issue #1036)", () => {
  it("shows the Google Calendar guidance instead of an add-share control for the owner", async () => {
    await renderPage();
    expect(
      screen.getByText(SCHEDULE_SHARE_CREATION_STOPPED_JA),
    ).toBeInTheDocument();
    expect(screen.getByText(/Google カレンダー/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "+ 追加" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "共有相手を登録する" }),
    ).not.toBeInTheDocument();
    // The add-share selector is not offered, so no contact read is needed.
    expect(getScheduleContactRegistrationEnabled).not.toHaveBeenCalled();
  });

  it("keeps existing recipient management and owner deletion available", async () => {
    await renderPage();
    expect(screen.getByText("entry detail")).toBeInTheDocument();
    expect(screen.getByText("existing recipients")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "削除する" }),
    ).toBeInTheDocument();
    expect(listScheduleShareRecipientEmails).toHaveBeenCalledOnce();
  });

  it("does not show the owner share section to a recipient", async () => {
    auth.mockResolvedValue({
      data: { user: { id: "33333333-3333-4333-8333-333333333333" } },
      error: null,
    });
    await renderPage();
    expect(screen.getByText("shared detail")).toBeInTheDocument();
    expect(
      screen.queryByText(SCHEDULE_SHARE_CREATION_STOPPED_JA),
    ).not.toBeInTheDocument();
  });
});
