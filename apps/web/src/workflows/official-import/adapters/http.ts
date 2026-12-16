import { createHash } from "node:crypto";
import { SourceFetchFailure } from "../acquisition";
import {
  assertAllowedSourceUrl,
  type OfficialSourceDefinition,
} from "../source-registry";

const MAX_TEXT_BYTES = 2_000_000;
const FETCH_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 5;

export interface OfficialHtmlDocument {
  readonly url: string;
  readonly body: string;
  readonly observedAt: string;
  readonly contentHash: string;
  readonly etag: string | null;
  readonly lastModified: string | null;
}

export type OfficialHtmlFetcher = (
  source: OfficialSourceDefinition,
  url: string,
) => Promise<OfficialHtmlDocument>;

export type OfficialJsonFetcher = OfficialHtmlFetcher;

async function fetchOfficialText(
  source: OfficialSourceDefinition,
  candidateUrl: string,
  accept: string,
  expectedContentType: string,
  transport: typeof fetch,
  singleRequest?: { authorization?: string },
): Promise<OfficialHtmlDocument> {
  let url = assertAllowedSourceUrl(source, candidateUrl);
  let response: Response | null = null;
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    try {
      response = await transport(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: {
          Accept: accept,
          ...(singleRequest?.authorization === undefined
            ? {}
            : { Authorization: singleRequest.authorization }),
        },
        ...(singleRequest === undefined
          ? {}
          : { credentials: "omit", cache: "no-store" }),
      });
    } catch {
      throw new SourceFetchFailure();
    }
    if (response.status < 300 || response.status >= 400) break;
    if (singleRequest !== undefined || redirects === MAX_REDIRECTS)
      throw new SourceFetchFailure();
    const location = response.headers.get("location");
    if (location === null) throw new SourceFetchFailure();
    url = assertAllowedSourceUrl(source, new URL(location, url).toString());
  }
  if (response === null) throw new SourceFetchFailure();
  if (singleRequest === undefined ? !response.ok : response.status !== 200)
    throw new SourceFetchFailure();
  const contentType = response.headers.get("content-type") ?? "";
  const mediaType = contentType.split(";")[0]?.trim().toLowerCase();
  if (
    singleRequest !== undefined
      ? mediaType !== expectedContentType
      : !contentType.toLowerCase().includes(expectedContentType)
  ) {
    throw new SourceFetchFailure();
  }
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_TEXT_BYTES) {
    throw new SourceFetchFailure();
  }
  let body: string;
  try {
    body = await response.text();
  } catch {
    throw new SourceFetchFailure();
  }
  if (new TextEncoder().encode(body).byteLength > MAX_TEXT_BYTES) {
    throw new SourceFetchFailure();
  }
  return {
    url,
    body,
    observedAt: new Date().toISOString(),
    contentHash: createHash("sha256").update(body).digest("hex"),
    etag: response.headers.get("etag"),
    lastModified: response.headers.get("last-modified"),
  };
}

export async function fetchOfficialHtml(
  source: OfficialSourceDefinition,
  candidateUrl: string,
  transport: typeof fetch = fetch,
): Promise<OfficialHtmlDocument> {
  return fetchOfficialText(
    source,
    candidateUrl,
    "text/html,application/xhtml+xml",
    "text/html",
    transport,
  );
}

export async function fetchOfficialJson(
  source: OfficialSourceDefinition,
  candidateUrl: string,
  transport: typeof fetch = fetch,
): Promise<OfficialHtmlDocument> {
  return fetchOfficialText(
    source,
    candidateUrl,
    "application/json",
    "application/json",
    transport,
  );
}

export function fetchOfficialHtmlOnce(
  source: OfficialSourceDefinition,
  url: string,
  transport: typeof fetch = fetch,
): Promise<OfficialHtmlDocument> {
  return fetchOfficialText(
    source,
    url,
    "text/html,application/xhtml+xml",
    "text/html",
    transport,
    {},
  );
}

/**
 * One exact iCalendar request: no redirect, exact `text/calendar` media type,
 * and the shared size cap. The feed has no validators, so no conditional GET.
 */
export function fetchOfficialCalendarOnce(
  source: OfficialSourceDefinition,
  url: string,
  transport: typeof fetch = fetch,
): Promise<OfficialHtmlDocument> {
  return fetchOfficialText(
    source,
    url,
    "text/calendar",
    "text/calendar",
    transport,
    {},
  );
}

export function fetchOfficialAuthorizedJson(
  source: OfficialSourceDefinition,
  url: string,
  authorization: string,
  transport: typeof fetch = fetch,
): Promise<OfficialHtmlDocument> {
  return fetchOfficialText(
    source,
    url,
    "application/json",
    "application/json",
    transport,
    { authorization },
  );
}

export function hashOfficialDocuments(
  documents: readonly OfficialHtmlDocument[],
): string {
  const hash = createHash("sha256");
  for (const document of documents) hash.update(document.contentHash);
  return hash.digest("hex");
}
