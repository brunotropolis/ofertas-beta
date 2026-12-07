import fs from "fs";
const env = Object.fromEntries(fs.readFileSync("D:/CLAUDE/.env.meta","utf8").split(/\r?\n/).filter(l=>l.includes("=")&&!l.startsWith("#")).map(l=>{const i=l.indexOf("=");return [l.slice(0,i).trim(),l.slice(i+1).trim().replace(/^["']|["']$/g,"")]}));
export const U="https://qkherjtsvakmpkxebuwy.supabase.co/rest/v1/";
const K=env.SUPABASE_SERVICE_ROLE_OFERTAS_BETA; export const H={apikey:K,Authorization:"Bearer "+K};
export async function todos(path){let out=[];for(let o=0;;o+=1000){const r=await fetch(U+path+(path.includes("?")?"&":"?")+`offset=${o}&limit=1000`,{headers:H});const j=await r.json();if(!Array.isArray(j))throw new Error(JSON.stringify(j));out=out.concat(j);if(j.length<1000)break}return out}
