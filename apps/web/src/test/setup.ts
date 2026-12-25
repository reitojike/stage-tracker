import * as matchers from "@testing-library/jest-dom/matchers";
import type {} from "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, expect } from "vitest";
import "./setup.node";

expect.extend(matchers);

// テスト間で jsdom へ残った DOM をクリーンにする（React Testing Library）。
afterEach(() => {
  cleanup();
});
