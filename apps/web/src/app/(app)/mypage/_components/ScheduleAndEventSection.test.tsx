import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ScheduleAndEventSection } from "./ScheduleAndEventSection";

describe("ScheduleAndEventSection", () => {
  it("shows both catalog-creator tools only to a designated creator", () => {
    const { rerender } = render(
      <ScheduleAndEventSection canCreateEvent pendingInvitationCount={0} />,
    );

    expect(
      screen.getByRole("link", { name: "イベントを追加" }),
    ).toHaveAttribute("href", "/catalog/events/new");
    expect(
      screen.getByRole("link", { name: "共有相手の登録" }),
    ).toHaveAttribute("href", "/mypage/schedule-contacts");
    expect(
      screen.getByRole("link", { name: "公式情報の確認" }),
    ).toHaveAttribute("href", "/catalog/imports");
    expect(
      screen.getByRole("link", { name: "個人予定の書き出し" }),
    ).toHaveAttribute("href", "/mypage/schedule-export");

    rerender(
      <ScheduleAndEventSection
        canCreateEvent={false}
        pendingInvitationCount={0}
      />,
    );
    expect(
      screen.queryByRole("link", { name: "イベントを追加" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "公式情報の確認" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "個人予定の書き出し" }),
    ).toHaveAttribute("href", "/mypage/schedule-export");
  });
});
