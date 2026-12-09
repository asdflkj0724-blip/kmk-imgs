import sys,re
SRC,DST=sys.argv[1],sys.argv[2]
CDN='https://cdn.jsdelivr.net/gh/asdflkj0724-blip/kmk-imgs@d6b22c5c9e9d200da839cd758ab641db439d6a39/i/'
t=open(SRC).read()
metas=['\t<!--BOBOBIRD makeshop parts (added)-->',
 '\t<meta name="if:BbParts" content="1" label="【BOBOBIRD追加】メイクショップ由来パーツを表示">']
def img(name,file,label):
    return CDN+file

def a(href,ext=False):
    return f'href="{href}"'+(' target="_blank" rel="noopener"' if ext else '')
S=lambda q:'{SearchPageURL}?q='+q  # placeholder, replaced below
# --- slides
slides=[img(f'Slide{i}',f'slide{i}.jpg',f'追加スライド{i}') for i in (1,2,3)]
def slide_html(i,src,first):
    auto=('{block:if-SlideTypeSlide} data-swiper-autoplay="4750"{/block:if-SlideTypeSlide}{block:if-SlideTypeFade} data-swiper-autoplay="5500"{/block:if-SlideTypeFade}' if first else '')
    return (f'\n\t\t\t\t\t{{block:if-BbParts}}\n\t\t\t\t\t<div class="swiper-slide slide__listitem slide--bb{i}"{auto}>\n'
            f'\t\t\t\t\t\t<picture class="slide__img"><img src="{src}"{{block:if-SlideTypeSlide}} data-swiper-parallax-x="80%"{{/block:if-SlideTypeSlide}} alt=""></picture>\n'
            f'\t\t\t\t\t</div>\n\t\t\t\t\t{{/block:if-BbParts}}')
# --- banners
bn=[('Bnr1','bnr1.jpg','バナー 吉幾三50周年','{AboutPageURL}#bbp-yoshi50th_anniversary',False),
    ('Bnr2','bnr2.jpg','バナー 世界の名画','{AboutPageURL}#bbp-worldfamouspainting',False),
    ('Bnr3','bnr3.jpg','バナー 長さ調整方法','https://www.youtube.com/watch?v=33VmKJDBWkA&t=6s',True),
    ('Bnr4','bnr4.jpg','バナー 法人様','{AboutPageURL}#bbp-original-production',False)]
banners='\n'.join(f'\t\t\t\t\t<a class="bb-bnr" {a(h,e)}><img loading="lazy" src="{img(n,f,l)}" alt="{l[4:]}"></a>' for n,f,l,h,e in bn)
SEC_BNR=f'''
			{{block:if-BbParts}}
			<div class="sec__wrap bb__wrap bb-bnr__wrap js-inview">
				<h2 class="sec__title">SPECIAL</h2>
				<div class="bb-bnr__list">
{banners}
				</div>
			</div>
			{{/block:if-BbParts}}
'''
pop=['104653937','104653919','104653946','104653925','104653921','104653926']
pops='\n'.join(f'\t\t\t\t\t<a class="bb-pop" href="/items/{p}"><img loading="lazy" src="{img(f"Pop{i}",f"pop{i}.jpg",f"人気商品{i}")}" alt=""></a>' for i,p in enumerate(pop,1))
rd=[('Read1','read1.jpg','読み物 木製腕時計の魅力','wide','recommend'),('Read2','read2.jpg','読み物 正規品と非正規品の違い','','genuine'),
    ('Read5','read5.jpg','読み物 セット内容','sq','ourstory'),('Read3','read3.jpg','読み物 プレゼントに最適','','present'),('Read4','read4.jpg','読み物 環境へのポリシー','','environment')]
reads='\n'.join(f'\t\t\t\t\t<a class="bb-read {c}" href="{{AboutPageURL}}#bbp-{a}"><img loading="lazy" src="{img(n,f,l)}" alt="{l[4:]}"></a>' for n,f,l,c,a in rd)
SEC_POP=f'''
				{{block:if-BbParts}}{{block:ShopPublic}}
				<div class="sec__wrap bb__wrap bb-pop__wrap js-inview">
					<h2 class="sec__title">人気商品</h2>
					<div class="bb-pop__list">
{pops}
					</div>
				</div>
				<div class="sec__wrap bb__wrap bb-read__wrap js-inview">
					<h2 class="sec__title">BOBOBIRDを知る</h2>
					<div class="bb-read__list">
{reads}
					</div>
				</div>
				{{/block:ShopPublic}}{{/block:if-BbParts}}
'''
cats=[('メンズ','%E3%83%A1%E3%83%B3%E3%82%BA'),('レディース','%E3%83%AC%E3%83%87%E3%82%A3%E3%83%BC%E3%82%B9'),('ペア','%E3%83%9A%E3%82%A2'),
      ('ユニセックス','%E3%83%A6%E3%83%8B%E3%82%BB%E3%83%83%E3%82%AF%E3%82%B9'),('竹製','%E7%AB%B9%E8%A3%BD'),('機械式','%E6%A9%9F%E6%A2%B0%E5%BC%8F')]
