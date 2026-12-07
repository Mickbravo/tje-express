// =====================================================================
// TJE EXPRESS · mantencion.js  (v0.9.11; v0.9.12 comparte kmActuales y evaluarPlan con Alertas)
// Módulo "Mantención" (solo oficina y admin). Dos pestañas:
//   #mantencion                    → Estado: cada camioneta con sus planes
//                                    ("cambio de aceite cada 10.000 km") y cuánto falta
//   #mantencion/historial          → Historial de mantenciones con costos
//   #mantencion/nueva/<vehiculo>   → registrar una mantención hecha
//   #mantencion/m/<id>             → corregir o eliminar un registro
//   #mantencion/plan/nuevo/<veh>   → agregar un plan
//   #mantencion/plan/<id>          → editar o eliminar un plan
// Tablas (SQL 01, ya existían): "planes_mantencion" y "mantenciones".
// Permisos (SQL 02): solo oficina y admin; el chofer no entra.
// Km actual de cada camioneta = el MAYOR entre: el km de su ficha (Vehículos),
// la última lectura del tablero y el km de su última mantención.
// =====================================================================
(function () {
  const { escapar: esc, puedeEditar, formatoPatente, numero, pill, normalizar } = window.TJE_UI;
  const error = (e) => window.TJE.traducirError(e);
  const pesos = (n) => '$' + numero(Math.round(n || 0));

  // Tipos frecuentes (se pueden escribir otros)
  const TIPOS = ['Cambio de aceite', 'Filtros', 'Frenos', 'Neumáticos', 'Alineación y balanceo',
    'Revisión general', 'Correa de distribución', 'Batería'];
  // Planes sugeridos para una camioneta de reparto (cada cuántos km)
  const SUGERIDOS = [
    { tipo: 'Cambio de aceite', cada_km: 10000 },
    { tipo: 'Filtros', cada_km: 20000 },
    { tipo: 'Frenos', cada_km: 30000 },
    { tipo: 'Neumáticos', cada_km: 40000 },
    { tipo: 'Correa de distribución', cada_km: 60000 }
  ];
  const ESTADO = {
    vencido: { pill: 'doc-vencido', txt: 'Atrasada' },
    por_vencer: { pill: 'doc-por_vencer', txt: 'Próxima' },
    al_dia: { pill: 'doc-al_dia', txt: 'Al día' },
    falta: { pill: 'doc-falta', txt: 'Sin plan' }
  };
  const ORDEN = { vencido: 0, por_vencer: 1, falta: 2, al_dia: 3 };

  let carga = 0;            // evita que una carga lenta pinte sobre otra pantalla
  let avisoPendiente = '';  // "Guardado ✓" para la pantalla siguiente
  let filtroVeh = '';       // camioneta elegida en el historial

  // ---------- Fechas ----------
  function hoy() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  const fechaCorta = (f) => (f ? f.split('-').reverse().join('-') : '—');
  // "cambio de aceite" → "Cambio de aceite" (usa la forma ya conocida si existe)
  function tipoCanonico(texto, conocidos) {
    const t = String(texto || '').trim().replace(/\s+/g, ' ');
    const igual = conocidos.concat(TIPOS).find((x) => normalizar(x) === normalizar(t));
    return igual || (t ? t[0].toUpperCase() + t.slice(1) : '');
  }
  const entero = (t) => {
    const s = String(t || '').replace(/[.\s$]/g, '');
    return s === '' ? null : Number(s);
  };

  // ---------- Estilos propios (solo esta pantalla) ----------
  function ponerEstilos() {
    if (document.getElementById('estilos-mantencion')) return;
    const st = document.createElement('style');
    st.id = 'estilos-mantencion';
    st.textContent = `
.man-grilla { display: grid; gap: 14px; }
@media (min-width: 900px) { .man-grilla { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (min-width: 1400px) { .man-grilla { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
.man-tarjeta { display: grid; gap: 10px; align-content: start; }
.man-cabeza { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.man-km { font-size: 14px; color: var(--texto-2); margin: 0; }
.man-km b { color: var(--texto); font-size: 18px; }
.man-plan { display: grid; gap: 4px; }
.man-plan-linea { display: flex; justify-content: space-between; gap: 8px; font-size: 14px; }
.man-plan-linea span:last-child { white-space: nowrap; font-weight: 700; }
.man-barra { height: 10px; border-radius: 999px; background: rgba(143,164,190,.18); overflow: hidden; }
.man-barra i { display: block; height: 100%; border-radius: 999px; background: var(--d, var(--verde)); }
.man-plan small { color: var(--texto-2); font-size: 12px; }
.man-plan a { color: inherit; text-decoration: none; }
.man-plan a:hover .man-plan-linea span:first-child { text-decoration: underline; }
.man-acciones { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 4px; }
.man-check { display: flex; align-items: flex-start; gap: 10px; font-size: 15px; }
.man-check input { width: 22px; height: 22px; margin-top: 2px; flex: none; }
`;
    document.head.appendChild(st);
  }

  // ------------------------------------------------------------------
  // Punto de entrada
  // ------------------------------------------------------------------
  function pintar(cont, perfil, partes) {
    const miCarga = ++carga;
    if (!puedeEditar(perfil)) return (location.hash = '#turno');
    ponerEstilos();
    const [a, b, c] = partes || [];
    if (a === 'historial') return historial(cont, miCarga);
    if (a === 'nueva') return formularioRegistro(cont, null, b || '', miCarga);
    if (a === 'm' && b) return formularioRegistro(cont, b, '', miCarga);
    if (a === 'plan' && b === 'nuevo') return formularioPlan(cont, null, c || '', miCarga);
    if (a === 'plan' && b) return formularioPlan(cont, b, '', miCarga);
    return estado(cont, miCarga);
  }

  // Encabezado común: título y pestañas
  function cabecera(activa) {
    const aviso = avisoPendiente;
    avisoPendiente = '';
    const pestana = (id, texto, href) =>
      '<a class="pestana' + (activa === id ? ' activa' : '') + '" href="' + href + '"' + (activa === id ? ' aria-current="page"' : '') + '>' + texto + '</a>';
    return (aviso ? '<p class="aviso aviso-ok">' + esc(aviso) + '</p>' : '') +
      '<section class="barra-modulo">' +
        '<div><h1 class="titulo-modulo">Mantención</h1><p class="sub">Kilometraje, próximas mantenciones e historial de costos.</p></div>' +
        '<div class="barra-acciones"><a class="btn btn-primario" href="#mantencion/nueva">+ Registrar mantención</a></div>' +
      '</section>' +
      '<nav class="pestanas" aria-label="Secciones de Mantención">' +
        pestana('estado', 'Estado', '#mantencion') +
        pestana('historial', 'Historial', '#mantencion/historial') +
      '</nav>';
  }
  const mostrarFallo = (cont, e, volver) => {
    cont.innerHTML = '<p class="aviso aviso-error">' + esc(typeof e === 'string' ? e : error(e)) + '</p>' +
      '<a class="btn btn-secundario" href="' + esc(volver || '#mantencion') + '">← Volver</a>';
  };
  const contador = (clase, valor, texto) =>
    '<div class="doc-contador ' + clase + '"><b>' + esc(valor) + '</b><span>' + esc(texto) + '</span></div>';

  // ---------- Datos que usan varias pantallas ----------
  const consultaVehiculos = () => TJE.db.from('vehiculos')
    .select('id, empresa_id, patente, marca, modelo, km_actual, estado').order('patente');

  // Km actual de cada camioneta (el mayor dato conocido) y de dónde sale
  async function kmActuales(vehiculos) {
    const [rl, rm] = await Promise.all([
      TJE.db.from('lecturas_tablero').select('vehiculo_id, km_anotado, km_verificado, created_at')
        .order('created_at', { ascending: false }).limit(500),
      TJE.db.from('mantenciones').select('vehiculo_id, km, fecha').not('km', 'is', null)
        .order('fecha', { ascending: false }).limit(500)
    ]);
    const km = {};
    vehiculos.forEach((v) => { km[v.id] = { km: Number(v.km_actual) || 0, fuente: 'ficha del vehículo' }; });
    const subir = (id, valor, fuente) => {
      if (!km[id] || valor == null || isNaN(valor)) return;
      if (Number(valor) > km[id].km) km[id] = { km: Number(valor), fuente };
    };
    // Si falla la consulta de lecturas (por ejemplo, sin permiso), se usa lo que haya
    if (!rl.error) (rl.data || []).forEach((l) => subir(l.vehiculo_id, l.km_verificado ?? l.km_anotado, 'lectura del tablero'));
    if (!rm.error) (rm.data || []).forEach((m) => subir(m.vehiculo_id, m.km, 'última mantención'));
    return km;
  }

  // Estado de un plan según el km actual
  function evaluarPlan(p, kmActual) {
    const proximo = (Number(p.ultimo_km) || 0) + Number(p.cada_km);
    const faltan = proximo - kmActual;
    const avance = Math.max(0, Math.min(1, (kmActual - (Number(p.ultimo_km) || 0)) / Number(p.cada_km)));
    const margen = Math.max(1000, Math.round(Number(p.cada_km) * 0.1));
    const est = faltan <= 0 ? 'vencido' : faltan <= margen ? 'por_vencer' : 'al_dia';
    return { proximo, faltan, avance, est };
  }
  const peor = (lista) => lista.reduce((a, b) => (ORDEN[b] < ORDEN[a] ? b : a), lista.length ? 'al_dia' : 'falta');

  // ------------------------------------------------------------------
  // PESTAÑA 1: ESTADO
  // ------------------------------------------------------------------
  async function estado(cont, miCarga) {
    cont.innerHTML = '<p class="sub">Cargando…</p>';
    const anio = hoy().slice(0, 4);
    const [rv, rp, rc] = await Promise.all([
      consultaVehiculos(),
      TJE.db.from('planes_mantencion').select('id, vehiculo_id, tipo, cada_km, ultimo_km, ultima_fecha').order('tipo'),
      TJE.db.from('mantenciones').select('costo').gte('fecha', anio + '-01-01').limit(5000)
    ]);
    if (miCarga !== carga) return;
    const fallo = rv.error || rp.error || rc.error;
    if (fallo) return mostrarFallo(cont, fallo, '#inicio');
    const vehiculos = rv.data || [];
    if (!vehiculos.length) return mostrarFallo(cont, 'Primero registra una camioneta en Vehículos.', '#vehiculos');
    const km = await kmActuales(vehiculos);
    if (miCarga !== carga) return;

    const cuenta = { vencido: 0, por_vencer: 0, al_dia: 0 };
    const tarjetas = vehiculos.map((v) => {
      const k = km[v.id].km;
      const planes = (rp.data || []).filter((p) => p.vehiculo_id === v.id)
        .map((p) => Object.assign({ p }, evaluarPlan(p, k)))
        .sort((a, b) => ORDEN[a.est] - ORDEN[b.est] || a.faltan - b.faltan);
      planes.forEach((x) => cuenta[x.est]++);
      return { v, k, fuente: km[v.id].fuente, planes, est: peor(planes.map((x) => x.est)) };
    }).sort((a, b) => ORDEN[a.est] - ORDEN[b.est] || a.v.patente.localeCompare(b.v.patente));
    const costoAnio = (rc.data || []).reduce((s, m) => s + (Number(m.costo) || 0), 0);

    cont.innerHTML = cabecera('estado') +
      '<section class="doc-contadores">' +
        contador('doc-vencido', String(cuenta.vencido), 'Atrasadas') +
        contador('doc-por_vencer', String(cuenta.por_vencer), 'Próximas') +
        contador('doc-al_dia', String(cuenta.al_dia), 'Al día') +
        contador('', pesos(costoAnio), 'Gastado en mantención en ' + anio) +
      '</section>' +
      '<section class="man-grilla" style="margin-top:16px">' + tarjetas.map(tarjeta).join('') + '</section>' +
      '<p class="sub" style="margin-top:14px">"Próxima" = faltan 1.000 km o menos (o el 10 % del intervalo, si es mayor). ' +
        'El km actual es el mayor dato conocido: ficha del vehículo, última lectura del tablero o última mantención.</p>';

    cont.querySelectorAll('[data-sugeridos]').forEach((b) => b.addEventListener('click', () => {
      const t = tarjetas.find((x) => x.v.id === b.dataset.sugeridos);
      if (t) agregarSugeridos(b, t);
    }));
  }

  function tarjeta(t) {
    const e = ESTADO[t.est];
    const planes = t.planes.length
      ? t.planes.map((x) => {
        const est = ESTADO[x.est];
        const texto = x.faltan <= 0 ? 'Atrasada ' + numero(-x.faltan) + ' km' : 'Faltan ' + numero(x.faltan) + ' km';
        return '<div class="man-plan"><a href="#mantencion/plan/' + esc(x.p.id) + '" title="Editar plan">' +
            '<div class="man-plan-linea"><span>' + esc(x.p.tipo) + '</span><span style="color:var(--d)" class="' + est.pill + '">' + esc(texto) + '</span></div>' +
            '<div class="man-barra ' + est.pill + '"><i style="width:' + Math.round(x.avance * 100) + '%"></i></div>' +
            '<small>Cada ' + esc(numero(x.p.cada_km)) + ' km · última a los ' + esc(numero(x.p.ultimo_km)) + ' km' +
              (x.p.ultima_fecha ? ' (' + esc(fechaCorta(x.p.ultima_fecha)) + ')' : '') + ' · próxima a los ' + esc(numero(x.proximo)) + ' km</small>' +
          '</a></div>';
      }).join('')
      : '<p class="sub" style="margin:0">Aún no tiene planes de mantención. Puedes agregar los sugeridos con un toque y ajustarlos después.</p>';
    return '<article class="panel man-tarjeta">' +
        '<div class="man-cabeza"><span class="placa">' + esc(formatoPatente(t.v.patente)) + '</span>' + pill(e.pill, e.txt) + '</div>' +
        '<strong>' + esc([t.v.marca, t.v.modelo].filter(Boolean).join(' ') || 'Camioneta') + '</strong>' +
        (t.k ? '<p class="man-km">Km actual: <b>' + esc(numero(t.k)) + ' km</b> <small>(' + esc(t.fuente) + ')</small></p>'
          : '<p class="aviso aviso-atencion" style="margin:0">Km actual sin registrar. <a href="#vehiculos/' + esc(t.v.id) + '">Anótalo en su ficha</a> para que los planes calculen bien.</p>') +
        planes +
        '<div class="man-acciones">' +
          '<a class="btn btn-secundario btn-chico" href="#mantencion/nueva/' + esc(t.v.id) + '">Registrar mantención</a>' +
          '<a class="btn btn-secundario btn-chico" href="#mantencion/plan/nuevo/' + esc(t.v.id) + '">+ Plan</a>' +
          (t.planes.length < SUGERIDOS.length ? '<button type="button" class="btn btn-secundario btn-chico" data-sugeridos="' + esc(t.v.id) + '">Planes sugeridos</button>' : '') +
        '</div>' +
      '</article>';
  }

  // Agrega los planes sugeridos que falten (el último km = km actual)
  async function agregarSugeridos(boton, t) {
    const existentes = t.planes.map((x) => normalizar(x.p.tipo));
    const nuevos = SUGERIDOS.filter((s) => !existentes.includes(normalizar(s.tipo)));
    if (!nuevos.length) return;
    if (!t.k) return alert(formatoPatente(t.v.patente) + ' tiene 0 km registrados.\n\nPrimero anota el km real del tablero en Vehículos (Editar → Kilometraje actual), ' +
      'así los planes parten desde el km correcto.');
    const lista = nuevos.map((s) => '• ' + s.tipo + ' cada ' + numero(s.cada_km) + ' km').join('\n');
    if (!confirm('Agregar a ' + formatoPatente(t.v.patente) + ' estos planes (contando desde el km actual, ' + numero(t.k) + ' km)?\n\n' + lista +
      '\n\nDespués puedes tocar cada uno para ajustar el último km real.')) return;
    boton.disabled = true;
    boton.textContent = 'Agregando…';
    const filas = nuevos.map((s) => ({ empresa_id: t.v.empresa_id, vehiculo_id: t.v.id, tipo: s.tipo, cada_km: s.cada_km, ultimo_km: t.k }));
    const { error: err } = await TJE.db.from('planes_mantencion').insert(filas);
    if (err) { boton.disabled = false; boton.textContent = 'Planes sugeridos'; return alert(error(err)); }
    avisoPendiente = nuevos.length + ' planes agregados a ' + formatoPatente(t.v.patente) + ' ✓';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  }

  // ------------------------------------------------------------------
  // PESTAÑA 2: HISTORIAL
  // ------------------------------------------------------------------
  async function historial(cont, miCarga) {
    cont.innerHTML = '<p class="sub">Cargando…</p>';
    let q = TJE.db.from('mantenciones')
      .select('id, vehiculo_id, fecha, km, tipo, descripcion, costo, vehiculo:vehiculos!mantenciones_vehiculo_id_fkey(patente)')
      .order('fecha', { ascending: false }).order('created_at', { ascending: false }).limit(300);
    if (filtroVeh) q = q.eq('vehiculo_id', filtroVeh);
    const [rv, rm] = await Promise.all([consultaVehiculos(), q]);
    if (miCarga !== carga) return;
    if (rv.error || rm.error) return mostrarFallo(cont, rv.error || rm.error, '#mantencion');
    const filas = rm.data || [];
    const total = filas.reduce((s, m) => s + (Number(m.costo) || 0), 0);
    const opcion = (valor, texto, elegido) => '<option value="' + esc(valor) + '"' + (elegido ? ' selected' : '') + '>' + esc(texto) + '</option>';

    cont.innerHTML = cabecera('historial') +
      '<div class="campo" style="max-width:360px;margin-bottom:14px"><label for="man-filtro">Camioneta</label><select id="man-filtro">' +
        opcion('', 'Todas', !filtroVeh) +
        (rv.data || []).map((v) => opcion(v.id, formatoPatente(v.patente), filtroVeh === v.id)).join('') +
      '</select></div>' +
      '<section class="doc-contadores">' +
        contador('', String(filas.length), filas.length === 1 ? 'Mantención registrada' : 'Mantenciones registradas') +
        contador('', pesos(total), 'Costo total') +
      '</section>' +
      (filas.length
        ? '<section class="panel" style="margin-top:16px"><div class="doc-lista">' + filas.map(filaHistorial).join('') + '</div></section>'
        : '<p class="aviso aviso-atencion" style="margin-top:16px">Aún no hay mantenciones registradas' + (filtroVeh ? ' para esta camioneta' : '') +
          '. Usa <b>+ Registrar mantención</b> cuando una camioneta pase por el taller.</p>') +
      (filas.length >= 300 ? '<p class="sub">Se muestran las 300 más recientes.</p>' : '');

    document.getElementById('man-filtro').addEventListener('change', (ev) => {
      filtroVeh = ev.target.value;
      historial(cont, ++carga);
    });
  }

  function filaHistorial(m) {
    const datos = [esc(fechaCorta(m.fecha))];
    if (m.km != null) datos.push(esc(numero(m.km)) + ' km');
    if (m.descripcion) datos.push(esc(m.descripcion));
    return '<div class="doc-fila">' +
        '<div class="doc-fila-titulo"><strong><span class="placa placa-chica">' + esc(formatoPatente(m.vehiculo ? m.vehiculo.patente : '')) + '</span> ' +
          esc(m.tipo) + '</strong><b>' + (m.costo != null ? esc(pesos(m.costo)) : '—') + '</b></div>' +
        '<p class="sub">' + datos.join(' · ') + '</p>' +
        '<div class="doc-fila-acciones"><a class="btn btn-secundario btn-chico" href="#mantencion/m/' + esc(m.id) + '">Corregir</a></div>' +
      '</div>';
  }

  // ------------------------------------------------------------------
  // FORMULARIO: registrar (o corregir) una mantención
  // ------------------------------------------------------------------
  async function formularioRegistro(cont, id, vehElegido, miCarga) {
    cont.innerHTML = '<p class="sub">Cargando…</p>';
    const [rv, rm, rp] = await Promise.all([
      consultaVehiculos(),
      id ? TJE.db.from('mantenciones').select('id, empresa_id, vehiculo_id, fecha, km, tipo, descripcion, costo').eq('id', id).maybeSingle()
         : Promise.resolve({ data: null, error: null }),
      TJE.db.from('planes_mantencion').select('id, vehiculo_id, tipo, ultimo_km')
    ]);
    if (miCarga !== carga) return;
    const fallo = rv.error || rm.error || rp.error;
    if (fallo) return mostrarFallo(cont, fallo);
    if (id && !rm.data) return mostrarFallo(cont, 'No se encontró este registro.', '#mantencion/historial');
    const m = rm.data;
    const vehiculos = rv.data || [];
    if (!vehiculos.length) return mostrarFallo(cont, 'Primero registra una camioneta en Vehículos.', '#vehiculos');
    const km = await kmActuales(vehiculos);
    if (miCarga !== carga) return;
    const volver = m ? '#mantencion/historial' : '#mantencion';
    const elegido = m ? m.vehiculo_id : vehElegido;
    const opcion = (valor, texto, sel) => '<option value="' + esc(valor) + '"' + (sel ? ' selected' : '') + '>' + esc(texto) + '</option>';

    cont.innerHTML =
      '<a class="volver" href="' + volver + '">← Mantención</a>' +
      '<form id="man-form" class="panel formulario" novalidate>' +
        '<h1>' + (m ? 'Corregir mantención' : 'Registrar mantención') + '</h1>' +
        '<div class="campos">' +
          '<div class="campo"><label for="m-veh">Camioneta *</label><select id="m-veh">' +
            (elegido ? '' : '<option value="">Elige una camioneta</option>') +
            vehiculos.map((v) => opcion(v.id, formatoPatente(v.patente) + (v.marca ? ' · ' + v.marca + ' ' + (v.modelo || '') : ''), elegido === v.id)).join('') +
          '</select></div>' +
          '<div class="campo"><label for="m-fecha">Fecha *</label><input id="m-fecha" type="date" max="' + hoy() + '" value="' + esc(m ? m.fecha : hoy()) + '"></div>' +
          '<div class="campo"><label for="m-tipo">Tipo *</label><input id="m-tipo" list="m-tipos" maxlength="80" placeholder="Ej: Cambio de aceite" value="' + esc(m ? m.tipo : '') + '">' +
            '<datalist id="m-tipos">' + TIPOS.map((t) => '<option value="' + esc(t) + '">').join('') + '</datalist></div>' +
          '<div class="campo"><label for="m-km">Km del tablero</label><input id="m-km" inputmode="numeric" placeholder="Ej: 82450" value="' + esc(m && m.km != null ? m.km : '') + '">' +
            '<p class="sub" id="m-km-ayuda"></p></div>' +
          '<div class="campo"><label for="m-costo">Costo en pesos</label><input id="m-costo" inputmode="numeric" placeholder="Ej: 45000" value="' + esc(m && m.costo != null ? m.costo : '') + '"></div>' +
          '<div class="campo campo-ancho"><label for="m-desc">Detalle</label><input id="m-desc" maxlength="300" placeholder="Ej: Taller Pudahuel, aceite 5W30 y filtro" value="' + esc(m ? m.descripcion || '' : '') + '"></div>' +
          (m ? '' :
            '<div class="campo campo-ancho"><label class="man-check"><input type="checkbox" id="m-gasto" checked>' +
              '<span>Anotar también el costo en <b>Gastos</b> (tipo Mantención), para que cuente en el costo por km. ' +
              'Si después lo corriges aquí, corrígelo también en Gastos.</span></label></div>') +
        '</div>' +
        (m ? '' : '<p class="sub">Al guardar: si la camioneta tiene un plan de este mismo tipo, el plan se pone al día con este km y esta fecha; ' +
          'y si el km es mayor que el de la ficha del vehículo, la ficha también se actualiza.</p>') +
        '<p id="m-mensaje" class="aviso aviso-error" role="alert" hidden></p>' +
        '<div class="acciones">' +
          (m ? '<button type="button" id="m-borrar" class="btn btn-secundario btn-peligro">Eliminar</button>' : '') +
          '<a class="btn btn-secundario" href="' + volver + '">Cancelar</a>' +
          '<button type="submit" id="m-guardar" class="btn btn-primario">Guardar</button>' +
        '</div>' +
      '</form>';

    const $ = (x) => document.getElementById(x);
    const avisar = (t, campo) => { $('m-mensaje').textContent = t; $('m-mensaje').hidden = false; if (campo) $(campo).focus(); };
    const btn = $('m-guardar');
    const ocupado = (si, texto) => { btn.disabled = si; btn.textContent = si ? texto : 'Guardar'; };
    const ayudaKm = () => {
      const k = km[$('m-veh').value];
      $('m-km-ayuda').textContent = k ? 'Km actual conocido: ' + numero(k.km) + ' km (' + k.fuente + ').' : '';
    };
    $('m-veh').addEventListener('change', ayudaKm);
    ayudaKm();

    $('man-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      $('m-mensaje').hidden = true;
      const veh = vehiculos.find((v) => v.id === $('m-veh').value);
      const fecha = $('m-fecha').value;
      const tipo = tipoCanonico($('m-tipo').value, (rp.data || []).filter((p) => p.vehiculo_id === $('m-veh').value).map((p) => p.tipo));
      const kmReg = entero($('m-km').value);
      const costo = entero($('m-costo').value);
      const descripcion = $('m-desc').value.trim() || null;

      if (!veh) return avisar('Elige la camioneta.', 'm-veh');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || fecha > hoy()) return avisar('Escribe una fecha válida (no futura).', 'm-fecha');
      if (!tipo) return avisar('Escribe el tipo de mantención (ej: Cambio de aceite).', 'm-tipo');
      if (kmReg !== null && (!Number.isInteger(kmReg) || kmReg < 0 || kmReg > 2000000)) return avisar('El km debe ser un número entero (ej: 82450).', 'm-km');
      if (costo !== null && (!Number.isInteger(costo) || costo < 0)) return avisar('Escribe el costo en pesos, solo números (ej: 45000).', 'm-costo');

      ocupado(true, 'Guardando…');
      const datos = { vehiculo_id: veh.id, empresa_id: veh.empresa_id, fecha, km: kmReg, tipo, descripcion, costo };
      try {
        if (m) {
          const { error: e1 } = await TJE.db.from('mantenciones').update(datos).eq('id', m.id);
          if (e1) throw e1;
          avisoPendiente = 'Mantención corregida ✓';
          location.hash = '#mantencion/historial';
          return;
        }
        // 1) El registro
        const { error: e1 } = await TJE.db.from('mantenciones').insert(datos);
        if (e1) throw e1;
        const hechos = [tipo + ' registrada'];
        const avisos = [];
        // 2) El plan del mismo tipo se pone al día
        const plan = (rp.data || []).find((p) => p.vehiculo_id === veh.id && normalizar(p.tipo) === normalizar(tipo));
        if (plan && kmReg !== null && kmReg >= (Number(plan.ultimo_km) || 0)) {
          const { error: e2 } = await TJE.db.from('planes_mantencion').update({ ultimo_km: kmReg, ultima_fecha: fecha }).eq('id', plan.id);
          if (e2) avisos.push('el plan no se pudo poner al día (' + error(e2) + ')'); else hechos.push('plan al día');
        }
        // 3) La ficha del vehículo, si el km es mayor
        if (kmReg !== null && kmReg > (Number(veh.km_actual) || 0)) {
          const { error: e3 } = await TJE.db.from('vehiculos').update({ km_actual: kmReg }).eq('id', veh.id);
          if (e3) avisos.push('el km de la ficha no se actualizó (' + error(e3) + ')'); else hechos.push('km de la ficha actualizado');
        }
        // 4) El gasto (si se pidió y hay costo)
        if ($('m-gasto').checked && costo) {
          const { error: e4 } = await TJE.db.from('gastos').insert({
            vehiculo_id: veh.id, empresa_id: veh.empresa_id, fecha, tipo: 'mantencion', monto: costo, km: kmReg,
            detalle: (tipo + (descripcion ? ' · ' + descripcion : '')).slice(0, 300)
          });
          if (e4) avisos.push('no se pudo anotar en Gastos (' + error(e4) + ')'); else hechos.push('anotada en Gastos');
        }
        avisoPendiente = formatoPatente(veh.patente) + ': ' + hechos.join(', ') + ' ✓' + (avisos.length ? ' · Ojo: ' + avisos.join('; ') : '');
        location.hash = '#mantencion';
      } catch (e) {
        ocupado(false);
        avisar(error(e));
      }
    });

    if (m) {
      $('m-borrar').addEventListener('click', async () => {
        if (!confirm('¿Eliminar este registro de mantención? No se puede deshacer.\n(Si también lo anotaste en Gastos, bórralo allá.)')) return;
        $('m-borrar').disabled = true;
        const { error: err } = await TJE.db.from('mantenciones').delete().eq('id', m.id);
        if (err) { $('m-borrar').disabled = false; return avisar(error(err)); }
        avisoPendiente = 'Registro eliminado';
        location.hash = '#mantencion/historial';
      });
    }
  }

  // ------------------------------------------------------------------
  // FORMULARIO: plan de mantención ("cada cuántos km")
  // ------------------------------------------------------------------
  async function formularioPlan(cont, id, vehElegido, miCarga) {
    cont.innerHTML = '<p class="sub">Cargando…</p>';
    const [rv, rp] = await Promise.all([
      consultaVehiculos(),
      id ? TJE.db.from('planes_mantencion').select('id, empresa_id, vehiculo_id, tipo, cada_km, ultimo_km, ultima_fecha').eq('id', id).maybeSingle()
         : Promise.resolve({ data: null, error: null })
    ]);
    if (miCarga !== carga) return;
    if (rv.error || rp.error) return mostrarFallo(cont, rv.error || rp.error);
    if (id && !rp.data) return mostrarFallo(cont, 'No se encontró este plan.');
    const p = rp.data;
    const vehiculos = rv.data || [];
    if (!vehiculos.length) return mostrarFallo(cont, 'Primero registra una camioneta en Vehículos.', '#vehiculos');
    const km = await kmActuales(vehiculos);
    if (miCarga !== carga) return;
    const elegido = p ? p.vehiculo_id : vehElegido;
    const kmInicial = p ? p.ultimo_km : (elegido && km[elegido] ? km[elegido].km : '');
    const opcion = (valor, texto, sel) => '<option value="' + esc(valor) + '"' + (sel ? ' selected' : '') + '>' + esc(texto) + '</option>';

    cont.innerHTML =
      '<a class="volver" href="#mantencion">← Mantención</a>' +
      '<form id="plan-form" class="panel formulario" novalidate>' +
        '<h1>' + (p ? 'Editar plan de mantención' : 'Agregar plan de mantención') + '</h1>' +
        '<p class="sub">Un plan dice cada cuántos km se hace algo (ej: cambio de aceite cada 10.000 km). ' +
          'La app avisa cuando falta poco o cuando ya pasó.</p>' +
        '<div class="campos">' +
          '<div class="campo"><label for="p-veh">Camioneta *</label><select id="p-veh"' + (p ? ' disabled' : '') + '>' +
            (elegido ? '' : '<option value="">Elige una camioneta</option>') +
            vehiculos.map((v) => opcion(v.id, formatoPatente(v.patente) + (v.marca ? ' · ' + v.marca + ' ' + (v.modelo || '') : ''), elegido === v.id)).join('') +
          '</select></div>' +
          '<div class="campo"><label for="p-tipo">Tipo *</label><input id="p-tipo" list="p-tipos" maxlength="80" placeholder="Ej: Cambio de aceite" value="' + esc(p ? p.tipo : '') + '">' +
            '<datalist id="p-tipos">' + TIPOS.map((t) => '<option value="' + esc(t) + '">').join('') + '</datalist></div>' +
          '<div class="campo"><label for="p-cada">Cada cuántos km *</label><input id="p-cada" inputmode="numeric" placeholder="Ej: 10000" value="' + esc(p ? p.cada_km : '') + '"></div>' +
          '<div class="campo"><label for="p-ultimo">Km de la última vez *</label><input id="p-ultimo" inputmode="numeric" placeholder="Ej: 78600" value="' + esc(kmInicial) + '">' +
            '<p class="sub" id="p-ayuda"></p></div>' +
          '<div class="campo"><label for="p-fecha">Fecha de la última vez</label><input id="p-fecha" type="date" max="' + hoy() + '" value="' + esc(p && p.ultima_fecha ? p.ultima_fecha : '') + '"></div>' +
        '</div>' +
        '<p id="p-mensaje" class="aviso aviso-error" role="alert" hidden></p>' +
        '<div class="acciones">' +
          (p ? '<button type="button" id="p-borrar" class="btn btn-secundario btn-peligro">Eliminar plan</button>' : '') +
          '<a class="btn btn-secundario" href="#mantencion">Cancelar</a>' +
          '<button type="submit" id="p-guardar" class="btn btn-primario">Guardar</button>' +
        '</div>' +
      '</form>';

    const $ = (x) => document.getElementById(x);
    const avisar = (t, campo) => { $('p-mensaje').textContent = t; $('p-mensaje').hidden = false; if (campo) $(campo).focus(); };
    const ayuda = () => {
      const k = km[$('p-veh').value];
      $('p-ayuda').textContent = k ? 'Km actual conocido: ' + numero(k.km) + ' km. Si no sabes cuándo fue la última vez, deja el km actual.' : '';
    };
    $('p-veh').addEventListener('change', () => {
      ayuda();
      const k = km[$('p-veh').value];
      if (!p && k && $('p-ultimo').value === '') $('p-ultimo').value = k.km;
    });
    ayuda();

    $('plan-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      $('p-mensaje').hidden = true;
      const veh = vehiculos.find((v) => v.id === $('p-veh').value);
      const tipo = tipoCanonico($('p-tipo').value, []);
      const cada = entero($('p-cada').value);
      const ultimo = entero($('p-ultimo').value);
      const fecha = $('p-fecha').value || null;
      if (!veh) return avisar('Elige la camioneta.', 'p-veh');
      if (!tipo) return avisar('Escribe el tipo (ej: Cambio de aceite).', 'p-tipo');
      if (!Number.isInteger(cada) || cada < 500 || cada > 500000) return avisar('"Cada cuántos km" debe ser un número entre 500 y 500.000.', 'p-cada');
      if (!Number.isInteger(ultimo) || ultimo < 0 || ultimo > 2000000) return avisar('Escribe el km de la última vez (número entero).', 'p-ultimo');
      if (fecha && (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || fecha > hoy())) return avisar('La fecha no puede ser futura.', 'p-fecha');

      $('p-guardar').disabled = true;
      $('p-guardar').textContent = 'Guardando…';
      const datos = { tipo, cada_km: cada, ultimo_km: ultimo, ultima_fecha: fecha };
      const { error: err } = p
        ? await TJE.db.from('planes_mantencion').update(datos).eq('id', p.id)
        : await TJE.db.from('planes_mantencion').insert(Object.assign({ empresa_id: veh.empresa_id, vehiculo_id: veh.id }, datos));
      if (err) {
        $('p-guardar').disabled = false;
        $('p-guardar').textContent = 'Guardar';
        return avisar(err.code === '23505' ? 'Esta camioneta ya tiene un plan de "' + tipo + '". Tócalo en la lista para editarlo.' : error(err));
      }
      avisoPendiente = 'Plan "' + tipo + '" guardado ✓';
      location.hash = '#mantencion';
    });

    if (p) {
      $('p-borrar').addEventListener('click', async () => {
        if (!confirm('¿Eliminar el plan "' + p.tipo + '"? El historial de mantenciones no se borra.')) return;
        $('p-borrar').disabled = true;
        const { error: err } = await TJE.db.from('planes_mantencion').delete().eq('id', p.id);
        if (err) { $('p-borrar').disabled = false; return avisar(error(err)); }
        avisoPendiente = 'Plan eliminado';
        location.hash = '#mantencion';
      });
    }
  }

  window.TJE_MODULOS = window.TJE_MODULOS || {};
  window.TJE_MODULOS.mantencion = { pintar, kmActuales, evaluarPlan };
})();
