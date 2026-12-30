import ExcelJS from "exceljs";
import { assert, category, gradeKey, sizeLabel } from "./validation.js";
import { canonicalSize } from "../../frontend/src/utils/size.js";

export type Stock = {
  item_id: string;
  width: number;
  thickness: number;
  length?: number | null;
  grade: string;
  category: string;
  weight_mt: number;
};

export type HistoricalReportExcelRow = {
  item_id: string;
  width: number;
  thickness: number;
  length: number | null;
  size_label: string;
  grade: string;
  category: string;
  opening_mt: number;
  production_mt: number;
  purchase_mt: number;
  sale_mt: number;
  transfer_net_mt: number;
  weight_loss_mt: number;
  closing_mt: number;
  current_mt: number;
};

export type HistoricalStockExcelReport = {
  date_from: string;
  date_to: string;
  rows: HistoricalReportExcelRow[];
  ledger_reconciled: boolean;
  unreconciled_item_count: number;
  current_stock_mt: number;
  ledger_note: string;
};

function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;

  for (let index = 0; index < text.length; index++) {
    const c = text[index];

    if (c === '"') {
      if (quoted && text[index + 1] === '"') {
        field += '"';
        index++;
      } else {
        quoted = !quoted;
      }
    } else if (c === ',' && !quoted) {
      row.push(field);
      field = "";
    } else if ((c === '\n' || c === '\r') && !quoted) {
      if (c === '\r' && text[index + 1] === '\n') index++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += c;
    }
  }

  assert(!quoted, "CSV contains an unclosed quoted field.", 400);

  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

export async function parseImport(file: File) {
  const data = Buffer.from(await file.arrayBuffer());
  let rows: unknown[][];

  if (/\.(csv|txt)$/i.test(file.name)) {
    rows = csvRows(data.toString("utf8").replace(/^\uFEFF/, ""));
  } else {
    assert(
      /\.(xlsx|xlsm)$/i.test(file.name),
      "Upload an Excel (.xlsx) or CSV file.",
      400
    );

    const book = new ExcelJS.Workbook();

    try {
      await book.xlsx.load(data as never);
    } catch {
      throw new Error(
        "Could not read this Excel file. Save it as .xlsx or CSV and try again."
      );
    }

    rows = [];
    assert(book.worksheets[0], "File has no worksheets.", 400);

    book.worksheets[0].eachRow({ includeEmpty: true }, row => {
      rows.push((row.values as ExcelJS.CellValue[]).slice(1).map(v => {
        if (v && typeof v === "object" && "formula" in v) return v.result;
        if (v && typeof v === "object" && "richText" in v) {
          return v.richText.map(t => t.text).join("");
        }
        return v;
      }));
    });
  }

  rows = rows.filter(r =>
    r.some(c => c !== null && c !== undefined && String(c).trim() !== "")
  );

  assert(rows.length > 0, "File is empty.", 400);

  let columns = { size: 0, grade: 1, weight: 2, category: 3 };
  const headers = rows[0].map(v => String(v ?? "").trim().toLowerCase());

  if (headers.some(h => /size|grade/.test(h))) {
    columns = {
      size: headers.findIndex(h => /size/.test(h)),
      grade: headers.findIndex(h => /grade/.test(h)),
      weight: headers.findIndex(h => /weight|\bmt\b|qty|stock|ton/.test(h)),
      category: headers.findIndex(h => /cat|type/.test(h)),
    };

    assert(
      columns.size >= 0 && columns.grade >= 0 && columns.weight >= 0,
      "Headers must include Size, Grade and Weight.",
      400
    );

    rows = rows.slice(1);
  }

  assert(rows.length > 0 && rows.length <= 2000, "Import 1–2000 rows at a time.");

  return rows.map(r => {
    const raw = r[columns.weight];
    const weight =
      raw == null || String(raw).trim() === ""
        ? NaN
        : Number(String(raw).replace(/,/g, "").trim());

    const rawSize = String(r[columns.size] ?? "");

    return {
      size: canonicalSize(rawSize) ?? rawSize,
      grade: String(r[columns.grade] ?? ""),
      weight_mt: Number.isFinite(weight) ? weight : null,
      category: category(r[columns.category]) ?? "invalid",
    };
  });
}

