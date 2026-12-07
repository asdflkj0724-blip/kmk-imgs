// Stripe から届く支払いの知らせを受け取る（Supabase Edge Functions）。
// 配置：supabase functions deploy stripe-webhook --no-verify-jwt
// 秘密の値：supabase secrets set STRIPE_SECRET_KEY=sk_... STRIPE_WEBHOOK_SECRET=whsec_...
// （SUPABASE_URL と SUPABASE_SERVICE_ROLE_KEY は Supabase が自動で入れる）
import Stripe from 'npm:stripe@17';
import { handleEvent, restBilling } from './handler.mjs';

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY') ?? '', {
  httpClient: Stripe.createFetchHttpClient(),
});
const crypto = Stripe.createSubtleCryptoProvider();
const db = restBilling({
  url: Deno.env.get('SUPABASE_URL') ?? '',
  key: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
});

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  const signature = req.headers.get('Stripe-Signature');
  const body = await req.text();
  let event;
  try {
    // Stripe から本当に届いたものかを、署名で確かめる（確かめられないものは何もしない）
    event = await stripe.webhooks.constructEventAsync(
      body, signature ?? '', Deno.env.get('STRIPE_WEBHOOK_SECRET') ?? '', undefined, crypto,
    );
  } catch (_e) {
    return new Response('bad signature', { status: 400 });
  }
  try {
    const result = await handleEvent(event, {
      getSubscription: (id: string) => stripe.subscriptions.retrieve(id),
      findUserByCustomer: db.findUserByCustomer,
      updateBilling: db.updateBilling,
    });
    console.log(event.type, event.id, result.action);
    return Response.json({ received: true, action: result.action });
  } catch (e) {
    console.error(event.type, event.id, e);
    // 500 を返すと、Stripe があとで送り直してくれる
    return new Response('error', { status: 500 });
  }
});
