import re,os,json,hashlib,requests
from bs4 import BeautifulSoup,NavigableString,Comment
SRC='/home/user/kmk-imgs/bobobird-base/サイト保存/html'
IMGDIR='/home/user/kmk-imgs/bobobird-base/base-theme/img/pages'
os.makedirs(IMGDIR,exist_ok=True)
PAGES=[('ourstory','Our Story'),('recommend','木製腕時計の魅力'),('genuine','正規品と非正規品の違い'),('present','プレゼントに最適'),
       ('environment','環境へのポリシー'),('worldfamouspainting','世界の名画腕時計シリーズ'),('yoshi50th_anniversary','吉幾三様50周年記念腕時計'),
       ('original-production','オリジナル腕時計（法人様）'),('guide','ご利用ガイド')]
KEEP={'p','br','h2','h3','h4','img','a','ul','ol','li','table','tr','td','th','tbody','thead','strong','b','span','iframe','div','dl','dt','dd'}
imgs=[]
def localimg(url):
    url=url.strip()
    if url.startswith('//'): url='https:'+url
    name=os.path.basename(url.split('?')[0])
    p=os.path.join(IMGDIR,name)
    if not os.path.exists(p):
        r=requests.get(url,timeout=60); r.raise_for_status(); open(p,'wb').write(r.content)
    imgs.append(name); return 'IMG:'+name
def link(href):
    if not href: return None
    m=re.search(r'fmc-bobobird\.jp/view/page/([\w-]+)',href)
    if m: return '#bbp-'+m.group(1)
    if 'fmc-bobobird.jp' in href and ('category' in href or href.rstrip('/').endswith('fmc-bobobird.jp')): return '/'
    if 'fmc-bobobird.jp/view/item/' in href: return 'ITEM:'+href.rsplit('/',1)[-1]
    if 'fmc-bobobird.jp' in href and 'contact' in href or '#makeshop-common-contact-url' in href: return '/inquiry'
    return href
out={}
for slug,title in PAGES:
    s=BeautifulSoup(open(f'{SRC}/view__page__{slug}.html',errors='ignore').read(),'html.parser')
    m=s.find('main')
    for c in m.find_all(string=lambda t:isinstance(t,Comment)): c.extract()
    for sec in m.find_all('section',id='certified'): sec.decompose()
    for x in m.find_all(['script','style','noscript','form','button','input']): x.decompose()
    # picture -> single img (desktop source if present)
    for pic in m.find_all('picture'):
        src=None
        so=pic.find('source',attrs={'media':re.compile('min-width')})
        if so: src=so.get('srcset')
        im=pic.find('img')
        if not src and im: src=im.get('src') or im.get('data-src')
        new=s.new_tag('img'); 
        if src: new['src']=src; pic.replace_with(new)
        else: pic.decompose()
    for t in list(m.find_all(True)):
        if t.name not in KEEP: t.unwrap(); continue
        attrs={}
        if t.name=='img':
            src=t.get('src') or t.get('data-src')
            if not src: t.decompose(); continue
            attrs['src']=localimg(src); attrs['alt']=t.get('alt','')
        elif t.name=='a':
            h=link(t.get('href'))
            if h: attrs['href']=h
            if h and h.startswith('http'): attrs['target']='_blank'; attrs['rel']='noopener'
        elif t.name=='iframe':
            attrs={k:t.get(k) for k in ('src','width','height','allowfullscreen','frameborder') if t.get(k)}
        elif t.name in ('td','th') and t.get('colspan'): attrs['colspan']=t['colspan']
        t.attrs=attrs
    # drop the page's own top h2 title duplicates? keep
    html=m.decode_contents()
    html=re.sub(r'<div>\s*</div>','',html); html=re.sub(r'\n\s*\n+','\n',html)
    html=re.sub(r'</?div>','',html)  # flatten
    html=re.sub(r'<span>(.*?)</span>',r'\1',html,flags=re.S)
    out[slug]={'title':title,'html':html.strip()}
json.dump({'pages':out,'imgs':sorted(set(imgs))},open('/tmp/claude-0/s/912828699142/scratchpad/pages.json','w'),ensure_ascii=False,indent=1)
print({k:len(v['html']) for k,v in out.items()}, len(set(imgs)))
