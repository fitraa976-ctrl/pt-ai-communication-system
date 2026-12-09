// Alamat project Supabase dan kunci publik.
// Kunci publik (publishable) memang boleh ada di halaman web:
// semua aturan akses dijalankan di database (Row Level Security).
// JANGAN pernah menaruh kunci "service_role" / "secret" di sini.
window.APP_CONFIG = {
  supabaseUrl: "https://lfnblavykfvktipgmwip.supabase.co",
  supabaseKey: "sb_publishable_McuRLYrx3-FaNHSzXX3F4w_ItM9myYI",
  emailDomain: "pt-ai.local",
  appName: "PT AI Energi Nusantara",
  // Kunci publik notifikasi (VAPID). Kunci pasangannya yang rahasia hanya ada di server (Supabase Vault).
  pushPublicKey: "BFMf7BcdTElrnpMUdpr8hWsj213rZENhdoF5ODx-cO7LXd0PPVjj8IbJO3jP-JwB654NmafO7ODlftrdLburzjQ",
};
