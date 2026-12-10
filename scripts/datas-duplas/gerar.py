"""Gera as artes de uma data dupla. python -I gerar.py AAAA-MM-DD [--so esquenta,hoje] [--refazer]
Fundo: OpenRouter (GPT-Image 2, ~US$0,22 cada), usando como referência as artes do 12.12 aprovadas em 10/12/2026.
Textos e logo por cima em HTML (mudar frase não custa: rode de novo sem --refazer)."""
import sys,os,json,base64,urllib.request
from concurrent.futures import ThreadPoolExecutor
A=os.path.dirname(os.path.abspath(__file__)).replace('\\','/');d=sys.argv[1];n=int(d[8:]);T=f"{n}.{n}"
OUT=f"{A}/../garimpeira/.saida/datas/{d}";os.makedirs(OUT,exist_ok=True)
so=sys.argv[sys.argv.index('--so')+1].split(',') if '--so' in sys.argv else ['esquenta','hoje','cupom','fraldas']
CLIMA={2:"summer and cheerful carnival streamers",3:"back to routine, soft autumn leaves",4:"Easter: pastel eggs and a plush bunny",5:"Mother's Day: flowers and hearts",6:"cozy winter knits and paper hearts",7:"cozy winter: scarf, knitted beanie and warm blankets",8:"winter coziness with blue accents",9:"spring flowers",10:"Children's Day: colorful wooden toys and paper kites",11:"big sale mood: shopping bags and golden confetti",12:"Christmas: baubles, string lights and Santa hat"}[n]
EX={"hoje":" Keep the same pink clay stork mascot"+(" with the Santa hat." if n==12 else ", but WITHOUT any Santa hat."),"cupom":" Keep the coupon ticket, moon and clock pointing to midnight.","fraldas":" Keep the diaper tower with bow and the magnifying glass.","esquenta":" Keep the giant foil balloon numerals with gifts, baby onesie and baby sneakers."}
def fundo(k):
    f=f"{OUT}/fundo_{k}.png"
    if os.path.exists(f) and '--refazer' not in sys.argv: return k,'já existe'
    key=next(l.split('=',1)[1].strip().strip('"') for l in open('D:/CLAUDE/.env.meta',encoding='utf8') if l.startswith('OPENROUTER_API_KEY='))
    ref='data:image/jpeg;base64,'+base64.b64encode(open(f"{A}/base/{k}.jpg",'rb').read()).decode()
    p=f"Create a sibling artwork of the reference image: same premium glossy 3D clay style, same colour palette and background colour, same composition with everything in the top 62% and a completely smooth empty bottom 38% for text. The numerals must now read exactly \"{T}\" (one digit, a dot, one or the same digits: \"{T}\"), big and centered, replacing \"12.12\". Seasonal props: {CLIMA}.{EX[k]} Remove any Christmas item unless the season above is Christmas. Keep the top corners free. No other text, letters, logos, brands or watermarks. No baby bottles, no pacifiers, no real people. Square 1:1."
    r=urllib.request.Request("https://openrouter.ai/api/v1/images",data=json.dumps({"model":"openai/gpt-image-2","prompt":p,"aspect_ratio":"1:1","resolution":"1K","quality":"high","input_references":[{"type":"image_url","image_url":{"url":ref}}]}).encode(),headers={"Authorization":"Bearer "+key,"Content-Type":"application/json"})
    try: j=json.load(urllib.request.urlopen(r,timeout=280));open(f,'wb').write(base64.b64decode(j['data'][0]['b64_json']));return k,'US$',j.get('usage',{}).get('cost')
    except urllib.error.HTTPError as e: return k,e.code,e.read()[:300]
    except Exception as e: return k,repr(e)
with ThreadPoolExecutor(4) as x:
    for r in x.map(fundo,so): print(*r)
