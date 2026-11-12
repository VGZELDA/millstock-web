import { test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { parseImport, stockExcel } from "../../netlify/lib/spreadsheets.js";
import { phoneNumber, phoneEmail } from "../../netlify/lib/validation.js";
import handler from "../../netlify/functions/api.js";

test('CSV handles BOM, reordered headers, quoted commas, category aliases and blank weights',async()=>{
  const file=new File(['\uFEFFGrade,Weight (MT),Size,Category\r\nEN31,"1,234.500",1250x8,End Cutting\r\nMS,,100x5,Main'], 'stock.csv');
  const rows=await parseImport(file);
  assert.deepEqual(rows[0],{size:'1250x8',grade:'EN31',weight_mt:1234.5,category:'end_cutting'});
  assert.equal(rows[1].weight_mt,null);
});
test('Excel export preserves numeric weights, hides zero balances and fits one A4 page',async()=>{
  const buffer=await stockExcel([
    {item_id:'a',width:1250,thickness:8,grade:'EN31',category:'main',weight_mt:12.125},
    {item_id:'b',width:100,thickness:5,grade:'MS',category:'main',weight_mt:0},
    {item_id:'c',width:0,thickness:0,grade:'MIXED',category:'end_cutting',weight_mt:3},
    {item_id:'d',width:0,thickness:0,grade:'MIXED',category:'miss_roll',weight_mt:2},
  ],'Asia/Kolkata');
  const book=new ExcelJS.Workbook(); await book.xlsx.load(buffer as never);
  const sheet=book.worksheets[0]; assert.equal(sheet.getCell('C4').value,12.125);
  assert.equal(sheet.getCell('A7').value,'MISS ROLL'); assert.equal(sheet.getCell('C7').value,2);
  assert.equal(sheet.getCell('C8').value,17.125);
  assert.equal(sheet.getCell('C11').value,12.125); assert.equal(sheet.getCell('C12').value,null);
  assert.equal(sheet.pageSetup.fitToHeight,1); assert.equal(sheet.pageSetup.paperSize,9);
});
test('Excel imports read numeric cells and formula results from the opening-stock template',async()=>{
  const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('Opening');
  sheet.addRow(['Size','Grade','Weight (MT)','Category']);
  sheet.addRow(['1250x8','EN31',{formula:'1+2',result:3},'Main']);
  const rows=await parseImport(new File([new Uint8Array(await book.xlsx.writeBuffer())],'opening.xlsx'));
  assert.deepEqual(rows,[{size:'1250x8',grade:'EN31',weight_mt:3,category:'main'}]);
});
test('phone usernames normalize consistently and are not real delivery addresses',()=>{
  assert.equal(phoneNumber('+91 98765 43210'),'9876543210');
  assert.equal(phoneEmail('9876543210'),'staff-9876543210@phone.millstock.invalid');
  assert.throws(()=>phoneNumber('123'),/valid/);
});
test('health route needs no credentials and unconfigured backend returns a clear error',async()=>{
  const health=await handler(new Request('https://example.com/api/health')); assert.equal(health.status,200);
  const previous=process.env.SUPABASE_URL; delete process.env.SUPABASE_URL;
  try { const response=await handler(new Request('https://example.com/api/stock')); assert.equal(response.status,503); }
  finally { if(previous) process.env.SUPABASE_URL=previous; }
});
