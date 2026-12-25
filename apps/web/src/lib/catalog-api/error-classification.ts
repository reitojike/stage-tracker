import "server-only";
import { z } from "zod";

export type CatalogApiErrorKind =
  "timeout" | "connection" | "row_parse" | "database" | "unknown";

export interface CatalogApiErrorClassification {
  readonly errorKind: CatalogApiErrorKind;
  readonly errorName: string;
  readonly code: string | null;
}

const SAFE_ERROR_CODE_PATTERN = /^[A-Za-z0-9_]{1,40}$/;
const SAFE_ERROR_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const PG_SQLSTATE_PATTERN = /^[0-9A-Z]{5}$/;

const TIMEOUT_ERROR_CODES = new Set(["57014", "55P03", "ETIMEDOUT"]);
const CONNECTION_ERROR_CODES = new Set([
  "57P01",
  "57P02",
  "57P03",
  "ECONNREFUSED",
  "ECONNRESET",
  "ECONNABORTED",
  "EPIPE",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ERR_SOCKET_CLOSED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "CERT_HAS_EXPIRED",
]);
const TLS_ERROR_CODE_PREFIXES = [
  "ERR_TLS_",
  "ERR_SSL_",
  "UNABLE_TO_VERIFY_",
] as const;

const PG_TIMEOUT_MESSAGE_PATTERN =
  /^(?:Query read timeout|timeout expired|timeout exceeded when trying to connect|Connection terminated due to connection timeout)$/i;
const PG_CONNECTION_MESSAGE_PATTERN =
  /^(?:Connection terminated(?: unexpectedly)?|Client has encountered a connection error and is not queryable|Client was closed and is not queryable|Cannot use a pool after calling end on the pool)$/i;
const ROW_PARSE_MESSAGE_PATTERN = /^Invalid [\w.]+ row\b/;

function readOwnSafeErrorCode(value: unknown): string | null {
  if (typeof value !== "object" || value === null || !("code" in value)) {
    return null;
  }
  const raw: unknown = value.code;
  if (typeof raw !== "string") {
    return null;
  }
  return SAFE_ERROR_CODE_PATTERN.test(raw) ? raw : null;
}

function readSafeErrorCode(error: unknown): string | null {
  const direct = readOwnSafeErrorCode(error);
  if (direct !== null) {
    return direct;
  }
  if (error instanceof Error && "cause" in error) {
    return readOwnSafeErrorCode(error.cause);
  }
  return null;
}

function readSafeErrorName(error: unknown): string {
  if (error instanceof z.ZodError) {
    return "ZodError";
  }
  if (error instanceof Error) {
    const ctor: unknown = error.constructor;
    if (typeof ctor === "function" && ctor.name === "DatabaseError") {
      return "DatabaseError";
    }
    return SAFE_ERROR_NAME_PATTERN.test(error.name) ? error.name : "Error";
  }
  return "NonError";
}

function matchesMessageOrCause(error: unknown, pattern: RegExp): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  if (pattern.test(error.message)) {
    return true;
  }
  if ("cause" in error && error.cause instanceof Error) {
    return pattern.test(error.cause.message);
  }
  return false;
}

function resolveErrorKind(
  error: unknown,
  errorName: string,
  code: string | null,
): CatalogApiErrorKind {
  if (
    (code !== null && TIMEOUT_ERROR_CODES.has(code)) ||
    matchesMessageOrCause(error, PG_TIMEOUT_MESSAGE_PATTERN)
  ) {
    return "timeout";
  }
  if (
    (code !== null &&
      (code.startsWith("08") ||
        CONNECTION_ERROR_CODES.has(code) ||
        TLS_ERROR_CODE_PREFIXES.some((prefix) => code.startsWith(prefix)))) ||
    matchesMessageOrCause(error, PG_CONNECTION_MESSAGE_PATTERN)
  ) {
    return "connection";
  }
  if (
    errorName === "ZodError" ||
    (error instanceof Error && ROW_PARSE_MESSAGE_PATTERN.test(error.message))
  ) {
    return "row_parse";
  }
  if (
    errorName === "DatabaseError" ||
    (code !== null && PG_SQLSTATE_PATTERN.test(code))
  ) {
    return "database";
  }
  return "unknown";
}

/**
 * Extracts a strict allowlist of safe diagnostic fields from an unknown error.
 * Never returns raw error messages, stack traces, SQL details, row values,
 * client objects, or connection strings.
 */
export function classifyCatalogApiError(
  error: unknown,
): CatalogApiErrorClassification {
  const code = readSafeErrorCode(error);
  const errorName = readSafeErrorName(error);
  const errorKind = resolveErrorKind(error, errorName, code);
  return { errorKind, errorName, code };
}