const LETTER_GRADES = new Set([
  "MS", "MILDSTEEL", "CHQ", "HCHCR", "OHNS", "HSS", "SS",
  "CRS", "HR", "CR", "SPRINGSTEEL", "COPPER", "CUPPER",
  "BRASS", "ALUMINIUM", "ALUMINUM"
]);

const unusual = (grade: string) =>
  !/\d/.test(gradeKey(grade)) && !LETTER_GRADES.has(gradeKey(grade));

export async function stockExcel(
  items: Stock[],
  timezone: string,
  asOfDate?: string,
  openingDate?: string
) {
  const totals = Object.fromEntries(
    ["main", "end_cutting", "under_over", "miss_roll"].map(c => [
      c,
      items
        .filter(i => i.category === c)
        .reduce((sum, i) => sum + Number(i.weight_mt), 0),
    ])
  );

  const main = items
    .filter(i => i.category === "main" && Number(i.weight_mt) !== 0)
    .sort((a, b) =>
      Number(unusual(a.grade)) - Number(unusual(b.grade)) ||
      gradeKey(a.grade).localeCompare(gradeKey(b.grade)) ||
      a.width - b.width ||
      a.thickness - b.thickness ||
      (a.length ?? 0) - (b.length ?? 0)
    );

  const blocks = Math.min(4, Math.max(1, Math.ceil(main.length / 60)));
  const per = Math.max(1, Math.ceil(main.length / blocks));

  const book = new ExcelJS.Workbook();

  book.creator = "MILLSTOCK";
  book.subject = "Opening Stock Statement";
  book.title = "MILLSTOCK Opening Stock Statement";

  const sheet = book.addWorksheet("Stock", {
    pageSetup: {
      paperSize: 9,
      orientation: "portrait",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 1,
    },
    properties: { defaultRowHeight: 18 },
  });

  const lastColumn = blocks * 4 - 1;

  // Heading
  sheet.mergeCells(1, 1, 1, lastColumn);
  sheet.getCell(1, 1).value = "STOCK STATEMENT";

  sheet.mergeCells(2, 1, 2, lastColumn);
  sheet.getCell(2, 1).value = "OPENING";

  sheet.mergeCells(3, 1, 3, lastColumn);

  const displayOpeningDate = openingDate
    ? openingDate.split("-").reverse().join("-")
    : asOfDate
      ? asOfDate
      : new Intl.DateTimeFormat("en-GB", {
          timeZone: timezone,
          dateStyle: "short",
          timeStyle: "short",
        }).format(new Date());

  sheet.getCell(3, 1).value = `As on ${displayOpeningDate}`;

  [1, 2, 3].forEach(rowNumber => {
    const cell = sheet.getCell(rowNumber, 1);
    cell.alignment = {
      horizontal: "center",
      vertical: "middle",
    };
    cell.font = {
      name: "Arial",
      bold: true,
      size: rowNumber === 1 ? 16 : rowNumber === 2 ? 13 : 11,
      color: { argb: "FF000000" },
    };
  });

  sheet.getRow(1).height = 25;
  sheet.getRow(2).height = 21;
  sheet.getRow(3).height = 20;

  const summary: [string, number][] = [
    ["MAIN STOCK", totals.main],
    ["END CUTTING", totals.end_cutting],
    ["UNDER/OVER SIZE", totals.under_over],
    ["MISS ROLL", totals.miss_roll],
    ["GRAND TOTAL", Object.values(totals).reduce((a, b) => a + b, 0)],
  ];

  summary.forEach(([label, weight], index) => {
    const rowNumber = index + 5;

    sheet.mergeCells(rowNumber, 1, rowNumber, 2);
    sheet.getCell(rowNumber, 1).value = label;
    sheet.getCell(rowNumber, 3).value = weight;
    sheet.getCell(rowNumber, 3).numFmt = "0.000";
  });

  sheet.getCell(10, 1).value = `MAIN STOCK DETAILS (${main.length} sizes)`;

  for (let block = 0; block < blocks; block++) {
    const col = block * 4 + 1;

    ["SIZE (W x T x L)", "GRADE", "MT"].forEach((label, k) => {
      sheet.getCell(11, col + k).value = label;
      sheet.getCell(11, col + k).fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FFD9D9D9" },
      };
    });

    main.slice(block * per, (block + 1) * per).forEach((item, index, chunk) => {
      const row = 12 + index;

      [sizeLabel(item), item.grade, Number(item.weight_mt)].forEach((value, k) => {
        const cell = sheet.getCell(row, col + k);
        cell.value = value;

        const thin: ExcelJS.Border = {
          style: "thin",
          color: { argb: "FF000000" },
        };

        cell.border = {
          left: thin,
          right: thin,
          bottom: thin,
          top: {
            ...thin,
            style:
              index > 0 &&
              gradeKey(chunk[index - 1].grade) !== gradeKey(item.grade)
                ? "medium"
                : "thin",
          },
        };

        if (k === 2) cell.numFmt = "0.000";
      });
    });

    [22, 18, 12, 2].forEach((width, k) => {
      sheet.getColumn(col + k).width = width;
    });
  }

  sheet.eachRow(row => row.eachCell(cell => {
    cell.font = {
      name: "Arial",
      bold: true,
      color: { argb: "FF000000" },
      size: 11,
    };

    const thin: ExcelJS.Border = {
      style: "thin",
      color: { argb: "FF000000" },
    };

    cell.border = cell.border?.left
      ? cell.border
      : { left: thin, right: thin, top: thin, bottom: thin };
  }));

  // Reapply heading fonts after the general row styling.
  sheet.getCell(1, 1).font = {
    name: "Arial",
    bold: true,
    size: 16,
    color: { argb: "FF000000" },
  };
  sheet.getCell(2, 1).font = {
    name: "Arial",
    bold: true,
    size: 13,
    color: { argb: "FF000000" },
  };
  sheet.getCell(3, 1).font = {
    name: "Arial",
    bold: true,
    size: 11,
    color: { argb: "FF000000" },
  };

  sheet.getCell(10, 1).font = {
    name: "Arial",
    bold: true,
    size: 11,
    color: { argb: "FF000000" },
  };

  sheet.pageSetup.printArea =
    `A1:${sheet.getColumn(lastColumn).letter}${Math.max(11, 11 + per)}`;

  return Buffer.from(await book.xlsx.writeBuffer());
}

