// =====================================================================
// TJE EXPRESS · config.js
// Datos de conexión a Supabase y versión visible de la app.
// La clave "publishable" es PÚBLICA por diseño: los datos están
// protegidos por las reglas RLS de la base de datos.
// ⚠️ NUNCA pegar aquí la Secret key ni la service_role.
// =====================================================================
window.TJE_CONFIG = {
  version: '0.9.10',
  supabaseUrl: 'https://nlokvinfcydhllkcpobe.supabase.co',
  supabaseKey: 'sb_publishable_UGcwKQrhz5ERI65LnZbfFQ_ql6WFCkm',
  // Mapa general (v0.9.6): cuadros del mapa. Para el piloto, OpenStreetMap
  // (exige mostrar su crédito). Antes del primer cliente externo: cambiar
  // aquí a un proveedor con plan propio, sin tocar js/mapa.js.
  mapaTiles: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  mapaAtribucion: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
};
