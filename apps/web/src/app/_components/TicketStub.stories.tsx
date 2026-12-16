import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, within } from "storybook/test";
import { Badge } from "@stage-tracker/ui";
import { tokyoCalendarDateSchema } from "@stage-tracker/domain";
import type { TicketStubDisplay } from "@/app/_lib/ticket-display";
import { TicketStub, type TicketStubSize } from "./TicketStub";

const date = (value: string) => tokyoCalendarDateSchema.parse(value);

interface Sample {
  readonly id: string;
  readonly stub: TicketStubDisplay;
  readonly kind: string;
  readonly title: string;
  readonly meta: string;
}

/** Same content as the design mock (`01-home.html` / `04-tickets.html`). */
const HOME_SAMPLES: readonly Sample[] = [
  {
    id: "home-today",
    stub: { state: "today", deadlineTime: "23:59" },
    kind: "受付締切・友の会 2次抽選",
    title: "星組『冬の円舞曲』",
    meta: "東京宝塚劇場・対象 1/16〜1/24",
  },
  {
    id: "home-soon",
    stub: { state: "soon", days: 2, date: date("2026-12-17") },
    kind: "受付締切・松竹歌舞伎会 先行",
    title: "歌舞伎座 二月大歌舞伎",
    meta: "歌舞伎座・第一部／第二部",
  },
  {
    id: "home-later",
    stub: { state: "later", days: 5, date: date("2026-12-20") },
    kind: "当落発表・FC先行",
    title: "MEME TOKYO. ワンマン 2027",
    meta: "Zepp DiverCity・1/31",
  },
];

const LIST_SAMPLES: readonly Sample[] = [
  {
    id: "list-today",
    stub: { state: "today", deadlineTime: "23:59" },
    kind: "受付締切・友の会 2次抽選",
    title: "星組『冬の円舞曲』",
    meta: "東京宝塚劇場・対象 1/16〜1/24",
  },
  {
    id: "list-soon",
    stub: { state: "soon", days: 2, date: date("2026-12-17") },
    kind: "受付締切 18:00・松竹歌舞伎会 先行",
    title: "歌舞伎座 二月大歌舞伎",
    meta: "歌舞伎座・第一部／第二部",
  },
  {
    id: "list-later",
    stub: { state: "later", days: 9, date: date("2026-12-24") },
    kind: "販売開始 10:00・一般前売",
    title: "花組『春の灯』",
    meta: "東京宝塚劇場・全公演",
  },
  {
    id: "list-date",
    stub: { state: "date", date: date("2026-12-24") },
    kind: "販売開始 10:00・一般前売",
    title: "花組『春の灯』",
    meta: "東京宝塚劇場・全公演",
  },
  {
    id: "list-terminal",
    stub: { state: "terminal", label: "中止", date: date("2026-12-26") },
    kind: "受付開始・オフィシャル先行",
    title: "ARCANA PROJECT 冬の対バン",
    meta: "公演中止のため受付なし",
  },
];

function StubList({
  samples,
  size,
}: {
  readonly samples: readonly Sample[];
  readonly size: TicketStubSize;
}) {
  return (
    <ul
      aria-label="半券の一覧"
      className={`flex flex-col ${size === "home" ? "gap-[10px]" : "gap-[12px]"}`}
    >
      {samples.map((sample) => (
        <li key={sample.id}>
          <TicketStub
            id={sample.id}
            href="/tickets"
            size={size}
            stub={sample.stub}
            kind={sample.kind}
            title={sample.title}
            meta={sample.meta}
          />
        </li>
      ))}
    </ul>
  );
}

const meta: Meta<typeof StubList> = {
  title: "App/TicketStub",
  component: StubList,
  decorators: [
    (Story) => (
      // モックの画面幅 390px から左右の余白 16px を除いた幅で並べる。
      <div className="w-[390px] bg-background px-md py-md">
        <Story />
      </div>
    ),
  ],
};

export default meta;

type Story = StoryObj<typeof StubList>;

export const Home: Story = {
  args: { samples: HOME_SAMPLES, size: "home" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const stubs = canvasElement.querySelectorAll<HTMLElement>(
      '[data-slot="ticket-stub"]',
    );
    await expect(stubs).toHaveLength(3);
    for (const stub of stubs) {
      const face = stub.querySelector<HTMLElement>(
        '[data-slot="ticket-stub-face"]',
      );
      if (face === null) throw new Error("Expected a stub face");
      await expect(face.getBoundingClientRect().width).toBe(68);
      await expect(getComputedStyle(face).borderRightStyle).toBe("dashed");
      await expect(getComputedStyle(face).borderRightWidth).toBe("2px");
      await expect(stub.getBoundingClientRect().height).toBeGreaterThanOrEqual(
        92,
      );
    }
    await expect(canvas.getByText("今日")).toBeVisible();
    await expect(canvas.getAllByText("あと")).toHaveLength(2);
  },
};

export const List: Story = {
  args: { samples: LIST_SAMPLES, size: "list" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const stubs = canvasElement.querySelectorAll<HTMLElement>(
      '[data-slot="ticket-stub"]',
    );
    await expect(stubs).toHaveLength(5);
    for (const stub of stubs) {
      await expect(stub.getBoundingClientRect().height).toBeGreaterThanOrEqual(
        84,
      );
      const links = stub.querySelectorAll("a");
      await expect(links).toHaveLength(1);
    }
    await expect(canvas.getByText("中止")).toBeVisible();
    await expect(canvas.getByText("ARCANA PROJECT 冬の対バン")).toHaveClass(
      "line-through",
    );
  },
};

/** The transitional personal badge and actions that Home/Tickets still pass. */
export const WithBadgeAndActions: Story = {
  render: () => (
    <TicketStub
      id="with-actions"
      href="/tickets"
      size="list"
      stub={{ state: "soon", days: 3, date: date("2026-12-18") }}
      kind="受付締切 18:00・一般発売"
      title="テスト公演"
      meta="テスト劇場"
      badges={<Badge variant="subtle">自分：申込予定</Badge>}
      actions={
        <a href="https://example.com" className="text-body-sm underline">
          公式情報
        </a>
      }
    />
  ),
};
