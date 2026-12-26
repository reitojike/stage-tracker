import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { BackLink, PageHeading } from "@stage-tracker/ui";
import type { OfficialImportReviewCandidate } from "@/lib/data/reads/official-import-review-types";
import type {
  OfficialImportRunResult,
  OfficialImportRunResultState,
} from "@/lib/data/reads/official-import-run-result-types";
import { actionableCandidates } from "../_lib/review-display";
import { ImportTabs, type ImportTabKey } from "./ImportTabs";
import type { ReactNode } from "react";
import type { ManualImportSourceId } from "@/lib/data/reads/official-import-run-result-types";
import { getOfficialSource } from "@/workflows/official-import/source-registry";
import { ManualShadowRun } from "./ManualShadowRun";
import {
  KabukiHeldPageReport,
  ShochikuTicketHeldPageReport,
} from "./KabukiHeldPageReport";
import { OfficialImportReviewQueue } from "./OfficialImportReviewQueue";

// The screen as page.tsx composes it, with data shaped like the design mock
// (html/07-imports.html, 07b-imports-sources.html, 08-import-candidate-sheet.html).

const base = {
  canonicalUrl: "https://kageki.hankyu.co.jp/revue/2027/sample/index.html",
  observedAt: "2026-12-15T21:00:00.000Z",
  officialExternalId: null,
  recoveryReviewRequired: false,
  recoveryHoldRunId: null,
  reviewStatus: "pending",
  applyStatus: "not_started",
  applyFailureClassification: null,
  runId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  applyLeaseExpiresAt: null,
  currentEvent: null,
  currentTicketOpportunity: null,
  evidence: {},
  match: {
    deterministicStatus: "unmatched",
    semanticStatus: "not_used",
    jev: null,
  },
  blockedReason: null,
} as const;

// 38 performances at 11:00 / 15:30 / 18:30 JST.
const snowOccurrences = Array.from({ length: 38 }, (_, index) => {
  const day = 6 + Math.floor(index / 2);
  const hour = ["02:00", "06:30", "09:30"][index % 3];
  return {
    doorsAt: null,
    startsAt: `2027-02-${String(day).padStart(2, "0")}T${hour}:00.000Z`,
    endsAt: null,
  };
});

const candidates: readonly OfficialImportReviewCandidate[] = [
  {
    ...base,
    id: "11111111-1111-4111-8111-111111111111",
    kind: "event",
    sourceId: "event.takarazuka.revue",
    proposal: {
      kind: "event",
      sourceKey: "takarazuka:snow-2027",
      title: "雪組『潮騒のワルツ』",
      venue: "東京宝塚劇場",
      memo: null,
      sourceUrl: null,
      startsOn: "2027-02-06",
      endsOn: "2027-03-15",
      occurrences: snowOccurrences,
      genre: "takarazuka",
      groups: [{ key: "snow", displayName: "雪組" }],
    },
    plan: {
      action: "create",
      hasChanges: true,
      changes: ["新しいイベントを作成", "公演回 38件を追加"],
    },
  },
  {
    ...base,
    id: "22222222-2222-4222-8222-222222222222",
    kind: "ticket_opportunity",
    sourceId: "ticket.takarazuka.revue-general-sale",
    proposal: {
      kind: "ticket_opportunity",
      eventSourceKey: "takarazuka:flower-2027",
      sourceKey: "takarazuka:flower-2027:general",
      displayName: "一般前売",
      sourceUrl: null,
      memo: null,
      targetScope: "event_wide",
      targetOccurrences: [],
      milestones: [
        {
          type: "general_sale_start",
          precision: "datetime",
          at: "2027-01-10T01:00:00.000Z",
        },
      ],
    },
    currentEvent: {
      id: "33333333-3333-4333-8333-333333333333",
      sourceKey: "takarazuka:flower-2027",
      title: "花組『春の灯』",
      venue: "宝塚大劇場",
      memo: null,
      sourceUrl: null,
      startsOn: "2027-02-20",
      endsOn: "2027-03-30",
      occurrences: [],
    },
    plan: {
      action: "create",
      hasChanges: true,
      changes: ["チケット受付を作成"],
    },
  },
  {
    ...base,
    id: "44444444-4444-4444-8444-444444444444",
    kind: "event",
    sourceId: "event.meme-tokyo.calendar",
    canonicalUrl: "https://meme-tokyo.com/contents/sample",
    reviewStatus: "blocked_for_identity_review",
    blockedReason: "同じイベントか判定できません",
    proposal: {
      kind: "event",
      sourceKey: "meme-tokyo:sample",
      title: "MEME TOKYO. 新春ライブ",
      venue: "Spotify O-EAST",
      memo: null,
      sourceUrl: null,
      startsOn: "2027-01-11",
      endsOn: "2027-01-11",
      occurrences: [
        { doorsAt: null, startsAt: "2027-01-11T09:00:00.000Z", endsAt: null },
      ],
      genre: "idol",
      groups: [],
    },
    plan: {
      action: "create",
      hasChanges: true,
      changes: ["新しいイベントを作成"],
    },
  },
];

