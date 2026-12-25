import { setupServer } from "msw/node";
import { handlers } from "./handlers";

/**
 * Node（Vitest）環境用の MSW server。起動・停止は
 * `src/test/setup.node.ts`（jsdom 環境では `src/test/setup.ts` 経由）の
 * Vitest setup file から行う。
 */
export const server = setupServer(...handlers);
