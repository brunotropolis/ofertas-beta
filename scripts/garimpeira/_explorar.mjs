import {todos} from "./_db.mjs";
const c=await todos("ofertas_historico_categorias?select=ano,mes,semana_inicio,categoria,loja,qtd");
const tot={};for(const x of c){tot[x.categoria]=(tot[x.categoria]||0)+x.qtd}
const l=Object.entries(tot).sort((a,b)=>b[1]-a[1]);console.log("categorias",l.length,"unidades",l.reduce((a,b)=>a+b[1],0));
console.log(l.map(([k,v])=>k+":"+v).join(" | "));
const s=await todos("affiliate_sales?select=source,sold_at,period_start,product_name,gross_value,units,commission,status");
const by={};for(const x of s){const k=x.source;by[k]=by[k]||{n:0,min:"9",max:"0"};by[k].n++;const d=(x.sold_at||x.period_start||"").slice(0,10);if(d&&d<by[k].min)by[k].min=d;if(d>by[k].max)by[k].max=d}
console.log(by);
