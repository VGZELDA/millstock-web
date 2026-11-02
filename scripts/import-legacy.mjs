import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { prepareLegacy } from './legacy-data.mjs';

try {
  const args=process.argv.slice(2), apply=args.includes('--apply'), file=args.find(a=>!a.startsWith('--'));
  if(!file) throw new Error('Usage: npm run migrate:data -- migration-data/millstock-export.json [--apply]');
  const bytes=await readFile(file), checksum=(await readFile(`${file}.sha256`,'utf8')).trim();
  if(createHash('sha256').update(bytes).digest('hex')!==checksum) throw new Error('Backup checksum mismatch. Copy the original JSON and .sha256 together.');
  const prepared=prepareLegacy(JSON.parse(bytes.toString('utf8')));
  console.log(JSON.stringify({mode:apply?'APPLY':'DRY RUN — no database changes',...prepared.report},null,2));
  if(apply) {
    if(!process.env.SUPABASE_URL||!process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error('Set Supabase server values in .env first.');
    const db=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data,error}=await db.rpc('millstock_import_legacy',{p_bundle:prepared});
    if(error) throw error;
    console.log('Atomic import complete. Verify these totals against the original app:',JSON.stringify(data,null,2));
    console.log('Passwords and sessions were not migrated. Staff must request access again; historical names remain intact.');
  }
} catch(error) { console.error(error.message); process.exitCode=1; }
