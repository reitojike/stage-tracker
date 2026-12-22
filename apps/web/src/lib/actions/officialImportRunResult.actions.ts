"use server";

import { z } from "zod";
import { ActionError } from "@/lib/action-error";
import { isDesignatedCatalogCreator } from "@/lib/data/creator-capability";
import { authActionClient } from "@/lib/safe-action";
import { loadLatestOfficialImportRunResult } from "@/lib/data/reads/official-import-run-result";
import {
  MANUAL_IMPORT_SOURCE_IDS,
  type OfficialImportRunResult,
  type ResultSourceId,
} from "@/lib/data/reads/official-import-run-result-types";

const runResultInputSchema = z
  .object({ sourceId: z.enum(MANUAL_IMPORT_SOURCE_IDS) })
  .strict();

const trialInputSchema = z
  .object({
    sourceId: z.enum([
      "ticket.vpass.takarazuka-east",
      "ticket.vpass.takarazuka-west",
    ]),
  })
  .strict();

async function readResult({
  parsedInput,
  ctx,
}: {
  parsedInput: { sourceId: ResultSourceId };
  ctx: {
    supabase: Parameters<typeof isDesignatedCatalogCreator>[0];
    userId: Parameters<typeof isDesignatedCatalogCreator>[1];
  };
}): Promise<{ run: OfficialImportRunResult | null }> {
  if (!(await isDesignatedCatalogCreator(ctx.supabase, ctx.userId))) {
    throw new ActionError(
      "permission-denied",
      "公式情報を確認する権限がありません。",
    );
  }
  const result = await loadLatestOfficialImportRunResult(
    ctx.supabase,
    parsedInput.sourceId,
  );
  if (!result.ok) {
    throw new ActionError("failure", "実行結果を読み込めませんでした。");
  }
  return { run: result.value };
}

export const checkOfficialImportRunResultAction = authActionClient
  .inputSchema(runResultInputSchema)
  .action(readResult);
export const checkTrialRunResultAction = authActionClient
  .inputSchema(trialInputSchema)
  .action(readResult);
