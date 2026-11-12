import ExcelJS from "exceljs";
import { assert, category, gradeKey, sizeLabel } from "./validation.js";
import { canonicalSize } from "../../frontend/src/utils/size.js";

export type Stock = { item_id: string; width: number; thickness: number; length?: number | null; grade: string; category: string; weight_mt: number };

function csvRows(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], field = "", quoted = false;
  for (let index = 0; index < text.length; index++) {
    const c = text[index];
    if (c === '"') {
      if (quoted && text[index + 1] === '"') { field += '"'; index++; }
      else quoted = !quoted;
    } else if (c === ',' && !quoted) { row.push(field); field = ""; }
    else if ((c === '\n' || c === '\r') && !quoted) {
      if (c === '\r' && text[index + 1] === '\n') index++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  assert(!quoted, "CSV contains an unclosed quoted field.", 400);
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

export async function parseImport(file: File) {
  const data = Buffer.from(await file.arrayBuffer());
  let rows: unknown[][];
  if (/\.(csv|txt)$/i.test(file.name)) rows = csvRows(data.toString("utf8").replace(/^\uFEFF/, ""));
  else {
    assert(/\.(xlsx|xlsm)$/i.test(file.name), "Upload an Excel (.xlsx) or CSV file.", 400);
    const book = new ExcelJS.Workbook();
    try { await book.xlsx.load(data as never); } catch { throw new Error("Could not read this Excel file. Save it as .xlsx or CSV and try again."); }
    rows = [];
    assert(book.worksheets[0], "File has no worksheets.", 400);
    book.worksheets[0].eachRow({ includeEmpty: true }, row => {
      rows.push((row.values as ExcelJS.CellValue[]).slice(1).map(v => {
        if (v && typeof v === "object" && "formula" in v) return v.result;
        if (v && typeof v === "object" && "richText" in v) return v.richText.map(t => t.text).join("");
        return v;
      }));
    });
  }
  rows = rows.filter(r => r.some(c => c !== null && c !== undefined && String(c).trim() !== ""));
  assert(rows.length > 0, "File is empty.", 400);
  let columns = { size: 0, grade: 1, weight: 2, category: 3 };
  const headers = rows[0].map(v => String(v ?? "").trim().toLowerCase());
  if (headers.some(h => /size|grade/.test(h))) {
    columns = {
      size: headers.findIndex(h => /size/.test(h)), grade: headers.findIndex(h => /grade/.test(h)),
      weight: headers.findIndex(h => /weight|\bmt\b|qty|stock|ton/.test(h)), category: headers.findIndex(h => /cat|type/.test(h)),
    };
    assert(columns.size >= 0 && columns.grade >= 0 && columns.weight >= 0, "Headers must include Size, Grade and Weight.", 400);
    rows = rows.slice(1);
  }
  assert(rows.length > 0 && rows.length <= 2000, "Import 1–2000 rows at a time.");
  return rows.map(r => {
    const raw = r[columns.weight];
    const weight = raw == null || String(raw).trim() === "" ? NaN : Number(String(raw).replace(/,/g, "").trim());
    const rawSize=String(r[columns.size]??'');
    return { size: canonicalSize(rawSize)??rawSize, grade: String(r[columns.grade] ?? ""),
      weight_mt: Number.isFinite(weight) ? weight : null, category: category(r[columns.category]) ?? "invalid" };
  });
}

const LETTER_GRADES = new Set(["MS","MILDSTEEL","CHQ","HCHCR","OHNS","HSS","SS","CRS","HR","CR","SPRINGSTEEL","COPPER","CUPPER","BRASS","ALUMINIUM","ALUMINUM"]);
const unusual = (grade: string) => !/\d/.test(gradeKey(grade)) && !LETTER_GRADES.has(gradeKey(grade));

export async function stockExcel(items: Stock[], timezone: string) {
  const totals = Object.fromEntries(["main","end_cutting","under_over","miss_roll"].map(c => [c, items.filter(i => i.category === c).reduce((sum, i) => sum + Number(i.weight_mt), 0)]));
  const main = items.filter(i => i.category === "main" && Number(i.weight_mt) !== 0).sort((a,b) =>
    Number(unusual(a.grade)) - Number(unusual(b.grade)) || gradeKey(a.grade).localeCompare(gradeKey(b.grade)) || a.width-b.width || a.thickness-b.thickness || (a.length??0)-(b.length??0));
  const blocks = Math.min(4, Math.max(1, Math.ceil(main.length/60))), per = Math.max(1, Math.ceil(main.length/blocks));
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Stock", { pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 1 }, properties: { defaultRowHeight: 18 } });
  sheet.mergeCells(1,1,1,blocks*4-1); sheet.getCell(1,1).value = "STOCK STATEMENT";
  sheet.mergeCells(2,1,2,blocks*4-1);
  sheet.getCell(2,1).value = `As on ${new Intl.DateTimeFormat("en-GB", { timeZone: timezone, dateStyle: "short", timeStyle: "short" }).format(new Date())}`;
  const summary: [string,number][] = [["MAIN STOCK",totals.main],["END CUTTING",totals.end_cutting],["UNDER/OVER SIZE",totals.under_over],["MISS ROLL",totals.miss_roll],["GRAND TOTAL",Object.values(totals).reduce((a,b)=>a+b,0)]];
  summary.forEach(([label,weight], index) => { sheet.mergeCells(index+4,1,index+4,2); sheet.getCell(index+4,1).value=label; sheet.getCell(index+4,3).value=weight; sheet.getCell(index+4,3).numFmt="0.000"; });
  sheet.getCell(9,1).value = `MAIN STOCK DETAILS (${main.length} sizes)`;
  for (let block=0;block<blocks;block++) {
    const col=block*4+1;
    ["SIZE (W x T x L)","GRADE","MT"].forEach((label,k)=>{ sheet.getCell(10,col+k).value=label; sheet.getCell(10,col+k).fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFD9D9D9"}}; });
    main.slice(block*per,(block+1)*per).forEach((item,index,chunk)=>{
      const row=11+index;
      [sizeLabel(item),item.grade,Number(item.weight_mt)].forEach((value,k)=>{
        const cell=sheet.getCell(row,col+k); cell.value=value;
        const thin: ExcelJS.Border = { style:"thin",color:{argb:"FF000000"} };
        cell.border={left:thin,right:thin,bottom:thin,top:{...thin,style:index>0 && gradeKey(chunk[index-1].grade)!==gradeKey(item.grade)?"medium":"thin"}};
        if(k===2) cell.numFmt="0.000";
      });
    });
    [22,18,12,2].forEach((width,k)=>sheet.getColumn(col+k).width=width);
  }
  sheet.eachRow(row=>row.eachCell(cell=>{
    cell.font={name:"Arial",bold:true,color:{argb:"FF000000"},size:11};
    const thin: ExcelJS.Border = {style:"thin",color:{argb:"FF000000"}};
    cell.border=cell.border?.left ? cell.border : {left:thin,right:thin,top:thin,bottom:thin};
  }));
  sheet.getCell(1,1).font={bold:true,size:16,color:{argb:"FF000000"}};
  sheet.pageSetup.printArea=`A1:${sheet.getColumn(blocks*4-1).letter}${Math.max(10,10+per)}`;
  return Buffer.from(await book.xlsx.writeBuffer());
}
