const categories=new Set(['main','end_cutting','under_over']);
const types=new Set(['production','purchase','sale','transfer','opening']);
const key=g=>String(g??'').toUpperCase().replace(/[^A-Z0-9]/g,'');
function finite(value,label) { if(typeof value!=='number'||!Number.isFinite(value)||Math.abs(value)>=1e12) throw new Error(`Invalid ${label}`); return value; }
function timestamp(value,label) { if(typeof value!=='string'||!Number.isFinite(Date.parse(value))) throw new Error(`Invalid ${label}`); return new Date(value).toISOString(); }
const milli=value=>Math.round(value*1000);

export function prepareLegacy(bundle) {
  if(bundle.format!=='millstock-mongo-v1'||!Array.isArray(bundle.stock_items)||!Array.isArray(bundle.transactions)) throw new Error('Not a MillStock legacy export. Use export-legacy.py first.');
  const grouped=new Map(), ids=new Map(), spellings=new Map(), seen=new Set();
  for(const item of [...bundle.stock_items].sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at)))) {
    if(typeof item.item_id!=='string'||!item.item_id||seen.has(item.item_id)) throw new Error('Duplicate or missing item ID in backup.'); seen.add(item.item_id);
    const width=finite(item.width,'width'),thickness=finite(item.thickness,'thickness');
    const length=item.length==null?null:finite(item.length,'length');
    const grade=String(item.grade??'').trim().toUpperCase(),gradeKey=key(grade),category=item.category;
    if(!gradeKey||grade.length>100||!categories.has(category)||width<0||thickness<0||(length!==null&&length<=0)) throw new Error(`Invalid product ${item.item_id}`);
    if(!((width>0&&thickness>0)||(width===0&&thickness===0))) throw new Error(`Invalid dimensions ${item.item_id}`);
    if(!spellings.has(gradeKey)) spellings.set(gradeKey,grade);
    const identity=JSON.stringify([width,thickness,length,gradeKey,category]);
    const existing=grouped.get(identity);
    const weight=milli(finite(item.weight_mt,'weight'));
    if(existing) { existing.milli+=weight; ids.set(item.item_id,existing.item_id); }
    else {
      const clean={item_id:item.item_id,width,thickness,length,grade:spellings.get(gradeKey),category,milli:weight,
        created_at:timestamp(item.created_at,'item created_at'),updated_at:timestamp(item.updated_at||item.created_at,'item updated_at')};
      grouped.set(identity,clean); ids.set(item.item_id,item.item_id);
    }
  }
  const items=[...grouped.values()].map(({milli,...item})=>({...item,weight_mt:milli/1000}));
  const txnIds=new Set();
  const transactions=bundle.transactions.map(t=>{
    if(typeof t.txn_id!=='string'||!t.txn_id||txnIds.has(t.txn_id)) throw new Error('Duplicate or missing transaction ID.'); txnIds.add(t.txn_id);
    if(!types.has(t.type)||!categories.has(t.category)||!t.item_id||typeof t.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(t.date)||!Number.isFinite(Date.parse(t.date))||new Date(t.date).toISOString().slice(0,10)!==t.date) throw new Error(`Invalid transaction ${t.txn_id}`);
    if(t.to_category!=null&&!categories.has(t.to_category)) throw new Error(`Invalid target category ${t.txn_id}`);
    return {txn_id:t.txn_id,item_id:ids.get(t.item_id)||t.item_id,type:t.type,weight_mt:finite(t.weight_mt,'transaction weight'),date:t.date,
      size_label:String(t.size_label??''),grade:spellings.get(key(t.grade))||String(t.grade??''),category:t.category,
      to_category:t.to_category??null,to_item_id:t.to_item_id?(ids.get(t.to_item_id)||t.to_item_id):null,
      balance_after:finite(t.balance_after,'balance_after'),note:t.note??null,user_name:String(t.user_name??'Legacy user'),
      legacy_user_id:t.user_id??null,created_at:timestamp(t.created_at,'transaction created_at')};
  });
  const totals=Object.fromEntries([...categories].map(c=>[c,items.filter(i=>i.category===c).reduce((sum,i)=>sum+milli(i.weight_mt),0)/1000]));
  if(bundle.totals) for(const c of categories) if(milli(bundle.totals[c])!==milli(totals[c])) throw new Error(`Backup total mismatch for ${c}. Do not import a modified or incomplete backup.`);
  return {stock_items:items,transactions,report:{source_products:bundle.stock_items.length,products:items.length,merged_products:bundle.stock_items.length-items.length,transactions:transactions.length,totals,legacy_users:(bundle.users_reference_only||[]).length}};
}
