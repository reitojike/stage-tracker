// @vitest-environment node
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { expect, it, vi } from "vitest";
import nextConfig from "../../../../next.config";

vi.mock("workflow/next", () => ({
  withWorkflow: (config: unknown) => async () => config,
}));

it("ships the fake worker beside the external PDF.js module for Workflow steps", async () => {
  const pdf = createRequire(import.meta.url).resolve(
    "pdfjs-dist/legacy/build/pdf.mjs",
  );
  const config = await nextConfig("phase-production-build", {
    defaultConfig: {},
  });
  const files =
    config.outputFileTracingIncludes?.["/.well-known/workflow/v1/flow"];
  expect(files?.map((file) => resolve(file))).toContain(
    join(dirname(pdf), "pdf.worker.mjs"),
  );
});
