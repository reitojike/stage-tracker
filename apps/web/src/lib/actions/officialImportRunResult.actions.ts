"use server";

import { z } from "zod";
import { ActionError } from "@/lib/action-error";
import { isDesignatedCatalogCreator } from "@/lib/data/creator-capability";
import { authActionClient } from "@/lib/safe-action";
import { loadLatestOfficialImportRunResult } from "@/lib/data/reads/official-import-run-result";
import {
  MANUAL_IMPORT_SOURCE_IDS,
  type OfficialImportRunResult,
} from "@/lib/data/reads/official-import-run-result-types";

const runResultInputSchema = z
  .object({ sourceId: z.enum(MANUAL_IMPORT_SOURCE_IDS) })
  .strict();

export const checkOfficialImportRunResultAction = authActionClient
  .inputSchema(runResultInputSchema)
  .action(
    async ({
      parsedInput,
      ctx,
    }): Promise<{ run: OfficialImportRunResult | null }> => {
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
    },
  );