function completed(
  sourceId: OfficialImportRunResult["sourceId"],
  startedAt: string,
): OfficialImportRunResultState {
  return {
    kind: "loaded",
    run: {
      sourceId,
      runId: `00000000-0000-4000-8000-${startedAt.slice(11, 13)}${startedAt.slice(14, 16)}00000000`,
      startedAt,
      finishedAt: startedAt,
      status: "completed",
      candidateCount: 0,
      heldPageCount: 0,
    },
  };
}

const kabukiFailed: OfficialImportRunResultState = {
  kind: "loaded",
  run: {
    sourceId: "event.kabuki-bito.schedule",
    runId: "00000000-0000-4000-8000-000000000605",
    startedAt: "2026-12-15T21:05:00.000Z",
    finishedAt: "2026-12-15T21:06:00.000Z",
    status: "failed",
    failureClassification: "source_parse",
    failurePhase: "acquisition",
    failureReason: "unsupported_format",
  },
};

const runResultAction = async () => ({ data: { run: null } });
const okAction = async () => ({ data: { ok: true } });

/** A source row as page.tsx renders it from the source registry. */
function SourceRow({
  sourceId,
  initialResult,
  children,
}: {
  readonly sourceId: ManualImportSourceId;
  readonly initialResult: OfficialImportRunResultState;
  readonly children?: ReactNode;
}) {
  const source = getOfficialSource(sourceId);
  if (source === null) throw new Error(`Unknown source: ${sourceId}`);
  return (
    <ManualShadowRun
      sourceId={sourceId}
      name={source.screen.name}
      note={source.screen.note}
      initialResult={initialResult}
      runResultAction={runResultAction}
    >
      {children}
    </ManualShadowRun>
  );
}

