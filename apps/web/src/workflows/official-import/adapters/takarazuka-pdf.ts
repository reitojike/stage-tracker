import { SourceParseFailure } from "../acquisition";
import {
  parseTakarazukaSchedulePageTexts,
  type TakarazukaFriendsExtraction,
} from "./takarazuka-text-parse";

export interface StructuredPdfProvider {
  extractTakarazukaFriends(
    pdf: Uint8Array,
  ): Promise<TakarazukaFriendsExtraction>;
}

interface Fragment {
  x: number;
  y: number;
  width: number;
  str: string;
}

// A4 schedule coordinates in points. Keep small kerning gaps within a word,
// but align separate cells to a common grid so both panels can be sliced.
function renderRow(row: Fragment[]): string {
  let line = "";
  let end = 0;
  for (const { x, width, str } of row.sort((a, b) => a.x - b.x)) {
    const gap = x - end;
    if (!line || gap > 4) {
      line = line.padEnd(
        Math.max(line.length + (line ? 1 : 0), Math.round((x - 43) / 3)),
      );
    } else if (gap > 1.5) {
      line += " ";
    }
    line += str;
    end = x + width;
  }
  return line.replace(/一\s*般\s*前\s*売/gu, "一般前売");
}

function layout(fragments: Fragment[]): string {
  fragments.sort((a, b) => b.y - a.y);
  const lines: string[] = [];
  let row: Fragment[] = [];
  let hasTitle = false;
  for (const fragment of fragments) {
    const first = row[0];
    // A vertically centered troupe label can sit below the first work
    // in a multi-line summary cell. Keep it on that opening row.
    const tolerance = hasTitle ? 5.5 : 3.4;
    if (first && first.y - fragment.y > tolerance) {
      lines.push(renderRow(row));
      row = [];
      hasTitle = false;
    }
    row.push(fragment);
    hasTitle ||= fragment.str.startsWith("『");
  }
  return [...lines, renderRow(row)].join("\n");
}

export const takarazukaPdfProvider: StructuredPdfProvider = {
  async extractTakarazukaFriends(pdf) {
    try {
      const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const task = getDocument({
        data: new Uint8Array(pdf),
        stopAtErrors: true,
      });
      try {
        const document = await task.promise;
        if (document.numPages > 50) throw new SourceParseFailure();
        const pages: string[] = [];
        for (let n = 1; n <= document.numPages; n++) {
          const page = await document.getPage(n);
          const { items } = await page.getTextContent();
          const fragments: Fragment[] = [];
          for (const item of items) {
            if (!("str" in item) || !item.str.trim()) continue;
            const x = Number(item.transform[4]);
            const y = Number(item.transform[5]);
            if (
              !Number.isFinite(x) ||
              !Number.isFinite(y) ||
              // Bound padding even if the PDF supplies extreme coordinates.
              Math.abs(x) > 4096
            )
              throw new SourceParseFailure();
            fragments.push({ x, y, width: item.width, str: item.str });
          }
          pages.push(layout(fragments));
          page.cleanup();
        }
        return parseTakarazukaSchedulePageTexts(pages);
      } finally {
        await task.destroy();
      }
    } catch (error) {
      console.error(
        "Official Takarazuka Friends PDF extraction failed",
        describePdfError(error),
      );
      throw new SourceParseFailure();
    }
  },
};

function describePdfError(error: unknown) {
  try {
    const details = error !== null && typeof error === "object" ? error : {};
    return {
      name:
        "name" in details && typeof details.name === "string"
          ? details.name
          : typeof error,
      message:
        "message" in details && typeof details.message === "string"
          ? details.message
          : String(error),
    };
  } catch {
    // A thrown value can itself reject property access or string conversion.
    return { name: typeof error, message: "Unprintable PDF error" };
  }
}
