/**
 * Reading positioned text out of a PDF.
 *
 * This is the whole I/O surface of plan parsing, deliberately: everything
 * that decides what the text means lives in `@nahj/core`, which is pure and
 * carries the tests. What is left here is the part that genuinely cannot be
 * tested without a file on disk.
 *
 * pdfjs is loaded from its `legacy` build because the default one expects a
 * browser. No worker is configured, so it runs on the main thread, which is
 * what a CLI wants.
 */
import { readFile } from "node:fs/promises";

import type { PositionedText } from "@nahj/core";

export interface PdfPage {
  readonly page: number;
  readonly items: readonly PositionedText[];
}

interface PdfTextItem {
  readonly str?: string;
  readonly transform?: readonly number[];
  readonly width?: number;
}

export async function readPositionedText(path: string): Promise<PdfPage[]> {
  // Imported here rather than at module load so `nahj help` does not pay for
  // parsing a megabyte of PDF machinery it will never use.
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");

  const data = new Uint8Array(await readFile(path));
  // destroy() lives on the loading task, not on the document proxy.
  const task = pdfjs.getDocument({ data, useSystemFonts: false });
  try {
    const document = await task.promise;
    const pages: PdfPage[] = [];
    for (let number = 1; number <= document.numPages; number++) {
      const content = await (await document.getPage(number)).getTextContent();
      const items: PositionedText[] = [];
      for (const raw of content.items as readonly PdfTextItem[]) {
        const text = raw.str;
        const transform = raw.transform;
        if (typeof text !== "string" || !text.trim() || !transform) continue;
        items.push({ text, x: transform[4]!, y: transform[5]!, width: raw.width ?? 0 });
      }
      pages.push({ page: number, items });
    }
    return pages;
  } finally {
    await task.destroy();
  }
}
