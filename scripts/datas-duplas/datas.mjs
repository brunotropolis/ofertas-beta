// Datas duplas (2.2 a 12.12) das Ofertas Maternas. Uso: node scripts/datas-duplas/datas.mjs <comando> [AAAA-MM-DD]
//   status             o que fazer agora e quando rodar de novo
//   avisar <data>      avisa o Bruno (Central de Avisos) que tem arte pra aprovar
//   agendar <data>     SÓ depois do OK do Bruno: sobe as artes e agenda o aquecimento (pula o que já passou/existe)
//   cupom <data>       agenda o aviso do cupom na véspera 20h30 (só se houver cupom)
import fs from 'fs';import path from 'path';import {fileURLToPath} from 'url';import {U,H} from '../garimpeira/_db.mjs';
const AQUI=path.dirname(fileURLToPath(import.meta.url));
const [cmd,arg]=process.argv.slice(2);
const brt=(iso,hm)=>new Date(`${iso}T${hm}:00-03:00`);
const mais=(iso,n)=>new Date(Date.parse(iso+'T12:00:00Z')+n*864e5).toISOString().slice(0,10);
const agora=new Date(), hoje=new Date(agora-3*36e5).toISOString().slice(0,10), hm=new Date(agora-3*36e5).toISOString().slice(11,16);
const datas=[];for(const a of [+hoje.slice(0,4),+hoje.slice(0,4)+1])for(let m=2;m<=12;m++)datas.push(`${a}-${String(m).padStart(2,'0')}-${String(m).padStart(2,'0')}`);
// 12.12 de 2026 foi agendado na mão; a rotina começa no 2.2 de 2027
datas.splice(0,datas.length,...datas.filter(d=>d>'2026-12-12'));
const pasta=d=>path.join(AQUI,'../garimpeira/.saida/datas',d);
const rest=async(p,o={})=>{const r=await fetch(U+p,{...o,headers:{...H,'Content-Type':'application/json',Prefer:'return=representation'}});const j=await r.json().catch(()=>null);if(!r.ok)throw new Error(p+' '+r.status+' '+JSON.stringify(j));return j};
const G='c3fa658f-fb1d-4a65-a978-3576506e62a0',CUP='f8a639da-e33b-484f-9f83-51e28f342fad',FR='e57e215a-ea44-4afb-a72d-573d9d7fc027';
const S='https://asofertasmaternas.com.br',ML='https://www.mercadolivre.com.br/social/manualdorecemnascido?matt_word=asofertasmaternas',FB='https://fraldas.manualdorecemnascido.com.br';
function plano(d){const n=+d.slice(8),t=`${n}.${n}`,dm=`${n}/${n}`;
 const esq=abre=>`🔥 *${abre}*\n\nOfertas e cupons todo dia até ${dm}. Ativa as notificações do grupo 💛\n\n👉 ${S}`;
 const fr=`💛 *RADAR DE FRALDAS ${t}*\n\nFralda boa com preço baixo pra fazer estoque. Compara o preço por fralda e escolhe a sua:\n\n👉 ${FB}`;
 return {avisos:[
  ['esquenta_4',-4,'09:30',`Faltam 4 dias pro ${t}`,esq(`O ESQUENTA ${t} COMEÇOU!`),S,[G]],
  ['fraldas',-3,'11:30',`Radar de fraldas ${t}`,fr,FB,[G,FR]],
  ['esquenta_2',-2,'09:30',`Faltam 2 dias pro ${t}`,esq(`FALTAM 2 DIAS PRO ${t}!`),S,[G]],
  ['esquenta_1',-1,'09:30',`É amanhã: ${t}`,esq(`É AMANHÃ: ${t}!`),S,[G]],
  ['hoje',0,'08:00',`É hoje: ${t}`,`🚨 *É HOJE: ${t}!*\n\n${n===12?'A última data dupla do ano. ':''}Oferta boa acaba rápido, então não silencia o grupo 🤱\n\n👉 ${S}`,S,[G]],
  ['fraldas',0,'11:30',`Radar de fraldas ${t}`,fr,FB,[G,FR]]],
 cupom:['cupom',-1,'20:30',`Cupom ${t} da meia-noite`,`🎟️ *RESGATA AGORA E USA AMANHÃ*\n\nCupom do ${t} no Mercado Livre. Tem que resgatar *antes da meia-noite*:\n\n1️⃣ Abre o app por aqui:\n${ML}\n2️⃣ Toca em *Mais*, no canto de baixo\n3️⃣ Entra em *Cupons do ${t}*\n4️⃣ Resgata e usa depois da meia-noite 💛`,ML,[G,CUP]]}}
