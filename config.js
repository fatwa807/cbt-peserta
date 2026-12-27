// =====================================================
// KONFIGURASI WEBSITE PESERTA CBT
// Edit nilai di bawah ini sebelum upload ke GitHub
// =====================================================

window.CBT_PUBLIC_CONFIG = {
  // 1. Project URL Supabase (sudah terisi sesuai proyek Anda)
  SUPABASE_URL: "https://uocolkwfnptolvpikqcx.supabase.co",

  // 2. Tempel Publishable key (sb_publishable_...) atau Legacy anon public key
  // (Sama persis dengan yang Anda pasang di config.js Panel Admin)
  // PENTING: JANGAN PERNAH menempel Secret key / service_role key di sini!
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_lmEns5G7PdpELgfMHp8wHw_4E4F3wuh",

  // 3. Tempel Client Key Midtrans (ambil dari Midtrans -> Pengaturan -> Access Keys)
  // Saat masih uji coba, gunakan Client Key Sandbox (awalan SB-Mid-client-...)
  // PENTING: JANGAN menempel Server Key di sini!
  MIDTRANS_CLIENT_KEY: "SB-Mid-client-~QfSIxpr2eQO62x2M~xrkQVr",

  // 4. Mode Midtrans:
  // false = Sandbox (uji coba gratis)
  // true  = Production (pembayaran asli, ubah nanti saat sudah live)
  MIDTRANS_IS_PRODUCTION: false,

  // 5. Tombol Login Google (ubah ke true hanya jika Google OAuth sudah diaktifkan di Supabase Auth)
  ENABLE_GOOGLE_LOGIN: false
};
