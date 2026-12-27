# Website Peserta CBT

Website peserta untuk sistem Tryout / CBT yang terhubung langsung dengan Supabase dan Midtrans Snap (+ cadangan QRIS manual).

## Langkah Cepat Sebelum Deploy

1. Buka file `config.js` dan isi 2 kunci berikut:
   - `SUPABASE_PUBLISHABLE_KEY` (sama dengan `config.js` pada Panel Admin)
   - `MIDTRANS_CLIENT_KEY` (Client Key Sandbox dari Dashboard Midtrans -> Pengaturan -> Access Keys)
2. Upload seluruh file ini ke repositori GitHub baru khusus Website Peserta.
3. Hubungkan repositori ke Cloudflare Workers (Deploy command: `npx wrangler deploy`).
4. Setelah website aktif, salin URL website peserta ke kolom `PUBLIC_SITE_URL` di `config.js` Panel Admin.

## Beralih ke Mode Pembayaran Asli (Production) Nanti
1. Di `config.js` Website Peserta: ganti `MIDTRANS_CLIENT_KEY` dengan Client Key Production dan ubah `MIDTRANS_IS_PRODUCTION: true`.
2. Di Supabase Edge Function Secrets: perbarui `MIDTRANS_SERVER_KEY`, `MIDTRANS_SIGNATURE_SECRET_KEY`, dan ubah `MIDTRANS_IS_PRODUCTION` menjadi `true`.
3. Di Dashboard Midtrans mode Production: daftarkan Payment Notification URL yang sama (`https://uocolkwfnptolvpikqcx.supabase.co/functions/v1/midtrans-webhook`).
