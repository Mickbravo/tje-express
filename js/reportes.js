// =====================================================================
// TJE EXPRESS · reportes.js  (v0.9.13)
// Módulo "Reportes" (solo oficina y admin): resumen del mes de la flota.
//   #reportes → km recorridos (GPS y tablero), horas en movimiento,
//               gastos y costo por km por camioneta, turnos por chofer,
//               gráfico de km por día y descarga para Excel (CSV).
// Fuentes (solo lectura):
//   - Función "reporte_km_diario" (SQL 11): la BASE calcula los km por día
//     y manda solo el resumen (pocos KB). Si aún no existe, el reporte sigue
//     funcionando sin los km del GPS y lo avisa.
//   - gastos, lecturas_tablero (km por turno), turnos, mantenciones.
// El GPS guarda el detalle 30 días: meses más antiguos muestran solo lo que quede.
// =====================================================================
(function () {
  const { escapar: esc, puedeEditar, formatoPatente, numero } = window.TJE_UI;
  const error = (e) => window.TJE.traducirError(e);
  const pesos = (n) => '$' + numero(Math.round(n || 0));
  let carga = 0;
  let mes = mesActual();
  let ultimo = null;   // datos del último reporte pintado (para la descarga)

  // ---------- Fechas ----------
  function hoy() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function mesActual() { return hoy().slice(0, 7); }
  function rangoMes(m) {
    const [a, n] = m.split('-').map(Number);
    const sig = n === 12 ? (a + 1) + '-01' : a + '-' + String(n + 1).padStart(2, '0');
    const dias = new Date(a, n, 0).getDate();
    return { desde: m + '-01', hasta: sig + '-01', ultimo: m + '-' + String(dias).padStart(2, '0'), dias };
  }
  const inicioLocal = (f) => new Date(f + 'T00:00:00').toISOString();
  const nombreMes = (m) => new Date(m + '-15T12:00:00').toLocaleDateString('es-CL', { month: 'long', year: 'numeric' });
  const horas = (min) => (min >= 60 ? Math.floor(min / 60) + ' h ' + (min % 60) + ' min' : min + ' min');
  const km1 = (n) => Number(n || 0).toLocaleString('es-CL', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  function ponerEstilos() {
    if (document.getElementById('estilos-reportes')) return;
    const st = document.createElement('style');
    st.id = 'estilos-reportes';
    st.textContent = `
.rep-barra-sup { display: flex; flex-wrap: wrap; gap: 12px; align-items: end; justify-content: space-between; margin-bottom: 16px; }
.rep-grafico { display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); gap: 2px; align-items: end; height: 180px;
  padding: 8px 0 0; border-bottom: 1px solid var(--borde); }
.rep-dia { position: relative; height: 100%; display: flex; align-items: flex-end; outline: none; }
.rep-dia i { display: block; width: 100%; min-height: 0; background: var(--azul, #1e90ff); border-radius: 4px 4px 0 0; }
.rep-dia.cero i { background: transparent; }
.rep-dia:hover i, .rep-dia:focus i { filter: brightness(1.25); }
.rep-dia .rep-tip { display: none; position: absolute; bottom: calc(100% + 6px); left: 50%; transform: translateX(-50%); z-index: 5;
  background: var(--panel-2, #13233a); border: 1px solid var(--borde); border-radius: 8px; padding: 6px 10px; white-space: nowrap;
  font-size: 13px; color: var(--texto); box-shadow: 0 4px 14px rgba(0,0,0,.4); pointer-events: none; }
.rep-dia:hover .rep-tip, .rep-dia:focus .rep-tip { display: block; }
.rep-ejes { display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); gap: 2px; font-size: 11px; color: var(--texto-2); text-align: center; margin-top: 4px; }
.rep-tabla-caja { overflow-x: auto; }
.rep-tabla { width: 100%; border-collapse: collapse; font-size: 14px; }
.rep-tabla th, .rep-tabla td { padding: 10px 8px; border-bottom: 1px solid var(--borde); text-align: right; white-space: nowrap; }
.rep-tabla th { color: var(--texto-2); font-weight: 600; font-size: 13px; }
.rep-tabla th:first-child, .rep-tabla td:first-child { text-align: left; }
.rep-tabla tfoot td { font-weight: 700; border-bottom: 0; }
.rep-nota { font-size: 13px; color: var(--texto-2); margin: 10px 0 0; }
/* v0.9.16 · detalle del gasto escrito bajo el monto (sirve en tablet, sin mouse) */
.rep-desglose { display: block; margin-top: 3px; font-size: 12px; font-weight: 400; color: var(--texto-2); line-height: 1.45; }
/* v0.9.16 · la tabla ancha se desliza de lado dentro de su cuadro, sin achicar toda la página */
.contenido:has(> .rep-panel) { grid-template-columns: minmax(0, 1fr); }
.rep-panel, .doc-contadores { min-width: 0; max-width: 100%; }
.rep-tabla-caja { max-width: 100%; -webkit-overflow-scrolling: touch; }
`;
    document.head.appendChild(st);
  }

  // ------------------------------------------------------------------
  // Pantalla
  // ------------------------------------------------------------------
  async function pintar(cont, perfil) {
    const miCarga = ++carga;
    if (!puedeEditar(perfil)) return (location.hash = '#turno');
    ponerEstilos();
    const r = rangoMes(mes);
    cont.innerHTML = cabecera() + '<p class="sub">Cargando…</p>';
    activarControles(cont, perfil);

    const [rv, rk, rg, rl, rt, rm] = await Promise.all([
      TJE.db.from('vehiculos').select('id, patente, marca, modelo, gps_imei').order('patente'),
      TJE.db.rpc('reporte_km_diario', { p_desde: r.desde, p_hasta: r.ultimo }),
      TJE.db.from('gastos').select('vehiculo_id, tipo, monto, litros').gte('fecha', r.desde).lt('fecha', r.hasta).limit(3000),
      TJE.db.from('lecturas_tablero').select('vehiculo_id, turno_id, momento, km_anotado, km_verificado')
        .gte('created_at', inicioLocal(r.desde)).lt('created_at', inicioLocal(r.hasta)).limit(3000),
      TJE.db.from('turnos').select('id, inicio, fin, vehiculo_id, conductor:conductores!turnos_conductor_id_fkey(nombre)')
        .gte('inicio', inicioLocal(r.desde)).lt('inicio', inicioLocal(r.hasta)).limit(3000),
      TJE.db.from('mantenciones').select('vehiculo_id, costo').gte('fecha', r.desde).lt('fecha', r.hasta).limit(3000)
    ]);
    if (miCarga !== carga) return;
    const fallo = rv.error || rg.error || rt.error;
    if (fallo) {
      cont.innerHTML = cabecera() + '<p class="aviso aviso-error">' + esc(error(fallo)) + '</p>';
      activarControles(cont, perfil);
      return;
    }
    const sinGps = !!rk.error;            // la función del SQL 11 aún no existe (u otro problema)
    const diarios = sinGps ? [] : (rk.data || []);
    const vehiculos = rv.data || [];

    // Km del tablero por turno (cierre − inicio; si la oficina verificó, se usa su km)
    const porTurno = {};
    if (!rl.error) (rl.data || []).forEach((l) => {
      const t = porTurno[l.turno_id] || (porTurno[l.turno_id] = { vehiculo_id: l.vehiculo_id });
      t[l.momento] = l.km_verificado != null ? l.km_verificado : l.km_anotado;
    });

    const filas = vehiculos.map((v) => {
      const ds = diarios.filter((d) => d.vehiculo_id === v.id);
      const gs = (rg.data || []).filter((g) => g.vehiculo_id === v.id);
      const suma = (f) => gs.filter(f).reduce((s, g) => s + Number(g.monto || 0), 0);
      const kmTablero = Object.values(porTurno)
        .filter((t) => t.vehiculo_id === v.id && t.inicio != null && t.cierre != null && t.cierre >= t.inicio)
        .reduce((s, t) => s + (t.cierre - t.inicio), 0);
      const kmGps = ds.reduce((s, d) => s + Number(d.km || 0), 0);
      const km = kmGps > 0 ? kmGps : kmTablero;
      const total = suma(() => true);
      return {
        v, kmGps, kmTablero, km,
        dias: ds.filter((d) => Number(d.km) >= 0.5).length,
        minMov: ds.reduce((s, d) => s + Number(d.min_mov || 0), 0),
        velMax: ds.reduce((m, d) => Math.max(m, Number(d.vel_max || 0)), 0),
        total, combustible: suma((g) => g.tipo === 'combustible'), mantencion: suma((g) => g.tipo === 'mantencion'),
        otros: suma((g) => g.tipo === 'peaje' || g.tipo === 'otro'),
        turnos: (rt.data || []).filter((t) => t.vehiculo_id === v.id).length,
        mantenciones: rm.error ? 0 : (rm.data || []).filter((m) => m.vehiculo_id === v.id).length
      };
    });
    const conDatos = filas.filter((f) => f.km > 0 || f.total > 0 || f.turnos > 0);

    // Choferes: turnos y horas en turno del mes
    const choferes = {};
    (rt.data || []).forEach((t) => {
      const n = t.conductor ? t.conductor.nombre : 'Sin nombre';
      const c = choferes[n] || (choferes[n] = { nombre: n, turnos: 0, min: 0, abiertos: 0 });
      c.turnos++;
      if (t.fin) c.min += Math.max(0, Math.round((new Date(t.fin) - new Date(t.inicio)) / 60000)); else c.abiertos++;
    });
    const listaChoferes = Object.values(choferes).sort((a, b) => b.min - a.min);

    // Km por día (toda la flota)
    const porDia = [];
    for (let d = 1; d <= r.dias; d++) {
      const f = mes + '-' + String(d).padStart(2, '0');
      // Días que aún no llegan quedan vacíos (no son "0 km")
      porDia.push({ f, d, futuro: f > hoy(), km: diarios.filter((x) => String(x.dia) === f).reduce((s, x) => s + Number(x.km || 0), 0) });
    }

    const tot = {
      kmGps: filas.reduce((s, f) => s + f.kmGps, 0),
      km: filas.reduce((s, f) => s + f.km, 0),
      minMov: filas.reduce((s, f) => s + f.minMov, 0),
      total: filas.reduce((s, f) => s + f.total, 0),
      gastoConKm: filas.filter((f) => f.km > 0).reduce((s, f) => s + f.total, 0),
      kmConGasto: filas.filter((f) => f.km > 0).reduce((s, f) => s + f.km, 0)
    };
    ultimo = { mes, filas: conDatos, choferes: listaChoferes, porDia };

    const contador = (clase, valor, texto) => '<div class="doc-contador ' + clase + '"><b>' + esc(valor) + '</b><span>' + esc(texto) + '</span></div>';
    cont.innerHTML = cabecera() +
      (sinGps ? '<p class="aviso aviso-atencion">Los km del GPS aún no están disponibles en Reportes (falta ejecutar el SQL 11 en Supabase). ' +
        'Por ahora se usan los km del tablero.</p>' : '') +
      '<section class="doc-contadores">' +
        contador('', km1(tot.km) + ' km', 'Km recorridos en ' + nombreMes(mes)) +
        contador('', horas(tot.minMov), 'En movimiento (GPS)') +
        contador('', pesos(tot.total), 'Gasto total del mes') +
        (tot.kmConGasto && tot.gastoConKm
          ? contador('', pesos(tot.gastoConKm / tot.kmConGasto), 'Costo por km (camionetas con km)')
          : contador('', '—', 'Costo por km · sin gastos registrados')) +
      '</section>' +
      '<section class="panel rep-panel" style="margin-top:16px">' +
        '<h2>Km por día · toda la flota (GPS)</h2>' + grafico(porDia) +
      '</section>' +
      '<section class="panel rep-panel" style="margin-top:16px">' +
        '<h2>Por camioneta</h2>' + tablaCamionetas(conDatos, tot) +
      '</section>' +
      '<section class="panel rep-panel" style="margin-top:16px">' +
        '<h2>Turnos por chofer</h2>' + tablaChoferes(listaChoferes) +
      '</section>' +
      '<p class="rep-nota">Km: del GPS cuando la camioneta lo tiene; si no, de las lecturas del tablero (cierre − inicio de cada turno). ' +
        'Los km del GPS son aproximados (un punto cada 30 s en movimiento). El detalle del GPS se guarda 30 días. ' +
        'Gastos: los de la pantalla Gastos (las mantenciones cuentan si se anotaron allí).</p>';
    activarControles(cont, perfil);
  }

  function cabecera() {
    return '<section class="barra-modulo">' +
        '<div><h1 class="titulo-modulo">Reportes</h1><p class="sub">Kilómetros, uso de la flota y costos del mes.</p></div>' +
        '<div class="barra-acciones"><button type="button" class="btn btn-secundario" id="rep-csv">Descargar para Excel</button></div>' +
      '</section>' +
      '<div class="rep-barra-sup"><label class="campo" style="max-width:240px;margin:0"><span class="sub">Mes</span>' +
        '<input type="month" id="rep-mes" value="' + esc(mes) + '" max="' + esc(mesActual()) + '"></label></div>';
  }
  function activarControles(cont, perfil) {
    const campo = document.getElementById('rep-mes');
    if (campo) campo.addEventListener('change', () => {
      if (!/^\d{4}-\d{2}$/.test(campo.value)) return;
      mes = campo.value;
      pintar(cont, perfil);
    });
    const csv = document.getElementById('rep-csv');
    if (csv) csv.addEventListener('click', descargar);
  }

  // Barras: una por día; la altura es proporcional a los km. Al pasar el
  // dedo o el mouse se ve el valor exacto.
  function grafico(porDia) {
    const max = Math.max(...porDia.map((x) => x.km), 0);
    if (!max) return '<p class="sub" style="margin:0">Sin km del GPS en este mes.</p>';
    const hoyF = hoy();
    return '<div class="rep-grafico" style="--n:' + porDia.length + '" role="img" aria-label="Km recorridos por día">' +
        porDia.map((x) => {
          const alto = x.km ? Math.max(2, Math.round((x.km / max) * 100)) : 0;
          const etiqueta = x.d + ' de ' + nombreMes(mes).split(' ')[0] + ': ' + (x.futuro ? 'aún no llega' : km1(x.km) + ' km' + (x.f === hoyF ? ' (hoy, en curso)' : ''));
          return '<div class="rep-dia' + (x.km ? '' : ' cero') + '" tabindex="0" aria-label="' + esc(etiqueta) + '">' +
            '<i style="height:' + alto + '%"></i><span class="rep-tip">' + esc(etiqueta) + '</span></div>';
        }).join('') +
      '</div>' +
      '<div class="rep-ejes" style="--n:' + porDia.length + '">' +
        porDia.map((x) => '<span>' + (x.d === 1 || x.d % 5 === 0 ? x.d : '') + '</span>').join('') +
      '</div>' +
      '<p class="rep-nota">Día con más km: ' + esc(km1(max)) + ' km. Pasa el dedo o el mouse sobre una barra para ver el valor.</p>';
  }

  function tablaCamionetas(filas, tot) {
    if (!filas.length) return '<p class="sub" style="margin:0">No hay km, gastos ni turnos en este mes.</p>';
    return '<div class="rep-tabla-caja"><table class="rep-tabla"><thead><tr>' +
        '<th>Camioneta</th><th>Km</th><th>Días con uso</th><th>En movimiento</th><th>Vel. máx.</th><th>Turnos</th><th>Gasto</th><th>Costo por km</th>' +
      '</tr></thead><tbody>' +
      filas.map((f) => '<tr>' +
        '<td><span class="placa placa-chica">' + esc(formatoPatente(f.v.patente)) + '</span></td>' +
        '<td>' + esc(km1(f.km)) + (f.kmGps > 0 ? '' : f.km > 0 ? ' <small class="sub">(tablero)</small>' : '') + '</td>' +
        '<td>' + (f.kmGps > 0 ? esc(String(f.dias)) : '—') + '</td>' +
        '<td>' + (f.kmGps > 0 ? esc(horas(f.minMov)) : '—') + '</td>' +
        '<td>' + (f.velMax ? esc(Math.round(f.velMax) + ' km/h') : '—') + '</td>' +
        '<td>' + esc(String(f.turnos)) + '</td>' +
        '<td>' + esc(pesos(f.total)) + desglose(f) + '</td>' +
        '<td>' + (f.km > 0 && f.total > 0 ? esc(pesos(f.total / f.km)) : '—') + '</td>' +
      '</tr>').join('') +
      '</tbody><tfoot><tr><td>Total</td><td>' + esc(km1(tot.km)) + '</td><td></td><td>' + esc(horas(tot.minMov)) + '</td><td></td>' +
        '<td>' + esc(String(filas.reduce((s, f) => s + f.turnos, 0))) + '</td><td>' + esc(pesos(tot.total)) + '</td>' +
        '<td>' + (tot.kmConGasto && tot.gastoConKm ? esc(pesos(tot.gastoConKm / tot.kmConGasto)) : '—') + '</td></tr></tfoot></table></div>' +
      '<p class="rep-nota">Bajo cada gasto se ve su detalle por tipo (combustible, mantención, peajes y otros). Si la tabla no cabe, deslízala de lado.</p>';
  }
  // v0.9.16 · Detalle del gasto escrito (solo los tipos con monto).
  function desglose(f) {
    const partes = [['Combustible', f.combustible], ['Mantención', f.mantencion], ['Peajes y otros', f.otros]]
      .filter((x) => x[1] > 0).map((x) => esc(x[0] + ' ' + pesos(x[1])));
    return partes.length ? '<small class="rep-desglose">' + partes.join('<br>') + '</small>' : '';
  }

  function tablaChoferes(lista) {
    if (!lista.length) return '<p class="sub" style="margin:0">No hay turnos en este mes.</p>';
    return '<div class="rep-tabla-caja"><table class="rep-tabla"><thead><tr><th>Chofer</th><th>Turnos</th><th>Horas en turno</th><th>Sin cerrar</th></tr></thead><tbody>' +
      lista.map((c) => '<tr><td>' + esc(c.nombre) + '</td><td>' + esc(String(c.turnos)) + '</td><td>' + esc(horas(c.min)) + '</td><td>' +
        (c.abiertos ? esc(String(c.abiertos)) : '—') + '</td></tr>').join('') +
      '</tbody></table></div>';
  }

  // ---------- Descarga para Excel (CSV con ; y tildes correctas) ----------
  function descargar() {
    if (!ultimo) return;
    const celda = (x) => {
      const s = String(x == null ? '' : x);
      return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const dec = (n) => String(Math.round(Number(n || 0) * 10) / 10).replace('.', ',');
    const lineas = [];
    lineas.push(['Reporte TJE Express', nombreMes(ultimo.mes)].map(celda).join(';'));
    lineas.push('');
    lineas.push(['Camioneta', 'Km', 'Fuente km', 'Días con uso', 'Minutos en movimiento', 'Vel. máx. km/h', 'Turnos',
      'Combustible', 'Mantención', 'Peajes y otros', 'Gasto total', 'Costo por km'].map(celda).join(';'));
    ultimo.filas.forEach((f) => lineas.push([formatoPatente(f.v.patente), dec(f.km), f.kmGps > 0 ? 'GPS' : f.km > 0 ? 'Tablero' : '',
      f.dias, f.minMov, Math.round(f.velMax), f.turnos, Math.round(f.combustible), Math.round(f.mantencion), Math.round(f.otros),
      Math.round(f.total), f.km > 0 && f.total > 0 ? Math.round(f.total / f.km) : ''].map(celda).join(';')));
    lineas.push('');
    lineas.push(['Chofer', 'Turnos', 'Minutos en turno', 'Turnos sin cerrar'].map(celda).join(';'));
    ultimo.choferes.forEach((c) => lineas.push([c.nombre, c.turnos, c.min, c.abiertos].map(celda).join(';')));
    lineas.push('');
    lineas.push(['Día', 'Km flota (GPS)'].map(celda).join(';'));
    ultimo.porDia.filter((x) => !x.futuro).forEach((x) => lineas.push([x.f.split('-').reverse().join('-'), dec(x.km)].map(celda).join(';')));
    const blob = new Blob(['﻿' + lineas.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'TJE_Reporte_' + ultimo.mes + '.csv';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  window.TJE_MODULOS = window.TJE_MODULOS || {};
  window.TJE_MODULOS.reportes = { pintar };
})();
