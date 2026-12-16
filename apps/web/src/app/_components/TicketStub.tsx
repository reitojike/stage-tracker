import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import type { TokyoCalendarDate } from "@stage-tracker/domain";
import { cn } from "cn";
import type { TicketStubDisplay } from "@/app/_lib/ticket-display";
import { weekdayLabelJa } from "@/lib/tokyo-format";

/**
 * Size presets transcribed from the design mock
 * (`01-home.html` = `home`, `04-tickets.html` = `list`). Only values that
 * differ between the two mocks live here; the shared values are inline below.
 */
const SIZE = {
  home: {
    card: "min-h-[92px]",
    body: "py-[10px]",
    title: "text-[17px] leading-title",
    todayLabel: "text-[22px]/[1.1]",
    todayTime: "mt-[4px]",
    number: "text-[30px]/none",
    date: "mt-[3px]",
  },
  list: {
    card: "min-h-[84px]",
    body: "py-[9px]",
    title: "text-[16px]",
    todayLabel: "text-[20px]/[1.1]",
    todayTime: "mt-[3px]",
    number: "text-[28px]/none",
    date: "mt-[2px]",
  },
} as const;

export type TicketStubSize = keyof typeof SIZE;

export interface TicketStubProps {
  /** Unique per row; used to tie the stub's status text to the row link. */
  readonly id: string;
  readonly href: ComponentProps<typeof Link>["href"];
  readonly stub: TicketStubDisplay;
  readonly size: TicketStubSize;
  /** 受付の種類の行（例: 「受付締切・友の会 2次抽選」）。 */
  readonly kind: ReactNode;
  /** 公演名。明朝で組む。 */
  readonly title: string;
  /** 会場の行。 */
  readonly meta?: ReactNode;
  /** Non-interactive extras such as the personal planning-state badge. */
  readonly badges?: ReactNode;
  /** Non-interactive caption lines below the venue line. */
  readonly details?: ReactNode;
  /** Interactive siblings of the row link (rendered above its hit area). */
  readonly actions?: ReactNode;
}

function monthDaySlash(date: TokyoCalendarDate): string {
  const [, month, day] = date.split("-");
  return `${String(Number(month))}/${String(Number(day))}`;
}

function StubFace({
  stub,
  size,
}: {
  readonly stub: TicketStubDisplay;
  readonly size: TicketStubSize;
}) {
  const s = SIZE[size];
  switch (stub.state) {
    case "today":
      return (
        <>
          <span className={cn(s.todayLabel, "font-bold")}>今日</span>
          {stub.deadlineTime !== null ? (
            <span className={cn("text-label", s.todayTime)}>
              {stub.deadlineTime}
            </span>
          ) : null}
        </>
      );
    case "soon":
    case "later":
      return (
        <>
          <span className="text-caption">あと</span>
          <span className={cn(s.number, "font-bold")}>
            {stub.days}
            <span className="text-[13px]">日</span>
          </span>
          <span className={`text-caption text-muted-foreground ${s.date}`}>
            {monthDaySlash(stub.date)}
          </span>
        </>
      );
    case "date": {
      const [, month, day] = stub.date.split("-");
      return (
        <>
          <span className="text-caption">{Number(month)}月</span>
          <span className={cn(s.number, "font-bold")}>
            {Number(day)}
            <span className="text-[13px]">日</span>
          </span>
          <span className={`text-caption text-muted-foreground ${s.date}`}>
            ({weekdayLabelJa(stub.date)})
          </span>
        </>
      );
    }
    case "terminal":
      return (
        <>
          <span className="text-[15px] font-bold">{stub.label}</span>
          <span className="mt-[3px] text-caption">
            {monthDaySlash(stub.date)}
          </span>
        </>
      );
  }
}

const STUB_TONE: Record<TicketStubDisplay["state"], string> = {
  // 紅の塗り。ミシン目は地の色。
  today: "bg-destructive text-danger-on border-background",
  // 紅の数字。
  soon: "text-destructive border-border",
  // 墨の数字。
  later: "text-foreground border-border",
  date: "text-foreground border-border",
  // 鼠の塗り。ミシン目は地の色。
  terminal: "bg-terminal text-terminal-on border-background",
};

/**
 * 申し込み期限の半券（`docs/ux-ui.md`「半券」）。左の半券部分（幅 68px）に
 * 残り日数などの状態を、2px 破線のミシン目と上下の半円の切り欠きを挟んで、
 * 右に受付の種類・公演名・会場を置く。
 *
 * The whole card is one link: the link's own box holds the kind/title/venue
 * text, and a stretched `::after` covers the card, so the stub face and the
 * non-interactive extras navigate too. `actions` stay above that hit area.
 * The stub face is outside the link's text, so it is tied to the link with
 * `aria-describedby` to keep the state available to assistive technology.
 * Ticket-domain meaning keeps this component in `apps/web`, not `packages/ui`.
 */
export function TicketStub({
  id,
  href,
  stub,
  size,
  kind,
  title,
  meta,
  badges,
  details,
  actions,
}: TicketStubProps) {
  const s = SIZE[size];
  const terminal = stub.state === "terminal";
  const stubFaceId = `${id}-stub`;
  return (
    <div
      data-slot="ticket-stub"
      data-state={stub.state}
      className={cn(
        // モックは line-height を指定しない行（normal を継承）と明示値の行がある。
        // 継承値をモックと同じ normal にそろえる。
        "relative flex overflow-hidden rounded-md border border-border bg-card leading-[normal]",
        "has-[[data-slot=ticket-stub-link]:focus-visible]:outline-2 has-[[data-slot=ticket-stub-link]:focus-visible]:outline-offset-2 has-[[data-slot=ticket-stub-link]:focus-visible]:outline-ring",
        terminal ? "text-muted-foreground" : "text-foreground",
        s.card,
      )}
    >
      <div
        id={stubFaceId}
        data-slot="ticket-stub-face"
        className={cn(
          "flex w-[68px] flex-none flex-col items-center justify-center border-r-2 border-dashed",
          STUB_TONE[stub.state],
        )}
      >
        <StubFace stub={stub} size={size} />
      </div>
      <span
        aria-hidden
        data-slot="ticket-stub-notch"
        className="absolute -top-[8px] left-[61px] size-[14px] rounded-full border border-border bg-background"
      />
      <span
        aria-hidden
        data-slot="ticket-stub-notch"
        className="absolute -bottom-[8px] left-[61px] size-[14px] rounded-full border border-border bg-background"
      />
      <div
        className={cn(
          "flex min-w-0 flex-1 flex-col gap-[3px] px-compact",
          s.body,
        )}
      >
        <Link
          href={href}
          data-slot="ticket-stub-link"
          aria-describedby={stubFaceId}
          className="flex min-w-0 touch-manipulation flex-col gap-[3px] text-inherit after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
        >
          <span className="text-label text-muted-foreground break-words">
            {kind}
          </span>
          <span
            className={cn(
              "font-performance font-bold break-words",
              s.title,
              terminal ? "line-through" : undefined,
            )}
          >
            {title}
          </span>
          {meta !== undefined && meta !== null ? (
            <span className="text-label text-muted-foreground break-words">
              {meta}
            </span>
          ) : null}
        </Link>
        {badges !== undefined && badges !== null ? (
          <span className="flex flex-wrap items-center gap-2xs">{badges}</span>
        ) : null}
        {details}
        {actions !== undefined && actions !== null ? (
          <div className="relative z-10 mt-xs flex flex-wrap items-center gap-xs">
            {actions}
          </div>
        ) : null}
      </div>
    </div>
  );
}