catl='\n'.join(f'''\t\t\t\t\t<a class="bb-cat" href="/search?q={q}"><img loading="lazy" src="{img(f"Cat{i}",f"cat{i}.jpg",f"商品一覧 {n}")}" alt="{n}腕時計"><span class="bb-cat__name">{n}腕時計</span><span class="bb-cat__btn">BUY</span></a>''' for i,(n,q) in enumerate(cats,1))
sns=[('youtube','https://www.youtube.com/channel/UC4uW_Gy82e0L9Uj-EcH6PdA','YouTube'),('instagram','https://www.instagram.com/bobobird_jp/','Instagram'),('facebook','https://www.facebook.com/bobobird.jp','Facebook')]
snsl='\n'.join(f'\t\t\t\t\t\t<a class="bb-sns" {a(h,True)}><img loading="lazy" src="{CDN}sns-{k}.jpg" alt="{n}"></a>' for k,h,n in sns)
SEC_LIST=f'''
				{{block:if-BbParts}}{{block:ShopPublic}}
				<div class="sec__wrap bb__wrap bb-cat__wrap js-inview">
					<h2 class="sec__title">BOBOBIRD商品一覧<span class="bb-sub">List of products</span></h2>
					<div class="bb-cat__list">
{catl}
					</div>
				</div>
				<div class="sec__wrap bb__wrap bb-cert__wrap js-inview">
					<div class="bb-cert">
						<img class="bb-cert__logo" loading="lazy" src="{img('Logo','logo.png','正規品ブロック ロゴ')}" alt="BOBOBIRD">
						<p class="bb-cert__txt">正規品は100%本物であるという「安心」。</p>
						<p class="btn__wrap {{select:BtnType}}"><a class="btn" href="#anc-item">商品一覧を見る</a></p>
						<a class="bb-cert__rakuten" {a('https://www.rakuten.ne.jp/gold/mikkunnoudedokei/event/bobobird/',True)}><img loading="lazy" src="{CDN}rakuten.png" alt="楽天市場店"></a>
					</div>
				</div>
				<div class="sec__wrap bb__wrap bb-sns__wrap js-inview">
					<h2 class="sec__title">FOLLOW US</h2>
					<div class="bb-sns__list">
{snsl}
					</div>
				</div>
				{{/block:ShopPublic}}{{/block:if-BbParts}}
'''
CSS='''
	<!--BOBOBIRD makeshop parts css (added)-->
	<style>
	.bb__wrap img{display:block;width:100%;height:auto}
	.bb__wrap a{transition:opacity .3s}
	.bb__wrap a:hover{opacity:.75}
	.bb-sub{display:block;font-size:12px;letter-spacing:.1em;opacity:.6;margin-top:6px;font-weight:normal}
	.bb-bnr__list{display:grid;grid-template-columns:1fr;gap:16px;max-width:1100px;margin:0 auto}
	.bb-pop__list,.bb-cat__list{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;max-width:1100px;margin:0 auto}
	.bb-read__list{display:grid;grid-template-columns:repeat(2,1fr);gap:16px;max-width:1100px;margin:0 auto}
	.bb-read.wide{grid-column:1/-1}
	.bb-read.sq{grid-row:span 3}
	.bb-read.sq img{height:100%;object-fit:cover}
	.bb-read{min-height:0}
	.bb-read img,.bb-pop img,.bb-bnr img{border-radius:8px}
	.bb-cat{display:block;text-align:center;color:inherit;text-decoration:none}
	.bb-cat img{border-radius:50%;aspect-ratio:1/1;object-fit:cover;max-width:220px;margin:0 auto}
	.bb-cat__name{display:block;margin-top:10px;font-weight:bold}
	.bb-cat__btn{display:inline-block;margin-top:8px;padding:4px 22px;border-radius:var(--BtnRadius);background:var(--BtnColor);color:var(--BtnTextColor);font-size:12px;letter-spacing:.1em}
	.bb-cert{max-width:640px;margin:0 auto;text-align:center}
	.bb-cert__logo{width:90px!important;margin:0 auto 16px}
	.bb-cert__txt{font-weight:bold;margin-bottom:20px}
	.bb-cert__rakuten{display:inline-block;margin-top:24px}
	.bb-cert__rakuten img{width:220px!important}
	.bb-sns__list{display:flex;justify-content:center;gap:24px}
	.bb-sns img{width:56px!important;border-radius:50%}
	.blog__img img,.blogListMain .blog_head_image img{object-fit:contain!important;background:#fff}
	.bb-toc{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;max-width:900px;margin:0 auto 40px}
	.bb-toc a{padding:6px 14px;border:1px solid currentColor;border-radius:99px;font-size:13px;text-decoration:none;color:inherit}
	.bb-page{max-width:900px;margin:0 auto 80px;scroll-margin-top:90px}
	.bb-page__body{line-height:2}
	.bb-page__body p{margin:0 0 1.2em}
	.bb-page__body h2{font-size:1.3em;font-weight:bold;margin:2em 0 .8em;text-align:center}
	.bb-page__body h3{font-size:1.1em;font-weight:bold;margin:1.6em 0 .6em}
	.bb-page__body img{max-width:min(100%,560px);height:auto;display:block;margin:1.2em auto;border-radius:8px}
	.bb-page__body img.bb-icon{max-width:160px}
	.bb-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:1.2em 0}
	.bb-grid img{max-width:100%!important;margin:0!important}
	@media screen and (max-width:767px){.bb-grid{grid-template-columns:repeat(2,1fr)}}
	.bb-page__body ul{padding-left:1.4em;margin:0 0 1.2em;list-style:disc}
	.bb-page__body a{text-decoration:underline}
	.bb-yt{display:block;width:100%;max-width:720px;aspect-ratio:16/9;height:auto;margin:1.2em auto;border:0}
	.bb-pages__wrap .bb-cert{margin-top:40px}
	@media screen and (max-width:767px){
		.bb-pop__list,.bb-cat__list{grid-template-columns:repeat(2,1fr);gap:12px}
		.bb-read__list{grid-template-columns:1fr}
		.bb-read.sq{grid-row:auto}
	}
	</style>
'''
import json as _j
PG=_j.load(open('/tmp/claude-0/s/912828699142/scratchpad/pages.json'))['pages']
PMAP=_j.load(open('/tmp/claude-0/s/912828699142/scratchpad/pageimg_map.json'))
ITEMMAP=_j.load(open('/tmp/claude-0/s/912828699142/scratchpad/itemmap.json'))
CDN2=CDN+'p/'
def pg_html(h):
    h=re.sub(r'IMG:([^"]+)',lambda m:CDN2+PMAP[m.group(1)],h)
    h=re.sub(r'ITEM:(\d+)',lambda m:('/items/'+str(ITEMMAP[m.group(1)])) if m.group(1) in ITEMMAP else '/',h)
    h=h.replace('<a>','<a href="/">').replace('<img ','<img loading="lazy" ')
    h=h.replace('<iframe ','<iframe class="bb-yt" ')
    h=re.sub(r'<img loading="lazy" alt="" src="([^"]*/(?:e-0\d|tree|shyokujyu)[^"]*)"',r'<img loading="lazy" class="bb-icon" alt="" src="\1"',h)
    # 連続する「リンク付き画像」はグリッドにまとめる
    h=re.sub(r'((?:\s*<a href="[^"]*"[^>]*>\s*<img [^>]+/>\s*</a>){2,})',lambda m:'<div class="bb-grid">'+m.group(1)+'</div>',h)
    # 連続する画像（リンクなし）もグリッド
    h=re.sub(r'((?:\s*<img loading="lazy" alt=""[^>]+/>){2,})',lambda m:'<div class="bb-grid">'+m.group(1)+'</div>',h)
    return h
