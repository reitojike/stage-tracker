import type { ReactNode } from "react";
import { userIdSchema } from "@stage-tracker/domain";
import { BackLink, PageHeading, StatePanel } from "@stage-tracker/ui";
import {
  classifyListReadResult,
  classifyReadResult,
} from "@/lib/data/read-result";
import { isDesignatedCatalogCreator } from "@/lib/data/creator-capability";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  bindOfficialImportTicketCandidateAction,
  confirmOfficialImportEventMergeAction,
  dismissFailedOfficialImportCandidateAction,
  lookupOfficialImportBindingEventAction,
  reviewOfficialImportCandidateAction,
} from "@/lib/actions/officialImportReview.actions";
import {
  checkOfficialImportApplyResultAction,
  startOfficialImportApplyAction,
} from "@/lib/actions/officialImportApply.actions";
import {
  checkTrialRunResultAction,
  checkOfficialImportRunResultAction,
} from "@/lib/actions/officialImportRunResult.actions";
import {
  listManualRunSources,
  type OfficialSourceDefinition,
  type SourceHeldReportKind,
} from "@/workflows/official-import/source-registry";
import { ImportTabs } from "./_components/ImportTabs";
import { OfficialImportReviewQueue } from "./_components/OfficialImportReviewQueue";
import {
  KabukiHeldPageReport,
  TakarazukaHeldPageReport,
  ShochikuTicketHeldPageReport,
} from "./_components/KabukiHeldPageReport";
import { ManualShadowRun } from "./_components/ManualShadowRun";
import {
  loadLatestKabukiHeldPageReport,
  loadLatestTakarazukaHeldPageReport,
  loadLatestShochikuTicketHeldPageReport,
  loadLatestShochikuTicketRun,
} from "@/lib/data/reads/official-import-held-pages";
import { loadOfficialImportReviewQueue } from "@/lib/data/reads/official-import-review";
import { actionableCandidates } from "./_lib/review-display";
import { loadLatestOfficialImportRunResults } from "@/lib/data/reads/official-import-run-result";
import {
  isManualImportSourceId,
  isTrialResultSourceId,
  type ResultSourceId,
  type OfficialImportRunResultState,
} from "@/lib/data/reads/official-import-run-result-types";

function countFailedRuns(
  states: Iterable<OfficialImportRunResultState>,
): number {
  return [...states].filter(
    (state) => state.kind === "loaded" && state.run?.status === "failed",
  ).length;
}

function resultSourceId(source: OfficialSourceDefinition): ResultSourceId {
  if (isManualImportSourceId(source.id) || isTrialResultSourceId(source.id)) {
    return source.id;
  }
  // The registry test keeps every manual-run row readable; a source added
  // to the registry without its result id must not render a dead row.
  throw new Error(`Source has no run-result id: ${source.id}`);
}

function ManualRunRow({
  source,
  initialResult,
  heldReport,
}: {
  readonly source: OfficialSourceDefinition;
  readonly initialResult: OfficialImportRunResultState;
  readonly heldReport: ReactNode;
}) {
  const { id, screen } = source;
  if (screen.manualRun === "shadow" && isManualImportSourceId(id)) {
    return (
      <ManualShadowRun
        kind="shadow"
        sourceId={id}
        name={screen.name}
        note={screen.note}
        initialResult={initialResult}
        runResultAction={checkOfficialImportRunResultAction}
      >
        {heldReport}
      </ManualShadowRun>
    );
  }
  if (screen.manualRun === "trial" && isTrialResultSourceId(id)) {
    return (
      <ManualShadowRun
        kind="trial"
        sourceId={id}
        name={screen.name}
        note={screen.note}
        initialResult={initialResult}
        runResultAction={checkTrialRunResultAction}
      >
        {heldReport}
      </ManualShadowRun>
    );
  }
  throw new Error(`Source row cannot start its manual fetch: ${id}`);
}

export default async function OfficialImportReviewPage() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user === null) {
    return <StatePanel variant="unavailable" title="サインインが必要です" />;
  }
  const userId = userIdSchema.safeParse(user.id);
  if (!userId.success) {
    return (
      <StatePanel
        variant="error"
        title="アカウント情報を確認できませんでした"
      />
    );
  }
  if (!(await isDesignatedCatalogCreator(supabase, userId.data))) {
    return (
      <StatePanel
        variant="unavailable"
        title="公式情報を確認する権限がありません"
        description="この画面は指定されたカタログ管理者だけが利用できます。"
      />
    );
  }
  const sources = listManualRunSources();
  const sourceIds = sources.map(resultSourceId);
  const [
    queue,
    heldPages,
    takarazukaHeldPages,
    ticketHeldPages,
    latestTicketRun,
    runResults,
  ] = await Promise.all([
    loadOfficialImportReviewQueue(supabase),
    loadLatestKabukiHeldPageReport(supabase),
    loadLatestTakarazukaHeldPageReport(supabase),
    loadLatestShochikuTicketHeldPageReport(supabase),
    loadLatestShochikuTicketRun(supabase),
    loadLatestOfficialImportRunResults(supabase, sourceIds),
  ]);
  const queueState = classifyListReadResult(queue);
  const heldReports: Record<SourceHeldReportKind, ReactNode> = {
    takarazuka_event: (
      <TakarazukaHeldPageReport
        state={classifyReadResult(
          takarazukaHeldPages,
          (report) => report,
          (report) => report === null,
        )}
      />
    ),
    kabuki_event: (
      <KabukiHeldPageReport
        state={classifyReadResult(
          heldPages,
          (report) => report,
          (report) => report === null,
        )}
      />
    ),
    shochiku_ticket: (
      <ShochikuTicketHeldPageReport
        state={classifyReadResult(
          ticketHeldPages,
          (report) => report,
          (report) => report === null,
        )}
        latestRun={classifyReadResult(
          latestTicketRun,
          (run) => run,
          (run) => run === null,
        )}
      />
    ),
  };
  return (
    <div className="flex flex-col gap-compact">
      <BackLink href="/mypage">マイページ</BackLink>
      <PageHeading className="-mt-sm">公式情報の確認</PageHeading>
      <ImportTabs
        reviewCount={
          queueState.variant === "populated"
            ? actionableCandidates(queueState.data).length
            : null
        }
        failedSourceCount={countFailedRuns(runResults.values())}
        reviewPanel={
          <OfficialImportReviewQueue
            state={queueState}
            reviewAction={reviewOfficialImportCandidateAction}
            applyAction={startOfficialImportApplyAction}
            dismissAction={dismissFailedOfficialImportCandidateAction}
            bindAction={bindOfficialImportTicketCandidateAction}
            mergeAction={confirmOfficialImportEventMergeAction}
            lookupEventAction={lookupOfficialImportBindingEventAction}
            applyResultAction={checkOfficialImportApplyResultAction}
          />
        }
        sourcesPanel={
          <>
            <p className="m-0 mb-2xs text-[13px] text-muted-foreground">
              取得した内容は確認待ちの候補になります。自動で承認・反映はしません。
            </p>
            {/* 要確認ページは取得元の行の中に置く（置き場所は Issue #1061 で未決）。 */}
            {sources.map((source) => (
              <ManualRunRow
                key={source.id}
                source={source}
                initialResult={
                  runResults.get(resultSourceId(source)) ?? {
                    kind: "unavailable",
                  }
                }
                heldReport={
                  source.screen.heldReport === null
                    ? null
                    : heldReports[source.screen.heldReport]
                }
              />
            ))}
          </>
        }
      />
    </div>
  );
}
