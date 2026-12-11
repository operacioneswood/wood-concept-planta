// ─────────────────────────────────────────────────────────────
// js/portal_fuente.js — Fuente de datos "PORTAL" para Planta (interruptor)
//
// Planta lee y guarda todo por medio de PlantaAPI (clickup.js). Este archivo, SOLO si
// el interruptor está en "portal", cambia esas funciones para que lean y guarden en el
// portal (tabla portal.items) en vez de ClickUp. Las pantallas de Planta no cambian:
// reciben las OPs con la misma forma de siempre.
//
//   Activar:    abrir Planta con ?fuente=portal   (queda guardado en este navegador)
//   Desactivar: ?fuente=clickup, o el botón "↩ ClickUp" de la barrita de abajo
//
// Si el interruptor no está en "portal", este archivo no hace nada.
//
// MODO PRUEBA (mientras config.portal_oficial no sea true): Planta solo ve y puede
// cambiar ÍTEMS DE PRÁCTICA (origen "portal"). Los ítems reales vienen de ClickUp, y
// ClickUp sigue mandando: así nunca escriben dos sistemas al mismo tiempo.
//
// La sesión es la de la pestaña "Bitácora" (mismo cliente del portal).
// Va después de clickup.js y antes de app.js.
// ─────────────────────────────────────────────────────────────
(function () {
  const LLAVE = 'wp_fuente';
  const q = /[?&]fuente=(portal|clickup)\b/.exec(location.search);
  try {
    if (q && q[1] === 'portal') localStorage.setItem(LLAVE, 'portal');
    else if (q) localStorage.removeItem(LLAVE);
  } catch (e) { /* sin almacenamiento */ }
  let activo = false;
  try { activo = localStorage.getItem(LLAVE) === 'portal'; } catch (e) { /* nada */ }

  // Botón del encabezado: enciende / apaga el modo portal sin cambiar de dirección (se ve en los dos modos)
  function botonFuente() {
    const caja = document.querySelector('.nav-right');
    if (!caja || document.getElementById('btn-fuente')) return;
    const b = document.createElement('button');
    b.className = 'btn-icon';
    b.id = 'btn-fuente';
    b.type = 'button';
    b.textContent = '🧪';
    b.title = activo ? 'Modo PORTAL (prueba) encendido. Toca para volver a ClickUp.' : 'Datos desde ClickUp. Toca para probar con el portal (solo ítems de práctica).';
    b.style.display = 'none';                       // solo lo ven los administradores (ver revisarAdmin)
    if (activo) { b.style.background = '#1f1a15'; b.style.color = '#fff'; b.style.borderColor = '#1f1a15'; }
    try { if (localStorage.getItem('wp_es_admin') === '1') b.style.display = ''; } catch (e) { /* nada */ }
    b.addEventListener('click', () => {
      try { if (activo) localStorage.removeItem(LLAVE); else localStorage.setItem(LLAVE, 'portal'); } catch (e) { /* nada */ }
      try { localStorage.removeItem('wp_tasks_cache'); localStorage.removeItem('wp_tasks_cache_portal'); } catch (e) { /* nada */ }
      location.href = location.pathname;
    });
    const r = caja.querySelector('#btn-refresh');
    caja.insertBefore(b, r ? r.nextSibling : caja.firstChild);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', botonFuente); else botonFuente();

  // Solo los administradores ven el botón 🧪. Se sabe quién es por el usuario de la Bitácora (o, si aún no se abre,
  // preguntándole a la base con la sesión); se recuerda en este navegador para mostrarlo al instante la próxima vez.
  // Si alguien que no es administrador tiene el modo portal encendido, se apaga solo.
  let consultandoAdm = false;
  function decidirAdmin(esAdm) {
    try { if (esAdm) localStorage.setItem('wp_es_admin', '1'); else localStorage.removeItem('wp_es_admin'); } catch (e) { /* nada */ }
    const b = document.getElementById('btn-fuente');
    if (b) b.style.display = esAdm ? '' : 'none';
    if (!esAdm && activo) {
      try { localStorage.removeItem(LLAVE); localStorage.removeItem('wp_tasks_cache'); localStorage.removeItem('wp_tasks_cache_portal'); } catch (e) { /* nada */ }
      location.href = location.pathname;
    }
  }
  async function revisarAdmin() {
    const V = typeof VistaProyectos !== 'undefined' ? VistaProyectos : null;
    if (V && V.yo) { decidirAdmin(!!V.yo.es_admin); return true; }
    if (V && V.session && V.sb && !consultandoAdm) {
      consultandoAdm = true;
      try {
        const r = await V.sb.from('usuarios').select('es_admin').eq('auth_id', V.session.user.id).maybeSingle();
        if (r && r.data) { decidirAdmin(!!r.data.es_admin); return true; }
      } catch (e) { /* se vuelve a intentar */ }
      consultandoAdm = false;
    }
    return false;
  }
  const relojAdm = setInterval(async () => { if (await revisarAdmin()) clearInterval(relojAdm); }, 2500);

  if (!activo || typeof PlantaAPI === 'undefined') return;

  const P = {
    sb: null,
    estados: [],            // estados de OP del portal
    campos: new Map(),      // clave → { clave, tipo, opciones }
    origen: new Map(),      // id del ítem → 'portal' | 'clickup'
    oficial: false,         // config.portal_oficial
    colas: new Map(),       // id → promesa: los guardados de un mismo ítem van uno tras otro
    pendienteSesion: false, // la última carga falló por no haber sesión
    enganchado: false,
  };

  // Caché propio (para no mezclar con el de ClickUp) y más corto
  PlantaAPI._CACHE_KEY = 'wp_tasks_cache_portal';
  PlantaAPI._CACHE_TTL = 60 * 1000;

  // Llaves de los campos del portal, con los mismos nombres que Planta usa para los de ClickUp
  const CAMPOS = {
    inicioCorte: 'inicio_corte', finCorte: 'fin_corte', inicioChapilla: 'inicio_chapilla', finChapilla: 'fin_chapilla',
    inicioEnchape: 'inicio_enchape', finEnchape: 'fin_enchape', inicioArmado: 'inicio_armado', finArmado: 'fin_armado',
    inicioEbanisteria: 'inicio_ebanisteria', finEbanisteria: 'fin_ebanisteria', inicioPintura: 'inicio_pintura',
    finPintura: 'fin_pintura', entregaPintura: 'entrega_pintura', inicioReproceso: 'inicio_reproceso', finReproceso: 'fin_reproceso',
    causaReproceso: 'causa_reproceso', envioFabrica: 'envio_a_fabrica', noOp: 'no_op', nivel: 'nivel',
    ebanista: 'ebanista', pintor: 'pintor', acabado: 'acabado', extra: 'extra',
  };

  // ── Conexión ───────────────────────────────────────────────
  async function cliente() {
    for (let i = 0; i < 40 && !(typeof VistaProyectos !== 'undefined' && VistaProyectos.sb); i++) await new Promise(r => setTimeout(r, 100));
    if (typeof VistaProyectos === 'undefined' || !VistaProyectos.sb) throw new Error('Fuente PORTAL: no cargó la conexión con el portal. Recarga la página.');
    const sb = VistaProyectos.sb;
    const { data } = await sb.auth.getSession();
    if (!data || !data.session) {
      P.pendienteSesion = true;
      if (!P.enganchado) {
        P.enganchado = true;
        sb.auth.onAuthStateChange(ev => {       // al entrar con Google, Planta se actualiza sola
          if (ev === 'SIGNED_IN' && P.pendienteSesion) { P.pendienteSesion = false; if (typeof App !== 'undefined') App._sync({ force: true }); }
        });
      }
      throw new Error('Fuente PORTAL: entra a la pestaña "Proyectos", inicia sesión con Google y toca ↻.');
    }
    P.sb = sb;
    return sb;
  }

  async function meta() {
    const sb = await cliente();
    if (!P.estados.length || !P.campos.size) {
      const [re, rc] = await Promise.all([
        sb.from('estados').select('aplica, clave, nombre').eq('aplica', 'op'),
        sb.from('campos').select('clave, tipo, opciones'),
      ]);
      if (re.error) throw new Error(re.error.message);
      if (rc.error) throw new Error(rc.error.message);
      P.estados = re.data || [];
      P.campos = new Map((rc.data || []).map(c => [c.clave, c]));
    }
    return sb;
  }

  const D = v => { if (!v) return null; const d = new Date(v); return isNaN(d) ? null : d; };
  const opcion = (clave, id) => {
    const c = P.campos.get(clave);
    const o = c && (c.opciones || []).find(x => x.id === id);
    return o ? o.nombre : null;
  };
  const opciones = clave => Object.fromEntries((((P.campos.get(clave) || {}).opciones) || []).map(o => [normStr(o.nombre), o.id]));
  const nombres = clave => [...new Set((((P.campos.get(clave) || {}).opciones) || []).map(o => o.nombre).filter(Boolean))].sort();
  const nombreEstado = clave => { const e = P.estados.find(x => x.clave === clave); return (e ? e.nombre : String(clave || '')).toUpperCase(); };

  // ── Leer: el portal → la forma que Planta espera ───────────
  PlantaAPI.fetchOPs = async function ({ force = false, onProgress } = {}) {
    const prog = m => { if (onProgress) onProgress(m); };
    if (!force) {
      const c = this._getCache();
      if (c && c.fuente === 'portal' && Date.now() - c.timestamp < this._CACHE_TTL) { prog('⚡ Datos en caché'); return c; }
    }
    prog('Conectando con el portal...');
    const sb = await meta();
    const [rv, rg] = await Promise.all([
      sb.rpc('vista_proyectos', { p_con_cerrados: true }),
      sb.from('config').select('valor').eq('clave', 'portal_oficial').maybeSingle(),
    ]);
    if (rv.error) throw new Error(rv.error.message);
    P.oficial = !!(rg.data && (rg.data.valor === true || rg.data.valor === 'true'));
    const filas = rv.data || { proyectos: [], ops: [] };
    prog('Procesando ' + (filas.proyectos.length + filas.ops.length) + ' ítems...');

    P.origen = new Map();
    for (const it of filas.proyectos.concat(filas.ops)) P.origen.set(String(it.id), it.origen);
    const visible = it => P.oficial || it.origen === 'portal';        // en modo prueba: solo ítems de práctica

    const proy = new Map(filas.proyectos.filter(visible).map(p => [p.id, p]));
    const hijos = new Map();
    for (const o of filas.ops) {
      if (!proy.has(o.padre_id) || !visible(o)) continue;
      if (!hijos.has(o.padre_id)) hijos.set(o.padre_id, []);
      hijos.get(o.padre_id).push(o);
    }

    const parse = (r, p) => {
      const v = r.valores || {};
      const nivel = v.nivel !== undefined && v.nivel !== null && v.nivel !== '' ? (parseFloat(v.nivel) || null) : null;
      return {
        id: r.id, name: r.nombre || '', noOp: v.no_op !== undefined && v.no_op !== null ? String(v.no_op) : '',
        parent: r.padre_id, project: p.nombre, client: '', nivel,
        status: normStr(r.estado), statusRaw: nombreEstado(r.estado),
        ebanista: opcion('ebanista', v.ebanista), pintor: opcion('pintor', v.pintor),
        extra: v.extra === true || v.extra === 'true',
        inicioCorte: D(v.inicio_corte), finCorte: D(v.fin_corte), inicioChapilla: D(v.inicio_chapilla), finChapilla: D(v.fin_chapilla),
        inicioEnchape: D(v.inicio_enchape), finEnchape: D(v.fin_enchape), inicioArmado: D(v.inicio_armado), finArmado: D(v.fin_armado),
        inicioEbanisteria: D(v.inicio_ebanisteria), finEbanisteria: D(v.fin_ebanisteria),
        inicioPintura: D(v.inicio_pintura), finPintura: D(v.fin_pintura), entregaPintura: D(v.entrega_pintura),
        inicioReproceso: D(v.inicio_reproceso), finReproceso: D(v.fin_reproceso),
        causaReproceso: opcion('causa_reproceso', v.causa_reproceso),
        envioFabrica: D(v.envio_a_fabrica), salidaFabrica: D(r.fecha_limite),
        acabado: v.acabado !== undefined && v.acabado !== null ? String(v.acabado) : '',
        projectRoot: p.nombre, rootId: p.id, parentId: r.padre_id,
      };
    };

    const ops = [], opsEmpaque = [], proyectos = [];
    for (const p of proy.values()) {
      const hs = hijos.get(p.id) || [];
      let total = 0, pendientes = 0, primerEnvio = null;
      for (const r of hs) {
        const est = normStr(r.estado);
        if (est === 'cancelado') continue;
        total++;
        if (typeof Grupos !== 'undefined' && Grupos.POR_ASIGNAR.has(est)) pendientes++;
        const ms = D((r.valores || {}).envio_a_fabrica);
        if (ms && (primerEnvio === null || ms.getTime() < primerEnvio)) primerEnvio = ms.getTime();
        if (ACTIVE_STATUSES.has(est)) ops.push(parse(r, p));
        else if (est === 'empaque') opsEmpaque.push(parse(r, p));
      }
      proyectos.push({
        id: p.id, name: p.nombre || '', status: normStr(p.estado),
        created: p.creado_en ? new Date(p.creado_en).getTime() : 0, total, pendientes, primerEnvio,
      });
    }

    const fieldIds = Object.assign({}, CAMPOS, { cliente: null, ebanistaOpts: opciones('ebanista'), pintorOpts: opciones('pintor') });
    const result = {
      ops, opsEmpaque, proyectos, ebanistas: nombres('ebanista'), pintores: nombres('pintor'),
      fieldIds, lastSync: Date.now(), fuente: 'portal',
    };
    this._setCache(result);
    P.ultima = Date.now();
    pintarBarra();
    prog(ops.length + ' OPs activos encontrados.');
    return result;
  };

  // ── Guardar: Planta → el portal ────────────────────────────
  // Los guardados de un mismo ítem van uno tras otro (Planta a veces manda varios seguidos)
  function enCola(id, fn) {
    const k = String(id);
    const antes = P.colas.get(k) || Promise.resolve();
    const sigue = antes.catch(() => {}).then(fn);
    P.colas.set(k, sigue);
    sigue.catch(() => {}).then(() => { if (P.colas.get(k) === sigue) P.colas.delete(k); });
    return sigue;
  }

  // En modo prueba solo se cambian ítems de práctica: los de ClickUp los sigue manejando ClickUp
  async function permitir(id) {
    if (P.oficial) return;
    let o = P.origen.get(String(id));
    if (!o) {
      const sb = await cliente();
      const r = await sb.from('items').select('origen').eq('id', String(id)).maybeSingle();
      o = r.data ? r.data.origen : null;
    }
    if (o !== 'portal') {
      throw new Error('Modo prueba de la fuente PORTAL: este ítem es de ClickUp y no se cambia desde aquí. Usa un ítem de práctica.');
    }
  }

  async function actualizar(id, cambios) {
    const sb = await cliente();
    const r = await sb.from('items').update(cambios).eq('id', String(id)).select('id');
    if (r.error) throw new Error(r.error.message);
    if (!r.data || !r.data.length) throw new Error('El portal no aceptó el cambio (¿tu usuario no es administrador? En modo prueba solo ellos editan).');
  }

  async function ponerValor(id, clave, valor) {
    const sb = await cliente();
    const r = await sb.from('items').select('valores').eq('id', String(id)).single();     // se lee de nuevo para no pisar otros campos
    if (r.error) throw new Error(r.error.message);
    const v = Object.assign({}, r.data.valores || {});
    if (valor === null || valor === undefined || valor === '') delete v[clave]; else v[clave] = valor;
    await actualizar(id, { valores: v });
  }

  PlantaAPI.setField = function (taskId, clave, value) {
    return enCola(taskId, async () => {
      await permitir(taskId);
      await meta();
      const c = P.campos.get(clave);
      let v = value;
      if (c && c.tipo === 'fecha' && value !== null && value !== undefined && value !== '') v = new Date(Number(value)).toISOString();
      await ponerValor(taskId, clave, v);
      return {};
    });
  };
  PlantaAPI.removeField = function (taskId, clave) {
    return enCola(taskId, async () => { await permitir(taskId); await ponerValor(taskId, clave, null); });
  };
  PlantaAPI.setDueDate = function (taskId, ms) {
    return enCola(taskId, async () => { await permitir(taskId); await actualizar(taskId, { fecha_limite: new Date(Number(ms)).toISOString() }); return {}; });
  };
  PlantaAPI.clearDueDate = function (taskId) {
    return enCola(taskId, async () => { await permitir(taskId); await actualizar(taskId, { fecha_limite: null }); });
  };
  PlantaAPI.setStatus = function (taskId, nombre) {
    return enCola(taskId, async () => {
      await permitir(taskId);
      await meta();
      const n = normStr(nombre);
      const e = P.estados.find(x => normStr(x.clave) === n || normStr(x.nombre) === n);
      if (!e) throw new Error('El portal no tiene el estado "' + nombre + '".');
      await actualizar(taskId, { estado: e.clave });
      return {};
    });
  };
  PlantaAPI.markComplete = function (opId, nombre) { return PlantaAPI.setStatus(opId, nombre || 'BODEGA'); };

  // ── Reprocesos: antes cambiaban el estado de la OP directo en ClickUp; ahora lo hacen en el portal ──
  //    Al terminar un reproceso la OP regresa a su estado anterior; al reabrirlo vuelve a "reproceso".
  //    (reprocesos.js se carga después de este archivo, por eso se parcha al terminar de cargar la página)
  function parcharReprocesos() {
    if (typeof Reprocesos === 'undefined' || Reprocesos._pfCu) return;
    Reprocesos._pfCu = true;
    let estados = null;
    const leerEstados = async () => {
      if (!estados) {
        const sb = await meta();
        const r = await sb.from('estados').select('clave, nombre, clickup_equivale').eq('aplica', 'op');
        if (r.error) throw new Error(r.error.message);
        estados = r.data || [];
      }
      return estados;
    };
    // Por clave, por nombre, o por cómo se llamaba en ClickUp (los reprocesos viejos guardan "en instalación", etc.)
    const buscarEstado = async nombre => {
      const n = normStr(nombre);
      const es = await leerEstados();
      return es.find(x => normStr(x.clave) === n || normStr(x.nombre) === n)
        || es.find(x => (x.clickup_equivale || []).some(c => normStr(c) === n));
    };
    Reprocesos._cu = async function (metodo, path, cuerpo) {
      const sb = await meta();
      const es = await leerEstados();
      if (/^list\//.test(path)) return { statuses: es.map(e => ({ status: String(e.nombre).toLowerCase() })) };
      const m = /^task\/([^/?]+)/.exec(path);
      if (!m) throw new Error('Fuente PORTAL: esa consulta de ClickUp no existe aquí.');
      const id = decodeURIComponent(m[1]);
      if (metodo === 'GET') {
        const r = await sb.from('items').select('estado').eq('id', id).maybeSingle();
        if (r.error || !r.data) throw new Error('El portal no tiene esa OP.');
        return { status: { status: nombreEstado(r.data.estado).toLowerCase() }, list: { id: 'portal' } };
      }
      if (metodo === 'PUT' && cuerpo && cuerpo.status) {
        const e = await buscarEstado(cuerpo.status);
        if (!e) throw new Error('El portal no tiene el estado "' + cuerpo.status + '".');
        await PlantaAPI.setStatus(id, e.clave);
        return {};
      }
      throw new Error('Fuente PORTAL: operación no soportada.');
    };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', parcharReprocesos); else parcharReprocesos();

  // ── Barrita de abajo: indica la fuente y ayuda con las prácticas ──
  const hoy = () => new Date().toISOString().slice(0, 10);

  function pintarBarra() {
    let b = document.getElementById('pf-barra');
    if (!b) {
      b = document.createElement('div');
      b.id = 'pf-barra';
      b.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:9999;background:#1f1a15;color:#fff;border-radius:12px;padding:8px 12px;font:500 12px DM Sans,Inter,sans-serif;display:flex;gap:8px;align-items:center;flex-wrap:wrap;box-shadow:0 6px 20px rgba(0,0,0,.25);max-width:92vw';
      document.body.appendChild(b);
      b.addEventListener('click', e => {
        const a = e.target.closest('[data-pf]');
        if (!a) return;
        if (a.dataset.pf === 'clickup') { try { localStorage.removeItem(LLAVE); localStorage.removeItem('wp_tasks_cache'); } catch (x) { /* nada */ } location.href = location.pathname; }
        else if (a.dataset.pf === 'crear') crearPractica(a);
        else if (a.dataset.pf === 'borrar') borrarPracticas(a);
      });
    }
    const btn = 'background:#fff1;border:1px solid #fff4;color:#fff;border-radius:8px;padding:3px 9px;cursor:pointer;font:inherit';
    b.innerHTML = '<span>' + (P.oficial ? '🟢 Fuente: PORTAL' : '🧪 Fuente: PORTAL · prueba (solo ítems de práctica)') + '</span>'
      + (P.oficial ? '' : '<button style="' + btn + '" data-pf="crear">＋ Crear práctica</button><button style="' + btn + '" data-pf="borrar">🗑 Borrar prácticas</button>')
      + '<button style="' + btn + '" data-pf="clickup">↩ ClickUp</button>';
  }
  document.addEventListener('DOMContentLoaded', pintarBarra);

  // Si Planta ya estaba refrescando, se espera a que termine y se vuelve a refrescar (si no, quedaría con datos viejos)
  const sincronizar = async () => {
    try { PlantaAPI.clearCache(); } catch (e) { /* nada */ }
    if (typeof App === 'undefined') return null;
    if (App._syncPromise) { try { await App._syncPromise; } catch (e) { /* nada */ } }
    return App._sync({ force: true });
  };

  // ── En vivo: cuando el motor de la Bitácora avisa de un cambio ("pv-cambio"), Planta se vuelve a leer ──
  // (el aviso lo manda js/edicion.js de reportes por Supabase Realtime). Planta también escribe al sincronizar
  // (fechas de la cola), así que se deja un respiro de 8 s entre lecturas para no rebotar.
  function lecturaViva() {
    clearTimeout(P.espera);
    const falta = Math.max(1200, 8000 - (Date.now() - (P.ultimaViva || 0)));
    P.espera = setTimeout(function intentar() {
      if (document.hidden) return;
      const a = document.activeElement;
      if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) { P.espera = setTimeout(intentar, 2500); return; }   // no se pisa lo que alguien está escribiendo
      P.ultimaViva = Date.now();
      sincronizar();
    }, falta);
  }
  window.addEventListener('pv-cambio', lecturaViva);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - (P.ultima || 0) > 20000) lecturaViva();
  });

  // Crea 1 proyecto de práctica con 3 OPs ya "enviadas a fábrica"
  async function crearPractica(btn) {
    const txt = btn.textContent;
    btn.disabled = true; btn.textContent = 'Creando…';
    try {
      const sb = await meta();
      const num = '9' + String(Date.now()).slice(-4);
      const nombres = ['MUEBLE DE PRÁCTICA A', 'MUEBLE DE PRÁCTICA B', 'MUEBLE DE PRÁCTICA C'];
      const payload = {
        proyecto: { nombre: 'PRÁCTICA PLANTA ' + num, descripcion: 'Ítems de práctica para probar Planta con el portal. Se pueden borrar.', prioridad: null, valores: {} },
        cotizacion: { numero: num, fecha: hoy() },
        ops: nombres.map((n, i) => ({ no_op: num + '-0' + (i + 1), nombre: n, nivel: 2, acabado: 'PRÁCTICA' })),
      };
      const r = await sb.rpc('crear_desde_cotizacion', { p: payload });
      if (r.error) throw new Error(r.error.message);
      const creadas = (r.data && r.data.ops) || [];
      const estado = (P.estados.find(e => normStr(e.clave) === 'enviado a fabrica') || {}).clave;
      if (!estado) throw new Error('No encontré el estado "enviado a fábrica" en el portal.');
      let fallos = 0;
      for (const o of creadas) {
        const cur = await sb.from('items').select('valores').eq('id', o.id).single();
        const valores = Object.assign({}, (cur.data || {}).valores || {}, { envio_a_fabrica: new Date().toISOString() });
        const w = await sb.from('items').update({ estado, valores }).eq('id', o.id).select('id');
        if (w.error || !w.data || !w.data.length) fallos++;
      }
      await sincronizar();
      alert('Listo: proyecto PRÁCTICA PLANTA ' + num + ' con ' + creadas.length + ' OPs.' + (fallos ? '\n' + fallos + ' OP(s) quedaron en "sin asignar": pásalas a "enviado a fábrica" desde la pestaña Bitácora.' : ''));
    } catch (e) {
      alert('No se pudo crear la práctica: ' + e.message);
    } finally { btn.disabled = false; btn.textContent = txt; }
  }

  // Borra los proyectos de práctica y lo que Planta guardó de ellos en sus tablas propias
  async function borrarPracticas(btn) {
    const txt = btn.textContent;
    btn.disabled = true; btn.textContent = 'Buscando…';
    try {
      const sb = await meta();
      if (typeof DB === 'undefined' || !DB._sb) throw new Error('Planta todavía no terminó de cargar.');
      const r = await sb.from('items').select('id, nombre').eq('tipo', 'proyecto').eq('origen', 'portal').like('nombre', 'PRÁCTICA PLANTA%');
      if (r.error) throw new Error(r.error.message);
      const proys = r.data || [];
      if (!proys.length) { alert('No hay proyectos de práctica.'); return; }
      if (!confirm('Se borrarán ' + proys.length + ' proyecto(s) de práctica con sus OPs, y lo que Planta guardó de ellas (asignaciones, historial, producción, tiempos…). No toca nada real.\n\n¿Continuar?')) return;
      btn.textContent = 'Borrando…';
      for (const p of proys) {
        const o = await sb.from('items').select('id').eq('padre_id', p.id);
        const ids = (o.data || []).map(x => x.id);
        await limpiarPlanta(ids);
        try { await DB._sb.from('prioridades').delete().eq('proyecto_id', p.nombre); } catch (e) { /* nada */ }   // Planta guarda la prioridad por nombre de proyecto
        const d = await sb.rpc('borrar_item', { p_id: p.id });
        if (d.error) throw new Error(d.error.message);
      }
      await sincronizar();
      alert('Prácticas borradas.');
    } catch (e) {
      alert('No se pudo borrar: ' + e.message);
    } finally { btn.disabled = false; btn.textContent = txt; }
  }

  async function limpiarPlanta(ids) {
    if (!ids.length || typeof DB === 'undefined' || !DB._sb) return;
    const tablas = ['asignaciones', 'historial', 'produccion', 'tiempos_op', 'planos', 'partes_op', 'cron_seen_ops', 'cola_fechas', 'cron_comentarios'];
    for (const t of tablas) {
      try { await DB._sb.from(t).delete().in('op_id', ids); } catch (e) { /* esa tabla no existe: se sigue */ }
    }
    for (const id of ids) {
      try { await DB._sb.from('cron_seen_ops').delete().like('op_id', id + '@%'); } catch (e) { /* nada */ }
    }
    try { await DB._sb.from('op_vinculos').delete().or('op_id_1.in.(' + ids.join(',') + '),op_id_2.in.(' + ids.join(',') + ')'); } catch (e) { /* nada */ }
  }
})();