toc='\n'.join(f'\t\t\t\t\t<a href="#bbp-{k}">{v["title"]}</a>' for k,v in PG.items())
secs='\n'.join(f'\t\t\t\t<section id="bbp-{k}" class="bb-page">\n\t\t\t\t\t<h2 class="sec__title">{v["title"]}</h2>\n\t\t\t\t\t<div class="bb-page__body">\n{pg_html(v["html"])}\n\t\t\t\t\t</div>\n\t\t\t\t</section>' for k,v in PG.items())
SEC_ABOUT=f"""
				{{block:if-BbParts}}
				<div class="sec__wrap bb__wrap bb-pages__wrap">
					<nav class="bb-toc">
{toc}
					</nav>
{secs}
					<div class="bb-cert">
						<img class="bb-cert__logo" loading="lazy" src="{CDN}logo.png" alt="BOBOBIRD">
						<p class="bb-cert__txt">正規品は100%本物であるという「安心」。<br>アフターフォロー(保証)を受けられることはもちろん、<br>商品をご購入いただけると自動的に植樹プロジェクトにもご参加いただけます。</p>
						<p class="btn__wrap {{select:BtnType}}"><a class="btn" href="{{IndexPageURL}}">BOBOBIRD商品一覧はこちら</a></p>
						<a class="bb-cert__rakuten" href="https://www.rakuten.ne.jp/gold/mikkunnoudedokei/event/bobobird/" target="_blank" rel="noopener"><img loading="lazy" src="{CDN}rakuten.png" alt="楽天市場店"></a>
					</div>
				</div>
				{{/block:if-BbParts}}
"""
def rep(old,new,count=1,nth=None):
    global t
    c=t.count(old)
    assert c==count,(old,c)
    if nth is None: t=t.replace(old,new)
    else:
        idx=-1
        for _ in range(nth+1): idx=t.index(old,idx+1)
        t=t[:idx]+new+t[idx+len(old):]
