// =====================================================================
// TJE EXPRESS · sesion.js
// Todo lo relacionado con "entrar", "salir" y "¿quién soy?".
// Lo usan index.html (login) y app.html (la app).
// =====================================================================
(function () {
  const cfg = window.TJE_CONFIG;

  // Conexión única a Supabase. La sesión queda guardada en el celular/PC,
  // así el chofer no tiene que escribir su clave cada día.
  const db = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
    auth: { persistSession: true, autoRefreshToken: true }
  });

  const ROLES = { admin: 'Administrador', oficina: 'Oficina', chofer: 'Chofer', consulta: 'Solo consulta' };

  // v0.9.17 · Mensaje para el rol "consulta" (solo mirar)
  const MSG_CONSULTA = 'Este usuario es solo de consulta: puede mirar todo, pero no guardar, cambiar ni borrar.';

  // Convierte los errores técnicos (en inglés) en mensajes claros.
  function traducirError(err) {
    if (err && err.code === 'solo_consulta') return MSG_CONSULTA;
    const m = String((err && err.message) || '').toLowerCase();
    if (err && err.code === '23505') return 'Ya existe un registro con ese mismo dato.';
    if ((err && err.code === '42501') || m.includes('row-level security') || m.includes('permission denied'))
      return 'No tienes permiso para hacer esto.';
    if (m.includes('invalid login credentials')) return 'Correo o contraseña incorrectos.';
    if (m.includes('email not confirmed')) return 'Este correo aún no está confirmado. Pide a la oficina que lo confirme.';
    if (m.includes('failed to fetch') || m.includes('network') || m.includes('load failed'))
      return 'Sin conexión a internet. Revisa la señal e inténtalo de nuevo.';
    if (m.includes('rate limit') || m.includes('too many'))
      return 'Demasiados intentos seguidos. Espera un minuto e inténtalo de nuevo.';
    return 'No se pudo completar la acción (' + ((err && err.message) || 'error desconocido') + ').';
  }

  // Lee la sesión guardada en el equipo (no gasta datos).
  async function sesionActual() {
    const { data } = await db.auth.getSession();
    return data.session;
  }

  // Busca el perfil del usuario conectado: nombre, rol y empresa.
  async function obtenerPerfil() {
    const sesion = await sesionActual();
    if (!sesion) return null;
    const { data, error } = await db
      .from('perfiles')
      .select('id, nombre, rol, empresa_id, conductor_id, empresas(nombre)')
      .eq('id', sesion.user.id)
      .eq('activo', true)
      .maybeSingle();
    if (error) throw new Error(traducirError(error));
    if (data) data.correo = sesion.user.email;
    return data;
  }

  // Entrar con correo y contraseña. Si el usuario no tiene perfil activo,
  // se cierra la sesión: tener cuenta no basta para usar la app.
  async function iniciarSesion(correo, clave) {
    const { error } = await db.auth.signInWithPassword({ email: correo, password: clave });
    if (error) throw new Error(traducirError(error));
    const perfil = await obtenerPerfil();
    if (!perfil) {
      await db.auth.signOut();
      throw new Error('Tu usuario no tiene un perfil activo en TJE Express. Pide a la oficina que lo habilite.');
    }
    return perfil;
  }

  // Protege app.html: sin sesión, vuelve al login recordando a dónde iba
  // (servirá cuando el chofer escanee el QR de la camioneta).
  async function exigirSesion() {
    const sesion = await sesionActual();
    if (!sesion) {
      const destino = 'app.html' + location.search + location.hash;
      location.replace('index.html?next=' + encodeURIComponent(destino));
      return null;
    }
    const perfil = await obtenerPerfil(); // si falla la red, lanza error (se muestra en pantalla)
    if (!perfil) {
      await db.auth.signOut();
      location.replace('index.html?e=perfil');
      return null;
    }
    return perfil;
  }

  // v0.9.17 · Envoltorio de SOLO LECTURA para el rol "consulta".
  // Toda escritura (agregar, cambiar, borrar, subir o borrar archivos) se
  // detiene aquí y devuelve un error claro, SIN llegar a internet.
  // La base de datos también lo impide (SQL 13): esto es una segunda capa
  // y evita que la app diga "guardado" cuando no se guardó nada.
  function soloLectura(base) {
    const ESCRIBIR = ['insert', 'update', 'upsert', 'delete'];
    const ARCHIVOS = ['upload', 'update', 'remove', 'move', 'copy', 'uploadToSignedUrl', 'createSignedUploadUrl'];
    // Respuesta "bloqueada": acepta cualquier cadena (.eq, .select, .single…)
    // y al final entrega { data: null, error } como lo haría Supabase.
    function bloqueado() {
      const resp = Promise.resolve({ data: null, error: { code: 'solo_consulta', message: MSG_CONSULTA } });
      const cadena = new Proxy(function () {}, {
        get(_, k) {
          if (k === 'then') return resp.then.bind(resp);
          if (k === 'catch') return resp.catch.bind(resp);
          if (k === 'finally') return resp.finally.bind(resp);
          return () => cadena;
        },
        apply() { return cadena; }
      });
      return cadena;
    }
    function envolver(obj, prohibidos) {
      return new Proxy(obj, {
        get(t, k) {
          if (prohibidos.includes(k)) return () => bloqueado();
          const v = t[k];
          return typeof v === 'function' ? v.bind(t) : v;
        }
      });
    }
    return new Proxy(base, {
      get(t, k) {
        if (k === 'from') return (tabla) => envolver(t.from(tabla), ESCRIBIR);
        if (k === 'storage') return { from: (bucket) => envolver(t.storage.from(bucket), ARCHIVOS) };
        const v = t[k];
        return typeof v === 'function' ? v.bind(t) : v;
      }
    });
  }

  async function cerrarSesion() {
    // scope 'local': cierra la sesión solo en este equipo (no en el celular ni en otros)
    try { await db.auth.signOut({ scope: 'local' }); } finally { location.replace('index.html'); }
  }

  window.TJE = { db, ROLES, MSG_CONSULTA, soloLectura, traducirError, sesionActual, obtenerPerfil, iniciarSesion, exigirSesion, cerrarSesion };
})();
