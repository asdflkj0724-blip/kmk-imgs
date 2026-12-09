"""BASE API v2 で、画像が0枚の商品に 画像アップロード用/ の画像を自動登録する。
使い方: python3 base_upload_images.py [--dry-run]
トークンは環境のプロキシが Authorization ヘッダーに付与する（ここでは送らない）。
商品の特定は 商品コード(identifier) → 見つからなければ商品名の完全一致。"""
import os,sys,json,glob,csv,time,re,requests
BASE='https://apiv2.thebase.com'
HERE=os.path.dirname(os.path.abspath(__file__)); ROOT=os.path.dirname(HERE)
DRY='--dry-run' in sys.argv
TOK=os.environ.get('BASE_TOKEN','dummy')  # プロキシが本物に差し替える
H={'Authorization':f'Bearer {TOK}'}
def api(method,path,**kw):
    for n in range(5):
        r=requests.request(method,BASE+path,headers=H,timeout=60,**kw)
        if r.status_code in (429,502,503,504): time.sleep(5*(n+1)); continue
        return r
    return r
def all_items():
    out=[];off=0
    while True:
        r=api('GET','/api/items',params={'limit':100,'offset':off}); r.raise_for_status()
        b=r.json(); out+=b
        if len(b)<100: return out
        off+=100
folders={}
for d in sorted(glob.glob(os.path.join(ROOT,'画像アップロード用','*'))):
    code=os.path.basename(d).split('_')[1]; folders[code]=d
c=list(csv.reader(open(os.path.join(ROOT,'未登録41点+刻印オプション_BASE登録用.csv'),encoding='cp932')))
h=c[0]; name_of={}
for x in c[1:]: name_of.setdefault(x[h.index('商品コード')],x[1])
items=all_items(); print('BASEの商品数',len(items))
by_code={(i.get('identifier') or '').strip():i for i in items if i.get('identifier')}
by_name={i['name'].strip():i for i in items}
log=[]
for code,d in folders.items():
    it=by_code.get(code) or by_name.get(name_of.get(code,'').strip())
    files=sorted(glob.glob(d+'/*.jpg'))
    if not it: log.append((code,'BASEに見つからない',0)); print('NG',code,'見つからない'); continue
    have=len(it['images'])
    if have>0: log.append((code,f'既に画像{have}枚あり→スキップ',it['id'])); print('skip',code,it['id'],have); continue
    if DRY: log.append((code,f'登録予定 {len(files)}枚',it['id'])); print('dry',code,it['id'],len(files)); continue
    ok=0
    for f in files[:20]:
        r=api('POST','/api/files',json={'purpose':'item_image','content_type':'image/jpeg'}); r.raise_for_status(); up=r.json()
        with open(f,'rb') as fh:
            u=requests.post(up['upload_url'],data=up['upload_fields'],files={'file':(os.path.basename(f),fh,'image/jpeg')},timeout=120)
        if not (200<=u.status_code<300): print('upload失敗',code,f,u.status_code,u.text[:200]); break
        r=api('POST',f"/api/items/{it['id']}/images",json={'file_id':up['file_id']})
        if r.status_code!=201: print('登録失敗',code,f,r.status_code,r.text[:300]); break
        ok+=1
    log.append((code,f'{ok}/{len(files)}枚 登録',it['id'])); print('done',code,it['id'],ok,'/',len(files))
with open(os.path.join(ROOT,'画像登録結果.csv'),'w',encoding='utf-8-sig',newline='') as f:
    w=csv.writer(f); w.writerow(['商品コード','結果','BASE商品ID','商品名'])
    for code,res,iid in log: w.writerow([code,res,iid,name_of.get(code,'')])
print('結果→ 画像登録結果.csv')
