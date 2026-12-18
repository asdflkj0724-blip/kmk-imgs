import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireSession } from '../../session';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { MappingSchema, PageStockSchema, REASON_LABELS, STATUS_LABELS, computeRows, isPreorder, type PageStock } from '@/lib/stock';
import { deleteItem, saveMapping } from '../actions';

const ERRORS: Record<string, string> = {
  broken: '対応表を読み込めませんでした。お手数ですが、一度削除してから登録し直してください。',
  bad_product: 'BUYMA の商品番号は、数字か、BUYMA の商品ページの URL（https://www.buyma.com/item/12345678/）を入れてください。',
  dup_axis: '「BUYMA の色」「BUYMA のサイズ」は、それぞれ1つの項目にだけ選べます。',
  too_long: 'BUYMA での名前は100文字以内にしてください。',
  save: '保存できませんでした。時間をおいてもう一度お試しください。',
};
const fmt = (s: string | null) => (s ? new Date(s).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' }) : '—');
const img = (u: string) => (u.startsWith('//') ? `https:${u}` : u);

/** 色・サイズ1つごとに、タオバオでの在庫の合計（最後に読んだとき） */
function stockByValue(stock: PageStock | null) {
  const map = new Map<string, number | null>();
  if (!stock) return map;
  for (const s of stock.skus) {
    for (const pv of s.propPath.split(';').filter(Boolean)) {
      const prev = map.get(pv);
      map.set(pv, prev === null || s.quantity === null ? null : (prev ?? 0) + s.quantity);
    }
  }
  return map;
}

export default async function StockItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { user } = await requireSession();
  const { id } = await params;
  const q = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { data: item } = await supabaseAdmin()
    .from('stock_items')
    .select('id, source, title, source_url, buyma_product_id, mapping, last_checked, last_checked_at, last_sent_at')
    .eq('id', id)
    .eq('user_id', user.id)
    .maybeSingle();
  if (!item) notFound();

  const m = MappingSchema.safeParse(item.mapping);
  const s = PageStockSchema.safeParse(item.last_checked);
  const stock = s.success ? s.data : null;
  const mapping = m.success ? m.data : { props: [], fixed: { color: '', size: '' } };
  const counts = stockByValue(stock);
  const preview = stock ? computeRows(stock, mapping) : null;
  const hasColor = mapping.props.some((p) => p.buymaType === 'color');
  const hasSize = mapping.props.some((p) => p.buymaType === 'size');

  let notice: string | null = null;
  if (q.error) notice = ERRORS[q.error] ?? 'うまくいきませんでした。';
  if (q.saved) notice = '保存しました。下の「BUYMA に送る在庫（予定）」で確かめてください。';

  return (
    <>
      <p className="small">
        <Link href="/dashboard/stock">← 在庫チェックの一覧</Link>
      </p>
      <h1>{item.title || '（名前なし）'}</h1>
      <p className="small muted">
        {item.source === 'tmall' ? '天猫' : 'タオバオ'}・商品ページ：
        <a href={item.source_url} target="_blank" rel="noreferrer noopener">
          開く
        </a>
        　最後に読んだ日時：{fmt(item.last_checked_at)}
      </p>
      {notice && <p className="notice">{notice}</p>}

      <form action={saveMapping}>
        <input type="hidden" name="id" value={item.id} />
        <div className="card">
          <h2>BUYMA の商品</h2>
          <label htmlFor="buyma_product">BUYMA の商品番号（または商品ページの URL）</label>
          <input id="buyma_product" name="buyma_product" type="text" autoComplete="off" defaultValue={item.buyma_product_id ?? ''} placeholder="例：https://www.buyma.com/item/12345678/" />
          <p className="hint">BUYMA の出品中の商品ページを開いたときの、アドレスの数字です。</p>
        </div>

        {mapping.props.map((p) => (
          <div className="card" key={p.pid} style={{ marginTop: 16 }}>
            <h2>タオバオの項目「{p.name}」</h2>
            <label htmlFor={`type_${p.pid}`}>BUYMA のどれに当たりますか？</label>
            <select id={`type_${p.pid}`} name={`type_${p.pid}`} defaultValue={p.buymaType}>
              <option value="color">BUYMA の色</option>
              <option value="size">BUYMA のサイズ</option>
              <option value="">使わない</option>
            </select>
            <div className="table-wrap" style={{ marginTop: 8 }}>
              <table>
                <thead>
                  <tr>
                    <th>タオバオでの名前</th>
                    <th>在庫（前回）</th>
                    <th>BUYMA での名前</th>
                    <th>BUYMA に出さない</th>
                  </tr>
                </thead>
                <tbody>
                  {p.values.map((v) => {
                    const qty = counts.get(`${p.pid}:${v.vid}`);
                    return (
                      <tr key={v.vid}>
                        <td>
                          {v.image && <img className="thumb" src={img(v.image)} alt="" referrerPolicy="no-referrer" />}
                          {v.displayName || v.name}
                          {v.displayName && v.displayName !== v.name && <div className="small muted">{v.name}</div>}
                          {isPreorder(v) && (
                            <div>
                              <span className="badge warn">予約販売 → 在庫なし</span>
                            </div>
                          )}
                        </td>
                        <td className="small">{qty === undefined ? '—' : qty === null ? <span className="warn">不明</span> : qty}</td>
                        <td>
                          <input name={`val_${p.pid}_${v.vid}`} type="text" autoComplete="off" defaultValue={v.buymaValue} aria-label={`${v.displayName || v.name} の BUYMA での名前`} />
                        </td>
                        <td>
                          <input name={`skip_${p.pid}_${v.vid}`} type="checkbox" defaultChecked={v.skip} aria-label={`${v.displayName || v.name} を BUYMA に出さない`} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="hint">
              BUYMA での名前は、BUYMA の出品画面で登録した色・サイズの名前と同じにしてください。タオバオの2つの色を BUYMA の1つの色にまとめるときは、同じ名前を入れます（どちらかに在庫があれば「買付可」になります）。
            </p>
          </div>
        ))}

        {(!hasColor || !hasSize) && (
          <div className="card" style={{ marginTop: 16 }}>
            <h2>タオバオにない項目</h2>
            <p className="small">タオバオに色やサイズの項目がない商品は、BUYMA 側の名前を1つだけ入れてください。</p>
            {!hasColor && (
              <>
                <label htmlFor="fixed_color">BUYMA の色</label>
                <input id="fixed_color" name="fixed_color" type="text" autoComplete="off" defaultValue={mapping.fixed.color} />
              </>
            )}
            {!hasSize && (
              <>
                <label htmlFor="fixed_size">BUYMA のサイズ</label>
                <input id="fixed_size" name="fixed_size" type="text" autoComplete="off" defaultValue={mapping.fixed.size} placeholder="例：FREE" />
              </>
            )}
          </div>
        )}
        {hasColor && <input type="hidden" name="fixed_color" value={mapping.fixed.color} />}
        {hasSize && <input type="hidden" name="fixed_size" value={mapping.fixed.size} />}

        <p style={{ marginTop: 16 }}>
          <button className="btn">保存する</button>
        </p>
      </form>

      <div className="card" style={{ marginTop: 16 }}>
        <h2>BUYMA に送る在庫（予定）</h2>
        <p className="small muted">最後に読んだ在庫と、上の対応表から作ったものです。まだ BUYMA には送っていません。</p>
        {!preview ? (
          <p>まだ在庫を読んでいません。</p>
        ) : preview.problems.length ? (
          <ul className="warn">
            {preview.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        ) : (
          <>
            {preview.notices.length > 0 && (
              <div className="notice notice-warn">
                <strong>お知らせ：次の組み合わせは在庫なしにします</strong>
                <ul className="small">
                  {preview.notices.map((n) => (
                    <li key={n.kind + n.label}>
                      {n.label}：{n.kind === 'preorder' ? '予約販売のため' : '判断できないため'}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>色</th>
                    <th>サイズ</th>
                    <th>BUYMA</th>
                    <th>理由</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((r) => (
                    <tr key={`${r.color}|${r.size}`}>
                      <td>{r.color}</td>
                      <td>{r.size}</td>
                      <td className={r.status === 'available' ? 'ok' : 'error'}>{STATUS_LABELS[r.status]}</td>
                      <td className="small">
                        {REASON_LABELS[r.reason]}
                        {r.reason === 'in_stock' && r.quantity !== null ? `（${r.quantity}）` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      <form action={deleteItem} style={{ marginTop: 24 }}>
        <input type="hidden" name="id" value={item.id} />
        <button className="btn btn-ghost">在庫チェックから外す</button>
        <p className="hint">BUYMA の商品には影響しません。</p>
      </form>
    </>
  );
}