ate=f"Ofertas e cupons todo dia até {n}/{n}"
P=[("esquenta_4","esquenta","FALTAM 4 DIAS","Esquenta das mamães",ate,"ativa as notificações"),("esquenta_2","esquenta","FALTAM 2 DIAS","Esquenta das mamães",ate,"ativa as notificações"),("esquenta_1","esquenta","É AMANHÃ","Esquenta das mamães",f"Amanhã tem {T} o dia inteiro","ativa as notificações"),
("hoje","hoje","É HOJE","Última data dupla do ano" if n==12 else "Dia de economizar, mamãe",f"As melhores ofertas do {T} aqui no grupo","não silencia o grupo"),
("cupom","cupom",f"CUPOM {T}","Resgata antes da meia-noite","E usa amanhã nas suas compras","passo a passo na mensagem"),
("fraldas","fraldas",f"OFERTAS {T}","Radar de fraldas","Fralda boa com preço baixo pra fazer estoque","aproveita hoje")]
from playwright.sync_api import sync_playwright
from PIL import Image
feitas=[]
with sync_playwright() as pw:
    b=pw.chromium.launch();g=b.new_page(viewport={"width":1080,"height":1080})
    for nome,k,c,h,s,q in P:
        bg=f"{OUT}/fundo_{k}.png"
        if not os.path.exists(bg): continue
        col="#7b1450" if k=="fraldas" else "#fff";sh="none" if k=="fraldas" else "0 4px 14px rgba(60,0,40,.28)"
        html=f"""<meta charset=utf8><style>@font-face{{font-family:F;src:url(file:///{A}/base/Fredoka.ttf);font-weight:300 700}}*{{margin:0;box-sizing:border-box}}body{{width:1080px;height:1080px;position:relative;overflow:hidden;font-family:F;color:{col};text-align:center}}
.bg{{position:absolute;left:0;top:0;width:1080px;height:1080px;filter:{'brightness(.93) saturate(.95)' if k=='hoje' else 'none'}}}.t{{position:absolute;left:50px;right:50px;bottom:62px}}
.c{{position:absolute;left:{340 if k=='cupom' else 36}px;top:34px;background:#ffd84d;color:#4a1033;font-weight:700;font-size:34px;padding:10px 24px;border-radius:14px;transform:rotate(-3deg)}}
.l{{position:absolute;right:34px;top:30px;width:136px;height:136px;border-radius:34px;border:6px solid #fff;box-shadow:0 6px 20px rgba(0,0,0,.2)}}
h1{{font-size:{70 if k=='cupom' else 78}px;font-weight:700;line-height:1;white-space:nowrap;text-shadow:{sh}}}p{{font-size:39px;font-weight:500;margin:16px 0 24px;text-shadow:{sh}}}.q{{display:inline-block;background:#ffd84d;color:#4a1033;font-size:36px;font-weight:600;padding:13px 36px;border-radius:50px}}</style>
<img class=bg src="file:///{bg}"><div class=c>{c}</div><img class=l src="file:///{A}/base/logo.jpg"><div class=t><h1>{h}</h1><p>{s}</p><div class=q>{q}</div></div>"""
        t=f"{OUT}/_t.html";open(t,'w',encoding='utf8').write(html);g.goto("file:///"+t);g.evaluate("document.fonts.ready");g.wait_for_timeout(300)
        if g.evaluate("document.querySelector('h1').scrollWidth")>980: print('ATENÇÃO: título não cabe em',nome)
        g.screenshot(path=f"{OUT}/{nome}.png");Image.open(f"{OUT}/{nome}.png").convert('RGB').save(f"{OUT}/{nome}.jpg",quality=90);feitas.append(nome)
    b.close()
W=Image.new('RGB',(1500,500*((len(feitas)+2)//3)),'white')
for i,f in enumerate(feitas): W.paste(Image.open(f"{OUT}/{f}.jpg").resize((500,500)),(i%3*500,i//3*500))
W.save(f"{OUT}/folha.jpg");print('prontas:',', '.join(feitas))
