import { createRequire } from "node:module";
import { relative } from "node:path";
import type { NextConfig } from "next";
import { withWorkflow } from "workflow/next";

const nextConfig: NextConfig = {
  // Spec Kit owns the repository's agent surface under .agents/ and .claude/.
  // Next.js 16.3+ otherwise creates a second root guidance surface during
  // `next dev` when it detects an AI coding agent. Keep the standard option
  // disabled so the selected Spec Kit surface remains the only project guidance
  // materialized by the active development harness.
  agentRules: false,
  serverExternalPackages: ["pdfjs-dist"],
  // Workflow serves both manual and scheduled steps from the combined flow route.
  // PDF.js loads its Node fake worker dynamically relative to pdf.mjs.
  outputFileTracingIncludes: {
    "/.well-known/workflow/v1/flow": [
      relative(
        import.meta.dirname,
        createRequire(import.meta.url).resolve(
          "pdfjs-dist/legacy/build/pdf.worker.mjs",
        ),
      ),
    ],
  },
};

export default withWorkflow(nextConfig);
