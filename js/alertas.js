// =====================================================================
// TJE EXPRESS · alertas.js  (v0.9.12)
// Módulo "Alertas" (solo oficina y admin): junta en una sola lista todo
// lo que requiere atención, con las MISMAS reglas que cada pantalla:
//   - Documentos vencidos o por vencer (camionetas y choferes)   → Documentos
//   - Mantenciones atrasadas o próximas                         → Mantención
//   - Turnos abiertos hace más de 12 horas                      → Turnos
//   - Lecturas del tablero que no coinciden o falta verificar   → Gastos
//   - Camionetas con GPS que no reportan hace más de 24 horas   → Mapa general
//   - Camionetas en mantención o fuera de servicio              → Vehículos
// #alertas            → todas
// #alertas/vehiculos  → solo camionetas
// #alertas/choferes   → solo choferes
// También pone el globito rojo con el número de alertas en el menú
// (se calcula una vez al entrar a la app y cada vez que se abre Alertas).
// No crea tablas: solo lee (consultas chicas, solo las columnas necesarias).
// =====================================================================
(function () {
  const HORAS_TURNO_LARGO = 12;    // igual que Inicio
  const GPS_AVISO_H = 24;          // sin datos del GPS hace más de 24 h → aviso
  const GPS_REVISAR_H = 72;        // más de 3 días → revisar el equipo

  const { escapar: esc, puedeEditar, formatoPatente } = window.TJE_UI;
  const NIVEL = {
    vencido: { txt: 'Urgente', pill: 'doc-vencido' },
    por_vencer: { txt: 'Próxima', pill: 'doc-por_vencer' },
    falta: { txt: 'Aviso', pill: 'doc-falta' }
  };
  const ORDEN = { vencido: 0, por_vencer: 1, falta: 2 };
  let carga = 0;

  const horasDesde = (f) => (Date.now() - new Date(f).getTime()) / 3600000;
  const fechaHora = (f) => new Date(f).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const numero = window.TJE_UI.numero;
  const nombreVeh = (v) => formatoPatente(v.patente) + ([v.marca, v.modelo].filter(Boolean).length ? ' · ' + [v.marca, v.modelo].filter(Boolean).join(' ') : '');

  // ------------------------------------------------------------------
  // Cálculo (lo usan esta pantalla y el globito del menú)
  // Cada alerta: { nivel, grupo: 'vehiculos'|'choferes', titulo, detalle, enlace, orden }
  // ------------------------------------------------------------------
  async function calcular() {
    const [rv, rc, rd, rp, rt, rl, rg] = await Promise.all([
      TJE.db.from('vehiculos').select('id, empresa_id, patente, marca, modelo, estado, km_actual, gps_imei').order('patente'),
      TJE.db.from('conductores').select('id, nombre').eq('estado', 'activo').order('nombre'),
      TJE.db.from('documentos').select('id, vehiculo_id, conductor_id, tipo, fecha_vencimiento').limit(1000),
      TJE.db.from('planes_mantencion').select('id, vehiculo_id, tipo, cada_km, ultimo_km'),
      TJE.db.from('turnos')
        .select('id, inicio, conductor:conductores!turnos_conductor_id_fkey(nombre), vehiculo:vehiculos!turnos_vehiculo_id_fkey(patente)')
        .is('fin', null).order('inicio').limit(50),
      TJE.db.from('lecturas_tablero').select('id, estado, sin_foto, vehiculo_id, created_at')
        .in('estado', ['pendiente', 'no_coincide']).order('created_at', { ascending: false }).limit(200),
      TJE.db.from('gps_ultima_posicion').select('vehiculo_id, hora_gps')
    ]);
    // Lo esencial debe llegar; lo demás, si falla, simplemente no aporta alertas
    const fallo = rv.error || rc.error || rd.error;
    if (fallo) throw fallo;
    const vehiculos = rv.data || [];
    const alertas = [];
    const agregar = (nivel, grupo, titulo, detalle, enlace, orden) =>
      alertas.push({ nivel, grupo, titulo, detalle, enlace, orden: orden == null ? 0 : orden });

    // 1) Documentos (mismas reglas que la pantalla Documentos)
    const DOC = window.TJE_MODULOS.documentos;
    let faltanV = 0, faltanC = 0;
    if (DOC) {
      const doc = (f, quien, grupo, enlace) => {
        if (f.estado === 'vencido' || f.estado === 'por_vencer')
          agregar(f.estado, grupo, f.tipo.nombre + ' · ' + quien,
            (f.estado === 'vencido' ? 'Vencido: ' : 'Por vencer: ') + DOC.cuandoVence(f.doc), enlace, String(f.doc.fecha_vencimiento));
      };
      vehiculos.forEach((v) => DOC.armar('v', rd.data.filter((d) => d.vehiculo_id === v.id)).forEach((f) => {
        if (f.estado === 'falta') faltanV++;
        doc(f, formatoPatente(v.patente), 'vehiculos', '#documentos/v/' + v.id);
      }));
      (rc.data || []).forEach((c) => DOC.armar('c', rd.data.filter((d) => d.conductor_id === c.id)).forEach((f) => {
        if (f.estado === 'falta') faltanC++;
        doc(f, c.nombre, 'choferes', '#documentos/c/' + c.id);
      }));
    }

    // 2) Mantención (mismas reglas que la pantalla Mantención)
    const MAN = window.TJE_MODULOS.mantencion;
    if (MAN && MAN.kmActuales) {
      const km = await MAN.kmActuales(vehiculos);
      vehiculos.filter((v) => km[v.id] && !km[v.id].km).forEach((v) => agregar('falta', 'vehiculos',
        'Km actual sin registrar · ' + formatoPatente(v.patente), 'Sin el km del tablero no se pueden calcular sus mantenciones', '#vehiculos/' + v.id));
      if (!rp.error) (rp.data || []).forEach((p) => {
        const v = vehiculos.find((x) => x.id === p.vehiculo_id);
        if (!v || !km[v.id]) return;
        const e = MAN.evaluarPlan(p, km[v.id].km);
        if (e.est === 'vencido') agregar('vencido', 'vehiculos', p.tipo + ' · ' + formatoPatente(v.patente),
          'Atrasada ' + numero(-e.faltan) + ' km (tocaba a los ' + numero(e.proximo) + ' km)', '#mantencion', String(e.faltan).padStart(9, '0'));
        else if (e.est === 'por_vencer') agregar('por_vencer', 'vehiculos', p.tipo + ' · ' + formatoPatente(v.patente),
          'Faltan ' + numero(e.faltan) + ' km (a los ' + numero(e.proximo) + ' km)', '#mantencion', String(e.faltan).padStart(9, '0'));
      });
    }

    // 3) Turnos olvidados
    if (!rt.error) (rt.data || []).filter((t) => horasDesde(t.inicio) >= HORAS_TURNO_LARGO).forEach((t) =>
      agregar('vencido', 'choferes', 'Turno abierto hace ' + Math.floor(horasDesde(t.inicio)) + ' horas',
        (t.vehiculo ? formatoPatente(t.vehiculo.patente) : 'Camioneta') + ' · ' + (t.conductor ? t.conductor.nombre : 'Chofer') + ' · ¿se olvidó cerrarlo?',
        '#turnos', t.inicio));

    // 4) Lecturas del tablero
    if (!rl.error) {
      const noCoinciden = (rl.data || []).filter((l) => l.estado === 'no_coincide');
      const pendientes = (rl.data || []).filter((l) => l.estado === 'pendiente' && !l.sin_foto);
      noCoinciden.forEach((l) => {
        const v = vehiculos.find((x) => x.id === l.vehiculo_id);
        agregar('por_vencer', 'vehiculos', 'Km del tablero no coincide · ' + (v ? formatoPatente(v.patente) : 'Camioneta'),
          'Lectura del ' + fechaHora(l.created_at) + ': el km anotado no calza con la foto', '#gastos/tablero/' + l.id, l.created_at);
      });
      if (pendientes.length) agregar('falta', 'vehiculos',
        pendientes.length + (pendientes.length === 1 ? ' lectura del tablero por verificar' : ' lecturas del tablero por verificar'),
        'Compara el km anotado con la foto', '#gastos/tablero');
    }

    // 5) GPS sin reportar (solo camionetas con GPS instalado)
    if (!rg.error) {
      vehiculos.filter((v) => v.gps_imei).forEach((v) => {
        const p = (rg.data || []).find((x) => x.vehiculo_id === v.id);
        if (!p) return agregar('por_vencer', 'vehiculos', 'GPS sin datos · ' + formatoPatente(v.patente),
          'Tiene GPS instalado pero aún no ha enviado ninguna posición', '#mapa');
        const h = horasDesde(p.hora_gps);
        if (h >= GPS_REVISAR_H) agregar('por_vencer', 'vehiculos', 'GPS sin reportar · ' + formatoPatente(v.patente),
          'Último dato: ' + fechaHora(p.hora_gps) + ' (hace ' + Math.floor(h / 24) + ' días). Revisar el equipo o el chip.', '#mapa');
        else if (h >= GPS_AVISO_H) agregar('falta', 'vehiculos', 'GPS sin reportar · ' + formatoPatente(v.patente),
          'Último dato: ' + fechaHora(p.hora_gps) + ' (hace ' + Math.floor(h) + ' h). Puede estar estacionada con el motor apagado.', '#mapa');
      });
    }

    // 6) Camionetas detenidas
    vehiculos.filter((v) => v.estado && v.estado !== 'operativo').forEach((v) =>
      agregar('falta', 'vehiculos', nombreVeh(v), v.estado === 'en_mantencion' ? 'En mantención' : 'Fuera de servicio', '#vehiculos/' + v.id));

    // 7) Documentos sin registrar (un solo aviso por grupo)
    if (faltanV) agregar('falta', 'vehiculos', faltanV + (faltanV === 1 ? ' documento de camioneta sin registrar' : ' documentos de camionetas sin registrar'),
      'Complétalos en la pantalla Documentos', '#documentos');
    if (faltanC) agregar('falta', 'choferes', faltanC + (faltanC === 1 ? ' documento de chofer sin registrar' : ' documentos de choferes sin registrar'),
      'Complétalos en la pantalla Documentos', '#documentos');

    alertas.sort((a, b) => ORDEN[a.nivel] - ORDEN[b.nivel] || String(a.orden).localeCompare(String(b.orden)));
    return alertas;
  }

  // Globito rojo en el menú: urgentes + próximas
  function ponerGlobo(alertas) {
    const n = alertas.filter((a) => a.nivel !== 'falta').length;
    document.querySelectorAll('.menu-item[data-id="alertas"]').forEach((a) => {
      let g = a.querySelector('.alerta-globo');
      if (!n) { if (g) g.remove(); return; }
      if (!g) { g = document.createElement('span'); g.className = 'alerta-globo'; a.appendChild(g); }
      g.textContent = n > 99 ? '99+' : String(n);
      g.setAttribute('aria-label', n + ' alertas');
    });
  }
  // Se llama una vez al entrar a la app (app.js). Si falla, no molesta.
  async function globo() {
    ponerEstilos();
    try { ponerGlobo(await calcular()); } catch (e) { /* sin conexión: sin globito */ }
  }

  function ponerEstilos() {
    if (document.getElementById('estilos-alertas')) return;
    const st = document.createElement('style');
    st.id = 'estilos-alertas';
    st.textContent = `
.alerta-globo { margin-left: auto; min-width: 22px; height: 22px; padding: 0 6px; border-radius: 999px; background: var(--rojo, #ef4444);
  color: #fff; font: 700 12px/22px var(--fuente, sans-serif); text-align: center; }
.ale-lista { display: grid; gap: 10px; }
.ale-item { display: flex; align-items: center; gap: 12px; padding: 14px; border-radius: var(--radio); background: var(--panel);
  border: 1px solid var(--borde); border-left: 5px solid var(--d, var(--borde)); color: inherit; text-decoration: none; }
.ale-item:hover { background: var(--panel-2); }
.ale-icono { width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; flex: none; font-weight: 800; font-size: 18px;
  background: color-mix(in srgb, var(--d, #8fa4be) 22%, transparent); color: var(--d, #8fa4be); }
.ale-texto { display: grid; gap: 2px; min-width: 0; flex: 1; }
.ale-texto strong { font-size: 16px; }
.ale-texto small { color: var(--texto-2); font-size: 14px; }
.ale-flecha { font-size: 24px; color: var(--texto-2); }
`;
    document.head.appendChild(st);
  }

  // ------------------------------------------------------------------
  // Pantalla
  // ------------------------------------------------------------------
  async function pintar(cont, perfil, partes) {
    const miCarga = ++carga;
    if (!puedeEditar(perfil)) return (location.hash = '#turno');
    ponerEstilos();
    const filtro = (partes || [])[0] === 'vehiculos' || (partes || [])[0] === 'choferes' ? partes[0] : 'todas';
    cont.innerHTML = '<p class="sub">Cargando…</p>';
    let alertas;
    try {
      alertas = await calcular();
    } catch (e) {
      if (miCarga !== carga) return;
      cont.innerHTML = '<p class="aviso aviso-error">' + esc(TJE.traducirError(e)) + '</p>' +
        '<button type="button" class="btn btn-secundario" id="ale-reintentar">Reintentar</button>';
      document.getElementById('ale-reintentar').addEventListener('click', () => pintar(cont, perfil, partes));
      return;
    }
    if (miCarga !== carga) return;
    ponerGlobo(alertas);

    const cuenta = (g) => alertas.filter((a) => g === 'todas' || a.grupo === g).length;
    const lista = alertas.filter((a) => filtro === 'todas' || a.grupo === filtro);
    const de = (n) => alertas.filter((a) => a.nivel === n).length;
    const pestana = (id, texto, href) =>
      '<a class="pestana' + (filtro === id ? ' activa' : '') + '" href="' + href + '"' + (filtro === id ? ' aria-current="page"' : '') + '>' + texto + ' (' + cuenta(id) + ')</a>';
    const contador = (clase, valor, texto) => '<div class="doc-contador ' + clase + '"><b>' + valor + '</b><span>' + esc(texto) + '</span></div>';

    cont.innerHTML =
      '<section class="barra-modulo">' +
        '<div><h1 class="titulo-modulo">Alertas</h1><p class="sub">Vencimientos, mantenciones y avisos importantes · actualizado ' +
          esc(new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false })) + '</p></div>' +
        '<div class="barra-acciones"><button type="button" class="btn btn-secundario" id="ale-actualizar">Actualizar</button></div>' +
      '</section>' +
      '<section class="doc-contadores">' +
        contador('doc-vencido', de('vencido'), 'Urgentes') +
        contador('doc-por_vencer', de('por_vencer'), 'Próximas') +
        contador('doc-falta', de('falta'), 'Avisos') +
        contador(alertas.length ? 'doc-por_vencer' : 'doc-al_dia', alertas.length, 'Total') +
      '</section>' +
      '<nav class="pestanas" aria-label="Filtrar alertas" style="margin-top:16px">' +
        pestana('todas', 'Todas', '#alertas') + pestana('vehiculos', 'Vehículos', '#alertas/vehiculos') + pestana('choferes', 'Conductores', '#alertas/choferes') +
      '</nav>' +
      (lista.length
        ? '<div class="ale-lista">' + lista.map(item).join('') + '</div>'
        : '<p class="aviso aviso-ok">Todo en orden ✓ No hay alertas' + (filtro === 'todas' ? '' : ' en esta sección') + '.</p>') +
      '<p class="sub" style="margin-top:14px">Toca una alerta para ir a la pantalla donde se resuelve. ' +
        'Documentos: "por vencer" = 30 días o menos. Mantención: "próxima" = 1.000 km o menos. ' +
        'GPS: aviso si no reporta en ' + GPS_AVISO_H + ' h (con el motor apagado el equipo duerme).</p>';
    document.getElementById('ale-actualizar').addEventListener('click', () => pintar(cont, perfil, partes));
  }

  function item(a) {
    const n = NIVEL[a.nivel];
    return '<a class="ale-item ' + n.pill + '" href="' + esc(a.enlace) + '">' +
        '<span class="ale-icono" aria-hidden="true">' + (a.nivel === 'falta' ? 'i' : '!') + '</span>' +
        '<span class="ale-texto"><strong>' + esc(a.titulo) + '</strong><small>' + esc(a.detalle) + '</small></span>' +
        window.TJE_UI.pill(n.pill, n.txt) +
        '<span class="ale-flecha" aria-hidden="true">›</span>' +
      '</a>';
  }

  window.TJE_MODULOS = window.TJE_MODULOS || {};
  window.TJE_MODULOS.alertas = { pintar, calcular, globo };
})();
