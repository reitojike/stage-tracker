import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ImportTabs } from "./ImportTabs";

function renderTabs(failedSourceCount = 0) {
  render(
    <ImportTabs
      reviewCount={3}
      failedSourceCount={failedSourceCount}
      reviewPanel={<p>確認待ちの中身</p>}
      sourcesPanel={<p>取得の状況の中身</p>}
    />,
  );
}

describe("ImportTabs", () => {
  it("shows the review count and a failure count only when a run failed", () => {
    renderTabs(1);
    expect(screen.getByRole("tab", { name: "確認待ち 3" })).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: "取得の状況 失敗 1" }),
    ).toBeInTheDocument();
  });

  it("keeps both panels mounted and shows only the selected one", () => {
    renderTabs();
    expect(screen.getByText("確認待ちの中身")).toBeVisible();
    expect(screen.getByText("取得の状況の中身")).not.toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: "取得の状況" }));
    expect(screen.getByText("取得の状況の中身")).toBeVisible();
    expect(screen.getByText("確認待ちの中身")).not.toBeVisible();
    expect(screen.getByRole("tabpanel")).toHaveAccessibleName("取得の状況");
  });

  it("moves between tabs with the arrow, Home and End keys", () => {
    renderTabs();
    const review = screen.getByRole("tab", { name: "確認待ち 3" });
    const sources = screen.getByRole("tab", { name: "取得の状況" });
    expect(review).toHaveAttribute("tabindex", "0");
    expect(sources).toHaveAttribute("tabindex", "-1");

    fireEvent.keyDown(review, { key: "ArrowRight" });
    expect(sources).toHaveAttribute("aria-selected", "true");
    expect(sources).toHaveFocus();
    fireEvent.keyDown(sources, { key: "ArrowRight" });
    expect(review).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(review, { key: "End" });
    expect(sources).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(sources, { key: "Home" });
    expect(review).toHaveAttribute("aria-selected", "true");
    expect(review).toHaveFocus();
  });
});
