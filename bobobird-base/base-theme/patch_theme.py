import sys,re
SRC,DST=sys.argv[1],sys.argv[2]
CDN='https://cdn.jsdelivr.net/gh/asdflkj0724-blip/kmk-imgs@38249e1ebd2ef484abbbe3baf5bb3fb302f318b7/bobobird-base/base-theme/img/'
t=open(SRC).read()
metas=['\t<!--BOBOBIRD makeshop parts (added)-->',
 '\t<meta name="if:BbParts" content="1" label="【BOBOBIRD追加】メイクショップ由来パーツを表示">']
def img(name,file,label):
    metas.append(f'\t<meta name="image:Bb{name}" content="" label="【BOBOBIRD追加】{label} ※空欄なら標準画像">')
    return f'{{block:image-Bb{name}}}{{image:Bb{name}}}{{/block:image-Bb{name}}}{{block:not_image-Bb{name}}}{CDN}{file}{{/block:not_image-Bb{name}}}'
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
bn=[('Bnr1','bnr1.jpg','バナー 吉幾三50周年','{BlogPageURL}',False),
    ('Bnr2','bnr2.jpg','バナー 世界の名画','/search?q=%E3%82%AA%E3%83%AA%E3%82%B8%E3%83%8A%E3%83%AB%E6%96%87%E8%A8%80%E5%8F%AF',False),
    ('Bnr3','bnr3.jpg','バナー 長さ調整方法','https://www.youtube.com/watch?v=33VmKJDBWkA&t=6s',True),
    ('Bnr4','bnr4.jpg','バナー 法人様','https://thebase.com/inquiry/bobobird-shopselect-net',True)]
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
rd=[('Read1','read1.jpg','読み物 木製腕時計の魅力','wide'),('Read2','read2.jpg','読み物 正規品と非正規品の違い',''),
    ('Read5','read5.jpg','読み物 セット内容','sq'),('Read3','read3.jpg','読み物 プレゼントに最適',''),('Read4','read4.jpg','読み物 環境へのポリシー','')]
reads='\n'.join(f'\t\t\t\t\t<a class="bb-read {c}" href="{{BlogPageURL}}"><img loading="lazy" src="{img(n,f,l)}" alt="{l[4:]}"></a>' for n,f,l,c in rd)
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
	@media screen and (max-width:767px){
		.bb-pop__list,.bb-cat__list{grid-template-columns:repeat(2,1fr);gap:12px}
		.bb-read__list{grid-template-columns:1fr}
		.bb-read.sq{grid-row:auto}
	}
	</style>
'''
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
rep('\t{/block:Hidden}','\n'.join(metas)+'\n\t{/block:Hidden}')
rep('</head>',CSS+'</head>')
open(DST,'w').write(t)
print('ok',len(t))
