/**
 * Reading a worksheet into plain rows of strings.
 *
 * The whole I/O surface of schedule parsing, deliberately: everything that
 * decides what a row means lives in `@nahj/core`, which is pure and carries
 * the tests. A cell becomes the text a person would see in it, because that
 * is what the parser there is written against.
 *
 * Dates and formulas are read as their displayed result rather than their
 * underlying value. A schedule sheet has neither, and a reader that silently
 * turned "1447" into a date would be worse than one that refused.
 */
import ExcelJS from "exceljs";

export interface Worksheet {
  readonly name: string;
  readonly rows: readonly (readonly string[])[];
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    if ("richText" in value) return value.richText.map((part) => part.text).join("");
    if ("text" in value && typeof value.text === "string") return value.text;
    // A formula cell carries both; the result is what the sheet shows.
    if ("result" in value) return cellText(value.result as ExcelJS.CellValue);
    if ("error" in value) return "";
  }
  return String(value);
}

export async function readWorkbook(path: string): Promise<Worksheet[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(path);

  return workbook.worksheets.map((sheet) => {
    const rows: string[][] = [];
    sheet.eachRow({ includeEmpty: true }, (row) => {
      const cells: string[] = [];
      // `row.values` is 1-based with a hole at index 0.
      const values = row.values as ExcelJS.CellValue[];
      for (let i = 1; i < values.length; i++) cells.push(cellText(values[i]));
      rows.push(cells);
    });
    return { name: sheet.name, rows };
  });
}
