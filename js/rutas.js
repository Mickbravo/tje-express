// =====================================================================
// TJE EXPRESS · rutas.js  (v0.9.14; v0.9.15: foto de la entrega y cursor de botones)
// Módulo "Rutas" para la oficina y el admin (la lógica de RutasJuan, ahora
// dentro de TJE Express):
//   #rutas            → rutas del día elegido, con su avance
//   #rutas/nueva      → armar una ruta: pegar/escribir/subir direcciones,
//                       ubicarlas en el mapa, optimizar el orden y guardar
//   #rutas/r/<id>     → detalle: mapa con paradas numeradas y su estado
// Tablas (SQL 01, ya existían): "rutas" y "entregas". Permisos (SQL 02):
// la oficina hace todo en su empresa; el chofer solo ve y marca las suyas
// (eso es "Mi ruta", en ruta_chofer.js).
// Buscar direcciones: OpenStreetMap (Nominatim), 1 por segundo como pide
// su regla de uso; lo ya buscado se recuerda en este equipo (ahorra datos).
// Para escalar: cambiar a un proveedor propio en config.js (geocoder).
// Optimizar: vecino más cercano + 2-opt, en línea recta desde la bodega.
// =====================================================================
(function () {
  const { escapar: esc, puedeEditar, formatoPatente, numero, pill } = window.TJE_UI;
  const error = (e) => window.TJE.traducirError(e);
  const cfg = window.TJE_CONFIG || {};
  const TILES = cfg.mapaTiles || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const ATRIBUCION = cfg.mapaAtribucion || '&copy; OpenStreetMap';
  const GEOCODER = cfg.geocoder || 'https://nominatim.openstreetmap.org/search';
  const LEAFLET = {
    js: 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js',
    jsHuella: 'sha384-cxOPjt7s7Iz04uaHJceBmS+qpjv2JkIHNVcuOrM+YHwZOmJGBXI00mdUXEq65HTH',
    css: 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css',
    cssHuella: 'sha384-sHL9NAb7lN7rfvG5lfHpm643Xkcjzp4jFvuavGOndn6pjVqS6ny56CAt3nsEVT4H'
  };
  const CENTRO = [-33.45, -70.66];
  const ESTADO_RUTA = { planificada: ['doc-falta', 'Planificada'], en_curso: ['doc-por_vencer', 'En curso'], terminada: ['doc-al_dia', 'Terminada'] };
  const ESTADO_ENTREGA = {
    por_entregar: { color: '#1e90ff', txt: 'Por entregar' },
    entregada: { color: '#2ecc71', txt: 'Entregada' },
    no_entregada: { color: '#ef4444', txt: 'No entregada' },
    revisar: { color: '#f59e0b', txt: 'Revisar' }
  };

  let carga = 0;
  let avisoPendiente = '';
  let fecha = hoy();
  let mapa = null;
  let reloj = null;
  let marcasDetalle = [];   // puntos de la ruta abierta (se cambian al refrescar)

  function hoy() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  const fechaLarga = (f) => new Date(f + 'T12:00:00').toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' });
  const hora = (f) => new Date(f).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false });
  const km1 = (n) => Number(n || 0).toLocaleString('es-CL', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  // ---------- Leaflet (una sola vez; lo comparte con el Mapa general) ----------
  let leafletListo = null;
  function cargarLeaflet() {
    if (window.L) return Promise.resolve();
    if (leafletListo) return leafletListo;
    leafletListo = new Promise((ok, mal) => {
      const css = document.createElement('link');
      css.rel = 'stylesheet'; css.href = LEAFLET.css; css.integrity = LEAFLET.cssHuella; css.crossOrigin = 'anonymous';
      document.head.appendChild(css);
      const s = document.createElement('script');
      s.src = LEAFLET.js; s.integrity = LEAFLET.jsHuella; s.crossOrigin = 'anonymous';
      s.onload = ok;
      s.onerror = () => { leafletListo = null; s.remove(); mal(new Error('No se pudo cargar el mapa. Revisa tu conexión.')); };
      document.head.appendChild(s);
    });
    return leafletListo;
  }
  function nuevoMapa(idLienzo) {
    if (mapa) { mapa.remove(); mapa = null; }
    marcasDetalle = [];
    mapa = L.map(idLienzo).setView(CENTRO, 11);
    L.tileLayer(TILES, { maxZoom: 19, attribution: ATRIBUCION }).addTo(mapa);
    return mapa;
  }
  const iconoNumero = (n, color) => L.divIcon({
    className: 'rut-num', iconSize: [30, 30], iconAnchor: [15, 15],
    html: '<span style="background:' + color + '">' + esc(n) + '</span>'
  });
  const iconoBodega = () => L.divIcon({ className: 'rut-bodega', iconSize: [34, 34], iconAnchor: [17, 17], html: '<span>B</span>' });

  function ponerEstilos() {
    if (document.getElementById('estilos-rutas')) return;
    const st = document.createElement('style');
    st.id = 'estilos-rutas';
    st.textContent = `
.rut-mapa { height: 420px; border-radius: var(--radio); border: 1px solid var(--borde); overflow: hidden; background: #0b1626; }
.rut-mapa .leaflet-pane svg { width: auto; height: auto; flex: initial; }
.rut-num span, .rut-bodega span { display: grid; place-items: center; width: 100%; height: 100%; border-radius: 50%; color: #fff;
  font: 800 13px/1 ui-monospace, Consolas, monospace; border: 2px solid #07111f; box-shadow: 0 1px 6px rgba(0,0,0,.5); }
.rut-bodega span { background: #f5c518; color: #07111f; border-radius: 8px; font-size: 15px; }
.rut-grilla { display: grid; gap: 16px; }
@media (min-width: 1100px) { .rut-grilla { grid-template-columns: minmax(0, 1fr) 440px; align-items: start; } }
.rut-paradas { display: grid; gap: 8px; max-height: 520px; overflow-y: auto; }
.rut-parada { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 10px; background: var(--panel-2, #13233a); border: 1px solid var(--borde); }
.rut-parada .n { flex: none; width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; color: #fff; font-weight: 800; font-size: 13px; }
.rut-parada .t { flex: 1; min-width: 0; display: grid; gap: 2px; }
.rut-parada .t strong { font-size: 15px; overflow-wrap: anywhere; }
.rut-parada .t small { color: var(--texto-2); font-size: 13px; overflow-wrap: anywhere; }
.rut-parada button { flex: none; }
.rut-lista { display: grid; gap: 12px; }
.rut-tarjeta { display: grid; gap: 8px; color: inherit; text-decoration: none; }
.rut-tarjeta:hover { border-color: var(--azul); }
.rut-avance { height: 10px; border-radius: 999px; background: rgba(143,164,190,.18); overflow: hidden; display: flex; }
.rut-avance i { display: block; height: 100%; }
.rut-ahorro { font-size: 15px; }
.rut-ahorro b { color: #6ee7a0; }
.rut-ayuda { font-size: 13px; color: var(--texto-2); margin: 6px 0 0; }
textarea.rut-texto { width: 100%; min-height: 130px; font: inherit; padding: 12px; border-radius: 10px; background: var(--fondo, #07111f);
  color: var(--texto); border: 1px solid var(--borde); resize: vertical; }
.rut-libre:disabled { cursor: not-allowed; }   /* apagado porque no hay nada que hacer (no "esperando") */
.rut-modo-mapa { outline: 3px dashed #f59e0b; outline-offset: -3px; cursor: crosshair; }
`;
    document.head.appendChild(st);
  }

  function detenerReloj() { clearInterval(reloj); reloj = null; }
  // v0.9.18 · Un SOLO reloj a la vez. Antes, cada actualización automática
  // creaba un reloj nuevo sin apagar el anterior: se iban duplicando
  // (2, 4, 8…) y la pantalla parpadeaba en "Cargando…" y gastaba datos.
  // Ahora: se apaga el anterior antes de crear uno, y cada reloj se apaga
  // solo cuando su pantalla ya no está abierta.
  function ponerReloj(tarea, ms, miCarga) {
    detenerReloj();
    const id = setInterval(() => {
      if (!vivo(miCarga) || reloj !== id) { clearInterval(id); if (reloj === id) reloj = null; return; }
      if (!document.hidden) tarea();
    }, ms);
    reloj = id;
  }

  // ------------------------------------------------------------------
  // Punto de entrada
  // ------------------------------------------------------------------
  function pintar(cont, perfil, partes) {
    const miCarga = ++carga;
    detenerReloj();
    if (!puedeEditar(perfil)) return (location.hash = '#ruta');
    ponerEstilos();
    const [a, b] = partes || [];
    if (a === 'nueva') return armarRuta(cont, miCarga);
    if (a === 'r' && b) return detalle(cont, b, miCarga);
    return lista(cont, miCarga);
  }
  const vivo = (miCarga) => miCarga === carga && location.hash.split('/')[0] === '#rutas';
  const mostrarFallo = (cont, e, volver) => {
    cont.innerHTML = '<p class="aviso aviso-error">' + esc(typeof e === 'string' ? e : error(e)) + '</p>' +
      '<a class="btn btn-secundario" href="' + esc(volver || '#rutas') + '">← Volver</a>';
  };

  // ------------------------------------------------------------------
  // LISTA DEL DÍA
  // ------------------------------------------------------------------
  async function lista(cont, miCarga) {
    const aviso = avisoPendiente; avisoPendiente = '';
    cont.innerHTML = '<p class="sub">Cargando…</p>';
    const [rr, re] = await Promise.all([
      TJE.db.from('rutas').select('id, fecha, estado, created_at, ' +
        'bodega:bodegas!rutas_bodega_id_fkey(nombre, color), conductor:conductores!rutas_conductor_id_fkey(nombre), vehiculo:vehiculos!rutas_vehiculo_id_fkey(patente)')
        .eq('fecha', fecha).order('created_at'),
      TJE.db.from('entregas').select('ruta_id, estado, rutas!inner(fecha)').eq('rutas.fecha', fecha).limit(3000)
    ]);
    if (miCarga !== carga) return;
    if (rr.error) return mostrarFallo(cont, rr.error, '#inicio');
    const entregas = re.error ? [] : (re.data || []);
    const rutas = rr.data || [];
    const cuenta = (id, est) => entregas.filter((e) => e.ruta_id === id && (!est || e.estado === est)).length;
    const total = entregas.length;
    const hechas = entregas.filter((e) => e.estado === 'entregada').length;
    const fallidas = entregas.filter((e) => e.estado === 'no_entregada').length;
    const contador = (clase, v, t) => '<div class="doc-contador ' + clase + '"><b>' + esc(v) + '</b><span>' + esc(t) + '</span></div>';

    cont.innerHTML = (aviso ? '<p class="aviso aviso-ok">' + esc(aviso) + '</p>' : '') +
      '<section class="barra-modulo">' +
        '<div><h1 class="titulo-modulo">Rutas</h1><p class="sub">' + esc(fechaLarga(fecha)) + '</p></div>' +
        '<div class="barra-acciones"><a class="btn btn-primario" href="#rutas/nueva">+ Nueva ruta</a></div>' +
      '</section>' +
      '<label class="campo" style="max-width:240px;margin-bottom:14px"><span class="sub">Día</span><input type="date" id="rut-fecha" value="' + esc(fecha) + '"></label>' +
      '<section class="doc-contadores">' +
        contador('', String(rutas.length), rutas.length === 1 ? 'Ruta' : 'Rutas') +
        contador('', String(total), 'Entregas en total') +
        contador('doc-al_dia', String(hechas), 'Entregadas') +
        contador(fallidas ? 'doc-vencido' : '', String(fallidas), 'No entregadas') +
      '</section>' +
      (rutas.length
        ? '<section class="rut-lista" style="margin-top:16px">' + rutas.map((r) => tarjetaRuta(r, cuenta)).join('') + '</section>'
        : '<p class="aviso aviso-atencion" style="margin-top:16px">No hay rutas para este día. Toca <b>+ Nueva ruta</b> para armar una.</p>');

    document.getElementById('rut-fecha').addEventListener('change', (ev) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ev.target.value)) return;
      fecha = ev.target.value;
      lista(cont, ++carga);
    });
    // Se actualiza sola cada 60 s mientras se mira (pocos KB)
    ponerReloj(() => lista(cont, miCarga), 60000, miCarga);
  }

  function tarjetaRuta(r, cuenta) {
    const total = cuenta(r.id);
    const ok = cuenta(r.id, 'entregada'), no = cuenta(r.id, 'no_entregada');
    const e = ESTADO_RUTA[r.estado] || ESTADO_RUTA.planificada;
    const pct = (n) => (total ? (n / total) * 100 : 0);
    return '<a class="panel rut-tarjeta" href="#rutas/r/' + esc(r.id) + '">' +
        '<div class="doc-fila-titulo"><strong>' + (r.vehiculo ? '<span class="placa placa-chica">' + esc(formatoPatente(r.vehiculo.patente)) + '</span> ' : '') +
          esc(r.conductor ? r.conductor.nombre : 'Sin chofer asignado') + '</strong>' + pill(e[0], e[1]) + '</div>' +
        '<p class="sub" style="margin:0">' + (r.bodega ? 'Bodega ' + esc(r.bodega.nombre) + ' · ' : '') + total + (total === 1 ? ' entrega' : ' entregas') +
          ' · <b>' + ok + '</b> entregadas' + (no ? ' · <b style="color:#fca5a5">' + no + '</b> no entregadas' : '') + '</p>' +
        '<div class="rut-avance" aria-hidden="true"><i style="width:' + pct(ok) + '%;background:#2ecc71"></i><i style="width:' + pct(no) + '%;background:#ef4444"></i></div>' +
      '</a>';
  }

  // ------------------------------------------------------------------
  // ARMAR UNA RUTA NUEVA
  // ------------------------------------------------------------------
  // Convierte el texto pegado en paradas. Corta por TAB (Excel) o por ";".
  // Nunca por coma: las direcciones tienen comas.
  //   "Nombre ; Dirección ; Comuna"  o  "Dirección, Comuna"  o  "Dirección"
  function leerLista(texto) {
    return String(texto || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((linea) => {
      const cols = linea.split(/\t|;/).map((c) => c.trim()).filter(Boolean);
      if (cols.length >= 2) return { nombre: cols[0], direccion: cols[1], comuna: cols[2] || '' };
      const partes = linea.split(',').map((c) => c.trim()).filter(Boolean);
      if (partes.length >= 2 && !/\d/.test(partes[partes.length - 1])) return { nombre: '', direccion: partes.slice(0, -1).join(', '), comuna: partes[partes.length - 1] };
      return { nombre: '', direccion: linea, comuna: '' };
    }).filter((p) => p.direccion && p.direccion.length >= 3).slice(0, 150);
  }

  // Buscar una dirección (con memoria en este equipo)
  const MEMORIA = 'tje_geo_v1';
  function memoria() { try { return JSON.parse(localStorage.getItem(MEMORIA) || '{}'); } catch (e) { return {}; } }
  function recordar(clave, valor) {
    try {
      const m = memoria(); m[clave] = valor;
      const claves = Object.keys(m); if (claves.length > 3000) delete m[claves[0]];
      localStorage.setItem(MEMORIA, JSON.stringify(m));
    } catch (e) { /* sin almacenamiento: no pasa nada */ }
  }
  let ultimaBusqueda = 0;
  async function buscarDireccion(texto) {
    const clave = window.TJE_UI.normalizar(texto);
    const m = memoria();
    if (m[clave]) return m[clave];
    const espera = ultimaBusqueda + 1100 - Date.now();   // máximo 1 por segundo
    if (espera > 0) await new Promise((r) => setTimeout(r, espera));
    ultimaBusqueda = Date.now();
    const url = GEOCODER + '?format=jsonv2&limit=1&countrycodes=cl&viewbox=-71.05,-33.15,-70.40,-33.80&q=' + encodeURIComponent(texto);
    const resp = await fetch(url, { headers: { 'Accept-Language': 'es' } });
    if (!resp.ok) throw new Error('El buscador de direcciones respondió ' + resp.status + '. Espera un minuto y reintenta.');
    const datos = await resp.json();
    const r = datos && datos[0] ? { lat: Number(datos[0].lat), lng: Number(datos[0].lon), texto: String(datos[0].display_name || '').split(',').slice(0, 3).join(',') } : null;
    if (r && r.lat > -34.5 && r.lat < -32.5 && r.lng > -71.8 && r.lng < -70) { recordar(clave, r); return r; }
    return null;
  }
  const consultaDe = (p) => [p.direccion, p.comuna, 'Santiago, Chile'].filter(Boolean).join(', ');

  // Distancia en línea recta (km) y optimización (vecino más cercano + 2-opt)
  function distancia(a, b) {
    const R = 6371, rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
  }
  function largo(inicio, lista) {
    let t = 0, prev = inicio;
    lista.forEach((p) => { if (prev) t += distancia(prev, p); prev = p; });
    return t;
  }
  function optimizarOrden(inicio, puntos) {
    const restantes = puntos.slice();
    let ruta = [];
    let actual = inicio || restantes[0];
    while (restantes.length) {
      let mejor = 0, mejorD = Infinity;
      restantes.forEach((p, i) => { const d = distancia(actual, p); if (d < mejorD) { mejorD = d; mejor = i; } });
      actual = restantes.splice(mejor, 1)[0];
      ruta.push(actual);
    }
    let mejoro = true, vueltas = 0;
    while (mejoro && vueltas++ < 50) {
      mejoro = false;
      for (let i = 0; i < ruta.length - 1; i++) {
        for (let j = i + 1; j < ruta.length; j++) {
          const nueva = ruta.slice(0, i).concat(ruta.slice(i, j + 1).reverse(), ruta.slice(j + 1));
          if (largo(inicio, nueva) < largo(inicio, ruta) - 0.0001) { ruta = nueva; mejoro = true; }
        }
      }
    }
    return ruta;
  }

  async function armarRuta(cont, miCarga) {
    cont.innerHTML = '<p class="sub">Cargando…</p>';
    const [rb, rc, rv] = await Promise.all([
      TJE.db.from('bodegas').select('id, empresa_id, nombre, direccion, lat, lng, color').eq('activa', true).order('nombre'),
      TJE.db.from('conductores').select('id, empresa_id, nombre').eq('estado', 'activo').order('nombre'),
      TJE.db.from('vehiculos').select('id, empresa_id, patente, marca, modelo, estado').order('patente'),
      cargarLeaflet().catch(() => null)
    ]);
    if (miCarga !== carga) return;
    const fallo = rb.error || rc.error || rv.error;
    if (fallo) return mostrarFallo(cont, fallo);
    const bodegas = rb.data || [];
    if (!bodegas.length) return mostrarFallo(cont, 'Primero registra una bodega en Ajustes (es el punto de partida de la ruta).', '#ajustes');
    if (!window.L) return mostrarFallo(cont, 'No se pudo cargar el mapa. Revisa tu conexión y vuelve a intentar.');

    const paradas = [];   // { nombre, direccion, comuna, lat, lng, estado: 'pendiente'|'ok'|'no' , texto }
    let inicio = null;    // punto de partida (bodega)
    let ubicando = -1;    // índice de la parada que se está poniendo a mano en el mapa
    let buscando = false;
    let kmAntes = null;
    const capas = { marcas: [], linea: null, bodega: null };
    const opcion = (v, t, sel) => '<option value="' + esc(v) + '"' + (sel ? ' selected' : '') + '>' + esc(t) + '</option>';

    cont.innerHTML =
      '<a class="volver" href="#rutas">← Rutas</a>' +
      '<section class="barra-modulo"><div><h1 class="titulo-modulo">Nueva ruta</h1>' +
        '<p class="sub">1) Datos · 2) Direcciones · 3) Ubicar en el mapa · 4) Optimizar · 5) Guardar</p></div></section>' +
      '<div class="rut-grilla">' +
        '<div style="display:grid;gap:16px">' +
          '<section class="panel formulario" style="max-width:none">' +
            '<div class="campos">' +
              '<div class="campo"><label for="n-fecha">Fecha *</label><input id="n-fecha" type="date" value="' + esc(fecha < hoy() ? hoy() : fecha) + '"></div>' +
              '<div class="campo"><label for="n-bodega">Bodega (partida) *</label><select id="n-bodega">' +
                bodegas.map((b, i) => opcion(b.id, b.nombre, i === 0)).join('') + '</select><p class="rut-ayuda" id="n-bodega-ayuda"></p></div>' +
              '<div class="campo"><label for="n-chofer">Chofer</label><select id="n-chofer"></select></div>' +
              '<div class="campo"><label for="n-veh">Camioneta</label><select id="n-veh"></select></div>' +
            '</div>' +
          '</section>' +
          '<section class="panel">' +
            '<h2>Direcciones</h2>' +
            '<textarea class="rut-texto" id="n-texto" placeholder="Pega aquí la lista (desde WhatsApp o Excel), una entrega por línea. Ejemplos:\nAv. Pajaritos 1234, Maipú\nJuan Pérez; Los Aromos 456; Pudahuel\nVicuña Mackenna 7110, La Florida"></textarea>' +
            '<div class="man-acciones" style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px">' +
              '<button type="button" class="btn btn-secundario" id="n-agregar">Agregar a la lista</button>' +
              '<label class="btn btn-secundario" style="cursor:pointer">Subir archivo .csv<input type="file" id="n-archivo" accept=".csv,.txt" hidden></label>' +
            '</div>' +
            '<p class="rut-ayuda">Formato libre: "Dirección, Comuna" o "Nombre; Dirección; Comuna" (Excel pega con tabulaciones y también sirve). Máximo 150 por ruta.</p>' +
          '</section>' +
        '</div>' +
        '<section class="panel" style="display:grid;gap:12px">' +
          '<div class="doc-fila-titulo"><h2 style="margin:0">Paradas <span class="sub" id="n-cuenta"></span></h2>' +
            '<button type="button" class="btn btn-secundario btn-chico" id="n-vaciar" hidden>Vaciar</button></div>' +
          '<div class="rut-paradas" id="n-paradas"><p class="sub" style="margin:0">Aún no hay paradas.</p></div>' +
        '</section>' +
      '</div>' +
      '<section class="panel" style="margin-top:16px;display:grid;gap:12px">' +
        '<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">' +
          '<button type="button" class="btn btn-primario" id="n-buscar" disabled>Buscar en el mapa</button>' +
          '<button type="button" class="btn btn-secundario" id="n-optimizar" disabled>Optimizar orden</button>' +
          '<span class="sub" id="n-estado" role="status"></span>' +
        '</div>' +
        '<p class="rut-ahorro" id="n-ahorro" hidden></p>' +
        '<div class="rut-mapa" id="n-mapa" role="region" aria-label="Mapa de la ruta"></div>' +
        '<p class="rut-ayuda">Puntos azules: ubicadas · naranjos: no encontradas (toca "Ubicar" y luego el lugar en el mapa) · B: bodega. ' +
          'Los km son en línea recta (aprox.).</p>' +
      '</section>' +
      '<p id="n-mensaje" class="aviso aviso-error" role="alert" hidden style="margin-top:16px"></p>' +
      '<div class="acciones"><a class="btn btn-secundario" href="#rutas">Cancelar</a>' +
        '<button type="button" class="btn btn-primario" id="n-guardar" disabled>Guardar ruta</button></div>';

    const $ = (x) => document.getElementById(x);
    nuevoMapa('n-mapa');
    const estado = (t) => { $('n-estado').textContent = t; };
    const avisar = (t) => { $('n-mensaje').textContent = t; $('n-mensaje').hidden = !t; };

    // ----- Datos: bodega, chofer y camioneta de la misma empresa -----
    const bodegaElegida = () => bodegas.find((b) => b.id === $('n-bodega').value);
    async function cambiarBodega() {
      const b = bodegaElegida();
      const emp = b.empresa_id;
      $('n-chofer').innerHTML = opcion('', 'Sin asignar (se puede elegir después)', true) +
        (rc.data || []).filter((c) => c.empresa_id === emp).map((c) => opcion(c.id, c.nombre)).join('');
      $('n-veh').innerHTML = opcion('', 'Sin asignar', true) +
        (rv.data || []).filter((v) => v.empresa_id === emp).map((v) => opcion(v.id, formatoPatente(v.patente) + (v.marca ? ' · ' + v.marca + ' ' + (v.modelo || '') : '') +
          (v.estado && v.estado !== 'operativo' ? ' (no operativa)' : ''))).join('');
      inicio = null;
      if (b.lat != null && b.lng != null) {
        inicio = { lat: Number(b.lat), lng: Number(b.lng) };
        $('n-bodega-ayuda').textContent = 'Partida: ' + (b.direccion || 'ubicación guardada') + '.';
      } else if (b.direccion) {
        $('n-bodega-ayuda').textContent = 'Buscando la ubicación de la bodega…';
        try {
          const r = await buscarDireccion(b.direccion + ', Santiago, Chile');
          if (r) {
            inicio = { lat: r.lat, lng: r.lng };
            // Se guarda en la bodega para no volver a buscarla
            TJE.db.from('bodegas').update({ lat: r.lat, lng: r.lng }).eq('id', b.id).then(() => { b.lat = r.lat; b.lng = r.lng; });
            $('n-bodega-ayuda').textContent = 'Partida: ' + r.texto + ' (ubicación guardada en la bodega).';
          } else $('n-bodega-ayuda').textContent = 'No encontré la dirección de la bodega. Toca "Ubicar bodega" y luego su lugar en el mapa.';
        } catch (e) { $('n-bodega-ayuda').textContent = 'No se pudo buscar la bodega (' + e.message + ').'; }
      } else {
        $('n-bodega-ayuda').innerHTML = 'Esta bodega no tiene dirección. <button type="button" class="btn btn-secundario btn-chico" id="n-ubicar-bodega">Ubicar bodega en el mapa</button>';
        $('n-ubicar-bodega').addEventListener('click', () => { ubicando = 'bodega'; $('n-mapa').classList.add('rut-modo-mapa'); estado('Toca en el mapa dónde está la bodega.'); });
      }
      kmAntes = null;
      dibujar(true);
    }
    $('n-bodega').addEventListener('change', cambiarBodega);

    // ----- Lista de paradas -----
    function agregar(lista) {
      if (!lista.length) return avisar('No se entendió ninguna dirección. Escribe una por línea (ej: "Av. Pajaritos 1234, Maipú").');
      avisar('');
      const espacio = 150 - paradas.length;
      lista.slice(0, espacio).forEach((p) => paradas.push(Object.assign({ estado: 'pendiente', lat: null, lng: null }, p)));
      if (lista.length > espacio) avisar('Se agregaron solo ' + espacio + ' (máximo 150 paradas por ruta).');
      $('n-texto').value = '';
      kmAntes = null;
      pintarParadas();
      dibujar(true);
    }
    $('n-agregar').addEventListener('click', () => agregar(leerLista($('n-texto').value)));
    $('n-archivo').addEventListener('change', (ev) => {
      const f = ev.target.files[0];
      if (!f) return;
      const lector = new FileReader();
      lector.onload = (e) => agregar(leerLista(e.target.result));
      lector.readAsText(f);
      ev.target.value = '';
    });
    $('n-vaciar').addEventListener('click', () => {
      if (!confirm('¿Quitar todas las paradas de la lista?')) return;
      paradas.length = 0; kmAntes = null; pintarParadas(); dibujar(true);
    });

    function pintarParadas() {
      const caja = $('n-paradas');
      const ok = paradas.filter((p) => p.estado === 'ok').length;
      const no = paradas.filter((p) => p.estado === 'no').length;
      const pend = paradas.filter((p) => p.estado === 'pendiente').length;
      $('n-cuenta').textContent = paradas.length ? '(' + paradas.length + ' · ' + ok + ' ubicadas' + (no ? ' · ' + no + ' sin ubicar' : '') + ')' : '';
      $('n-vaciar').hidden = !paradas.length;
      $('n-buscar').disabled = buscando || !pend;
      $('n-optimizar').disabled = buscando || ok < 2;
      $('n-guardar').disabled = buscando || !paradas.length;
      ['n-buscar', 'n-optimizar', 'n-guardar'].forEach((x) => $(x).classList.toggle('rut-libre', !buscando));
      if (!paradas.length) { caja.innerHTML = '<p class="sub" style="margin:0">Aún no hay paradas.</p>'; return; }
      caja.innerHTML = paradas.map((p, i) => {
        const color = p.estado === 'ok' ? '#1e90ff' : p.estado === 'no' ? '#f59e0b' : '#64748b';
        const nota = p.estado === 'ok' ? (p.texto || 'Ubicada') : p.estado === 'no' ? 'No encontrada: toca "Ubicar" y luego el lugar en el mapa' : 'Por buscar';
        return '<div class="rut-parada"><span class="n" style="background:' + color + '">' + (i + 1) + '</span>' +
          '<span class="t"><strong>' + esc(p.direccion + (p.comuna ? ', ' + p.comuna : '')) + '</strong>' +
            '<small>' + (p.nombre ? esc(p.nombre) + ' · ' : '') + esc(nota) + '</small></span>' +
          (p.estado !== 'ok' ? '<button type="button" class="btn btn-secundario btn-chico" data-ubicar="' + i + '">Ubicar</button>' : '') +
          '<button type="button" class="btn btn-secundario btn-chico" data-quitar="' + i + '" aria-label="Quitar parada ' + (i + 1) + '">✕</button></div>';
      }).join('');
      caja.querySelectorAll('[data-quitar]').forEach((b) => b.addEventListener('click', () => {
        paradas.splice(Number(b.dataset.quitar), 1); kmAntes = null; pintarParadas(); dibujar(false);
      }));
      caja.querySelectorAll('[data-ubicar]').forEach((b) => b.addEventListener('click', () => {
        ubicando = Number(b.dataset.ubicar);
        $('n-mapa').classList.add('rut-modo-mapa');
        $('n-mapa').scrollIntoView({ behavior: 'smooth', block: 'center' });
        estado('Toca en el mapa dónde queda la parada ' + (ubicando + 1) + '.');
      }));
    }

    // Poner a mano (parada no encontrada o bodega sin ubicación)
    mapa.on('click', (ev) => {
      if (ubicando === -1) return;
      if (ubicando === 'bodega') {
        inicio = { lat: ev.latlng.lat, lng: ev.latlng.lng };
        const b = bodegaElegida();
        TJE.db.from('bodegas').update({ lat: inicio.lat, lng: inicio.lng }).eq('id', b.id).then(() => { b.lat = inicio.lat; b.lng = inicio.lng; });
        $('n-bodega-ayuda').textContent = 'Partida puesta a mano en el mapa (guardada en la bodega).';
      } else if (paradas[ubicando]) {
        Object.assign(paradas[ubicando], { lat: ev.latlng.lat, lng: ev.latlng.lng, estado: 'ok', texto: 'Puesta a mano en el mapa' });
      }
      ubicando = -1;
      $('n-mapa').classList.remove('rut-modo-mapa');
      estado('');
      kmAntes = null;
      pintarParadas();
      dibujar(false);
    });

    // Buscar las pendientes (1 por segundo)
    $('n-buscar').addEventListener('click', async () => {
      buscando = true; avisar('');
      pintarParadas();
      const pendientes = paradas.filter((p) => p.estado === 'pendiente');
      let n = 0;
      for (const p of pendientes) {
        if (!vivo(miCarga)) return;
        n++;
        estado('Buscando ' + n + ' de ' + pendientes.length + '…');
        try {
          let r = await buscarDireccion(consultaDe(p));
          if (!r && p.comuna) r = await buscarDireccion(p.direccion + ', Chile');
          if (r) Object.assign(p, { lat: r.lat, lng: r.lng, estado: 'ok', texto: r.texto }); else p.estado = 'no';
        } catch (e) {
          avisar(e.message || 'No se pudo usar el buscador de direcciones. Revisa la conexión.');
          break;
        }
        pintarParadas();
        dibujar(false);
      }
      buscando = false;
      const no = paradas.filter((p) => p.estado === 'no').length;
      estado(no ? no + ' sin encontrar: ubícalas a mano o corrige la dirección.' : 'Todas ubicadas ✓');
      pintarParadas();
      dibujar(true);
    });

    // Optimizar
    $('n-optimizar').addEventListener('click', () => {
      const ok = paradas.filter((p) => p.estado === 'ok');
      const resto = paradas.filter((p) => p.estado !== 'ok');
      const antes = largo(inicio, ok);
      const mejor = optimizarOrden(inicio, ok);
      const despues = largo(inicio, mejor);
      paradas.length = 0;
      paradas.push(...mejor, ...resto);
      kmAntes = { antes, despues };
      const ahorro = antes > 0 ? Math.round((1 - despues / antes) * 100) : 0;
      $('n-ahorro').hidden = false;
      $('n-ahorro').innerHTML = 'Recorrido: ' + esc(km1(antes)) + ' km en el orden de la lista → <b>' + esc(km1(despues)) + ' km optimizado</b>' +
        (ahorro > 0 ? ' (<b>−' + ahorro + ' %</b>)' : ' (ya estaba en buen orden)') + (resto.length ? '. Las ' + resto.length + ' sin ubicar quedan al final.' : '.');
      pintarParadas();
      dibujar(true);
    });

    function dibujar(encuadrar) {
      if (!mapa) return;
      capas.marcas.forEach((m) => mapa.removeLayer(m)); capas.marcas = [];
      if (capas.linea) { mapa.removeLayer(capas.linea); capas.linea = null; }
      if (capas.bodega) { mapa.removeLayer(capas.bodega); capas.bodega = null; }
      if (!kmAntes) $('n-ahorro').hidden = true;
      const puntos = [];
      if (inicio) { capas.bodega = L.marker([inicio.lat, inicio.lng], { icon: iconoBodega(), title: 'Bodega' }).addTo(mapa); puntos.push([inicio.lat, inicio.lng]); }
      paradas.forEach((p, i) => {
        if (p.lat == null) return;
        const m = L.marker([p.lat, p.lng], { icon: iconoNumero(i + 1, '#1e90ff'), title: (i + 1) + '. ' + p.direccion }).addTo(mapa)
          .bindPopup('<b>' + (i + 1) + '. ' + esc(p.direccion) + '</b>' + (p.nombre ? '<br>' + esc(p.nombre) : ''));
        capas.marcas.push(m);
        puntos.push([p.lat, p.lng]);
      });
      if (puntos.length >= 2 && kmAntes) capas.linea = L.polyline(puntos, { color: '#f5c518', weight: 3, opacity: 0.8 }).addTo(mapa);
      if (encuadrar && puntos.length) {
        if (puntos.length === 1) mapa.setView(puntos[0], 14); else mapa.fitBounds(puntos, { padding: [40, 40], maxZoom: 16 });
      }
    }

    // Guardar
    $('n-guardar').addEventListener('click', async () => {
      avisar('');
      const f = $('n-fecha').value;
      const b = bodegaElegida();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return avisar('Elige la fecha de la ruta.');
      if (!paradas.length) return avisar('Agrega al menos una dirección.');
      const sinUbicar = paradas.filter((p) => p.estado !== 'ok').length;
      if (sinUbicar && !confirm(sinUbicar + (sinUbicar === 1 ? ' parada no está ubicada' : ' paradas no están ubicadas') +
        ' en el mapa. Se guardarán en "Revisar" (el chofer igual las verá con su dirección). ¿Guardar igual?')) return;
      const btn = $('n-guardar');
      btn.disabled = true; btn.textContent = 'Guardando…';
      try {
        const { data: ruta, error: e1 } = await TJE.db.from('rutas').insert({
          empresa_id: b.empresa_id, bodega_id: b.id, fecha: f,
          conductor_id: $('n-chofer').value || null, vehiculo_id: $('n-veh').value || null
        }).select('id').single();
        if (e1 || !ruta) throw e1 || new Error('sin respuesta');
        const filas = paradas.map((p, i) => ({
          empresa_id: b.empresa_id, ruta_id: ruta.id, orden: i + 1,
          nombre: p.nombre || null, direccion: p.direccion, comuna: p.comuna || null,
          lat: p.lat, lng: p.lng, estado: p.estado === 'ok' ? 'por_entregar' : 'revisar'
        }));
        const { error: e2 } = await TJE.db.from('entregas').insert(filas);
        if (e2) {
          await TJE.db.from('rutas').delete().eq('id', ruta.id);   // sin paradas no sirve: se deshace
          throw e2;
        }
        fecha = f;
        avisoPendiente = 'Ruta guardada ✓ (' + filas.length + (filas.length === 1 ? ' entrega' : ' entregas') + ')';
        location.hash = '#rutas/r/' + ruta.id;
      } catch (e) {
        btn.disabled = false; btn.textContent = 'Guardar ruta';
        avisar(error(e));
      }
    });

    await cambiarBodega();
    pintarParadas();
  }

  // Entregas de una ruta (con la foto; si el SQL 12 aún no se ejecuta, sin ella)
  async function consultaEntregas(id) {
    const cols = 'id, orden, nombre, direccion, comuna, lat, lng, estado, entregada_at, motivo';
    const r = await TJE.db.from('entregas').select(cols + ', foto_path').eq('ruta_id', id).order('orden');
    if (r.error && /foto_path/.test(String(r.error.message || ''))) return TJE.db.from('entregas').select(cols).eq('ruta_id', id).order('orden');
    return r;
  }
  async function verFoto(boton, ruta) {
    boton.disabled = true;
    const { data, error: err } = await TJE.db.storage.from('entregas').createSignedUrl(ruta, 300);
    boton.disabled = false;
    if (err || !data) return alert('No se pudo abrir la foto: ' + (err ? error(err) : 'sin respuesta'));
    window.open(data.signedUrl, '_blank', 'noopener');
  }
  function activarFotos(caja) {
    caja.querySelectorAll('[data-foto]').forEach((b) => b.addEventListener('click', () => verFoto(b, b.dataset.foto)));
  }

  // ------------------------------------------------------------------
  // DETALLE DE UNA RUTA
  // ------------------------------------------------------------------
  async function detalle(cont, id, miCarga, soloDatos) {
    if (!soloDatos) cont.innerHTML = '<p class="sub">Cargando…</p>';
    const [rr, re, rc, rv] = await Promise.all([
      TJE.db.from('rutas').select('id, empresa_id, fecha, estado, conductor_id, vehiculo_id, created_at, ' +
        'bodega:bodegas!rutas_bodega_id_fkey(nombre, lat, lng), conductor:conductores!rutas_conductor_id_fkey(nombre), vehiculo:vehiculos!rutas_vehiculo_id_fkey(patente, marca, modelo)')
        .eq('id', id).maybeSingle(),
      consultaEntregas(id),
      soloDatos ? Promise.resolve({ data: null }) : TJE.db.from('conductores').select('id, empresa_id, nombre').eq('estado', 'activo').order('nombre'),
      soloDatos ? Promise.resolve({ data: null }) : TJE.db.from('vehiculos').select('id, empresa_id, patente').order('patente'),
      soloDatos ? Promise.resolve() : cargarLeaflet().catch(() => null)
    ]);
    if (miCarga !== carga) return;
    if (rr.error || re.error) return soloDatos ? null : mostrarFallo(cont, rr.error || re.error);
    if (!rr.data) return mostrarFallo(cont, 'No se encontró esta ruta (puede haber sido eliminada).');
    const r = rr.data;
    const ent = re.data || [];
    const de = (e) => ent.filter((x) => x.estado === e).length;
    const total = ent.length, ok = de('entregada'), no = de('no_entregada'), rev = de('revisar');
    const est = ESTADO_RUTA[r.estado] || ESTADO_RUTA.planificada;

    // Al refrescar solo se cambian la lista y los puntos (el mapa no se mueve)
    if (soloDatos && document.getElementById('d-paradas')) {
      document.getElementById('d-resumen').innerHTML = resumen();
      document.getElementById('d-paradas').innerHTML = listaParadas();
      activarFotos(document.getElementById('d-paradas'));
      const borrar = document.getElementById('d-borrar');
      if (borrar && ok + no) { borrar.disabled = true; borrar.title = 'Ya tiene entregas marcadas'; }
      marcas();
      return;
    }
    const aviso = avisoPendiente; avisoPendiente = '';
    const opcion = (v, t, sel) => '<option value="' + esc(v) + '"' + (sel ? ' selected' : '') + '>' + esc(t) + '</option>';
    function resumen() {
      return pill(est[0], est[1]) + ' · ' + total + (total === 1 ? ' entrega' : ' entregas') + ' · <b>' + ok + '</b> ' + (ok === 1 ? 'entregada' : 'entregadas') +
        (no ? ' · <b style="color:#fca5a5">' + no + '</b> no ' + (no === 1 ? 'entregada' : 'entregadas') : '') + (rev ? ' · <b style="color:#f5d24b">' + rev + '</b> por revisar' : '') +
        ' · ' + (total - ok - no) + ' pendientes';
    }
    function listaParadas() {
      if (!ent.length) return '<p class="sub" style="margin:0">Esta ruta no tiene paradas.</p>';
      return ent.map((e) => {
        const s = ESTADO_ENTREGA[e.estado] || ESTADO_ENTREGA.por_entregar;
        const extra = e.estado === 'entregada' && e.entregada_at ? ' · ' + hora(e.entregada_at)
          : e.estado === 'no_entregada' ? (e.motivo ? ' · ' + e.motivo : '') + (e.entregada_at ? ' · ' + hora(e.entregada_at) : '')
          : e.estado === 'revisar' ? ' · sin ubicar en el mapa' : '';
        return '<div class="rut-parada"><span class="n" style="background:' + s.color + '">' + e.orden + '</span>' +
          '<span class="t"><strong>' + esc(e.direccion + (e.comuna ? ', ' + e.comuna : '')) + '</strong>' +
          '<small>' + (e.nombre ? esc(e.nombre) + ' · ' : '') + esc(s.txt + extra) + '</small></span>' +
          (e.foto_path ? '<button type="button" class="btn btn-secundario btn-chico" data-foto="' + esc(e.foto_path) + '">Ver foto</button>' : '') + '</div>';
      }).join('');
    }

    cont.innerHTML = (aviso ? '<p class="aviso aviso-ok">' + esc(aviso) + '</p>' : '') +
      '<a class="volver" href="#rutas">← Rutas</a>' +
      '<section class="barra-modulo"><div><h1 class="titulo-modulo">Ruta del ' + esc(fechaLarga(r.fecha)) + '</h1>' +
        '<p class="sub" id="d-resumen">' + resumen() + '</p></div>' +
        '<div class="barra-acciones"><button type="button" class="btn btn-secundario" id="d-actualizar">Actualizar</button></div></section>' +
      '<div class="rut-grilla">' +
        '<div class="rut-mapa" id="d-mapa" style="height:520px" role="region" aria-label="Mapa de la ruta"></div>' +
        '<section class="panel" style="display:grid;gap:12px">' +
          '<div class="campos" style="grid-template-columns:1fr 1fr">' +
            '<div class="campo"><label for="d-chofer">Chofer</label><select id="d-chofer">' + opcion('', 'Sin asignar', !r.conductor_id) +
              (rc.data || []).filter((c) => c.empresa_id === r.empresa_id).map((c) => opcion(c.id, c.nombre, c.id === r.conductor_id)).join('') + '</select></div>' +
            '<div class="campo"><label for="d-veh">Camioneta</label><select id="d-veh">' + opcion('', 'Sin asignar', !r.vehiculo_id) +
              (rv.data || []).filter((v) => v.empresa_id === r.empresa_id).map((v) => opcion(v.id, formatoPatente(v.patente), v.id === r.vehiculo_id)).join('') + '</select></div>' +
          '</div>' +
          '<p class="rut-ayuda" id="d-guardado" role="status">' + (r.bodega ? 'Parte en la bodega ' + esc(r.bodega.nombre) + '. ' : '') +
            'El chofer asignado la verá en "Mi ruta".</p>' +
          '<div class="rut-paradas" id="d-paradas">' + listaParadas() + '</div>' +
          '<div style="display:flex;justify-content:flex-end">' +
            '<button type="button" class="btn btn-secundario btn-peligro" id="d-borrar"' + (ok + no ? ' disabled title="Ya tiene entregas marcadas"' : '') + '>Eliminar ruta</button></div>' +
        '</section>' +
      '</div>' +
      '<p class="rut-ayuda">La lista se actualiza sola cada 30 s mientras la miras. Verde: entregada · rojo: no entregada · azul: por entregar · naranjo: revisar.</p>';

    const $ = (x) => document.getElementById(x);
    if (window.L) {
      nuevoMapa('d-mapa');
      const puntos = [];
      if (r.bodega && r.bodega.lat != null) {
        L.marker([r.bodega.lat, r.bodega.lng], { icon: iconoBodega(), title: 'Bodega ' + r.bodega.nombre }).addTo(mapa);
        puntos.push([r.bodega.lat, r.bodega.lng]);
      }
      ent.filter((e) => e.lat != null).forEach((e) => puntos.push([e.lat, e.lng]));
      if (puntos.length >= 2) L.polyline(puntos, { color: '#f5c518', weight: 3, opacity: 0.7 }).addTo(mapa);
      if (puntos.length === 1) mapa.setView(puntos[0], 14); else if (puntos.length) mapa.fitBounds(puntos, { padding: [40, 40], maxZoom: 16 });
      marcas();
    } else {
      $('d-mapa').innerHTML = '<p class="sub" style="padding:16px">No se pudo cargar el mapa. La lista de paradas sigue disponible.</p>';
    }
    function marcas() {
      if (!mapa || !window.L) return;
      marcasDetalle.forEach((m) => mapa.removeLayer(m)); marcasDetalle = [];
      ent.filter((e) => e.lat != null).forEach((e) => {
        const s = ESTADO_ENTREGA[e.estado] || ESTADO_ENTREGA.por_entregar;
        marcasDetalle.push(L.marker([e.lat, e.lng], { icon: iconoNumero(e.orden, s.color), title: e.orden + '. ' + e.direccion }).addTo(mapa)
          .bindPopup('<b>' + e.orden + '. ' + esc(e.direccion) + '</b><br>' + esc(s.txt) + (e.motivo ? ' · ' + esc(e.motivo) : '')));
      });
    }

    // Cambiar chofer o camioneta (se guarda al elegir)
    const guardarAsignacion = async () => {
      $('d-guardado').textContent = 'Guardando…';
      const { error: err } = await TJE.db.from('rutas').update({ conductor_id: $('d-chofer').value || null, vehiculo_id: $('d-veh').value || null }).eq('id', r.id);
      $('d-guardado').textContent = err ? 'No se pudo guardar: ' + error(err) : 'Asignación guardada ✓';
    };
    $('d-chofer').addEventListener('change', guardarAsignacion);
    $('d-veh').addEventListener('change', guardarAsignacion);
    activarFotos($('d-paradas'));
    $('d-actualizar').addEventListener('click', () => detalle(cont, id, miCarga, true));
    $('d-borrar').addEventListener('click', async () => {
      if (!confirm('¿Eliminar esta ruta y sus ' + total + ' paradas? No se puede deshacer.')) return;
      $('d-borrar').disabled = true;
      const { error: err } = await TJE.db.from('rutas').delete().eq('id', r.id);
      if (err) { $('d-borrar').disabled = false; return alert(error(err)); }
      avisoPendiente = 'Ruta eliminada';
      location.hash = '#rutas';
    });
    ponerReloj(() => detalle(cont, id, miCarga, true), 30000, miCarga);
  }

  window.TJE_MODULOS = window.TJE_MODULOS || {};
  window.TJE_MODULOS.rutas = { pintar, leerLista, optimizarOrden, largo };
})();
