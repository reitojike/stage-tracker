import {
  deriveCatalogFreshness,
  eventIdSchema,
  isCanceled,
  isEffectivelyCanceled,
  isRenderableHttpUrl,
} from "@stage-tracker/domain";
import {
  AnchorButton,
  BackLink,
  Badge,
  CompactList,
  LinkButton,
  ListRow,
  ListRowActions,
  ListRowChevron,
  ListRowOverlayLink,
  PageHeading,
  SectionHeading,
  StatePanel,
} from "@stage-tracker/ui";
import {
  classifyListReadResult,
  getEventWithOccurrences,
  listTicketOpportunitiesByEventId,
} from "@/lib/data";
import { formatTokyoCalendarDateRangeWithYearJa } from "@/lib/tokyo-format";
import {
  classifyBlock1,
  READ_FAILURE_RETRY_HINT_JA,
} from "@/app/_lib/read-state";
import { resolveScreenNow } from "@/app/_lib/now";
import {
  formatMilestoneTypeJa,
  formatMilestoneWhenJa,
} from "@/app/_lib/ticket-milestone-format";
import {
  CatalogFreshnessBadge,
  CatalogSourceCheckDetails,
} from "@/app/_components/CatalogFreshness";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { RegisterCalendarButton } from "./_components/RegisterCalendarButton";
import { OccurrenceFocusCue } from "./_components/OccurrenceFocusCue";
import { ScrollToFocusedOccurrence } from "./_components/ScrollToFocusedOccurrence";
import {
  buildCatalogBackHref,
  buildCatalogEditHref,
  type CatalogSearchParams,
} from "./_lib/backHref";
import { buildEventTicketItems } from "./_lib/eventTickets";
import {
  formatOccurrenceDateTime,
  formatOccurrenceDoors,
  formatOccurrenceEnds,
} from "./_lib/formatOccurrence";
import { EVENT_NOT_FOUND_TITLE } from "./_lib/eventCopy";

interface EventDetailPageProps {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<CatalogSearchParams>;
}

const CONTENT_CLASS = "flex w-full flex-col gap-md";

/**
 * `/catalog/events/[eventId]` event detail route. Event/Occurrence lifecycle
 * semantics follow Spec 005; this Server Component owns the exact route,
 * read orchestration, and presentation.
 *
 * The page-level auth check complements the default-deny proxy boundary.
 * Database RLS/RPC remains the write authorization boundary; exact route and
 * component behavior stay owned by runtime and tests.
 */
