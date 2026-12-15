import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  PERSONAL_SCHEDULE_CREATION_STOPPED_JA,
  PERSONAL_SCHEDULE_CREATION_STOPPED_TITLE_JA,
} from "@/lib/actions/schedule/schedule-creation-stopped";
import Page from "./page";

async function renderPage(searchParams: Record<string, string> = {}) {
  render(await Page({ searchParams: Promise.resolve(searchParams) }));
}

describe("personal schedule create route after creation stopped (Issue #1036)", () => {
  it("shows the Google Calendar guidance instead of a create form", async () => {
    await renderPage();
    expect(
      screen.getByText(PERSONAL_SCHEDULE_CREATION_STOPPED_TITLE_JA),
    ).toBeInTheDocument();
    expect(
      screen.getByText(PERSONAL_SCHEDULE_CREATION_STOPPED_JA),
    ).toBeInTheDocument();
    expect(screen.getByText(/Google カレンダー/)).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "作成する" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the date-aware back link for a valid date", async () => {
    await renderPage({ date: "2026-03-16" });
    expect(
      screen.getByRole("link", { name: "カレンダーへ戻る" }),
    ).toHaveAttribute("href", "/calendar?date=2026-03-16");
  });

  it("falls back to the calendar root for an invalid date", async () => {
    await renderPage({ date: "not-a-date" });
    expect(
      screen.getByRole("link", { name: "カレンダーへ戻る" }),
    ).toHaveAttribute("href", "/calendar");
  });
});