function Screen({ initialTab }: { initialTab: ImportTabKey }) {
  const runResults = [
    completed("event.takarazuka.revue", "2026-12-15T21:00:00.000Z"),
    completed(
      "ticket.takarazuka.revue-general-sale",
      "2026-12-15T21:02:00.000Z",
    ),
    kabukiFailed,
    completed("ticket.shochiku.schedule", "2026-12-15T21:06:00.000Z"),
    completed("event.meme-tokyo.calendar", "2026-12-15T21:07:00.000Z"),
    completed("event.arcana-project.calendar", "2026-12-15T21:08:00.000Z"),
    completed("event.sayostay.schedule", "2026-12-15T21:09:00.000Z"),
    completed("event.cynhn.calendar", "2026-12-15T21:10:00.000Z"),
  ] as const;
  return (
    <div className="mx-auto flex w-full max-w-[390px] flex-col gap-compact bg-background px-md pt-xs pb-[84px] text-foreground">
      <BackLink href="/mypage">マイページ</BackLink>
      <PageHeading className="-mt-sm">公式情報の確認</PageHeading>
      <ImportTabs
        initialTab={initialTab}
        reviewCount={actionableCandidates(candidates).length}
        failedSourceCount={
          runResults.filter(
            (state) =>
              state.kind === "loaded" && state.run?.status === "failed",
          ).length
        }
        reviewPanel={
          <OfficialImportReviewQueue
            state={{ variant: "populated", data: candidates }}
            reviewAction={okAction}
            applyAction={async () => ({ data: { workflowRunId: "demo" } })}
            dismissAction={okAction}
          />
        }
        sourcesPanel={
          <>
            <p className="m-0 mb-2xs text-[13px] text-muted-foreground">
              取得した内容は確認待ちの候補になります。自動で承認・反映はしません。
            </p>
            <SourceRow
              sourceId="event.takarazuka.revue"
              initialResult={runResults[0]}
            />
            <SourceRow
              sourceId="ticket.takarazuka.revue-general-sale"
              initialResult={runResults[1]}
            />
            <SourceRow
              sourceId="event.kabuki-bito.schedule"
              initialResult={runResults[2]}
            >
              <KabukiHeldPageReport
                state={{
                  variant: "populated",
                  data: {
                    runId: "00000000-0000-4000-8000-000000000500",
                    startedAt: "2026-12-12T22:00:00.000Z",
                    pages: [],
                  },
                }}
              />
            </SourceRow>
            <SourceRow
              sourceId="ticket.shochiku.schedule"
              initialResult={runResults[3]}
            >
              <ShochikuTicketHeldPageReport
                state={{ variant: "populated", data: null }}
                latestRun={{ variant: "populated", data: null }}
              />
            </SourceRow>
            <SourceRow
              sourceId="event.meme-tokyo.calendar"
              initialResult={runResults[4]}
            />
            <SourceRow
              sourceId="event.arcana-project.calendar"
              initialResult={runResults[5]}
            />
            <SourceRow
              sourceId="event.sayostay.schedule"
              initialResult={runResults[6]}
            />
            <SourceRow
              sourceId="event.cynhn.calendar"
              initialResult={runResults[7]}
            />
          </>
        }
      />
    </div>
  );
}

const meta: Meta<typeof Screen> = {
  title: "Catalog/OfficialImportScreen",
  component: Screen,
  parameters: {
    layout: "fullscreen",
    nextjs: {
      appDirectory: true,
      navigation: { pathname: "/catalog/imports" },
    },
  },
};

export default meta;
type Story = StoryObj<typeof Screen>;

/** 確認待ちタブ（モック 07）。 */
export const ReviewTab: Story = {
  args: { initialTab: "review" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("tab", { name: "確認待ち 3" }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(
      canvas.getByRole("tab", { name: "取得の状況 失敗 1" }),
    ).toBeInTheDocument();
    await expect(
      within(canvas.getByRole("list", { name: "確認待ちの候補" })).getAllByRole(
        "listitem",
      ),
    ).toHaveLength(3);
  },
};

/** 取得の状況タブ（モック 07b）。要確認ページは取得元の行の中に置いている。 */
export const SourcesTab: Story = {
  args: { initialTab: "sources" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getAllByRole("button", { name: /をいま取得$/u }),
    ).toHaveLength(8);
    await expect(canvas.getByRole("alert")).toHaveTextContent(
      "取得できませんでした",
    );
  },
};

/** 候補シート（モック 08）。 */
export const CandidateSheet: Story = {
  args: { initialTab: "review" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: /雪組『潮騒のワルツ』/u }),
    );
    const sheet = within(await screen.findByRole("dialog"));
    await waitFor(() =>
      expect(
        sheet.getByRole("heading", { name: "雪組『潮騒のワルツ』" }),
      ).toBeVisible(),
    );
    await waitFor(() =>
      expect(sheet.getByRole("button", { name: "承認して反映" })).toBeVisible(),
    );
    await waitFor(() =>
      expect(sheet.getByRole("button", { name: "却下" })).toBeVisible(),
    );
  },
};
