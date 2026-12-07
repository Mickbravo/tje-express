// =====================================================================
// TJE EXPRESS · mapa.js  (v0.9.10: consulta cada 5 s; "Quitar" vuelve a seguir)
// Módulo "Mapa general" para la oficina y el admin.
//   #mapa → dónde está cada camioneta con GPS, con la HORA DEL DATO en grande.
// Lee SOLO la tabla "gps_ultima_posicion" (1 fila por camioneta, < 2 KB).
// Ahorro de datos:
//   - El mapa (Leaflet) se descarga solo al abrir esta pantalla, una vez.
//   - Se actualiza cada 5 s SOLO si la pestaña está a la vista (~0,5 MB/h).
//   - Se pausa solo tras 60 min sin tocar la pantalla (botón "Reanudar").
// El chofer no entra aquí (la base tampoco le deja leer el GPS: RLS).
// =====================================================================
(function () {
  const { escapar: esc, puedeEditar, colorBodega, formatoPatente } = window.TJE_UI;

  // ---------- Ajustes ----------
  const CADA_SEG = 5;           // cada cuánto se pide la última posición (v0.9.10: antes 10)
  const TURNOS_CADA = 12;       // los turnos se piden 1 de cada 12 veces (~1 min)
  const MOVIMIENTO_KMH = 10;    // sobre esto, "En movimiento" (quieto, el GPS marca hasta ~6 km/h)
  const VIVO_SEG = 120;         // hasta 2 min: dato "en vivo" (verde)
  const ANTIGUO_MIN = 15;       // desde 15 min: "dato antiguo" (rojo)
  const PAUSA_MIN = 60;         // minutos sin tocar la pantalla antes de pausar
  const ZONA = 'America/Santiago';
  const CENTRO_SANTIAGO = [-33.45, -70.66];

  // Leaflet 1.9.4 (versión estable). La "huella" (integrity) asegura que el
  // archivo que llega es exactamente el original y no uno alterado.
  const LEAFLET = {
    js: 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js',
    jsHuella: 'sha384-cxOPjt7s7Iz04uaHJceBmS+qpjv2JkIHNVcuOrM+YHwZOmJGBXI00mdUXEq65HTH',
    css: 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css',
    cssHuella: 'sha384-sHL9NAb7lN7rfvG5lfHpm643Xkcjzp4jFvuavGOndn6pjVqS6ny56CAt3nsEVT4H'
  };
  const cfg = window.TJE_CONFIG || {};
  const TILES = cfg.mapaTiles || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const ATRIBUCION = cfg.mapaAtribucion ||
    '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';

  // ---------- Estado de la pantalla ----------
  let carga = 0;              // cada apertura de la pantalla tiene su número
  let mapa = null;
  let marcadores = {};        // vehiculo_id → marcador de Leaflet
  let vehiculos = [];         // camionetas de la(s) empresa(s)
  let choferes = {};          // vehiculo_id → nombre del chofer con turno abierto
  let posiciones = {};        // vehiculo_id → última posición
  let seguir = null;          // vehiculo_id que el mapa va siguiendo
  let arrastrando = false;    // el usuario está moviendo el mapa con el dedo o el mouse
  let reanudar = null;        // { id, en } → volver a seguir sola a esa hora
  const TOLERANCIA_PX = 60;   // un roce menor a esto no corta el seguimiento
  const REANUDAR_SEG = 30;    // tras mover el mapa, vuelve a seguir sola (si hay 1 sola camioneta)
  // Recorrido (v0.9.9): se descarga SOLO al pedirlo, desde "gps_posiciones"
  let recorrido = null;       // { id, modo, linea, capas, km, maxKmh, desde, ultimaHora, ultimoPunto }
  const PARADA_MIN = 5;       // detenida al menos 5 min = parada marcada en el mapa
  const PARADA_METROS = 100;  // "mismo lugar" = dentro de 100 m
  const SALTO_KMH = 150;      // tramos imposibles no suman km
  let ultimaOk = null;        // hora (del equipo) de la última consulta exitosa
  let vuelta = 0;
  let reloj = null;           // temporizador de consultas
  let relojTexto = null;      // temporizador que refresca "hace N s"
  let ultimoToque = Date.now();
  let pausado = false;
  let primeraVista = true;

  // ---------- Utilidades de hora (siempre en hora de Chile) ----------
  const fmtHora = new Intl.DateTimeFormat('es-CL', { timeZone: ZONA, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  const fmtDia = new Intl.DateTimeFormat('es-CL', { timeZone: ZONA, day: '2-digit', month: '2-digit' });
  const horaChile = (f) => fmtHora.format(new Date(f));
  const diaChile = (f) => fmtDia.format(new Date(f));

  function hace(seg) {
    seg = Math.max(0, Math.floor(seg));
    if (seg < 5) return 'recién';
    if (seg < 60) return 'hace ' + seg + ' s';
    const min = Math.floor(seg / 60);
    if (min < 60) return 'hace ' + min + ' min';
    const h = Math.floor(min / 60);
    if (h < 48) return 'hace ' + h + ' h ' + (min % 60) + ' min';
    return 'hace ' + Math.floor(h / 24) + ' días';
  }

  // Edad del dato en segundos (según el reloj de este equipo)
  const edad = (p) => (Date.now() - new Date(p.hora_gps).getTime()) / 1000;

  // Estado de la camioneta y color de la hora
  function estadoDe(p) {
    if (!p) return { clave: 'sin_gps', txt: 'Sin GPS' };
    if (edad(p) >= ANTIGUO_MIN * 60) return { clave: 'antiguo', txt: 'Sin datos recientes' };
    if (Number(p.velocidad_kmh) > MOVIMIENTO_KMH) return { clave: 'movimiento', txt: 'En movimiento' };
    return { clave: 'detenida', txt: 'Detenida' };
  }
  function frescura(p) {
    const s = edad(p);
    if (s < VIVO_SEG) return 'vivo';
    if (s < ANTIGUO_MIN * 60) return 'reciente';
    return 'antiguo';
  }
  const velocidad = (p) => (p.velocidad_kmh == null ? '—' : Math.round(Number(p.velocidad_kmh)) + ' km/h');

  // ---------- Cargar Leaflet (una sola vez) ----------
  let leafletListo = null;
  function cargarLeaflet() {
    if (window.L) return Promise.resolve();
    if (leafletListo) return leafletListo;
    leafletListo = new Promise((ok, mal) => {
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = LEAFLET.css;
      css.integrity = LEAFLET.cssHuella;
      css.crossOrigin = 'anonymous';
      document.head.appendChild(css);
      const s = document.createElement('script');
      s.src = LEAFLET.js;
      s.integrity = LEAFLET.jsHuella;
      s.crossOrigin = 'anonymous';
      s.onload = ok;
      s.onerror = () => { leafletListo = null; s.remove(); mal(new Error('No se pudo cargar el mapa. Revisa tu conexión y presiona Actualizar.')); };
      document.head.appendChild(s);
    });
    return leafletListo;
  }

  // ---------- Estilos propios de esta pantalla (se agregan solo aquí) ----------
  function ponerEstilos() {
    if (document.getElementById('estilos-mapa')) return;
    const st = document.createElement('style');
    st.id = 'estilos-mapa';
    st.textContent = `
.mapa-grilla { display: grid; gap: 16px; }
@media (min-width: 1100px) { .mapa-grilla { grid-template-columns: minmax(0, 1fr) 340px; align-items: start; } }
.mapa-caja { position: relative; border: 1px solid var(--borde); border-radius: var(--radio); overflow: hidden; background: #0b1626; }
.mapa-lienzo { height: 62vh; min-height: 360px; }
@media (min-width: 900px) { .mapa-lienzo { height: calc(100vh - 230px); min-height: 460px; } }
.mapa-oscuro .leaflet-tile-pane { filter: invert(1) hue-rotate(180deg) brightness(.92) contrast(.9) saturate(.6); }
.mapa-caja .leaflet-container { background: #0b1626; font: inherit; }
/* La app achica todos los íconos svg a 22 px; las líneas del mapa usan su tamaño propio */
.mapa-caja .leaflet-pane svg { width: auto; height: auto; flex: initial; }
.mapa-boton-tema { position: absolute; z-index: 500; right: 10px; bottom: 28px; }
.mapa-boton-seguir { position: absolute; z-index: 500; right: 10px; top: 10px; min-height: 48px; font-size: 16px; font-weight: 700; }
.mapa-boton-seguir.activo { border: 2px solid #f5c518; color: #f5c518; }
.mapa-boton-seguir[hidden] { display: none; }
.mapa-boton-seguir.alerta { border: 2px solid #ef4444; color: #fca5a5; }
.mapa-hora-flotante { position: absolute; z-index: 500; left: 10px; bottom: 28px; max-width: calc(100% - 150px);
  background: rgba(7,17,31,.88); border: 1px solid var(--borde); border-radius: 10px; padding: 6px 10px; pointer-events: none; }
.mapa-hora-flotante[hidden] { display: none; }
.mapa-hora-flotante .mapa-hora { font-size: 26px; }
.mapa-hora-flotante .mapa-hora small { font-size: 13px; margin-top: 2px; }
.mapa-hora-flotante .patente { font: 700 13px/1.2 ui-monospace, Consolas, monospace; color: var(--texto-2); }
.mapa-hora-flotante .resumen-rec { margin-top: 4px; font-size: 13px; color: #f5d24b; }
.mapa-rec { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-top: 12px; }
.mapa-rec[hidden] { display: none; }
.mapa-rec .etq-rec { color: var(--texto-2); font-size: 14px; margin-right: 2px; }
.mapa-rec .btn { min-height: 44px; font-weight: 700; }
.mapa-rec .btn.activo { border: 2px solid #f5c518; color: #f5c518; }
.mapa-lista { display: grid; gap: 12px; }
.mapa-tarjeta { cursor: pointer; text-align: left; font: inherit; width: 100%; }
.mapa-tarjeta.elegida { outline: 3px solid #f5c518; outline-offset: 2px; }
.mapa-hora { font: 700 34px/1.1 ui-monospace, "Cascadia Mono", Consolas, monospace; letter-spacing: .02em; }
.mapa-hora small { display: block; font: 600 15px/1.3 var(--fuente); letter-spacing: 0; margin-top: 4px; }
.mapa-hora.vivo { color: #6ee7a0; }
.mapa-hora.reciente { color: #f5d24b; }
.mapa-hora.antiguo { color: #fca5a5; }
.mapa-etq-hora { font-size: 12px; color: var(--texto-2); text-transform: uppercase; letter-spacing: .05em; }
.pill-gps-movimiento { background: rgba(46,204,113,.15); color: #6ee7a0; }
.pill-gps-detenida { background: rgba(30,144,255,.18); color: #8cc4ff; }
.pill-gps-antiguo { background: rgba(239,68,68,.15); color: #fca5a5; }
.mapa-sin-gps { color: var(--texto-2); font-size: 14px; }
.mapa-sin-gps .placa { font-size: 13px; padding: 1px 6px; margin: 2px 4px 2px 0; display: inline-block; }
/* Marcador: punto del color del estado, borde del color de la bodega, patente debajo */
.mapa-marca { background: none; border: none; }
.mapa-marca .punto { width: 22px; height: 22px; margin: 0 auto; border-radius: 50%; border: 4px solid var(--c, #8fa4be);
  background: var(--e, #8fa4be); box-shadow: 0 0 0 2px #07111f, 0 2px 8px rgba(0,0,0,.6); }
.mapa-marca.movimiento .punto { animation: mapa-pulso 1.6s ease-out infinite; }
.mapa-marca .etq { display: block; width: max-content; margin: 4px auto 0; padding: 1px 6px; border-radius: 5px;
  background: #f4f6f8; color: #10151c; border: 2px solid #10151c; font: 700 13px/1.3 ui-monospace, Consolas, monospace; }
.mapa-marca.antiguo .etq { background: #fde2e2; }
@keyframes mapa-pulso { 0% { box-shadow: 0 0 0 2px #07111f, 0 0 0 0 rgba(46,204,113,.7); } 100% { box-shadow: 0 0 0 2px #07111f, 0 0 0 16px rgba(46,204,113,0); } }
.mapa-popup b { font-size: 15px; }
.mapa-popup .mapa-hora { font-size: 24px; }
.mapa-popup .mapa-hora small { font-size: 13px; }
.mapa-caja .leaflet-popup-content-wrapper, .mapa-caja .leaflet-popup-tip { background: var(--panel); color: var(--texto); border: 1px solid var(--borde); }
.mapa-caja .leaflet-container a.leaflet-popup-close-button { color: var(--texto-2); font-size: 22px; width: 28px; height: 28px; }
.mapa-caja .leaflet-control-attribution { font-size: 11px; }
`;
    document.head.appendChild(st);
  }

  // ------------------------------------------------------------------
  // Punto de entrada
  // ------------------------------------------------------------------
  async function pintar(cont, perfil) {
    const miCarga = ++carga;
    if (!puedeEditar(perfil)) return (location.hash = '#turno');
    detener();
    ponerEstilos();
    pausado = false;
    ultimoToque = Date.now();
    ultimaOk = null;
    choferes = {};

    cont.innerHTML =
      '<section class="barra-modulo">' +
        '<div><h1 class="titulo-modulo">Mapa general</h1>' +
          '<p class="sub" id="map-cuenta">Cargando…</p></div>' +
        '<div class="barra-acciones"><button type="button" class="btn btn-secundario" id="map-actualizar">Actualizar</button></div>' +
      '</section>' +
      '<div id="map-aviso" style="margin-top:12px" hidden></div>' +
      '<div class="mapa-rec" id="map-rec" hidden>' +
        '<span class="etq-rec">Recorrido:</span>' +
        '<button type="button" class="btn btn-secundario" data-rec="hora">Última hora</button>' +
        '<button type="button" class="btn btn-secundario" data-rec="hoy">Hoy</button>' +
        '<button type="button" class="btn btn-secundario" data-rec="quitar" hidden>Quitar</button>' +
      '</div>' +
      '<div class="mapa-grilla" style="margin-top:16px">' +
        '<div class="mapa-caja" id="map-caja">' +
          '<div class="mapa-lienzo" id="map-lienzo" role="region" aria-label="Mapa de camionetas"></div>' +
          '<button type="button" class="btn btn-secundario mapa-boton-seguir" id="map-seguir" hidden></button>' +
          '<div class="mapa-hora-flotante" id="map-hora-flotante" hidden aria-live="off"></div>' +

          '<button type="button" class="btn btn-secundario mapa-boton-tema" id="map-tema">Mapa claro</button>' +
        '</div>' +
        '<div class="mapa-lista" id="map-lista"></div>' +
      '</div>' +
      '<p class="sub" style="margin-top:12px">La posición se actualiza sola cada ' + CADA_SEG +
        ' s mientras esta pantalla está a la vista. La hora grande es la hora en que el GPS tomó el dato (hora de Chile).</p>';

    document.getElementById('map-actualizar').addEventListener('click', () => pintar(cont, perfil));
    document.getElementById('map-seguir').addEventListener('click', botonSeguir);
    document.getElementById('map-rec').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-rec]');
      if (!b) return;
      if (b.dataset.rec === 'quitar') return quitarYSeguir();
      verRecorrido(b.dataset.rec);
    });
    prepararTema();

    // Datos fijos de la pantalla: camionetas (una consulta) + Leaflet, en paralelo
    let rv;
    try {
      [rv] = await Promise.all([
        TJE.db.from('vehiculos')
          .select('id, patente, marca, modelo, estado, bodega:bodegas!vehiculos_bodega_id_fkey(nombre, color)')
          .order('patente'),
        cargarLeaflet()
      ]);
    } catch (e) {
      if (miCarga !== carga) return;
      return mostrarError(e.message);
    }
    if (miCarga !== carga) return;
    if (rv.error) return mostrarError(TJE.traducirError(rv.error));
    vehiculos = rv.data || [];

    crearMapa();
    vuelta = 0;
    primeraVista = true;
    await consultar(miCarga);
    if (miCarga !== carga) return;
    arrancarRelojes(miCarga);
  }

  function mostrarError(texto) {
    const c = document.getElementById('map-cuenta');
    if (c) c.textContent = '';
    const a = document.getElementById('map-aviso');
    if (a) { a.hidden = false; a.innerHTML = '<p class="aviso aviso-error">' + esc(texto) + '</p>'; }
  }

  // ---------- Mapa ----------
  function crearMapa() {
    if (mapa) { mapa.remove(); mapa = null; }
    marcadores = {};
    posiciones = {};
    seguir = null;
    reanudar = null;
    arrastrando = false;
    recorrido = null;
    mapa = L.map('map-lienzo', { zoomControl: true, attributionControl: true }).setView(CENTRO_SANTIAGO, 11);
    L.tileLayer(TILES, { maxZoom: 19, attribution: ATRIBUCION }).addTo(mapa);
    // Si el usuario arrastra el mapa, deja de seguir la camioneta
    // Mover el mapa: un roce chico no corta el seguimiento; uno grande lo pausa
    // y, si hay una sola camioneta con GPS, vuelve a seguirla sola en 30 s.
    mapa.on('dragstart', () => { arrastrando = true; reanudar = null; });
    mapa.on('dragend', (ev) => {
      arrastrando = false;
      if (!seguir) return actualizarBotonSeguir();
      if ((ev.distance || 0) < TOLERANCIA_PX) return centrarEn(seguir);
      const id = seguir;
      seguir = null;
      if (Object.keys(posiciones).length === 1) reanudar = { id, en: Date.now() + REANUDAR_SEG * 1000 };
      marcarElegida();
    });
  }

  function prepararTema() {
    const caja = document.getElementById('map-caja');
    const btn = document.getElementById('map-tema');
    let claro = false;
    try { claro = localStorage.getItem('tje_mapa_claro') === '1'; } catch (e) { /* sin almacenamiento: oscuro */ }
    const aplicar = () => {
      caja.classList.toggle('mapa-oscuro', !claro);
      btn.textContent = claro ? 'Mapa oscuro' : 'Mapa claro';
    };
    aplicar();
    btn.addEventListener('click', () => {
      claro = !claro;
      try { localStorage.setItem('tje_mapa_claro', claro ? '1' : '0'); } catch (e) { /* nada */ }
      aplicar();
    });
  }

  // ---------- Consultas ----------
  async function consultar(miCarga) {
    const pedirTurnos = vuelta % TURNOS_CADA === 0;
    vuelta++;
    const pedidos = [
      TJE.db.from('gps_ultima_posicion').select('vehiculo_id, hora_gps, lat, lng, velocidad_kmh')
    ];
    if (pedirTurnos) {
      pedidos.push(TJE.db.from('turnos')
        .select('vehiculo_id, conductor:conductores!turnos_conductor_id_fkey(nombre)')
        .is('fin', null));
    }
    let rp, rt;
    try {
      [rp, rt] = await Promise.all(pedidos);
    } catch (e) {
      rp = { error: e };
    }
    if (miCarga !== carga) return;

    const aviso = document.getElementById('map-aviso');
    if (rp.error) {
      // Sin conexión: se mantiene lo último que llegó, pero se dice claramente
      aviso.hidden = false;
      aviso.innerHTML = '<p class="aviso aviso-atencion">No se pudo actualizar: ' + esc(TJE.traducirError(rp.error).replace(/\.$/, '')) + '. ' +
        (ultimaOk ? 'Lo que ves es lo último recibido a las ' + esc(horaChile(ultimaOk)) + '.' : 'Se reintentará solo.') + '</p>';
      pintarTodo();
      return;
    }
    if (!pausado) { aviso.hidden = true; aviso.innerHTML = ''; }
    ultimaOk = new Date();

    posiciones = {};
    (rp.data || []).forEach((p) => {
      if (isFinite(p.lat) && isFinite(p.lng)) posiciones[p.vehiculo_id] = p;
    });
    if (rt && !rt.error) {
      choferes = {};
      (rt.data || []).forEach((t) => { choferes[t.vehiculo_id] = t.conductor ? t.conductor.nombre : 'Chofer'; });
    }
    moverMarcadores();
    pintarTodo();
    if (primeraVista) {
      encuadrar();
      primeraVista = false;
      // Con una sola camioneta con GPS, el mapa la sigue solo desde el inicio
      const ids = Object.keys(posiciones);
      if (ids.length === 1) { seguir = ids[0]; marcarElegida(); }
    }
  }

  function arrancarRelojes(miCarga) {
    reloj = setInterval(() => {
      if (!vivo(miCarga)) return detener();
      if (document.hidden || pausado) return;
      if (Date.now() - ultimoToque > PAUSA_MIN * 60000) return pausar();
      consultar(miCarga);
    }, CADA_SEG * 1000);
    // "hace N s" avanza cada segundo sin gastar datos
    relojTexto = setInterval(() => {
      if (!vivo(miCarga)) return detener();
      if (!document.hidden) pintarTextos();
    }, 1000);
    document.addEventListener('visibilitychange', alVolver);
    ['pointerdown', 'keydown', 'wheel'].forEach((ev) => document.addEventListener(ev, tocar, { passive: true }));
  }

  // ¿Sigue abierta esta misma pantalla?
  const vivo = (miCarga) => miCarga === carga && !!document.getElementById('map-lienzo') && location.hash.split('/')[0] === '#mapa';

  function detener() {
    clearInterval(reloj);
    clearInterval(relojTexto);
    reloj = relojTexto = null;
    document.removeEventListener('visibilitychange', alVolver);
    ['pointerdown', 'keydown', 'wheel'].forEach((ev) => document.removeEventListener(ev, tocar));
    if (mapa && !document.getElementById('map-lienzo')) { mapa.remove(); mapa = null; }
  }

  // Al volver a la pestaña: consulta de inmediato (no espera el próximo turno)
  function alVolver() {
    if (!document.hidden && !pausado && vivo(carga)) consultar(carga);
  }
  const tocar = () => { ultimoToque = Date.now(); };

  function pausar() {
    pausado = true;
    const aviso = document.getElementById('map-aviso');
    aviso.hidden = false;
    aviso.innerHTML = '<div class="aviso aviso-atencion aviso-lenta"><span>Actualización en pausa: nadie ha tocado la pantalla en ' +
      PAUSA_MIN + ' min (ahorro de datos).</span><button type="button" class="btn btn-secundario" id="map-reanudar">Reanudar</button></div>';
    document.getElementById('map-reanudar').addEventListener('click', () => {
      pausado = false;
      ultimoToque = Date.now();
      aviso.hidden = true;
      aviso.innerHTML = '';
      consultar(carga);
    });
    pintarTextos();
  }

  // ---------- Marcadores con movimiento suave ----------
  function iconoDe(v, p) {
    const est = estadoDe(p);
    const colores = { movimiento: '#2ecc71', detenida: '#1e90ff', antiguo: '#ef4444' };
    return L.divIcon({
      className: 'mapa-marca ' + est.clave,
      html: '<div class="punto" style="--c:' + colorBodega(v.bodega) + ';--e:' + colores[est.clave] + '"></div>' +
        '<span class="etq">' + esc(formatoPatente(v.patente)) + '</span>',
      iconSize: [90, 50],
      iconAnchor: [45, 11],
      popupAnchor: [0, -12]
    });
  }

  function moverMarcadores() {
    vehiculos.forEach((v) => {
      const p = posiciones[v.id];
      let m = marcadores[v.id];
      if (!p) {
        if (m) { mapa.removeLayer(m); delete marcadores[v.id]; }
        return;
      }
      const destino = L.latLng(p.lat, p.lng);
      if (!m) {
        m = L.marker(destino, { icon: iconoDe(v, p), keyboard: true, title: formatoPatente(v.patente) }).addTo(mapa);
        m.bindPopup('', { className: 'mapa-popup', autoPan: false });
        m.on('click', () => elegir(v.id, false));
        marcadores[v.id] = m;
      } else {
        m.setIcon(iconoDe(v, p));
        deslizar(m, destino, v.id);
      }
      if (m.isPopupOpen()) m.setPopupContent(contenidoPopup(v, p));
      alargarRecorrido(v.id, p);
      // Red de seguridad: si la sigue y no se está deslizando, la deja al centro
      if (seguir === v.id && !m._anim && !arrastrando) mapa.panTo(m.getLatLng(), { animate: false });
    });
  }

  // Lleva el marcador al punto nuevo en ~9 s (como Waze). Si el salto es
  // muy grande o la pantalla no está a la vista, salta directo.
  function deslizar(m, destino, id) {
    if (m._anim) cancelAnimationFrame(m._anim);
    const desde = m.getLatLng();
    const metros = desde.distanceTo(destino);
    const sinMovimiento = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (metros < 1) return;
    if (metros > 2000 || document.hidden || sinMovimiento) {
      m.setLatLng(destino);
      if (seguir === id && !arrastrando) mapa.panTo(destino, { animate: false });
      return;
    }
    const dura = (CADA_SEG - 1) * 1000;
    const t0 = performance.now();
    const paso = (t) => {
      const k = Math.min(1, (t - t0) / dura);
      const punto = [desde.lat + (destino.lat - desde.lat) * k, desde.lng + (destino.lng - desde.lng) * k];
      m.setLatLng(punto);
      if (seguir === id && !arrastrando) mapa.panTo(punto, { animate: false }); // el mapa acompaña a la camioneta
      if (k < 1) m._anim = requestAnimationFrame(paso); else m._anim = null;
    };
    m._anim = requestAnimationFrame(paso);
  }

  // Primera vista: encuadra todas las camionetas con GPS
  function encuadrar() {
    const puntos = Object.values(posiciones).map((p) => [p.lat, p.lng]);
    if (puntos.length === 1) mapa.setView(puntos[0], 15);
    else if (puntos.length > 1) mapa.fitBounds(puntos, { padding: [50, 50], maxZoom: 15 });
  }

  // Tocar una camioneta (en la lista o en el mapa): centrar y seguirla
  function elegir(id, desdeLista) {
    seguir = id;
    reanudar = null;
    const m = marcadores[id];
    if (m) {
      mapa.setView(m.getLatLng(), Math.max(mapa.getZoom(), 15), { animate: true });
      const v = vehiculos.find((x) => x.id === id);
      m.setPopupContent(contenidoPopup(v, posiciones[id]));
      m.openPopup();
      if (desdeLista && window.innerWidth < 1100) document.getElementById('map-caja').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    marcarElegida();
  }
  function marcarElegida() {
    document.querySelectorAll('.mapa-tarjeta').forEach((t) => t.classList.toggle('elegida', t.dataset.id === seguir));
    actualizarBotonSeguir();
  }

  // Botón "Seguir camioneta": grande, arriba a la derecha del mapa
  function candidata() {
    const conGps = vehiculos.filter((v) => posiciones[v.id]);
    return conGps.find((v) => estadoDe(posiciones[v.id]).clave === 'movimiento') || conGps[0] || null;
  }
  function actualizarBotonSeguir() {
    const btn = document.getElementById('map-seguir');
    if (!btn) return;
    const v = seguir ? vehiculos.find((x) => x.id === seguir) : candidata();
    btn.hidden = !v;
    if (!v) return;
    const m = marcadores[v.id];
    const fuera = !seguir && m && mapa && !mapa.getBounds().contains(m.getLatLng());
    btn.classList.toggle('activo', !!seguir);
    btn.classList.toggle('alerta', !!fuera);
    const falta = reanudar && reanudar.id === v.id ? Math.max(0, Math.ceil((reanudar.en - Date.now()) / 1000)) : null;
    btn.textContent = seguir ? '✓ Siguiendo ' + formatoPatente(v.patente)
      : (fuera ? '⚠ ' + formatoPatente(v.patente) + ' fuera de la vista · Seguir' : 'Seguir ' + formatoPatente(v.patente)) +
        (falta != null ? ' (sola en ' + falta + ' s)' : '');
    btn.title = seguir ? 'Toca para dejar de seguir' : 'El mapa irá detrás de la camioneta';
  }
  function centrarEn(id) {
    const m = marcadores[id];
    if (m) mapa.panTo(m.getLatLng(), { animate: true });
    actualizarBotonSeguir();
  }
  function botonSeguir() {
    if (seguir) { seguir = null; reanudar = null; marcarElegida(); return; }
    const v = candidata();
    if (v) elegir(v.id, false);
  }

  // ---------- Textos ----------
  function bloqueHora(p) {
    const f = frescura(p);
    const hoy = diaChile(p.hora_gps) === diaChile(new Date());
    const nota = f === 'antiguo' ? ' · dato antiguo, puede estar apagada' : '';
    return '<div class="mapa-hora ' + f + '" data-hora="' + esc(p.hora_gps) + '">' +
        (hoy ? '' : '<span style="font-size:18px">' + esc(diaChile(p.hora_gps)) + ' </span>') +
        esc(horaChile(p.hora_gps)) +
        '<small>' + esc(hace(edad(p)) + nota) + '</small>' +
      '</div>';
  }
  const choferDe = (id) => (choferes[id] ? esc(choferes[id]) : '<span class="sub">Sin turno abierto</span>');

  function contenidoPopup(v, p) {
    if (!v || !p) return '';
    const est = estadoDe(p);
    return '<b>' + esc(formatoPatente(v.patente)) + '</b> · ' + esc(est.txt) +
      '<div class="mapa-etq-hora" style="margin-top:6px">Hora del dato</div>' + bloqueHora(p) +
      '<div style="margin-top:6px">' + esc(velocidad(p)) + ' · ' + choferDe(v.id) + '</div>';
  }

  function tarjeta(v, p) {
    const est = estadoDe(p);
    const modelo = [v.marca, v.modelo].filter(Boolean).join(' ') || 'Camioneta';
    return '<button type="button" class="tarjeta-veh mapa-tarjeta" data-id="' + esc(v.id) + '" style="--c:' + colorBodega(v.bodega) + '">' +
        '<div class="tarjeta-fila">' +
          '<span class="placa">' + esc(formatoPatente(v.patente)) + '</span>' +
          '<span class="pill pill-gps-' + est.clave + '">' + esc(est.txt) + '</span>' +
        '</div>' +
        '<div class="mapa-etq-hora">Hora del dato</div>' +
        bloqueHora(p) +
        '<div class="tarjeta-fila sub"><span>' + esc(velocidad(p)) + '</span><span>' + choferDe(v.id) + '</span></div>' +
        '<div class="tarjeta-fila sub"><span>' + esc(modelo) + '</span><span class="bodega-etq">' + esc(v.bodega ? v.bodega.nombre : 'Sin bodega') + '</span></div>' +
      '</button>';
  }

  function pintarTodo() {
    const lista = document.getElementById('map-lista');
    if (!lista) return;
    const conGps = vehiculos.filter((v) => posiciones[v.id]);
    const sinGps = vehiculos.filter((v) => !posiciones[v.id]);
    lista.innerHTML =
      (conGps.length ? conGps.map((v) => tarjeta(v, posiciones[v.id])).join('')
        : '<p class="aviso aviso-atencion">Ninguna camioneta ha enviado posición todavía.</p>') +
      (sinGps.length
        ? '<div class="panel mapa-sin-gps"><b>Sin GPS (' + sinGps.length + ')</b><br>' +
          sinGps.map((v) => '<span class="placa">' + esc(formatoPatente(v.patente)) + '</span>').join('') + '</div>'
        : '');
    lista.querySelectorAll('.mapa-tarjeta').forEach((b) => b.addEventListener('click', () => elegir(b.dataset.id, true)));
    marcarElegida();
    pintarTextos();
  }

  // Solo refresca los textos que cambian con el tiempo (sin consultar la base)
  function pintarTextos() {
    const cuenta = document.getElementById('map-cuenta');
    if (!cuenta) return;
    if (reanudar && !seguir && !arrastrando && Date.now() >= reanudar.en) {
      const id = reanudar.id;
      reanudar = null;
      if (marcadores[id]) { seguir = id; marcarElegida(); centrarEn(id); }
    }
    pintarHoraFlotante();
    actualizarBotonSeguir();
    const n = Object.keys(posiciones).length;
    cuenta.textContent = (n === 1 ? '1 camioneta con GPS' : n + ' camionetas con GPS') +
      (ultimaOk ? ' · consultado a las ' + horaChile(ultimaOk) : '') +
      (pausado ? ' · en pausa' : '');
    document.querySelectorAll('.mapa-hora[data-hora]').forEach((el) => {
      const p = { hora_gps: el.dataset.hora };
      const f = frescura(p);
      el.classList.remove('vivo', 'reciente', 'antiguo');
      el.classList.add(f);
      const small = el.querySelector('small');
      if (small) small.textContent = hace(edad(p)) + (f === 'antiguo' ? ' · dato antiguo, puede estar apagada' : '');
    });
  }

  // Hora del dato SOBRE el mapa (se ve en la tablet sin bajar la pantalla)
  function pintarHoraFlotante() {
    const caja = document.getElementById('map-hora-flotante');
    if (!caja) return;
    const id = seguir || (Object.keys(posiciones).length === 1 ? Object.keys(posiciones)[0] : null);
    const v = id && vehiculos.find((x) => x.id === id);
    const p = id && posiciones[id];
    if (!v || !p) { caja.hidden = true; return; }
    caja.hidden = false;
    caja.innerHTML = '<div class="patente">' + esc(formatoPatente(v.patente)) + ' · ' + esc(estadoDe(p).txt) + ' · ' + esc(velocidad(p)) + '</div>' +
      bloqueHora(p) + (recorrido && recorrido.id === id ? '<div class="resumen-rec">' + esc(textoResumen()) + '</div>' : '');
    pintarBotonesRecorrido();
  }

  // ------------------------------------------------------------------
  // Recorrido (v0.9.9): línea del camino, paradas y km aproximados
  // ------------------------------------------------------------------
  function camionetaDelRecorrido() {
    if (seguir) return seguir;
    const ids = Object.keys(posiciones);
    if (ids.length === 1) return ids[0];
    const v = candidata();
    return v ? v.id : null;
  }

  function pintarBotonesRecorrido() {
    const caja = document.getElementById('map-rec');
    if (!caja) return;
    const id = recorrido ? recorrido.id : camionetaDelRecorrido();
    caja.hidden = !id;
    caja.querySelectorAll('[data-rec]').forEach((b) => {
      if (b.dataset.rec === 'quitar') b.hidden = !recorrido;
      else b.classList.toggle('activo', !!recorrido && recorrido.modo === b.dataset.rec);
    });
  }

  // Inicio del día en hora de Chile (aunque el equipo tenga otra zona)
  function inicioDelDiaChile() {
    const partes = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: ZONA, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
      .formatToParts(new Date()).filter((x) => x.type !== 'literal').map((x) => [x.type, Number(x.value)]));
    const seg = (partes.hour % 24) * 3600 + partes.minute * 60 + partes.second;
    return new Date(Date.now() - seg * 1000);
  }

  async function verRecorrido(modo) {
    const id = camionetaDelRecorrido();
    if (!id) return;
    const miCarga = carga;
    const desde = modo === 'hoy' ? inicioDelDiaChile() : new Date(Date.now() - 3600 * 1000);
    const aviso = document.getElementById('map-aviso');
    const caja = document.getElementById('map-rec');
    caja.querySelectorAll('button').forEach((b) => (b.disabled = true));
    let filas = [];
    let error = null;
    try {
      // De a 1.000 filas (límite de Supabase por consulta); máximo 6.000
      for (let desdeFila = 0; desdeFila < 6000; desdeFila += 1000) {
        const r = await TJE.db.from('gps_posiciones')
          .select('hora_gps, lat, lng, velocidad_kmh')
          .eq('vehiculo_id', id)
          .gte('hora_gps', desde.toISOString())
          .order('hora_gps', { ascending: true })
          .range(desdeFila, desdeFila + 999);
        if (r.error) { error = r.error; break; }
        filas = filas.concat(r.data || []);
        if (!r.data || r.data.length < 1000) break;
      }
    } catch (e) {
      error = e;
    }
    caja.querySelectorAll('button').forEach((b) => (b.disabled = false));
    if (miCarga !== carga || !mapa) return;
    if (error) {
      aviso.hidden = false;
      aviso.innerHTML = '<p class="aviso aviso-atencion">No se pudo traer el recorrido: ' + esc(TJE.traducirError(error).replace(/\.$/, '')) + '.</p>';
      return;
    }
    // La posición en vivo, si es más nueva, cierra la línea
    const p = posiciones[id];
    if (p && (!filas.length || p.hora_gps > filas[filas.length - 1].hora_gps)) filas.push(p);
    dibujarRecorrido(id, modo, desde, filas);
  }

  function quitarRecorrido() {
    if (recorrido && mapa) recorrido.capas.forEach((c) => mapa.removeLayer(c));
    recorrido = null;
    pintarTextos();
  }

  // Botón "Quitar" (v0.9.10): borra la línea y el mapa vuelve a seguir,
  // solo, la camioneta cuyo recorrido se estaba viendo.
  function quitarYSeguir() {
    const id = recorrido ? recorrido.id : null;
    quitarRecorrido();
    const m = id && marcadores[id];
    if (!m || !mapa) return;
    seguir = id;
    reanudar = null;
    mapa.setView(m.getLatLng(), Math.max(mapa.getZoom(), 15), { animate: true });
    marcarElegida();
  }

  function dibujarRecorrido(id, modo, desde, filas) {
    quitarRecorrido();
    const v = vehiculos.find((x) => x.id === id);
    // Se descartan puntos imposibles (saltos de más de 150 km/h desde el anterior bueno)
    const puntos = [];
    filas.filter((f) => isFinite(f.lat) && isFinite(f.lng)).forEach((f) => {
      if (!puntos.length || !esSalto(puntos[puntos.length - 1], f)) puntos.push(f);
    });
    const capas = [];
    recorrido = { id, modo, desde, capas, km: 0, maxKmh: 0, ultimaHora: null, ultimoPunto: null, inicio: null, linea: null, paradas: 0 };
    if (!puntos.length) {
      const aviso = document.getElementById('map-aviso');
      aviso.hidden = false;
      aviso.innerHTML = '<p class="aviso aviso-atencion">' + esc(formatoPatente(v ? v.patente : '')) + ' no tiene posiciones guardadas ' +
        (modo === 'hoy' ? 'hoy' : 'en la última hora') + '.</p>';
      pintarTextos();
      return;
    }
    // Km y velocidad máxima (los tramos imposibles no suman)
    for (let i = 0; i < puntos.length; i++) {
      const f = puntos[i];
      recorrido.maxKmh = Math.max(recorrido.maxKmh, Number(f.velocidad_kmh) || 0);
      if (i > 0) recorrido.km += tramoKm(puntos[i - 1], f);
    }
    recorrido.inicio = puntos[0].hora_gps;
    recorrido.ultimaHora = puntos[puntos.length - 1].hora_gps;
    recorrido.ultimoPunto = puntos[puntos.length - 1];
    // Línea del camino
    recorrido.linea = L.polyline(puntos.map((f) => [f.lat, f.lng]), { color: '#f5c518', weight: 5, opacity: 0.85, lineJoin: 'round' }).addTo(mapa);
    capas.push(recorrido.linea);
    // Inicio
    const ini = L.circleMarker([puntos[0].lat, puntos[0].lng], { radius: 8, color: '#07111f', weight: 3, fillColor: '#2ecc71', fillOpacity: 1 })
      .bindPopup('<b>Inicio</b><br>' + esc(horaChile(puntos[0].hora_gps)), { className: 'mapa-popup' }).addTo(mapa);
    capas.push(ini);
    // Paradas: 5 min o más dentro de 100 m
    let g = 0;
    while (g < puntos.length) {
      let h = g;
      while (h + 1 < puntos.length && L.latLng(puntos[g].lat, puntos[g].lng).distanceTo([puntos[h + 1].lat, puntos[h + 1].lng]) <= PARADA_METROS) h++;
      const min = (new Date(puntos[h].hora_gps) - new Date(puntos[g].hora_gps)) / 60000;
      if (h > g && min >= PARADA_MIN) {
        recorrido.paradas++;
        const par = L.circleMarker([puntos[g].lat, puntos[g].lng], { radius: 7, color: '#07111f', weight: 3, fillColor: '#f59e0b', fillOpacity: 1 })
          .bindPopup('<b>Detenida</b><br>' + esc(horaChile(puntos[g].hora_gps)) + ' a ' + esc(horaChile(puntos[h].hora_gps)) +
            ' (' + Math.round(min) + ' min)', { className: 'mapa-popup' }).addTo(mapa);
        capas.push(par);
      }
      g = h + 1;
    }
    // Mostrar el camino completo (el seguimiento se pausa; el botón lo retoma)
    seguir = null;
    reanudar = null;
    marcarElegida();
    const m = marcadores[id];
    if (m) m.bringToFront && m.bringToFront();
    mapa.fitBounds(recorrido.linea.getBounds(), { padding: [60, 60], maxZoom: 16 });
    pintarTextos();
  }

  function esSalto(a, b) {
    const metros = L.latLng(a.lat, a.lng).distanceTo([b.lat, b.lng]);
    const horas = (new Date(b.hora_gps) - new Date(a.hora_gps)) / 3600000;
    if (horas <= 0) return metros > 200;
    return metros / 1000 / horas > SALTO_KMH;
  }
  function tramoKm(a, b) {
    if (esSalto(a, b)) return 0; // salto imposible: no suma
    return L.latLng(a.lat, a.lng).distanceTo([b.lat, b.lng]) / 1000;
  }

  // Estela en vivo: cada posición nueva alarga la línea
  function alargarRecorrido(id, p) {
    if (!recorrido || recorrido.id !== id || !recorrido.linea) return;
    if (recorrido.ultimaHora && p.hora_gps <= recorrido.ultimaHora) return;
    if (recorrido.ultimoPunto && esSalto(recorrido.ultimoPunto, p)) return;
    recorrido.linea.addLatLng([p.lat, p.lng]);
    if (recorrido.ultimoPunto) recorrido.km += tramoKm(recorrido.ultimoPunto, p);
    recorrido.maxKmh = Math.max(recorrido.maxKmh, Number(p.velocidad_kmh) || 0);
    recorrido.ultimaHora = p.hora_gps;
    recorrido.ultimoPunto = p;
  }

  function textoResumen() {
    if (!recorrido || !recorrido.inicio) return '';
    const km = recorrido.km.toLocaleString('es-CL', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    return (recorrido.modo === 'hoy' ? 'Hoy' : 'Última hora') + ': ' + km + ' km aprox. · máx ' +
      Math.round(recorrido.maxKmh) + ' km/h · desde ' + horaChile(recorrido.inicio).slice(0, 5) +
      (recorrido.paradas ? ' · ' + recorrido.paradas + (recorrido.paradas === 1 ? ' parada' : ' paradas') : '');
  }

  window.TJE_MODULOS = window.TJE_MODULOS || {};
  window.TJE_MODULOS.mapa = { pintar };
})();
