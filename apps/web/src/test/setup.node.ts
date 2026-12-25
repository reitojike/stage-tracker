import { afterAll, afterEach, beforeAll } from "vitest";
import { server } from "./msw/server";

// MSW server のライフサイクル。listen は最初に一度、resetHandlers は各テスト後、
// close は全テスト終了後。`onUnhandledFrame: "error"` により、意図せず
// mock されていないネットワークリクエストが飛んだ場合にテストを失敗させる。
beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});

afterEach(() => {
  server.resetHandlers();
});

afterAll(() => {
  server.close();
});
