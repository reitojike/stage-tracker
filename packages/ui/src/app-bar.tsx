import Link from 'next/link';
import { cn } from './lib/utils';

export type AppBarProps = {
  /**
   * Hides the My Page avatar on
   * unauthenticated surfaces. Default `true`.
   */
  showActions?: boolean;
  /** Href for the My Page avatar affordance (top-right). */
  myPageHref: string;
  /** Single-character (or short) initial shown inside the avatar chip. */
  myPageInitial: string;
  className?: string;
};

/**
 * 48px fixed header: logotype (center) / My Page
 * avatar (right). Exact header sizing and presentation are owned by this
 * runtime component. It is purely presentational - no Supabase/data dependency.
 */
export function AppBar({ showActions = true, myPageHref, myPageInitial, className }: AppBarProps) {
  return (
    <header
      data-slot="app-bar"
      className={cn(
        'flex h-12 shrink-0 items-center justify-between border-b border-border bg-background px-md',
        className,
      )}
    >
      <span aria-hidden className="size-11" />

      <span className="text-label font-semibold tracking-widest text-foreground">
        STAGE TRACKER
      </span>

      {showActions ? (
        <Link
          href={myPageHref}
          aria-label="マイページ"
          className="inline-flex size-11 touch-manipulation items-center justify-center rounded-pill border border-border bg-background text-label font-semibold text-foreground hover:bg-muted"
        >
          {myPageInitial}
        </Link>
      ) : (
        <span aria-hidden className="size-11" />
      )}
    </header>
  );
}