export default async function EventDetailPage({
  params,
  searchParams,
}: EventDetailPageProps) {
  const { eventId: rawEventId } = await params;
  const search = await searchParams;
  const backHref = buildCatalogBackHref(search);

  const parsedEventId = eventIdSchema.safeParse(rawEventId);
  if (!parsedEventId.success) {
    return (
      <div className={CONTENT_CLASS}>
        <BackLink href={backHref}>一覧へ戻る</BackLink>
        <StatePanel variant="empty" title={EVENT_NOT_FOUND_TITLE} />
      </div>
    );
  }
  const eventId = parsedEventId.data;

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user === null) {
    return (
      <div className={CONTENT_CLASS}>
        <BackLink href={backHref}>一覧へ戻る</BackLink>
        <StatePanel variant="unavailable" title="サインインが必要です" />
      </div>
    );
  }
  const [eventReadResult, ticketsReadResult] = await Promise.all([
    getEventWithOccurrences(supabase, eventId),
    listTicketOpportunitiesByEventId(supabase, eventId),
  ]);

  const eventState = classifyListReadResult(eventReadResult);

  if (eventState.variant !== "populated") {
    return (
      <div className={CONTENT_CLASS}>
        <BackLink href={backHref}>一覧へ戻る</BackLink>
        <StatePanel
          variant={eventState.variant}
          title={
            eventState.variant === "empty"
              ? EVENT_NOT_FOUND_TITLE
              : eventState.variant === "unavailable"
                ? "イベントを確認できません"
                : "イベントを読み込めませんでした"
          }
          {...(eventState.variant === "error"
            ? { description: READ_FAILURE_RETRY_HINT_JA }
            : {})}
        />
      </div>
    );
  }

  const eventDetail = eventState.data[0];
  if (eventDetail === undefined) {
    // Unreachable: `populated` implies `data.length > 0` (classifyListReadResult
    // never returns `populated` with an empty array), but
    // `noUncheckedIndexedAccess` requires this to be narrowed explicitly.
    return (
      <div className={CONTENT_CLASS}>
        <BackLink href={backHref}>一覧へ戻る</BackLink>
        <StatePanel variant="empty" title={EVENT_NOT_FOUND_TITLE} />
      </div>
    );
  }

  const focusOccurrenceId =
    typeof search.occurrence === "string" ? search.occurrence : null;
  const occurrences = eventDetail.occurrences;
  const now = resolveScreenNow();
  const freshness = deriveCatalogFreshness(
    eventDetail.freshness,
    now.nowInstant,
  );
  const ticketsState = classifyBlock1(
    ticketsReadResult,
    (details) => buildEventTicketItems(details, now),
    (items) => items.length === 0,
  );
  const hasClassification =
    eventDetail.genre !== null || eventDetail.groups.length > 0;

  return (
    <div className={CONTENT_CLASS}>
      <ScrollToFocusedOccurrence occurrenceId={focusOccurrenceId} />
      <BackLink href={backHref}>一覧へ戻る</BackLink>

      <header className="flex flex-wrap items-center justify-between gap-sm border-b-2 border-foreground pb-card-block">
        <div className="flex min-w-0 items-center gap-sm">
          <PageHeading className="min-w-0 break-words">
            <span className="font-performance">{eventDetail.event.title}</span>
          </PageHeading>
          {isCanceled(eventDetail.event) ? (
            <Badge variant="terminal">中止</Badge>
          ) : null}
          <CatalogFreshnessBadge mark={freshness.mark} />
        </div>
        {eventDetail.event.ownerId === user.id ? (
          <LinkButton
            href={buildCatalogEditHref(eventId, search)}
            variant="ghost"
            size="sm"
          >
            編集
          </LinkButton>
        ) : null}
      </header>

      {hasClassification ? (
        <div className="flex flex-wrap items-center gap-xs">
          {eventDetail.genre !== null ? (
            <Badge variant="outline">{eventDetail.genre.displayName}</Badge>
          ) : null}
          {eventDetail.groups.map((group) => (
            <Badge key={group.id} variant="outline">
              {group.displayName}
            </Badge>
          ))}
        </div>
      ) : null}

      <dl className="flex flex-col gap-xs">
        <div className="flex flex-col gap-2xs">
          <dt className="text-caption text-muted-foreground">開催期間</dt>
          <dd className="text-body-sm text-foreground">
            {formatTokyoCalendarDateRangeWithYearJa(
              eventDetail.event.startsOn,
              eventDetail.event.endsOn,
            )}
          </dd>
        </div>
        {eventDetail.event.venue !== null ? (
          <div className="flex flex-col gap-2xs">
            <dt className="text-caption text-muted-foreground">会場</dt>
            <dd className="text-body-sm text-foreground">
              {eventDetail.event.venue}
            </dd>
          </div>
        ) : null}
        {eventDetail.event.sourceUrl !== null ? (
          <div className="flex flex-col gap-2xs">
            <dt className="text-caption text-muted-foreground">参照URL</dt>
            <dd className="min-w-0 text-body-sm [overflow-wrap:anywhere]">
              {isRenderableHttpUrl(eventDetail.event.sourceUrl) ? (
                <AnchorButton
                  href={eventDetail.event.sourceUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  variant="link"
                  size="sm"
                  className="h-auto max-w-full justify-start px-0 whitespace-normal break-all"
                >
                  {eventDetail.event.sourceUrl}
                </AnchorButton>
              ) : (
                eventDetail.event.sourceUrl
              )}
            </dd>
          </div>
        ) : null}
        {eventDetail.event.memo !== null &&
        eventDetail.event.memo.length > 0 ? (
          <div className="flex flex-col gap-2xs">
            <dt className="text-caption text-muted-foreground">メモ</dt>
            <dd className="whitespace-pre-wrap text-body-sm text-foreground">
              {eventDetail.event.memo}
            </dd>
          </div>
        ) : null}
        <CatalogSourceCheckDetails sourceCheck={freshness.sourceCheck} />
      </dl>

      <section
        aria-labelledby="event-tickets-heading"
        className="flex flex-col gap-sm"
      >
        <SectionHeading
          id="event-tickets-heading"
          className="flex items-baseline justify-between border-b-2 border-foreground pb-card-block"
        >
          チケット販売情報{" "}
          {ticketsState.variant === "populated" ? (
            <span className="font-normal text-muted-foreground">
              {ticketsState.data.length}件
            </span>
          ) : ticketsState.variant === "empty" ? (
            <span className="font-normal text-muted-foreground">0件</span>
          ) : null}
        </SectionHeading>
        {ticketsState.variant === "populated" ? (
          <CompactList>
            {ticketsState.data.map((item) => (
              <li key={item.id}>
                <ListRow className="items-start justify-between hover:bg-muted">
                  <ListRowOverlayLink
                    href={item.href}
                    aria-label={`${item.displayName}のチケット受付詳細`}
                  />
                  <div className="flex min-w-0 flex-1 flex-col gap-xs">
                    <div className="flex flex-wrap items-center gap-xs">
                      <p
                        className={
                          item.isEffectivelyCanceled
                            ? "text-title font-medium leading-title text-muted-foreground line-through break-words"
                            : "text-title font-medium leading-title text-foreground break-words"
                        }
                      >
                        {item.displayName}
                      </p>
                      {item.statusBadge !== null ? (
                        <Badge variant={item.statusBadge.variant}>
                          {item.statusBadge.label}
                        </Badge>
                      ) : null}
                      <CatalogFreshnessBadge mark={item.freshness.mark} />
                    </div>
                    {item.keyMilestones.length > 0 ? (
                      <ul className="flex flex-col gap-2xs">
                        {item.keyMilestones.map((milestone) => (
                          <li
                            key={milestone.id}
                            className="text-body-sm text-muted-foreground"
                          >
                            {formatMilestoneTypeJa(milestone.milestoneType)}{" "}
                            {formatMilestoneWhenJa(milestone)}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-body-sm text-muted-foreground">
                        受付の日程情報はありません
                      </p>
                    )}
                    {item.targetScopeLabel !== null ? (
                      <p className="text-caption text-muted-foreground">
                        {item.targetScopeLabel}
                      </p>
                    ) : null}
                    {item.officialHost !== null ? (
                      <p className="text-caption text-muted-foreground break-words">
                        公式サイト：{item.officialHost}
                      </p>
                    ) : null}
                    {item.officialUrl !== null ? (
                      <ListRowActions>
                        <AnchorButton
                          href={item.officialUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                          variant="link"
                          size="xs"
                        >
                          公式情報
                        </AnchorButton>
                      </ListRowActions>
                    ) : null}
                  </div>
                  <ListRowChevron />
                </ListRow>
              </li>
            ))}
          </CompactList>
        ) : (
          <StatePanel
            variant={ticketsState.variant}
            title={
              ticketsState.variant === "empty"
                ? "チケット販売情報はまだ登録されていません"
                : ticketsState.variant === "unavailable"
                  ? "チケット販売情報を確認できません"
                  : "チケット販売情報を読み込めませんでした"
            }
            {...(ticketsState.variant === "error"
              ? { description: READ_FAILURE_RETRY_HINT_JA }
              : {})}
          />
        )}
      </section>

      <section
        aria-labelledby="event-occurrences-heading"
        className="flex flex-col gap-sm"
      >
        <SectionHeading
          id="event-occurrences-heading"
          className="flex items-baseline justify-between border-b-2 border-foreground pb-card-block"
        >
          公演回{" "}
          <span className="font-normal text-muted-foreground">
            {occurrences.length}件
          </span>
        </SectionHeading>
        {occurrences.length === 0 ? (
          <StatePanel
            variant="empty"
            title="公演回はまだ登録されていません"
            description="開催期間は決まっていますが、具体的な公演回はまだ発表されていません。"
          />
        ) : (
          <CompactList>
            {occurrences.map((occurrence) => {
              const occurrenceCanceled = isEffectivelyCanceled(
                eventDetail.event,
                occurrence,
              );
              const doors = formatOccurrenceDoors(occurrence);
              const ends = formatOccurrenceEnds(occurrence);

              return (
                <li key={occurrence.id} id={`occurrence-${occurrence.id}`}>
                  <ListRow
                    className={
                      focusOccurrenceId === occurrence.id
                        ? "flex-col gap-xs rounded-control-sm px-sm ring-1 ring-inset ring-primary"
                        : "flex-col gap-xs"
                    }
                  >
                    <div className="flex flex-wrap items-center gap-sm">
                      <p className="text-title font-medium leading-title text-foreground">
                        {formatOccurrenceDateTime(occurrence)}
                      </p>
                      {occurrenceCanceled ? (
                        <Badge variant="terminal">中止</Badge>
                      ) : null}
                      {focusOccurrenceId === occurrence.id ? (
                        <OccurrenceFocusCue />
                      ) : null}
                    </div>
                    {doors !== null || ends !== null ? (
                      <p className="text-body-sm text-muted-foreground">
                        {[doors, ends]
                          .filter((value) => value !== null)
                          .join(" / ")}
                      </p>
                    ) : null}
                    <RegisterCalendarButton occurrenceId={occurrence.id} />
                  </ListRow>
                </li>
              );
            })}
          </CompactList>
        )}
      </section>
    </div>
  );
}
