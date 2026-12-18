import Link from 'next/link';
import { requireSession } from '../session';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { MappingSchema, PageStockSchema, computeRows } from '@/lib/stock';

const ERRORS: Record<string, string> = {
  bad_id: '画面の指定がおかしいようです。',
  not_found: 'その商品は見つかりませんでした（削除された可能性があります）。',
};
const SOURCE_LABELS: Record<string, string> = { taobao: 'タオバオ', tmall: '天猫' };
const fmt = (s: string | null) => (s ? new Date(s).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' }) : '—');

type Item = {
  id: string;
  source: string;
  title: string;
  source_url: string;
  buyma_product_id: string | null;
  mapping: unknown;
  last_checked: unknown;
  last_checked_at: string | null;
  last_sent_at: string | null;
};

export default async function StockPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { user } = await requireSession();
  const q = await searchParams;
  const { data } = await supabaseAdmin()
    .from('stock_items')
    .select('id, source, title, source_url, buyma_product_id, mapping, last_checked, last_checked_at, last_sent_at')
    .eq('user_id', user.id)
    .order('updated_at', { ascending: false })
    .limit(500);
  const items = (data ?? []) as Item[];

  let notice: string | null = null;
  if (q.error) notice = ERRORS[q.error] ?? 'うまくいきませんでした。';
  if (q.deleted) notice = '在庫チェックから外しました。';

  return (
    <>
      <h1>在庫チェック</h1>
      <p className="muted small">
        タオバオ・天猫の商品と、BUYMA の商品の対応表です。商品ページをあなたが開き、拡張機能の「在庫チェック」を押すと、ここに登録されます。タオバオに自動でアクセスすることはありません。
      </p>
      {notice && <p className="notice">{notice}</p>}
      {items.length === 0 ? (
        <div className="card">
          <p>まだ登録された商品はありません。</p>
          <ol className="small">
            <li>タオバオか天猫の商品ページを開く（日本語に翻訳したままで大丈夫です）</li>
            <li>拡張機能「ラク出品」を開き、「在庫チェック」を押す</li>
            <li>「在庫チェックに登録」を押すと、この画面で BUYMA の色・サイズとの対応を決められます</li>
          </ol>
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>商品</th>
                <th>BUYMA の商品番号</th>
                <th>対応表</th>
                <th>最後に読んだ日時</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it) => {
                const m = MappingSchema.safeParse(it.mapping);
                const s = PageStockSchema.safeParse(it.last_checked);
                const problems = m.success && s.success ? computeRows(s.data, m.data).problems : ['対応表を読み込めません'];
                return (
                  <tr key={it.id}>
                    <td>
                      <Link href={`/dashboard/stock/${it.id}`}>{it.title || '（名前なし）'}</Link>
                      <br />
                      <span className="badge">{SOURCE_LABELS[it.source] ?? it.source}</span>
                    </td>
                    <td>{it.buyma_product_id ?? <span className="warn">未登録</span>}</td>
                    <td>{problems.length || !it.buyma_product_id ? <span className="warn">途中</span> : <span className="ok">完了</span>}</td>
                    <td className="small">{fmt(it.last_checked_at)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
