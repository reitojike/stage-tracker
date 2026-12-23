import { VpassEastTrial } from "./_components/VpassEastTrial";
import { VpassWestTrial } from "./_components/VpassWestTrial";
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
import { ImportTabs } from "./_components/ImportTabs";
import { OfficialImportReviewQueue } from "./_components/OfficialImportReviewQueue";
import {
  KabukiHeldPageReport,
  TakarazukaHeldPageReport,
  ShochikuTicketHeldPageReport,
} from "./_components/KabukiHeldPageReport";
import {
  ArcanaProjectManualShadowRun,
  CynhnManualShadowRun,
  KabukiManualShadowRun,
  MemeTokyoManualShadowRun,
  PupaManualShadowRun,
  KyurushiteManualShadowRun,
  ChumTotoManualShadowRun,
  SayonaraStayTuneManualShadowRun,
  ShochikuTicketManualShadowRun,
  TakarazukaEventManualShadowRun,
  TakarazukaTicketManualShadowRun,
  TakarazukaFriendsManualShadowRun,
} from "./_components/KabukiManualShadowRun";
import {
  loadLatestKabukiHeldPageReport,
  loadLatestTakarazukaHeldPageReport,
  loadLatestShochikuTicketHeldPageReport,
  loadLatestShochikuTicketRun,
} from "@/lib/data/reads/official-import-held-pages";
import { loadOfficialImportReviewQueue } from "@/lib/data/reads/official-import-review";
import { actionableCandidates } from "./_lib/review-display";
import { loadLatestOfficialImportRunResult } from "@/lib/data/reads/official-import-run-result";
import type {
  ResultSourceId,
  OfficialImportRunResultState,
} from "@/lib/data/reads/official-import-run-result-types";

function countFailedRuns(
  states: readonly OfficialImportRunResultState[],
): number {
  return states.filter(
    (state) => state.kind === "loaded" && state.run?.status === "failed",
  ).length;
}

async function loadRunResultState(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  sourceId: ResultSourceId,
): Promise<OfficialImportRunResultState> {
  const result = await loadLatestOfficialImportRunResult(supabase, sourceId);
  return result.ok
    ? { kind: "loaded", run: result.value }
    : { kind: "unavailable" };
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
  const [
    queue,
    heldPages,
    takarazukaHeldPages,
    ticketHeldPages,
    latestTicketRun,
    kabukiRunResult,
    shochikuTicketRunResult,
    takarazukaEventRunResult,
    takarazukaTicketRunResult,
    takarazukaFriendsRunResult,
    memeTokyoRunResult,
    arcanaProjectRunResult,
    sayonaraStayTuneRunResult,
    cynhnRunResult,
    pupaRunResult,
    kyurushiteRunResult,
    chumtotoRunResult,
    trialResult,
    westTrialResult,
  ] = await Promise.all([
    loadOfficialImportReviewQueue(supabase),
    loadLatestKabukiHeldPageReport(supabase),
    loadLatestTakarazukaHeldPageReport(supabase),
    loadLatestShochikuTicketHeldPageReport(supabase),
    loadLatestShochikuTicketRun(supabase),
    loadRunResultState(supabase, "event.kabuki-bito.schedule"),
    loadRunResultState(supabase, "ticket.shochiku.schedule"),
    loadRunResultState(supabase, "event.takarazuka.revue"),
    loadRunResultState(supabase, "ticket.takarazuka.revue-general-sale"),
    loadRunResultState(supabase, "ticket.takarazuka-friends.schedule-pdf"),
    loadRunResultState(supabase, "event.meme-tokyo.calendar"),
    loadRunResultState(supabase, "event.arcana-project.calendar"),
    loadRunResultState(supabase, "event.sayostay.schedule"),
    loadRunResultState(supabase, "event.cynhn.calendar"),
    loadRunResultState(supabase, "event.pupa.schedule"),
    loadRunResultState(supabase, "event.kyurushite.schedule"),
    loadRunResultState(supabase, "event.chumtoto.schedule"),
    loadRunResultState(supabase, "ticket.vpass.takarazuka-east"),
    loadRunResultState(supabase, "ticket.vpass.takarazuka-west"),
  ]);
  const queueState = classifyListReadResult(queue);
  const runResults = [
    kabukiRunResult,
    shochikuTicketRunResult,
    takarazukaEventRunResult,
    takarazukaTicketRunResult,
    takarazukaFriendsRunResult,
    memeTokyoRunResult,
    arcanaProjectRunResult,
    sayonaraStayTuneRunResult,
    cynhnRunResult,
    pupaRunResult,
    kyurushiteRunResult,
    chumtotoRunResult,
    trialResult,
    westTrialResult,
  ];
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
        failedSourceCount={countFailedRuns(runResults)}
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
            <TakarazukaEventManualShadowRun
              initialResult={takarazukaEventRunResult}
              runResultAction={checkOfficialImportRunResultAction}
            >
              <TakarazukaHeldPageReport
                state={classifyReadResult(
                  takarazukaHeldPages,
                  (report) => report,
                  (report) => report === null,
                )}
              />
            </TakarazukaEventManualShadowRun>
            <TakarazukaTicketManualShadowRun
              initialResult={takarazukaTicketRunResult}
              runResultAction={checkOfficialImportRunResultAction}
            />
            <TakarazukaFriendsManualShadowRun
              initialResult={takarazukaFriendsRunResult}
              runResultAction={checkOfficialImportRunResultAction}
            />
            {/* 要確認ページは取得元の行の中に置く（置き場所は Issue #1061 で未決）。 */}
            <VpassEastTrial
              initialResult={trialResult}
              runResultAction={checkTrialRunResultAction}
            />
            <VpassWestTrial
              initialResult={westTrialResult}
              runResultAction={checkTrialRunResultAction}
            />
            <KabukiManualShadowRun
              initialResult={kabukiRunResult}
              runResultAction={checkOfficialImportRunResultAction}
            >
              <KabukiHeldPageReport
                state={classifyReadResult(
                  heldPages,
                  (report) => report,
                  (report) => report === null,
                )}
              />
            </KabukiManualShadowRun>
            <ShochikuTicketManualShadowRun
              initialResult={shochikuTicketRunResult}
              runResultAction={checkOfficialImportRunResultAction}
            >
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
            </ShochikuTicketManualShadowRun>
            <MemeTokyoManualShadowRun
              initialResult={memeTokyoRunResult}
              runResultAction={checkOfficialImportRunResultAction}
            />
            <ArcanaProjectManualShadowRun
              initialResult={arcanaProjectRunResult}
              runResultAction={checkOfficialImportRunResultAction}
            />
            <SayonaraStayTuneManualShadowRun
              initialResult={sayonaraStayTuneRunResult}
              runResultAction={checkOfficialImportRunResultAction}
            />
            <CynhnManualShadowRun
              initialResult={cynhnRunResult}
              runResultAction={checkOfficialImportRunResultAction}
            />
            <PupaManualShadowRun
              initialResult={pupaRunResult}
              runResultAction={checkOfficialImportRunResultAction}
            />
            <KyurushiteManualShadowRun
              initialResult={kyurushiteRunResult}
              runResultAction={checkOfficialImportRunResultAction}
            />
            <ChumTotoManualShadowRun
              initialResult={chumtotoRunResult}
              runResultAction={checkOfficialImportRunResultAction}
            />
          </>
        }
      />
    </div>
  );
}
