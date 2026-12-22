export type CatalogSearchParams = Record<string, string | string[] | undefined>;

function buildCatalogContextQuery(searchParams: CatalogSearchParams): string {
  const params = new URLSearchParams();
  const mode = searchParams.mode;
  const q = searchParams.q;
  const month = searchParams.month;
  const date = searchParams.date;
  if (mode === "list" || mode === "calendar") {
    params.set("mode", mode);
  }
  if (typeof q === "string" && q.trim().length > 0) {
    params.set("q", q.trim());
  }
  if (typeof month === "string" && month.length > 0) {
    params.set("month", month);
  }
  if (typeof date === "string" && date.length > 0) {
    params.set("date", date);
  }
  return params.toString();
}

/**
 * `/catalog` へ戻るリンクの構築。event 詳細への遷移元
 * (the runtime's `searchParams: month, date` contract) が
 * どの月/日を見ていたかを保つ。値が無い、または配列（多重指定）の場合は
 * 単に付けない（`/catalog` の既定表示にフォールバック）。
 */
export function buildCatalogBackHref(
  searchParams: CatalogSearchParams,
): string {
  const query = buildCatalogContextQuery(searchParams);
  return query.length > 0 ? `/catalog?${query}` : "/catalog";
}

export function buildCatalogEditHref(
  eventId: string,
  searchParams: CatalogSearchParams,
): string {
  const query = buildCatalogContextQuery(searchParams);
  return query.length > 0
    ? `/catalog/events/${eventId}/edit?${query}`
    : `/catalog/events/${eventId}/edit`;
}
