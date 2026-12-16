import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import ScheduleExportPage from "./page";

async function renderPage(
  searchParams: Record<string, string | string[] | undefined> = {},
) {
  render(
    await ScheduleExportPage({ searchParams: Promise.resolve(searchParams) }),
  );
}

function sectionByHeading(name: string): HTMLElement {
  const section = screen.getByRole("heading", { name }).closest("section");
  if (section === null) {
    throw new Error(`section for ${name} not found`);
  }
  return section;
}

describe("/mypage/schedule-export", () => {
  it("本人の予定だけを書き出すダウンロードの導線を表示する", async () => {
    await renderPage();

    expect(
      screen.getByRole("heading", { name: "個人予定の書き出し" }),
    ).toBeInTheDocument();
    const download = screen.getByRole("link", {
      name: "ICS ファイルを書き出す",
    });
    expect(download).toHaveAttribute(
      "href",
      "/mypage/schedule-export/download",
    );
    // 読取失敗時の 303 リダイレクトで画面遷移できるよう、download 属性は付けない。
    // 成功時の保存は route の Content-Disposition: attachment が担う。
    expect(download).not.toHaveAttribute("download");
    expect(
      screen.getByText(
        /書き出されるのはあなたが登録した予定だけで、他の人から共有された予定は含まれません/u,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "マイページへ戻る" }),
    ).toHaveAttribute("href", "/mypage");
    expect(screen.queryByText("予定を書き出せませんでした")).toBeNull();
  });

  it("Google カレンダーへの取り込み手順を表示する", async () => {
    await renderPage();

    const section = sectionByHeading("Google カレンダーへの取り込み手順");
    const steps = within(section).getAllByRole("listitem");
    expect(steps).toHaveLength(4);
    expect(steps[2]).toHaveTextContent("インポート / エクスポート");
    expect(steps[3]).toHaveTextContent("パソコンからファイルを選択");
  });

  it("共有していた相手・共有を受けていた人への、Google カレンダーの共有への切り替え案内を表示する", async () => {
    await renderPage();

    const section = sectionByHeading("共有の切り替えのお願い");
    const items = within(section).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]?.textContent).toMatch(/相手には共有されません/u);
    expect(items[0]?.textContent).toMatch(/Google カレンダーの共有機能/u);
    expect(items[1]?.textContent).toMatch(
      /共有された予定はこの書き出しに含まれません/u,
    );
    expect(items[1]?.textContent).toMatch(
      /予定を登録した人に、Google カレンダーの共有へ切り替えてもらう/u,
    );
  });

  it("書き出しの読取に失敗して戻った場合は失敗を表示し、再試行の導線を残す", async () => {
    await renderPage({ error: "read-failed" });

    expect(screen.getByText("予定を書き出せませんでした")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "ICS ファイルを書き出す" }),
    ).toBeInTheDocument();
  });
});
