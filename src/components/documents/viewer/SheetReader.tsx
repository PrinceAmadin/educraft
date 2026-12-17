"use client";

import * as React from "react";
import { parseCsv } from "@/lib/data-fetchers/csv";
import { cn } from "@/lib/utils";
import { extensionOf } from "@/lib/files/policy";
import type { ReaderProps } from "./types";

interface Sheet {
  name: string;
  rows: string[][];
  /** Rows in the file, when more than are shown. */
  total: number;
}

const MAX_ROWS = 1000;
const MAX_COLUMNS = 60;
const cut = (name: string, rows: string[][], total: number): Sheet => ({ name, total, rows: rows.slice(0, MAX_ROWS).map((r) => r.slice(0, MAX_COLUMNS)) });

async function read(bytes: Uint8Array, name: string): Promise<Sheet[]> {
  if (extensionOf(name) === "csv") {
    const rows = parseCsv(new TextDecoder().decode(bytes));
    return [cut(name, rows, rows.length)];
  }
  const { default: ExcelJS } = await import("exceljs");
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes.slice().buffer);
  return book.worksheets
    .filter((s) => s.state === "visible")
    .map((s) => {
      const rows: string[][] = [];
      for (let r = 1; r <= Math.min(s.rowCount, MAX_ROWS); r++) {
        const row: string[] = [];
        for (let c = 1; c <= Math.min(s.columnCount, MAX_COLUMNS); c++) {
          const value = s.getRow(r).getCell(c).value;
          row.push(value instanceof Date ? value.toISOString().slice(0, 10) : s.getRow(r).getCell(c).text ?? "");
        }
        rows.push(row);
      }
      return { name: s.name, rows, total: s.rowCount };
    });
}

/** A spreadsheet as a plain table, one tab per sheet. Reading only. */
export default function SheetReader({ bytes, name, onControls, onFail }: ReaderProps) {
  const [sheets, setSheets] = React.useState<Sheet[] | null>(null);
  const [at, setAt] = React.useState(0);

  React.useEffect(() => {
    let stop = false;
    read(bytes, name).then(
      (list) => (stop ? undefined : list.length ? setSheets(list) : onFail()),
      () => (stop ? undefined : onFail()),
    );
    return () => {
      stop = true;
    };
  }, [bytes, name, onFail]);

  const sheet = sheets?.[at];
  React.useEffect(() => {
    if (sheet) onControls({ place: `${sheet.total.toLocaleString("en")} ${sheet.total === 1 ? "row" : "rows"}` });
  }, [sheet, onControls]);
  if (!sheets || !sheet) return null;

  return (
    <div className="flex h-full min-h-0 flex-col bg-card">
      {sheets.length > 1 ? (
        <div role="tablist" aria-label="Sheets" className="flex shrink-0 gap-1 overflow-x-auto bg-zone p-1.5">
          {sheets.map((s, i) => (
            <button key={s.name} type="button" role="tab" aria-selected={i === at} onClick={() => setAt(i)} className={cn("min-h-10 shrink-0 rounded-lg px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", i === at ? "bg-card font-medium text-foreground shadow-soft" : "text-muted-foreground hover:text-foreground")}>
              {s.name}
            </button>
          ))}
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-auto" tabIndex={0} aria-label={`${sheet.name}, table`}>
        <table className="border-collapse text-[13px]">
          <tbody>
            {sheet.rows.map((row, r) => (
              <tr key={r} className="border-b border-border/60">
                <th scope="row" className="sticky left-0 bg-zone px-2 py-1.5 text-right font-mono text-[11px] font-normal text-subtle">
                  {r + 1}
                </th>
                {row.map((cell, c) => (
                  <td key={c} className="max-w-72 truncate px-3 py-1.5 text-foreground" title={cell.length > 30 ? cell : undefined}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {sheet.total > sheet.rows.length ? <p className="p-3 text-[13px] text-muted-foreground">The first {sheet.rows.length.toLocaleString("en")} rows are shown. Download the file to see the rest.</p> : null}
      </div>
    </div>
  );
}
