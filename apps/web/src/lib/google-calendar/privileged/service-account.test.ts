import { generateKeyPairSync } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const envState: {
    STAGE_TRACKER_GOOGLE_CALENDAR_SERVICE_ACCOUNT_KEY: string | undefined;
  } = { STAGE_TRACKER_GOOGLE_CALENDAR_SERVICE_ACCOUNT_KEY: undefined };
  return { envState };
});

vi.mock("server-only", () => ({}));
vi.mock("@/env", () => ({ env: mocks.envState }));

const {
  GoogleCalendarCredentialError,
  getGoogleCalendarServiceAccountCredentials,
  parseGoogleCalendarServiceAccountKey,
} = await import("./service-account");

const CLIENT_EMAIL =
  "stage-tracker-calendar@example-project.iam.gserviceaccount.com";
const PRIVATE_KEY = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
}).privateKey;

function serviceAccountJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: "service_account",
    project_id: "example-project",
    private_key_id: "0123456789abcdef",
    private_key: PRIVATE_KEY,
    client_email: CLIENT_EMAIL,
    client_id: "000000000000000000000",
    token_uri: "https://oauth2.googleapis.com/token",
    ...overrides,
  });
}

function expectRejected(raw: string): void {
  let caught: unknown;
  try {
    parseGoogleCalendarServiceAccountKey(raw);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(GoogleCalendarCredentialError);
  const message = caught instanceof Error ? caught.message : "";
  expect(message).toBe("Google Calendar service account credential is invalid");
  // 例外メッセージに鍵の中身を載せない。
  expect(message).not.toContain("PRIVATE KEY");
  expect(message).not.toContain(CLIENT_EMAIL);
}

describe("parseGoogleCalendarServiceAccountKey", () => {
  it("returns only the client email and private key of a service account key", () => {
    const credentials =
      parseGoogleCalendarServiceAccountKey(serviceAccountJson());
    expect(credentials).toEqual({
      clientEmail: CLIENT_EMAIL,
      privateKey: PRIVATE_KEY,
    });
    expect(Object.isFrozen(credentials)).toBe(true);
  });

  it("rejects values that are not JSON", () => {
    expectRejected("not-json");
    expectRejected(PRIVATE_KEY);
  });

  it("rejects keys that are not service account keys", () => {
    expectRejected(serviceAccountJson({ type: "authorized_user" }));
    expectRejected(JSON.stringify([serviceAccountJson()]));
  });

  it("rejects client emails that are not service account addresses", () => {
    expectRejected(serviceAccountJson({ client_email: "someone@gmail.com" }));
    expectRejected(serviceAccountJson({ client_email: undefined }));
  });

  it("rejects private keys that cannot be loaded as a PEM private key", () => {
    expectRejected(serviceAccountJson({ private_key: "" }));
    expectRejected(
      serviceAccountJson({
        private_key:
          "-----BEGIN PRIVATE KEY-----\nnot-a-key\n-----END PRIVATE KEY-----\n",
      }),
    );
    // 改行が失われた PEM（環境変数への貼り付け事故）も受け付けない。
    expectRejected(
      serviceAccountJson({ private_key: PRIVATE_KEY.replaceAll("\n", "") }),
    );
  });
});

describe("getGoogleCalendarServiceAccountCredentials", () => {
  beforeEach(() => {
    mocks.envState.STAGE_TRACKER_GOOGLE_CALENDAR_SERVICE_ACCOUNT_KEY =
      undefined;
  });

  it("fails closed when the credential is not configured", () => {
    expect(() => getGoogleCalendarServiceAccountCredentials()).toThrow(
      new GoogleCalendarCredentialError(
        "Google Calendar service account credential is not configured",
      ),
    );
  });

  it("fails closed when the configured credential is invalid", () => {
    mocks.envState.STAGE_TRACKER_GOOGLE_CALENDAR_SERVICE_ACCOUNT_KEY = "{}";
    expect(() => getGoogleCalendarServiceAccountCredentials()).toThrow(
      GoogleCalendarCredentialError,
    );
  });

  it("returns the parsed credential when configured", () => {
    mocks.envState.STAGE_TRACKER_GOOGLE_CALENDAR_SERVICE_ACCOUNT_KEY =
      serviceAccountJson();
    expect(getGoogleCalendarServiceAccountCredentials()).toEqual({
      clientEmail: CLIENT_EMAIL,
      privateKey: PRIVATE_KEY,
    });
  });
});
