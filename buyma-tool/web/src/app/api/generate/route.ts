/**
 * 拡張機能から商品データを受け取り、AI で日本語の商品名・説明文を作って、販売価格を計算し、履歴に保存する。
 */
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { getRequestUser } from '@/lib/auth';
import { json, preflight } from '@/lib/http';
import { fxFor, getAllowance, getProfile, settingsFor } from '@/lib/account';
import { ProductSchema, colorsAndSizes, knownBrand, sourceText, withBrandFirst } from '@/lib/product';

const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
import { AiRefusalError, composeDescription, generateListing } from '@/lib/ai';
import { basePriceOf, calculatePrice } from '@/lib/pricing';
import { autoFixText, checkListing, fixChineseTerms, fitTitle } from '@/lib/listingRules';
import { costUsd } from '@/lib/cost';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { CURRENCY_LABELS, normalizeCurrency } from '@/lib/fx';
import { usesShipping } from '@/lib/priceExpr';
import { decideShipping, shippingLabel } from '@/lib/shipping';
import { calculateMercariPrice, composeMercariDescription, fitMercariTitle, mercariPriceError, mercariShipping } from '@/lib/mercari';

export const OPTIONS = preflight;
export const maxDuration = 60;

const Body = z.object({
  product: ProductSchema,
  templateId: z.string().uuid().optional(),
  instruction: z.string().max(1000).optional(),
  /** 価格を手で決めたいとき（商品と同じ通貨） */
  costCny: z.number().positive().optional(),
  /** 拡張機能で入れた「＋○円」。あれば「表示価格＋○円」で計算する */
  addJpy: z.number().min(0).max(1_000_000).optional(),
  /** 拡張機能で入れた計算式（例：×1.3+2000）。あれば、表示価格（円）をこの式で計算する */
  priceExpr: z.string().max(60).optional(),
});