# slides: first list gets slide markup after 1st SlideImg03 close; second list too
s1=''.join(slide_html(i,src,False) for i,src in enumerate(slides,1))
idx=[m.start() for m in re.finditer(re.escape('{/block:image-SlideImg03}'),t)]
assert len(idx)==2
L=len('{/block:image-SlideImg03}')
t=t[:idx[1]+L]+s1+t[idx[1]+L:]
t=t[:idx[0]+L]+s1+t[idx[0]+L:]
rep('\t\t\t{/block:if-Info}\n','\t\t\t{/block:if-Info}\n'+SEC_BNR)
# index recommend end: the occurrence NOT preceded by RecommendId01 close
key='{/block:if-Recommend}{/block:ShopPublic}'
occ=[m.start() for m in re.finditer(re.escape(key),t)]
good=[o for o in occ if not t[:o].endswith('{/block:text-RecommendId01}')]
assert len(good)==1
o=good[0]+len(key)
t=t[:o]+'\n'+SEC_POP+t[o:]
anc='\t\t\t\t{block:AppsBlog}\n\t\t\t\t<div class="sec__wrap blog__wrap'
assert t.count(anc)==1
t=t.replace(anc,SEC_LIST.lstrip('\n')+'\n'+anc)
rep('\t\t\t\t\t{/block:if-AboutArea06}\n\t\t\t\t</div>\n','\t\t\t\t\t{/block:if-AboutArea06}\n\t\t\t\t</div>\n'+SEC_ABOUT)
rep('\t{/block:Hidden}','\n'.join(metas)+'\n\t{/block:Hidden}')
rep('</head>',CSS+'</head>')
# 元テーマの閉じタグ誤り（FEATURE②）を修正
rep('{/block:image-FeatureImg03}\n\t\t\t\t\t\t{block:image-FeatureImg03}','{/block:image-FeatureImg02}\n\t\t\t\t\t\t{block:image-FeatureImg03}')
# 文字数制限(150000)対策: 行頭/行末の空白・空行・HTMLコメントを削除
t=re.sub(r'<!--(?!\[).*?-->','',t,flags=re.S)
t='\n'.join(l.strip() for l in t.split('\n') if l.strip())+'\n'
t=re.sub(r' alt=""','',t)
t=t.replace('<img loading="lazy" ','<img ')
# CSS内の余分な空白
def _mini(m):
    c=m.group(0)
    c=re.sub(r'\s*([{};:,])\s*',r'\1',c)
    return c
t=re.sub(r'(?s)<!--BOBOBIRD makeshop parts css \(added\)-->\s*<style>.*?</style>',lambda m:m.group(0),t)
t=re.sub(r'(?s)(?<=<style>\n)\.bb__wrap img.*?(?=</style>)',_mini,t)
assert len(t)<150000, len(t)
open(DST,'w').write(t)
print('ok',len(t))
