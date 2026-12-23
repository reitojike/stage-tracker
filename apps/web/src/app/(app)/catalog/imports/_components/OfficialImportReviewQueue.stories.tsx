import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { getRouter } from "@storybook/nextjs-vite/navigation.mock";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { OfficialImportReviewQueue } from "./OfficialImportReviewQueue";
import type { OfficialImportReviewCandidate } from "@/lib/data/reads/official-import-review-types";

const storyReviewAction = async () => ({
  data: { reviewStatus: "approved" },
});
const storyApplyAction = async () => ({ data: { workflowRunId: "demo" } });

async function openCandidateSheet(canvasElement: HTMLElement, name: RegExp) {
  const canvas = within(canvasElement);
  await userEvent.click(
    within(canvas.getByRole("list", { name: "確認待ちの候補" })).getByRole(
      "button",
      { name },
    ),
  );
  // The sheet is portalled outside the story canvas. It mounts at opacity 0
  // and fades in, so wait until it is visible before acting inside it, as a
  // user would; otherwise fast actions can settle while it is still hidden.
  const dialog = await screen.findByRole("dialog");
  await waitFor(() => expect(dialog).toBeVisible());
  return within(dialog);
}

const pendingCandidate: OfficialImportReviewCandidate = {
  id: "11111111-1111-4111-8111-111111111111",
  kind: "event",
  sourceId: "event.takarazuka-revue.schedule",
  canonicalUrl: "https://kageki.hankyu.co.jp/revue/2026/sample/index.html",
  observedAt: "2026-09-23T01:00:00.000Z",
  officialExternalId: "sample-2026",
  recoveryReviewRequired: false,
  recoveryHoldRunId: null,
  reviewStatus: "pending",
  applyStatus: "not_started",
  applyFailureClassification: null,
  runId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  applyLeaseExpiresAt: null,
  proposal: {
    kind: "event",
    sourceKey: "takarazuka:sample-2026",
    title: "サンプル公演",
    venue: "宝塚大劇場",
    memo: null,
    sourceUrl: "https://kageki.hankyu.co.jp/revue/2026/sample/index.html",
    startsOn: "2026-10-01",
    endsOn: "2026-11-10",
    occurrences: [
      {
        doorsAt: "2026-10-01T03:30:00.000Z",
        startsAt: "2026-10-01T04:00:00.000Z",
        endsAt: null,
      },
    ],
    genre: "takarazuka",
    groups: [{ key: "flower", displayName: "花組" }],
  },
  currentEvent: null,
  currentTicketOpportunity: null,
  plan: {
    action: "create",
    hasChanges: true,
    changes: ["新しいイベントを作成"],
  },
  evidence: { sectionLabel: "公演情報", rowLabel: "宝塚大劇場" },
  match: {
    deterministicStatus: "unmatched",
    semanticStatus: "not_used",
    jev: null,
  },
  blockedReason: null,
};

const meta: Meta<typeof OfficialImportReviewQueue> = {
  title: "Catalog/OfficialImportReviewQueue",
  component: OfficialImportReviewQueue,
  parameters: {
    nextjs: {
      appDirectory: true,
      navigation: { pathname: "/catalog/imports" },
    },
  },
};

export default meta;
type Story = StoryObj<typeof OfficialImportReviewQueue>;

export const Pending: Story = {
  args: {
    state: { variant: "populated", data: [pendingCandidate] },
    reviewAction: storyReviewAction,
    applyAction: storyApplyAction,
  },
  play: async ({ canvasElement }) => {
    // Exercise the Next.js App Router context and refresh after a successful
    // approval and apply start.
    getRouter().refresh.mockClear();
    const sheet = await openCandidateSheet(canvasElement, /サンプル公演/u);
    await userEvent.click(sheet.getByRole("button", { name: "承認して反映" }));
    await expect(
      sheet.findByText("承認しました。反映処理を開始しました。"),
    ).resolves.toBeVisible();
    await expect(getRouter().refresh).toHaveBeenCalledOnce();
  },
};

export const RecoveryReviewRequiredNoOp: Story = {
  args: {
    state: {
      variant: "populated",
      data: [
        {
          ...pendingCandidate,
          id: "33333333-3333-4333-8333-333333333333",
          sourceId: "event.kabuki-bito.schedule",
          recoveryReviewRequired: true,
          recoveryHoldRunId: null,
          proposal: {
            ...pendingCandidate.proposal,
            sourceKey: "kabuki:sample-2026",
          },
          currentEvent: {
            id: "44444444-4444-4444-8444-444444444444",
            sourceKey: "kabuki:sample-2026",
            title: "Sample revue",
            venue: "Grand Theater",
            memo: null,
            sourceUrl: pendingCandidate.canonicalUrl,
            startsOn: "2026-10-01",
            endsOn: "2026-11-10",
            occurrences: [],
          },
          plan: {
            action: "unchanged",
            hasChanges: false,
            changes: ["Current Event has no changes"],
          },
          match: {
            deterministicStatus: "matched",
            semanticStatus: "not_used",
            jev: null,
          },
        },
      ],
    },
    reviewAction: storyReviewAction,
    applyAction: storyApplyAction,
  },
};

export const IdentityBlocked: Story = {
  play: async ({ canvasElement }) => {
    const sheet = await openCandidateSheet(canvasElement, /サンプル公演/u);
    await expect(sheet.getByRole("alert")).toHaveTextContent(
      "イベント同一性を確定できないため",
    );
    await expect(
      sheet.queryByRole("button", { name: "承認して反映" }),
    ).not.toBeInTheDocument();
  },
  args: {
    state: {
      variant: "populated",
      data: [
        {
          ...pendingCandidate,
          id: "22222222-2222-4222-8222-222222222222",
          reviewStatus: "blocked_for_identity_review",
          blockedReason:
            "イベント同一性を確定できないため、承認できません。公式IDの解決が必要です。",
        },
      ],
    },
    reviewAction: storyReviewAction,
    applyAction: storyApplyAction,
  },
};

export const Empty: Story = {
  args: {
    state: { variant: "empty" },
    reviewAction: storyReviewAction,
    applyAction: storyApplyAction,
  },
};

export const ApprovedApplyFailed: Story = {
  args: {
    state: {
      variant: "populated",
      data: [
        {
          ...pendingCandidate,
          id: "55555555-5555-4555-8555-555555555555",
          reviewStatus: "approved",
          applyStatus: "failed",
          applyFailureClassification: "write_conflict",
        },
      ],
    },
    reviewAction: storyReviewAction,
    applyAction: storyApplyAction,
    dismissAction: async () => ({ data: { dismissed: true } }),
  },
  play: async ({ canvasElement }) => {
    const sheet = await openCandidateSheet(canvasElement, /サンプル公演/u);
    await waitFor(() =>
      expect(sheet.getByRole("button", { name: "反映を再試行" })).toBeVisible(),
    );
    await waitFor(() =>
      expect(
        sheet.getByRole("button", { name: "対応不要として閉じる" }),
      ).toBeVisible(),
    );
  },
};
