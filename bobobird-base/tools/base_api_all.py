"""BASE API v2 で一括作業する。
  1) 未登録商品の作成（商品コードが既にあればスキップ＝二重登録しない）
  2) 種類・在庫の設定
  3) 画像の登録（画像0枚の商品だけ）
  4) 公開
  5) 登録済み商品の価格変更（価格の変更一覧.csv）
使い方: python3 base_api_all.py --dry-run   （確認だけ）
        python3 base_api_all.py             （本番）
トークンはこの環境のプロキシが付けるので、ここには書かない。"""
import os,sys,json,glob,csv,time,requests
B='https://apiv2.thebase.com'
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DRY='--dry-run' in sys.argv
H={'Authorization':'Bearer '+os.environ.get('BASE_TOKEN','dummy')}
def api(m,p,**kw):
    for n in range(6):
        r=requests.request(m,B+p,headers=H,timeout=90,**kw)
        if r.status_code in (429,502,503,504): time.sleep(5*(n+1)); continue
        if r.status_code>=400: print('  !!',m,p,r.status_code,r.text[:300])
        return r
    return r
def items_all():
    out=[];o=0
    while True:
        r=api('GET','/api/items',params={'limit':100,'offset':o}); r.raise_for_status(); b=r.json(); out+=b
        if len(b)<100: return out
        o+=100
log=[]
def L(*a): print(*a); log.append(a)
r=api('GET','/api/items',params={'limit':1}); print('接続:',r.status_code)
if r.status_code!=200: sys.exit('トークンが使えません')
cur=items_all(); print('BASEの商品数',len(cur))
by_code={i['identifier']:i for i in cur if i.get('identifier')}
# ---- 1-4 新規商品
rows=list(csv.reader(open(os.path.join(ROOT,'未登録41点+刻印オプション_BASE登録用.csv'),encoding='cp932')))
h={k:i for i,k in enumerate(rows[0])}
prods={}
for x in rows[1:]:
    code=x[h['商品コード']]; p=prods.setdefault(code,{'row':x,'vars':[]})
    if x[h['種類名']]: p['vars'].append((x[h['種類名']],x[h['種類コード']],int(x[h['種類在庫数']] or 0)))
folders={os.path.basename(d).split('_')[1]:d for d in glob.glob(os.path.join(ROOT,'画像アップロード用','*'))}
def add_images(iid,code):
    fs=sorted(glob.glob(folders[code]+'/*.jpg'))[:20]; ok=0
    for f in fs:
        if DRY: ok+=1; continue
        up=api('POST','/api/files',json={'purpose':'item_image','content_type':'image/jpeg'}).json()
        with open(f,'rb') as fh:
            u=requests.post(up['upload_url'],data=up['upload_fields'],files={'file':(os.path.basename(f),fh,'image/jpeg')},timeout=180)
        if not 200<=u.status_code<300: print('  upload失敗',u.status_code,u.text[:200]); break
        if api('POST',f'/api/items/{iid}/images',json={'file_id':up['file_id']}).status_code!=201: break
        ok+=1
    return ok,len(fs)
def setup(iid,code,p,ex=None):
    x=p['row']
    if p['vars']:
        have={v.get('name') for v in (ex or {}).get('variations',[])}
        for name,vc,st in p['vars']:
            if name[:255] in have: continue
            vr=api('POST',f'/api/items/{iid}/variations',json={'name':name[:255],'identifier':vc or None})
            if vr.status_code in (200,201):
                api('PUT',f'/api/items/{iid}/stock',json={'variation_id':vr.json()['variation_id'],'count':st})
    else:
        api('PUT',f'/api/items/{iid}/stock',json={'count':int(x[h['在庫数']] or 0)})
    ok,n=add_images(iid,code)
    if x[h['公開状態']]=='1': api('PUT',f'/api/items/{iid}/visibility',json={'visible':True})
    return ok,n
ONLY=[a.split('=',1)[1] for a in sys.argv if a.startswith('--only=')]
for code,p in prods.items():
    if ONLY and code not in ONLY: continue
    x=p['row']; ex=by_code.get(code)
    if ex:
        # このスクリプトが途中まで作った商品（非公開・画像なし・今日作成）は続きを仕上げる
        if not ex['images'] and not ex['visible'] and ex['created_at'][:10]>='2026-12-09':
            if DRY: L(code,'途中まで作成済み→仕上げ予定',ex['id']); continue
            ok,n=setup(ex['id'],code,p,ex); L(code,f'仕上げOK 画像{ok}/{n}枚',ex['id']); continue
        L(code,'既にBASEにあり→スキップ',ex['id']); continue
    body={'type':'normal','name':x[h['商品名']][:255],'detail':x[h['説明']],'identifier':code,
          'price':int(x[h['価格']]),'item_tax_type':'standard'}
    if DRY: L(code,f'作成予定 種類{len(p["vars"])} 画像{len(glob.glob(folders[code]+"/*.jpg"))}枚','-'); continue
    r=api('POST','/api/items',json=body)
    if r.status_code not in (200,201): L(code,'作成失敗',r.text[:200]); continue
    iid=r.json()['item_id']
    ok,n=setup(iid,code,p)
    L(code,f'作成OK 種類{len(p["vars"])} 画像{ok}/{n}枚',iid)
# ---- 5 価格変更
if ONLY: pr_skip=True
else: pr_skip=False
pr=list(csv.DictReader(open(os.path.join(ROOT,'価格の変更一覧.csv'),encoding='utf-8-sig')))
cur_by_id={i['id']:i for i in cur}
for x in ([] if pr_skip else pr):
    if x['作業']!='変更する': continue
    iid=int(x['BASE商品ID']); new=int(x['新しい価格（高いほう）']); it=cur_by_id.get(iid)
    if not it: L(iid,'価格変更: 商品が見つからない',''); continue
    if it['price']==new: L(iid,'価格変更: すでに新価格',new); continue
    if DRY: L(iid,f'価格変更予定 {it["price"]}→{new}',''); continue
    r=api('POST',f'/api/items/{iid}',json={'price':new})
    L(iid,f'価格変更 {it["price"]}→{new} '+('OK' if r.status_code==200 else 'NG'),'')
with open(os.path.join(ROOT,'API作業結果.csv'),'w',encoding='utf-8-sig',newline='') as f:
    csv.writer(f).writerows([['対象','結果','BASE商品ID']]+[list(a)+['']*(3-len(a)) for a in log])
print('完了 → API作業結果.csv')
