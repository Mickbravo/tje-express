// =====================================================================
// TJE EXPRESS · ruta_chofer.js  (v0.9.15)
// "Mi ruta" del chofer (celular). Muestra SU ruta del día en orden:
//   - la siguiente entrega en grande, con "Navegar" (Google Maps o Waze),
//     "Entregada" (con FOTO obligatoria) y "No entregada" (con motivo)
//   - la lista completa, con "Deshacer" por si se equivocó
// No muestra mapa (ahorro de datos): la navegación la hace Maps o Waze.
// Foto: se reduce en el celular (~200 KB) y se sube al archivo privado
// "entregas" (SQL 12). La base pone la hora y no deja marcar "Entregada"
// sin foto ni tocar la dirección (guardia del SQL 12).
// =====================================================================
(function () {
  const { escapar: esc, puedeEditar } = window.TJE_UI;
  const error = (e) => window.TJE.traducirError(e);
  const MOTIVOS = ['No había nadie', 'Dirección incorrecta o no existe', 'Rechazado por el cliente', 'Local o empresa cerrada', 'Sin acceso (condominio, portón)', 'Otro'];
  let carga = 0;
  let aviso = '';

  function hoy() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  const fechaLarga = (f) => new Date(f + 'T12:00:00').toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' });
  const hora = (f) => new Date(f).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false });
  const direccionCompleta = (e) => e.direccion + (e.comuna ? ', ' + e.comuna : '');
  const enlaceMaps = (e) => 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=' +
    encodeURIComponent(e.lat != null ? e.lat + ',' + e.lng : direccionCompleta(e) + ', Santiago, Chile');
  const enlaceWaze = (e) => e.lat != null ? 'https://waze.com/ul?navigate=yes&ll=' + e.lat + ',' + e.lng
    : 'https://waze.com/ul?navigate=yes&q=' + encodeURIComponent(direccionCompleta(e) + ', Santiago');

  function ponerEstilos() {
    if (document.getElementById('estilos-miruta')) return;
    const st = document.createElement('style');
    st.id = 'estilos-miruta';
    st.textContent = `
.mr-avance { height: 12px; border-radius: 999px; background: rgba(143,164,190,.18); overflow: hidden; display: flex; margin: 8px 0 4px; }
.mr-avance i { display: block; height: 100%; }
.mr-siguiente { border: 2px solid var(--amarillo, #f5c518); display: grid; gap: 12px; }
.mr-siguiente h2 { font-size: 22px; line-height: 1.25; margin: 0; overflow-wrap: anywhere; }
.mr-num { display: inline-grid; place-items: center; min-width: 34px; height: 34px; border-radius: 50%; background: #1e90ff; color: #fff; font-weight: 800; margin-right: 8px; vertical-align: middle; }
.mr-botones { display: grid; gap: 10px; grid-template-columns: 1fr 1fr; }
.mr-botones .btn { min-height: 56px; font-size: 17px; justify-content: center; text-align: center; width: 100%; justify-self: stretch; margin: 0; }
.mr-grande { grid-column: 1 / -1; }
.btn-exito { background: #16a34a; color: #fff; border-color: #16a34a; }
.btn-exito:hover:not(:disabled) { background: #22c55e; }
.mr-lista { display: grid; gap: 8px; }
.mr-item { display: flex; gap: 10px; align-items: center; padding: 12px; border-radius: 10px; background: var(--panel); border: 1px solid var(--borde); }
.mr-item .n { flex: none; width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center; color: #fff; font-weight: 800; font-size: 13px; }
.mr-item .t { flex: 1; min-width: 0; display: grid; gap: 2px; }
.mr-item .t strong { overflow-wrap: anywhere; }
.mr-item .t small { color: var(--texto-2); }
.mr-foto img { width: 100%; max-height: 260px; object-fit: contain; border-radius: 10px; background: #000; }
.mr-motivos { display: grid; gap: 8px; }
.mr-motivos label { display: flex; gap: 10px; align-items: center; padding: 12px; border-radius: 10px; border: 1px solid var(--borde); font-size: 16px; }
.mr-motivos input { width: 22px; height: 22px; }
`;
    document.head.appendChild(st);
  }

  // ------------------------------------------------------------------
  async function pintar(cont, perfil) {
    const miCarga = ++carga;
    if (puedeEditar(perfil)) return (location.hash = '#rutas');
    ponerEstilos();
    if (!perfil.conductor_id) {
      cont.innerHTML = '<p class="aviso aviso-atencion">Tu usuario no está unido a una ficha de chofer. Pide a la oficina que lo revise.</p>';
      return;
    }
    cont.innerHTML = '<p class="sub">Cargando tu ruta…</p>';
    // Rutas de hoy y de los próximos días (el permiso ya limita a las tuyas)
    const rr = await TJE.db.from('rutas')
      .select('id, empresa_id, fecha, estado, bodega:bodegas!rutas_bodega_id_fkey(nombre), vehiculo:vehiculos!rutas_vehiculo_id_fkey(patente)')
      .eq('conductor_id', perfil.conductor_id).gte('fecha', hoy()).order('fecha').order('created_at').limit(10);
    if (miCarga !== carga) return;
    if (rr.error) return fallo(cont, rr.error, perfil);
    const rutas = rr.data || [];
    const deHoy = rutas.filter((r) => r.fecha === hoy());
    const ruta = deHoy.find((r) => r.estado !== 'terminada') || deHoy[0];
    if (!ruta) {
      const proxima = rutas[0];
      cont.innerHTML = '<h1 class="titulo-modulo">Mi ruta</h1>' +
        '<p class="aviso aviso-atencion">Hoy no tienes una ruta asignada.' +
        (proxima ? ' Tu próxima ruta es el <b>' + esc(fechaLarga(proxima.fecha)) + '</b>.' : '') + '</p>' +
        '<button type="button" class="btn btn-secundario" id="mr-recargar">Volver a revisar</button>';
      document.getElementById('mr-recargar').addEventListener('click', () => pintar(cont, perfil));
      return;
    }
    const re = await TJE.db.from('entregas')
      .select('id, empresa_id, ruta_id, orden, nombre, direccion, comuna, lat, lng, estado, entregada_at, motivo')
      .eq('ruta_id', ruta.id).order('orden');
    if (miCarga !== carga) return;
    if (re.error) return fallo(cont, re.error, perfil);
    ruta.cuantasHoy = deHoy.length;
    pintarRuta(cont, perfil, ruta, re.data || []);
  }

  function fallo(cont, e, perfil) {
    cont.innerHTML = '<p class="aviso aviso-error">' + esc(error(e)) + '</p>' +
      '<button type="button" class="btn btn-secundario" id="mr-reintentar">Reintentar</button>';
    document.getElementById('mr-reintentar').addEventListener('click', () => pintar(cont, perfil));
  }

  // elegida: parada que el chofer quiere atender antes (sin cambiar el orden guardado)
  function pintarRuta(cont, perfil, ruta, ent, elegida) {
    const total = ent.length;
    const ok = ent.filter((e) => e.estado === 'entregada').length;
    const no = ent.filter((e) => e.estado === 'no_entregada').length;
    const pendientes = ent.filter((e) => e.estado === 'por_entregar' || e.estado === 'revisar');
    const sig = elegida || pendientes[0];
    const pct = (n) => (total ? (n / total) * 100 : 0);
    const msg = aviso; aviso = '';

    cont.innerHTML = (msg ? '<p class="aviso aviso-ok" role="status">' + esc(msg) + '</p>' : '') +
      '<section class="barra-modulo"><div><h1 class="titulo-modulo">Mi ruta</h1>' +
        '<p class="sub">' + esc(fechaLarga(ruta.fecha)) + (ruta.vehiculo ? ' · ' + esc(window.TJE_UI.formatoPatente(ruta.vehiculo.patente)) : '') +
        (ruta.bodega ? ' · sale de ' + esc(ruta.bodega.nombre) : '') + (ruta.cuantasHoy > 1 ? ' · tienes ' + ruta.cuantasHoy + ' rutas hoy' : '') + '</p></div>' +
        '<div class="barra-acciones"><button type="button" class="btn btn-secundario" id="mr-actualizar">Actualizar</button></div></section>' +
      '<p style="margin:0;font-size:17px"><b>' + ok + '</b> de ' + total + ' entregadas' + (no ? ' · <b style="color:#fca5a5">' + no + '</b> no entregadas' : '') +
        ' · ' + pendientes.length + ' por hacer</p>' +
      '<div class="mr-avance" aria-hidden="true"><i style="width:' + pct(ok) + '%;background:#22c55e"></i><i style="width:' + pct(no) + '%;background:#ef4444"></i></div>' +
      (sig ? tarjetaSiguiente(sig, !!elegida) : '<p class="aviso aviso-ok" style="font-size:17px">¡Ruta terminada! ✓ Todas las entregas están marcadas.</p>') +
      '<div id="mr-accion"></div>' +
      '<h2 style="margin:22px 0 10px">Todas las entregas</h2>' +
      '<div class="mr-lista">' + ent.map((e) => itemLista(e, sig)).join('') + '</div>';

    const $ = (x) => document.getElementById(x);
    $('mr-actualizar').addEventListener('click', () => pintar(cont, perfil));
    if (sig) {
      $('mr-entregada').addEventListener('click', () => formularioEntregada(cont, perfil, ruta, ent, sig));
      $('mr-noentregada').addEventListener('click', () => formularioNoEntregada(cont, perfil, ruta, ent, sig));
    }
    cont.querySelectorAll('[data-deshacer]').forEach((b) => b.addEventListener('click', async () => {
      const e = ent.find((x) => x.id === b.dataset.deshacer);
      if (!e || !confirm('¿Volver la entrega ' + e.orden + ' a "por hacer"? Se borra lo que marcaste (foto o motivo).')) return;
      b.disabled = true;
      const { error: err } = await TJE.db.from('entregas').update({ estado: 'por_entregar' }).eq('id', e.id);
      if (err) { b.disabled = false; return alert(error(err)); }
      e.estado = 'por_entregar';
      await ponerEstadoRuta(ruta, ent);
      aviso = 'Entrega ' + e.orden + ' vuelve a "por hacer".';
      pintar(cont, perfil);
    }));
    cont.querySelectorAll('[data-hacer]').forEach((b) => b.addEventListener('click', () => {
      const e = ent.find((x) => x.id === b.dataset.hacer);
      if (!e) return;
      pintarRuta(cont, perfil, ruta, ent, e);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }));
  }

  function tarjetaSiguiente(e, elegida) {
    return '<section class="panel mr-siguiente" aria-label="Siguiente entrega">' +
        '<p class="sub" style="margin:0">' + (elegida ? 'Entrega elegida' : 'Siguiente entrega') + '</p>' +
        '<h2><span class="mr-num">' + e.orden + '</span>' + esc(direccionCompleta(e)) + '</h2>' +
        (e.nombre ? '<p style="margin:0;font-size:17px">' + esc(e.nombre) + '</p>' : '') +
        (e.estado === 'revisar' ? '<p class="aviso aviso-atencion" style="margin:0">La oficina no pudo ubicar esta dirección en el mapa: confírmala al llegar.</p>' : '') +
        '<div class="mr-botones">' +
          '<a class="btn btn-secundario" href="' + esc(enlaceMaps(e)) + '" target="_blank" rel="noopener">Navegar · Maps</a>' +
          '<a class="btn btn-secundario" href="' + esc(enlaceWaze(e)) + '" target="_blank" rel="noopener">Navegar · Waze</a>' +
          '<button type="button" class="btn btn-exito mr-grande" id="mr-entregada">✓ Entregada (con foto)</button>' +
          '<button type="button" class="btn btn-secundario btn-peligro mr-grande" id="mr-noentregada">✕ No entregada</button>' +
        '</div>' +
      '</section>';
  }

  function itemLista(e, sig) {
    const color = e.estado === 'entregada' ? '#22c55e' : e.estado === 'no_entregada' ? '#ef4444' : e.estado === 'revisar' ? '#f59e0b' : '#1e90ff';
    const nota = e.estado === 'entregada' ? 'Entregada' + (e.entregada_at ? ' · ' + hora(e.entregada_at) : '')
      : e.estado === 'no_entregada' ? 'No entregada' + (e.motivo ? ' · ' + e.motivo : '') + (e.entregada_at ? ' · ' + hora(e.entregada_at) : '')
      : (sig && sig.id === e.id ? 'Siguiente' : 'Por hacer');
    const hecha = e.estado === 'entregada' || e.estado === 'no_entregada';
    return '<div class="mr-item"><span class="n" style="background:' + color + '">' + e.orden + '</span>' +
      '<span class="t"><strong>' + esc(direccionCompleta(e)) + '</strong><small>' + (e.nombre ? esc(e.nombre) + ' · ' : '') + esc(nota) + '</small></span>' +
      (hecha ? '<button type="button" class="btn btn-secundario btn-chico" data-deshacer="' + esc(e.id) + '">Deshacer</button>'
        : (sig && sig.id === e.id ? '' : '<button type="button" class="btn btn-secundario btn-chico" data-hacer="' + esc(e.id) + '">Ir a esta</button>')) +
      '</div>';
  }

  // Pasa la ruta a "en curso" al primer marcado y a "terminada" al último
  async function ponerEstadoRuta(ruta, entregas) {
    const quedan = entregas.filter((e) => e.estado === 'por_entregar' || e.estado === 'revisar').length;
    const nuevo = quedan ? 'en_curso' : 'terminada';
    if (ruta.estado === nuevo) return;
    const { error: err } = await TJE.db.from('rutas').update({ estado: nuevo }).eq('id', ruta.id);
    if (!err) ruta.estado = nuevo;
  }

  // ------------------------------------------------------------------
  // ENTREGADA: foto obligatoria
  // ------------------------------------------------------------------
  function formularioEntregada(cont, perfil, ruta, ent, e) {
    const caja = document.getElementById('mr-accion');
    let blob = null;
    caja.innerHTML = '<section class="panel" style="margin-top:12px;display:grid;gap:12px">' +
        '<h2 style="margin:0">Foto de la entrega ' + e.orden + '</h2>' +
        '<p class="sub" style="margin:0">Saca una foto del paquete entregado (en la puerta, con quien recibe o en el buzón).</p>' +
        '<label class="btn btn-primario" style="justify-content:center;min-height:56px;font-size:17px;cursor:pointer">📷 Tomar foto' +
          '<input type="file" id="mr-archivo" accept="image/*" capture="environment" hidden></label>' +
        '<div class="mr-foto" id="mr-vista" hidden></div>' +
        '<p id="mr-mensaje" class="aviso aviso-error" role="alert" hidden></p>' +
        '<div class="mr-botones"><button type="button" class="btn btn-secundario" id="mr-cancelar">Cancelar</button>' +
          '<button type="button" class="btn btn-exito" id="mr-confirmar" disabled>Confirmar entrega</button></div>' +
      '</section>';
    caja.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const $ = (x) => document.getElementById(x);
    const mostrar = (t) => { $('mr-mensaje').textContent = t || ''; $('mr-mensaje').hidden = !t; };
    $('mr-cancelar').addEventListener('click', () => { caja.innerHTML = ''; });
    $('mr-archivo').addEventListener('change', async (ev) => {
      const archivo = ev.target.files[0];
      if (!archivo) return;
      mostrar('');
      $('mr-vista').hidden = false;
      $('mr-vista').textContent = 'Preparando foto…';
      try {
        blob = await TJE_FOTOS.reducir(archivo);
        $('mr-vista').innerHTML = '<img alt="Foto de la entrega" src="' + URL.createObjectURL(blob) + '"><p class="sub">Foto lista (' + Math.round(blob.size / 1024) + ' KB). Si no se ve bien, toma otra.</p>';
        $('mr-confirmar').disabled = false;
      } catch (err) {
        blob = null; $('mr-vista').hidden = true; mostrar(err.message);
      } finally { ev.target.value = ''; }
    });
    $('mr-confirmar').addEventListener('click', async () => {
      if (!blob) return mostrar('Primero toma la foto.');
      const b = $('mr-confirmar');
      b.disabled = true; b.textContent = 'Subiendo foto…';
      const ruta_foto = e.empresa_id + '/' + e.ruta_id + '/' + e.id + '-' + Date.now() + '.jpg';
      try {
        const sub = await TJE.db.storage.from('entregas').upload(ruta_foto, blob, { upsert: false, contentType: 'image/jpeg', cacheControl: '3600' });
        if (sub.error) throw sub.error;
        b.textContent = 'Guardando…';
        const { error: err } = await TJE.db.from('entregas').update({ estado: 'entregada', foto_path: ruta_foto }).eq('id', e.id);
        if (err) throw err;
        e.estado = 'entregada';
        await ponerEstadoRuta(ruta, ent);
        aviso = 'Entrega ' + e.orden + ' marcada como ENTREGADA ✓';
        pintar(cont, perfil);
      } catch (err) {
        b.disabled = false; b.textContent = 'Confirmar entrega';
        mostrar('No se pudo guardar: ' + error(err) + '. Revisa la señal y vuelve a tocar "Confirmar entrega".');
      }
    });
  }

  // ------------------------------------------------------------------
  // NO ENTREGADA: motivo obligatorio
  // ------------------------------------------------------------------
  function formularioNoEntregada(cont, perfil, ruta, ent, e) {
    const caja = document.getElementById('mr-accion');
    caja.innerHTML = '<section class="panel" style="margin-top:12px;display:grid;gap:12px">' +
        '<h2 style="margin:0">¿Por qué no se pudo entregar la ' + e.orden + '?</h2>' +
        '<div class="mr-motivos" role="radiogroup">' + MOTIVOS.map((m) =>
          '<label><input type="radio" name="mr-motivo" value="' + esc(m) + '"'+'> ' + esc(m) + '</label>').join('') + '</div>' +
        '<div class="campo" id="mr-otro-caja" hidden><label for="mr-otro">Cuéntanos qué pasó</label><input id="mr-otro" maxlength="150"></div>' +
        '<p id="mr-mensaje" class="aviso aviso-error" role="alert" hidden></p>' +
        '<div class="mr-botones"><button type="button" class="btn btn-secundario" id="mr-cancelar">Cancelar</button>' +
          '<button type="button" class="btn btn-secundario btn-peligro" id="mr-confirmar">Confirmar</button></div>' +
      '</section>';
    caja.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const $ = (x) => document.getElementById(x);
    const mostrar = (t) => { $('mr-mensaje').textContent = t || ''; $('mr-mensaje').hidden = !t; };
    $('mr-cancelar').addEventListener('click', () => { caja.innerHTML = ''; });
    caja.querySelectorAll('input[name="mr-motivo"]').forEach((r) => r.addEventListener('change', () => {
      $('mr-otro-caja').hidden = r.value !== 'Otro' || !r.checked;
      if (!$('mr-otro-caja').hidden) $('mr-otro').focus();
    }));
    $('mr-confirmar').addEventListener('click', async () => {
      const elegido = caja.querySelector('input[name="mr-motivo"]:checked');
      if (!elegido) return mostrar('Elige un motivo.');
      let motivo = elegido.value;
      if (motivo === 'Otro') {
        const txt = $('mr-otro').value.trim();
        if (!txt) { $('mr-otro').focus(); return mostrar('Escribe qué pasó.'); }
        motivo = 'Otro: ' + txt;
      }
      const b = $('mr-confirmar');
      b.disabled = true; b.textContent = 'Guardando…';
      const { error: err } = await TJE.db.from('entregas').update({ estado: 'no_entregada', motivo }).eq('id', e.id);
      if (err) { b.disabled = false; b.textContent = 'Confirmar'; return mostrar('No se pudo guardar: ' + error(err)); }
      e.estado = 'no_entregada';
      await ponerEstadoRuta(ruta, ent);
      aviso = 'Entrega ' + e.orden + ' marcada como NO ENTREGADA (' + motivo + ').';
      pintar(cont, perfil);
    });
  }

  window.TJE_MODULOS = window.TJE_MODULOS || {};
  window.TJE_MODULOS.ruta = { pintar };
})();