/**
 * Historical stock Excel export.
 * Includes item-wise details and category, size and grade summaries.
 * Negative balances are retained in all summaries and totals.
 */
export async function stockReportExcel(report: HistoricalStockExcelReport) {
  const book = new ExcelJS.Workbook();

  book.creator = "MILLSTOCK";
  book.subject = "Historical Stock Report";
  book.title = "MILLSTOCK Historical Stock Report";
  book.created = new Date();

  const categories = [
    { key: "main", label: "Main" },
    { key: "end_cutting", label: "End Cutting" },
    { key: "under_over", label: "Under/Over Size" },
    { key: "miss_roll", label: "Miss Roll" },
  ];

  const categoryLabel = (key: string) =>
    categories.find(c => c.key === key)?.label ?? key;

  const categoryTotals: Record<string, number> = {
    main: 0,
    end_cutting: 0,
    under_over: 0,
    miss_roll: 0,
  };

  for (const row of report.rows) {
    if (Object.prototype.hasOwnProperty.call(categoryTotals, row.category)) {
      categoryTotals[row.category] += Number(row.closing_mt || 0);
    }
  }

  const grandTotal = categories.reduce(
    (sum, item) => sum + categoryTotals[item.key],
    0
  );

  const thin: ExcelJS.Border = {
    style: "thin",
    color: { argb: "FF999999" },
  };

  const border: Partial<ExcelJS.Borders> = {
    top: thin,
    bottom: thin,
    left: thin,
    right: thin,
  };

  const numericColumns = [
    "opening_mt",
    "production_mt",
    "purchase_mt",
    "sale_mt",
    "transfer_net_mt",
    "weight_loss_mt",
    "closing_mt",
  ] as const;

  type SummaryData = {
    category: string;
    label: string;
    opening_mt: number;
    production_mt: number;
    purchase_mt: number;
    sale_mt: number;
    transfer_net_mt: number;
    weight_loss_mt: number;
    closing_mt: number;
  };

  const aggregate = (
    keyFor: (r: HistoricalReportExcelRow) => string,
    labelFor: (r: HistoricalReportExcelRow) => string
  ): SummaryData[] => {
    const map = new Map<string, SummaryData>();

    for (const item of report.rows) {
      const key = `${item.category}||${keyFor(item)}`;
      let current = map.get(key);

      if (!current) {
        current = {
          category: categoryLabel(item.category),
          label: labelFor(item),
          opening_mt: 0,
          production_mt: 0,
          purchase_mt: 0,
          sale_mt: 0,
          transfer_net_mt: 0,
          weight_loss_mt: 0,
          closing_mt: 0,
        };
        map.set(key, current);
      }

      for (const column of numericColumns) {
        current[column] += Number(item[column] || 0);
      }
    }

    return [...map.values()].sort((a, b) =>
      a.category.localeCompare(b.category) ||
      a.label.localeCompare(b.label, undefined, { numeric: true })
    );
  };

  const sizeSummary = aggregate(
    r => String(r.size_label || sizeLabel(r)).trim().toUpperCase(),
    r => String(r.size_label || sizeLabel(r))
  );

  const gradeSummary = aggregate(
    r => gradeKey(r.grade),
    r => String(r.grade || "").trim()
  );

  const summaryHeaders = [
    "CATEGORY",
    "SIZE / GRADE",
    "OPENING MT",
    "PRODUCTION MT",
    "PURCHASE MT",
    "SALE MT",
    "TRANSFER NET MT",
    "WEIGHT LOSS MT",
    "CLOSING MT",
  ];

  const styleHeader = (row: ExcelJS.Row) => {
    row.height = 30;
    row.eachCell(cell => {
      cell.font = {
        name: "Arial",
        size: 10,
        bold: true,
        color: { argb: "FFFFFFFF" },
      };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF333F50" },
      };
      cell.alignment = {
        horizontal: "center",
        vertical: "middle",
        wrapText: true,
      };
      cell.border = border;
    });
  };

  const styleDataRow = (row: ExcelJS.Row, rowIndex: number) => {
    row.eachCell((cell, columnIndex) => {
      cell.font = {
        name: "Arial",
        size: 9,
        color: { argb: "FF000000" },
      };
      cell.border = border;
      cell.alignment = {
        vertical: "middle",
        horizontal: columnIndex >= 3 ? "right" : "left",
      };

      if (columnIndex >= 3) {
        cell.numFmt = "#,##0.000;[Red]-#,##0.000";
      }

      if (rowIndex % 2 === 0) {
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFF2F2F2" },
        };
      }

      if (columnIndex === 9 && Number(cell.value || 0) < 0) {
        cell.font = {
          name: "Arial",
          size: 9,
          bold: true,
          color: { argb: "FFCC0000" },
        };
      }
    });
  };

  const addSummarySheet = (
    sheetName: string,
    title: string,
    data: SummaryData[]
  ) => {
    const summary = book.addWorksheet(sheetName, {
      views: [{ state: "frozen", ySplit: 4 }],
      properties: { defaultRowHeight: 19 },
      pageSetup: {
        paperSize: 9,
        orientation: "landscape",
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
      },
    });

    summary.mergeCells("A1:I1");
    summary.getCell("A1").value = title;
    summary.getCell("A1").font = {
      name: "Arial",
      size: 15,
      bold: true,
    };
    summary.getCell("A1").alignment = { horizontal: "center" };

    summary.mergeCells("A2:I2");
    summary.getCell("A2").value =
      `Period: ${report.date_from} to ${report.date_to}`;
    summary.getCell("A2").font = {
      name: "Arial",
      size: 10,
      bold: true,
    };
    summary.getCell("A2").alignment = { horizontal: "center" };

    summary.mergeCells("A3:I3");
    summary.getCell("A3").value =
      "Consolidated within each category. All quantities are in MT.";
    summary.getCell("A3").font = {
      name: "Arial",
      size: 9,
      italic: true,
    };

    summary.getRow(4).values = summaryHeaders;
    styleHeader(summary.getRow(4));

    data.forEach((item, index) => {
      const row = summary.getRow(index + 5);
      row.values = [
        item.category,
        item.label,
        item.opening_mt,
        item.production_mt,
        item.purchase_mt,
        item.sale_mt,
        item.transfer_net_mt,
        item.weight_loss_mt,
        item.closing_mt,
      ];
      styleDataRow(row, index);
    });

    const totalRowNumber = data.length + 5;
    const totalRow = summary.getRow(totalRowNumber);

    totalRow.getCell(1).value = "GRAND TOTAL";
    totalRow.getCell(2).value = "";

    for (let column = 3; column <= 9; column++) {
      const letter = summary.getColumn(column).letter;
      totalRow.getCell(column).value = {
        formula: `SUM(${letter}5:${letter}${totalRowNumber - 1})`,
      };
      totalRow.getCell(column).numFmt = "#,##0.000;[Red]-#,##0.000";
    }

    totalRow.eachCell(cell => {
      cell.font = { name: "Arial", size: 10, bold: true };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FFD9E2F3" },
      };
      cell.border = {
        top: { style: "medium", color: { argb: "FF000000" } },
        bottom: thin,
        left: thin,
        right: thin,
      };
    });

    summary.columns = [
      { width: 21 },
      { width: 22 },
      { width: 15 },
      { width: 17 },
      { width: 15 },
      { width: 15 },
      { width: 19 },
      { width: 17 },
      { width: 15 },
    ];

    summary.autoFilter = {
      from: "A4",
      to: "I4",
    };

    summary.pageSetup.printTitleRows = "1:4";
    summary.pageSetup.printArea = `A1:I${totalRowNumber}`;

    return summary;
  };

  // 1. ITEM-WISE HISTORICAL STOCK
  const sheet = book.addWorksheet("Historical Stock", {
    views: [{ state: "frozen", ySplit: 8 }],
    properties: { defaultRowHeight: 19 },
    pageSetup: {
      paperSize: 9,
      orientation: "landscape",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      horizontalDpi: 300,
      verticalDpi: 300,
    },
  });

  sheet.mergeCells("A1:J1");
  sheet.getCell("A1").value = "MILLSTOCK — HISTORICAL STOCK REPORT";
  sheet.getCell("A1").font = {
    name: "Arial",
    size: 16,
    bold: true,
    color: { argb: "FF000000" },
  };
  sheet.getCell("A1").alignment = { horizontal: "center" };

  sheet.mergeCells("A2:J2");
  sheet.getCell("A2").value =
    `Period: ${report.date_from} to ${report.date_to}`;
  sheet.getCell("A2").font = {
    name: "Arial",
    size: 11,
    bold: true,
  };
  sheet.getCell("A2").alignment = { horizontal: "center" };

  sheet.mergeCells("A4:J4");
  sheet.getCell("A4").value = report.ledger_reconciled
    ? "LEDGER RECONCILIATION: PASSED"
    : `LEDGER RECONCILIATION WARNING: ${report.unreconciled_item_count} item balance(s) do not reconcile`;

  sheet.getCell("A4").font = {
    name: "Arial",
    size: 11,
    bold: true,
    color: {
      argb: report.ledger_reconciled ? "FF008000" : "FFCC0000",
    },
  };

  sheet.mergeCells("A5:J5");
  sheet.getCell("A5").value = report.ledger_note;
  sheet.getCell("A5").font = {
    name: "Arial",
    size: 9,
    italic: true,
  };
  sheet.getCell("A5").alignment = {
    vertical: "top",
    wrapText: true,
  };

  sheet.mergeCells("A6:B6");
  sheet.getCell("A6").value = "CURRENT STOCK TOTAL (MT)";
  sheet.getCell("C6").value = Number(report.current_stock_mt || 0);
  sheet.getCell("C6").numFmt = "#,##0.000;[Red]-#,##0.000";
  sheet.getCell("A6").font = { bold: true };
  sheet.getCell("C6").font = { bold: true };

  const headers = [
    "SIZE",
    "GRADE",
    "CATEGORY",
    "OPENING MT",
    "PRODUCTION MT",
    "PURCHASE MT",
    "SALE MT",
    "TRANSFER NET MT",
    "WEIGHT LOSS MT",
    "CLOSING MT",
  ];

  headers.forEach((header, index) => {
    const cell = sheet.getCell(8, index + 1);
    cell.value = header;
    cell.font = {
      name: "Arial",
      size: 10,
      bold: true,
      color: { argb: "FFFFFFFF" },
    };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF333F50" },
    };
    cell.alignment = {
      horizontal: index >= 3 ? "right" : "left",
      vertical: "middle",
      wrapText: true,
    };
    cell.border = border;
  });

  const sortedRows = [...report.rows].sort((a, b) => {
    const categoryA = categories.findIndex(c => c.key === a.category);
    const categoryB = categories.findIndex(c => c.key === b.category);

    return (
      categoryA - categoryB ||
      Number(unusual(a.grade)) - Number(unusual(b.grade)) ||
      gradeKey(a.grade).localeCompare(gradeKey(b.grade)) ||
      a.width - b.width ||
      a.thickness - b.thickness ||
      (a.length ?? 0) - (b.length ?? 0)
    );
  });

  sortedRows.forEach((item, index) => {
    const rowNumber = index + 9;

    const values = [
      item.size_label || sizeLabel(item),
      item.grade,
      categoryLabel(item.category),
      Number(item.opening_mt || 0),
      Number(item.production_mt || 0),
      Number(item.purchase_mt || 0),
      Number(item.sale_mt || 0),
      Number(item.transfer_net_mt || 0),
      Number(item.weight_loss_mt || 0),
      Number(item.closing_mt || 0),
    ];

    values.forEach((value, columnIndex) => {
      const cell = sheet.getCell(rowNumber, columnIndex + 1);
      cell.value = value as ExcelJS.CellValue;
      cell.border = border;
      cell.font = {
        name: "Arial",
        size: 9,
        color: { argb: "FF000000" },
      };
      cell.alignment = {
        vertical: "middle",
        horizontal: columnIndex >= 3 ? "right" : "left",
      };

      if (columnIndex >= 3) {
        cell.numFmt = "#,##0.000;[Red]-#,##0.000";
      }

      if (index % 2 === 1) {
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFF2F2F2" },
        };
      }

      if (columnIndex === 9 && Number(item.closing_mt) < 0) {
        cell.font = {
          name: "Arial",
          size: 9,
          bold: true,
          color: { argb: "FFCC0000" },
        };
      }
    });
  });

  const totalRow = sortedRows.length + 9;

  sheet.mergeCells(totalRow, 1, totalRow, 3);
  sheet.getCell(totalRow, 1).value = "GRAND TOTAL";
  sheet.getCell(totalRow, 1).font = {
    name: "Arial",
    bold: true,
    size: 10,
  };

  for (let column = 4; column <= 10; column++) {
    const letter = sheet.getColumn(column).letter;
    const cell = sheet.getCell(totalRow, column);
    cell.value = {
      formula: `SUM(${letter}9:${letter}${totalRow - 1})`,
    };
    cell.numFmt = "#,##0.000;[Red]-#,##0.000";
    cell.font = { name: "Arial", bold: true, size: 10 };
  }

  for (let column = 1; column <= 10; column++) {
    sheet.getCell(totalRow, column).border = {
      top: { style: "medium", color: { argb: "FF000000" } },
      bottom: thin,
      left: thin,
      right: thin,
    };
    sheet.getCell(totalRow, column).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFD9E2F3" },
    };
  }

  sheet.columns = [
    { width: 22 },
    { width: 15 },
    { width: 19 },
    { width: 15 },
    { width: 17 },
    { width: 15 },
    { width: 15 },
    { width: 19 },
    { width: 17 },
    { width: 15 },
  ];

  sheet.autoFilter = {
    from: "A8",
    to: "J8",
  };

  sheet.pageSetup.printTitleRows = "1:8";
  sheet.pageSetup.printArea = `A1:J${Math.max(totalRow, 8)}`;

  // 2. CATEGORY SUMMARY
  const categorySheet = book.addWorksheet("Category Summary");

  categorySheet.columns = [
    { header: "CATEGORY", key: "category", width: 25 },
    { header: "CLOSING STOCK (MT)", key: "closing", width: 24 },
  ];

  categorySheet.mergeCells("A1:B1");
  categorySheet.getCell("A1").value = "MILLSTOCK — CATEGORY CLOSING TOTALS";
  categorySheet.getCell("A1").font = {
    name: "Arial",
    size: 15,
    bold: true,
  };
  categorySheet.getCell("A1").alignment = { horizontal: "center" };

  categorySheet.mergeCells("A2:B2");
  categorySheet.getCell("A2").value =
    `Period: ${report.date_from} to ${report.date_to}`;

  categorySheet.getRow(4).values = ["CATEGORY", "CLOSING STOCK (MT)"];
  categorySheet.getRow(4).font = { bold: true, color: { argb: "FFFFFFFF" } };
  categorySheet.getRow(4).eachCell(cell => {
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF333F50" },
    };
    cell.border = border;
  });

  categories.forEach((item, index) => {
    const row = categorySheet.getRow(index + 5);
    row.getCell(1).value = item.label;
    row.getCell(2).value = categoryTotals[item.key];
    row.getCell(2).numFmt = "#,##0.000;[Red]-#,##0.000";
    row.eachCell(cell => {
      cell.border = border;
    });
  });

  const summaryTotalRow = 5 + categories.length;
  categorySheet.getCell(summaryTotalRow, 1).value = "GRAND TOTAL";
  categorySheet.getCell(summaryTotalRow, 2).value = grandTotal;
  categorySheet.getCell(summaryTotalRow, 2).numFmt = "#,##0.000;[Red]-#,##0.000";

  categorySheet.getRow(summaryTotalRow).font = { bold: true };
  categorySheet.getRow(summaryTotalRow).eachCell(cell => {
    cell.border = {
      top: { style: "medium", color: { argb: "FF000000" } },
      bottom: thin,
      left: thin,
      right: thin,
    };
  });

  categorySheet.getCell(summaryTotalRow + 2, 1).value = "Ledger reconciliation";
  categorySheet.getCell(summaryTotalRow + 2, 2).value =
    report.ledger_reconciled ? "PASSED" : "WARNING";

  categorySheet.getCell(summaryTotalRow + 3, 1).value =
    "Unreconciled item count";
  categorySheet.getCell(summaryTotalRow + 3, 2).value =
    Number(report.unreconciled_item_count || 0);

  categorySheet.getCell(summaryTotalRow + 4, 1).value =
    "Current stock total (MT)";
  categorySheet.getCell(summaryTotalRow + 4, 2).value =
    Number(report.current_stock_mt || 0);
  categorySheet.getCell(summaryTotalRow + 4, 2).numFmt =
    "#,##0.000;[Red]-#,##0.000";

  categorySheet.getColumn(1).width = 28;
  categorySheet.getColumn(2).width = 24;

  // 3. SIZE-WISE SUMMARY
  addSummarySheet(
    "Size Summary",
    "MILLSTOCK — SIZE-WISE HISTORICAL SUMMARY",
    sizeSummary
  );

  // 4. GRADE-WISE SUMMARY
  addSummarySheet(
    "Grade Summary",
    "MILLSTOCK — GRADE-WISE HISTORICAL SUMMARY",
    gradeSummary
  );

  return Buffer.from(await book.xlsx.writeBuffer());
}
