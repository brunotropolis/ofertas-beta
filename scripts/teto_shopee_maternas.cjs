const fs=require('fs');const env=Object.fromEntries(fs.readFileSync('D:/CLAUDE/.env.meta','utf8').split(/\r?\n/).filter(l=>/^[A-Z_]+=/.test(l)).map(l=>{const i=l.indexOf('=');return [l.slice(0,i),l.slice(i+1).replace(/^"|"$/g,'')]}));
const K=env.SUPABASE_SERVICE_ROLE_OFERTAS_BETA,U='https://qkherjtsvakmpkxebuwy.supabase.co/rest/v1/',H={apikey:K,Authorization:'Bearer '+K,'Content-Type':'application/json',Prefer:'return=representation'};
const v=+process.argv[2];
(async()=>{const id='c3fa658f-fb1d-4a65-a978-3576506e62a0';const [c]=await (await fetch(U+`campaigns?select=regras&id=eq.${id}`,{headers:H})).json();const r={...c.regras,teto_shopee:v};
const x=await (await fetch(U+`campaigns?id=eq.${id}`,{method:'PATCH',headers:H,body:JSON.stringify({regras:r})})).json();console.log('teto_shopee agora',x[0].regras.teto_shopee)})()
