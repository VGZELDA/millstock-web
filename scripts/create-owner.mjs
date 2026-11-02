import { createClient } from '@supabase/supabase-js';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

// Credentials are read interactively, never passed on a command line or committed.
const terminal = createInterface({ input: stdin, output: stdout });
function secret(prompt) {
  if (!stdin.isTTY) throw new Error('Run this command in an interactive terminal.');
  return new Promise(resolve => {
    stdout.write(prompt); let value=''; stdin.setRawMode(true); stdin.resume();
    const listener=buffer=>{
      for(const c of buffer.toString()) {
        if(c==='\u0003') { stdin.setRawMode(false); process.exit(130); }
        if(c==='\r'||c==='\n') { stdin.off('data',listener); stdin.setRawMode(false); stdout.write('\n'); resolve(value); return; }
        if(c==='\u007f'||c==='\b') value=value.slice(0,-1); else if(c>=' ') value+=c;
      }
    };
    stdin.on('data',listener);
  });
}
try {
  const url=process.env.SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!url||!key) throw new Error('Copy .env.example to .env and fill in the Supabase server settings first.');
  const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const email=(await terminal.question('Owner email: ')).trim().toLowerCase();
  const name=(await terminal.question('Owner name: ')).trim();
  // Close readline before handling raw password input so it cannot echo typed characters.
  terminal.close();
  const pw=await secret('Owner password (hidden, min 12 characters): ');
  const confirm=await secret('Repeat password (hidden): ');
  if(!email.includes('@')||!name||pw.length<12||pw.length>128||pw!==confirm) throw new Error('Check the email, name and matching passwords (12–128 characters).');
  const {data:existing,error:findError}=await db.from('profiles').select('user_id,role').eq('email',email).maybeSingle();
  if(findError) throw findError;
  if(existing) throw new Error('This profile already exists. This script will not overwrite accounts. Use Supabase Authentication to reset an owner password.');
  const {data,error}=await db.auth.admin.createUser({email,password:pw,email_confirm:true});
  if(error) throw error;
  const {error:insertError}=await db.from('profiles').insert({user_id:data.user.id,email,name,role:'admin',status:'approved',auth:'email'});
  if(insertError) { await db.auth.admin.deleteUser(data.user.id); throw insertError; }
  console.log('Owner created. Open MillStock, select OWNER, and sign in with this email and password.');
} catch(error) { console.error(error.message); process.exitCode=1; }
finally { terminal.close(); stdin.pause(); }
