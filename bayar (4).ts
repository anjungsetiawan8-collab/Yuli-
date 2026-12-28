import { createClient } from 'npm:@supabase/supabase-js@2';
const k=Deno.env.get('SUPABASE_SECRET_KEYS');
const db=createClient(Deno.env.get('SUPABASE_URL')!,k?JSON.parse(k).default:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type'};
// Dipanggil Midtrans saat status pembayaran berubah
async function notifikasi(n){
  const mentah=n.order_id+n.status_code+n.gross_amount+(Deno.env.get('MIDTRANS_SIGNATURE_KEY')||Deno.env.get('MIDTRANS_SERVER_KEY'));
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-512',new TextEncoder().encode(mentah))),b=>b.toString(16).padStart(2,'0')).join('');
  if(hash!==n.signature_key)return new Response('tanda tangan salah',{status:403});
  const s=n.transaction_status;
  if(s==='settlement'||(s==='capture'&&n.fraud_status==='accept')){
    const r=await db.from('pesanan').update({status:'aktif'}).eq('id',n.order_id).neq('status','aktif');
    if(r.error&&r.error.code!=='22P02')return new Response('coba lagi',{status:500});
  }else if(['deny','cancel','expire'].includes(s)){
    await db.from('pesanan').update({status:'ditolak'}).eq('id',n.order_id).eq('status','menunggu');
  }
  return new Response('ok');
}
Deno.serve(async req=>{
  if(req.method==='OPTIONS')return new Response('ok',{headers});
  try{
    const isi=await req.json();
    if(isi.signature_key)return await notifikasi(isi);
    const nama=String(isi.nama??'').trim();
    const{data:p,error}=await db.from('pesanan').insert({nama,paket:isi.paket}).select('id,token,harga').single();
    if(error)throw error;
    const host=Deno.env.get('MIDTRANS_PRODUKSI')==='true'?'app.midtrans.com':'app.sandbox.midtrans.com';
    const r=await fetch(`https://${host}/snap/v1/transactions`,{method:'POST',
      headers:{Authorization:'Basic '+btoa(Deno.env.get('MIDTRANS_SERVER_KEY')+':'),'Content-Type':'application/json',Accept:'application/json'},
      body:JSON.stringify({transaction_details:{order_id:p.id,gross_amount:p.harga},
        enabled_payments:['gopay','other_qris'],customer_details:{first_name:nama},
        callbacks:{finish:Deno.env.get('SITE_URL')}})});
    const j=await r.json();
    if(!r.ok)throw new Error(JSON.stringify(j));
    return Response.json({token:p.token,url:j.redirect_url},{headers});
  }catch(e){console.error(e);return Response.json({error:'gagal'},{status:400,headers})}
});