export async function POST(req: Request) {
  const user = await getRequestUser(req);
  if (!user) return json(req, { error: 'ログインしてください' }, 401);

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json(req, { error: '送られてきた商品データの形が正しくありません' }, 400);
  const { product, templateId, instruction, costCny, addJpy, priceExpr } = parsed.data;
  if (!product.title) return json(req, { error: '商品名がないため作れません。スクショで補ってください' }, 400);

  const profile = await getProfile(user.id);
  const allowance = await getAllowance(profile);
  if (!allowance.allowed) return json(req, { error: allowance.reason, allowance }, 402);

  const db = supabaseAdmin();
  let tq = db.from('templates').select('body').eq('user_id', user.id);
  tq = templateId ? tq.eq('id', templateId) : tq.eq('is_default', true);
  const { data: template } = await tq.limit(1).maybeSingle();

  let result;
  try {
    result = await generateListing(product, instruction, undefined, profile.writing_tone === 'casual' ? 'casual' : 'polite');
  } catch (e) {
    if (e instanceof AiRefusalError) return json(req, { error: e.message }, 422);
    if (e instanceof Anthropic.RateLimitError) return json(req, { error: '混み合っています。少し待ってからもう一度お試しください' }, 503);
    if (e instanceof Anthropic.APIError) {
      console.error('Claude API error', e.status, e.message);
      return json(req, { error: 'うまく作れませんでした。時間をおいてお試しください' }, 502);
    }
    throw e;
  }
  // 根拠のない誇大表現（「高級」など）は、警告ではなく自動で消す
  // 中国語が残っていたら日本語に直す（色・サイズの原文 → AI が付けた日本語、よく残る用語 → 決まった日本語）
  const zhPairs = [...result.generated.colors, ...result.generated.sizes];
  const zhFixed: string[] = [];
  const fixZh = (t: string) => {
    const r = fixChineseTerms(t, zhPairs);
    zhFixed.push(...r.replaced);
    return r.text;
  };
  const gen = {
    ...result.generated,
    title: fixZh(result.generated.title),
    // 見出し【商品について】はこちらで付けるので、AI が付けてしまったら外す
    description: fixZh(result.generated.description).replace(/^\s*【商品について】\s*/, ''),
    sizeNote: fixZh(result.generated.sizeNote),
    material: fixZh(result.generated.material),
    colors: result.generated.colors.map((c) => ({ ...c, ja: fixZh(c.ja) })),
    sizes: result.generated.sizes.map((c) => ({ ...c, ja: fixZh(c.ja) })),
  };
  const fixedTitle = autoFixText(gen.title, true);
  const fixedBody = autoFixText(gen.description);
  // ブランドがはっきりわかる商品（公式旗艦店・仕様の品牌）は、商品名の先頭にブランド名を置く
  const brand = knownBrand(product);
  const brandName = (gen.brand || brand).trim();
  const g = {
    ...gen,
    brand: brandName,
    title: fitTitle(brand ? withBrandFirst(fixedTitle.text, gen.brand && norm(gen.brand).includes(norm(brand)) ? gen.brand : brand) : fixedTitle.text),
    description: fixedBody.text,
  };
  const removedWords = Array.from(new Set([...fixedTitle.removed, ...fixedBody.removed]));
  const fixes = removedWords.length ? [`根拠のない表現（${removedWords.map((w) => `「${w}」`).join('')}）を自動で消しました`] : [];
  const zhList = Array.from(new Set(zhFixed));
  if (zhList.length) fixes.push(`中国語の言葉を日本語に直しました（${zhList.join('、')}）`);
  const description = composeDescription(g, template?.body ?? '');

  // 価格：手で入れた値 → 商品の一番高い価格（幅があるとき）の順に使う
  const cny = costCny ?? basePriceOf(product.price);
  const currency = normalizeCurrency(product.price?.currency || 'CNY');
  const fx = currency ? await fxFor(profile, currency) : null;
  // 送料の区分（計算式の「送料」）：商品名 → カテゴリ → AI の判断の順で決める
  const ship = decideShipping(g.title, g.category, gen.shippingSize);
  let breakdown = null;
  let priceError: string | null = null;
  let priceCalc: { expr: string; c: number; x: number; roundTo: number } | null = null;
  if (!currency) {
    priceError = `通貨（${product.price?.currency ?? '不明'}）に対応していません。価格を確認・修正してください`;
  } else if (cny && fx) {
    try {
      const base = settingsFor(profile);
      const s = priceExpr
        ? { ...base, profitMode: 'expr' as const, priceExpr }
        : addJpy === undefined
          ? base
          : { ...base, profitMode: 'fixed' as const, addJpy: Math.round(addJpy) };
      if (s.profitMode === 'expr') priceCalc = { expr: s.priceExpr, c: cny, x: cny * fx.rate, roundTo: s.roundTo };
      breakdown = calculatePrice(cny, fx.rate, s, ship.jpy);
    } catch (e) {
      // 送料が決められなかったとき（ShippingUnknownError）も、その説明をそのまま出す（拡張機能で赤く表示）
      priceError = (e as Error).message;
    }
  } else {
    priceError = !fx
      ? `${CURRENCY_LABELS[currency]}の為替レートがまだありません。設定で固定レートを入れてください`
      : '仕入れ値がわかりません';
  }

  // メルカリ用（同じ読み取り・同じ AI の結果から作る。仕入れて手元にある商品を出品する前提）
  const mShip = mercariShipping(ship.jpy);
  let mBreakdown = null;
  let mPriceError: string | null = priceError;
  if (currency && cny && fx) {
    try {
      const base = settingsFor(profile);
      const s = priceExpr
        ? { ...base, profitMode: 'expr' as const, priceExpr }
        : addJpy === undefined
          ? base
          : { ...base, profitMode: 'fixed' as const, addJpy: Math.round(addJpy) };
      mBreakdown = calculateMercariPrice(cny, fx.rate, s, ship.jpy, mShip.jpy);
      mPriceError = mercariPriceError(mBreakdown.salePriceJpy);
    } catch (e) {
      mPriceError = (e as Error).message;
    }
  }
  const mercariTitle = fitMercariTitle(autoFixText(fixZh(gen.mercariTitle || g.title), true).text);
  const mercari = {
    title: brand && !norm(mercariTitle).includes(norm(brand)) ? fitMercariTitle(`${brand} ${mercariTitle}`) : mercariTitle,
    description: composeMercariDescription(g),
    priceJpy: mBreakdown && !mPriceError ? mBreakdown.salePriceJpy : null,
    breakdown: mBreakdown,
    priceError: mPriceError,
    priceWarning: mBreakdown?.warning || null,
    category: fixZh(gen.mercariCategory || ''),
    condition: '新品、未使用',
    shippingMethod: mShip.method,
    shippingJpy: mShip.jpy,
    shippingKnown: mShip.known,
  };

  const issues = checkListing({ title: g.title, description, sourceText: sourceText(product) });
  const fallbackCs = colorsAndSizes(product);
  const colors = g.colors.length ? g.colors.map((c) => c.ja) : fallbackCs.colors;
  const sizes = g.sizes.length ? g.sizes.map((s) => s.ja) : fallbackCs.sizes;

  const { data: listing, error } = await db
    .from('listings')
    .insert({
      user_id: user.id,
      source: product.source,
      item_id: product.itemId || null,
      source_url: product.url || null,
      raw: product,
      title_ja: g.title,
      description_ja: description,
      colors,
      sizes,
      image_urls: product.images,
      price_jpy: breakdown?.salePriceJpy ?? null,
      cost_cny: cny,
      cost_currency: currency ?? 'CNY',
      brand: g.brand || null,
      category: g.category || null,
      fx_rate: fx?.rate ?? null,
      price_breakdown: breakdown,
      issues,
    })
    .select('id')
    .single();
  if (error || !listing) return json(req, { error: '保存に失敗しました' }, 500);

  await db.from('usage_events').insert({
    user_id: user.id,
    kind: 'generate',
    listing_id: listing.id,
    model: result.model,
    input_tokens: result.usage.input_tokens + (result.usage.cache_read_input_tokens ?? 0),
    output_tokens: result.usage.output_tokens,
    cost_usd: costUsd(result.model, result.usage),
  });

  return json(req, {
    listing: {
      id: listing.id,
      title: g.title,
      description,
      priceJpy: breakdown?.salePriceJpy ?? null,
      breakdown,
      priceError,
      // 送料の区分（拡張機能で選び直すと、その場で価格を計算し直す）
      shipping: { jpy: ship.jpy, label: shippingLabel(ship.jpy), by: ship.by, used: !!(priceCalc && usesShipping(priceCalc.expr)) },
      priceCalc,
      priceWarning: breakdown?.warning || null,
      colors,
      sizes,
      images: product.images,
      issues,
      cautions: g.cautions,
      missing: g.missing ?? [],
      fixes,
      category: g.category,
      brand: g.brand,
      material: g.material,
      sizeNote: g.sizeNote ?? '',
      shippingMethod: profile.shipping_method ?? '',
      currency,
      mercari,
    },
    allowance: { ...allowance, used: allowance.used + 1, remaining: Math.max(0, allowance.remaining - 1) },
  });
}