const prox=datas.find(d=>brt(d,'23:59')>agora);
async function por(d,lista){const base=U.replace(/\/rest\/v1\/?$/,'');let pos=3100;
 for(const [arte,dd,h,title,txt,url,camp] of lista){const at=brt(mais(d,dd),h);
  if(at<agora){console.log('pulou (hora já passou):',title,at.toISOString());continue}
  const ref=`aviso_data_${d}_${arte}_${mais(d,dd)}`;
  if((await rest('offers?select=id&source_ref=eq.'+ref)).length){console.log('já agendado:',ref);continue}
  const nome=`datas/${d}/${arte}.jpg`,img=`${base}/storage/v1/object/public/avisos/${nome}`;
  const up=await fetch(`${base}/storage/v1/object/avisos/${nome}`,{method:'POST',headers:{apikey:H.apikey,Authorization:H.Authorization,'Content-Type':'image/jpeg','x-upsert':'true'},body:fs.readFileSync(path.join(pasta(d),arte+'.jpg'))});
  if(!up.ok)throw new Error('upload '+up.status+' '+await up.text());
  const [o]=await rest('offers',{method:'POST',body:JSON.stringify({source:'manual',source_ref:ref,url,affiliate_url:url,title,image_url:img,extra_text:txt,status:'queued',expires_at:new Date(+at+4*36e5).toISOString(),perfil_id:'8e8332fa-ebd8-41d5-948f-21bb6cd27a97',kind:'produto',source_channel:'aviso grupos',promo_meta:{aviso:{campanha:'data dupla',descricao:title}}})});
  await rest('publication_queue',{method:'POST',body:JSON.stringify({offer_id:o.id,campaign_ids:camp,position:pos++,scheduled_at:at.toISOString(),status:'pending'})});
  console.log('agendado:',mais(d,dd),h,title)}}
if(cmd==='status'){
 const temArte=fs.existsSync(path.join(pasta(prox),'hoje.jpg'));
 const ag=(await rest(`offers?select=id&source_ref=like.aviso_data_${prox}_*`)).length;
 const passos=datas.flatMap(d=>[[brt(mais(d,-6),'09:00'),'preparar',d],[brt(mais(d,-1),'20:00'),'cupom',d]]);
 const p=passos.find(x=>x[0]-agora>6e4);
 let acao='nada';
 if(hoje===mais(prox,-1)&&hm>='19:30'&&hm<'20:30')acao='cupom';
 else if(hoje>=mais(prox,-6)&&hoje<prox&&!ag)acao=temArte?'cobrar o OK (artes prontas)':'preparar';
 console.log(JSON.stringify({agora:hoje+' '+hm,acao,data:prox,arteDeAmostraPronta:temArte,avisosAgendados:ag,proximaRodada:mais(p[0].toISOString().slice(0,10),0)&&new Date(p[0]-3*36e5).toISOString().slice(0,19)+'-03:00',proximoPasso:p[1],proximaData:p[2],calendario:plano(prox).avisos.map(a=>mais(prox,a[1])+' '+a[2]+' '+a[3])},null,1));
}else if(cmd==='agendar')await por(arg,plano(arg).avisos);
else if(cmd==='cupom')await por(arg,[plano(arg).cupom]);
else if(cmd==='avisar'){const s=fs.readFileSync('D:/CLAUDE/.env.meta','utf8').match(/^AVISOS_SECRET=["']?([^"'\r\n]+)/m)[1];const n=+arg.slice(8);
 const r=await fetch('https://avisos.brunotropolis.com.br/avisar',{method:'POST',headers:{'Content-Type':'application/json','x-avisos-secret':s},body:JSON.stringify({origem:'ofertas-maternas',chave:'datas-duplas-'+arg,nivel:'urgente',texto:`As artes do ${n}.${n} das Ofertas Maternas estão prontas pra você aprovar, na sessão "Datas duplas" do Claude. O aquecimento começa em ${mais(arg,-4).split('-').reverse().slice(0,2).join('/')}.`})});console.log(r.status,await r.text())}
else console.log('comandos: status | avisar | agendar | cupom');
