// ─────────────────────────────────────────────────────────────
// js/portal_fuente.js — Planta conectada con la Bitácora
//
// Planta lee y guarda todo por medio de PlantaAPI (clickup.js). Este archivo decide por dónde:
//
//   · Administrador con la sesión de la Bitácora iniciada → lee y guarda en la Bitácora.
//     Lo que cambia ahí se copia a ClickUp.
//   · Todos los demás, antes del cambio → ClickUp, como siempre.
//   · Con "Sistema oficial" prendido → todos leen y guardan en la Bitácora, con su cuenta y sus permisos.
//
// En los dos casos las pantallas reciben las OPs con la misma forma.
// Va después de clickup.js y antes de app.js.
// ─────────────────────────────────────────────────────────────
(function () {
  if (typeof PlantaAPI === 'undefined') return;

  // ── ¿Por dónde se lee y se guarda? ──
  const RECUERDO = 'wp_modo';
  const LLAVE_PORTAL = 'wp_tasks_cache_portal';
  const CU = {};
  ['fetchOPs', 'setField', 'removeField', 'setDueDate', 'clearDueDate', 'setStatus', 'markComplete'].forEach(n => { if (PlantaAPI[n]) CU[n] = PlantaAPI[n]; });
  const CU_LLAVE = PlantaAPI._CACHE_KEY, CU_TTL = PlantaAPI._CACHE_TTL;
  const PO = {};                          // las mismas funciones, contra la Bitácora
  const esUuid = x => /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(String(x || ''));   // los campos de ClickUp tienen id largo
  let decision = null, fuente = null, escuchando = false;
  try { if (localStorage.getItem(RECUERDO) === 'portal') PlantaAPI._CACHE_KEY = LLAVE_PORTAL; } catch (e) { /* nada */ }

  const OFICIAL = 'wp_oficial';
  const oficialRecordado = () => { try { return localStorage.getItem(OFICIAL) === '1'; } catch (e) { return false; } };
  async function esOficial(sb) {
    try {
      const g = await sb.from('config').select('valor').eq('clave', 'portal_oficial').maybeSingle();
      if (!g.error) {
        const v = !!(g.data && (g.data.valor === true || g.data.valor === 'true'));
        try { localStorage.setItem(OFICIAL, v ? '1' : '0'); } catch (e) { /* nada */ }
        return v;
      }
    } catch (e) { /* sin red: vale lo último que se supo */ }
    return oficialRecordado();
  }

  async function decidir() {
    try {
      for (let i = 0; i < 40 && !(typeof VistaProyectos !== 'undefined' && VistaProyectos.sb); i++) await new Promise(r => setTimeout(r, 100));
      const sb = typeof VistaProyectos !== 'undefined' ? VistaProyectos.sb : null;
      if (!sb) return oficialRecordado() ? 'portal' : 'clickup';
      if (!escuchando) {
        escuchando = true;
        sb.auth.onAuthStateChange(ev => {       // al entrar o salir, se vuelve a decidir
          if (ev !== 'SIGNED_IN' && ev !== 'SIGNED_OUT') return;
          setTimeout(async () => {
            const antes = fuente;
            decision = null;
            const ahora = await modo();
            if (antes && ahora !== antes) sincronizar();
          }, 0);
        });
      }
      const { data } = await sb.auth.getSession();
      if (!data || !data.session) return oficialRecordado() ? 'portal' : 'clickup';
      const [r, oficial] = await Promise.all([
        sb.from('usuarios').select('es_admin').eq('auth_id', data.session.user.id).maybeSingle(),
        esOficial(sb),
      ]);
      return (r.data && r.data.es_admin) || oficial ? 'portal' : 'clickup';
    } catch (e) { return oficialRecordado() ? 'portal' : 'clickup'; }
  }
  const modo = () => decision || (decision = decidir());
  const enPortal = async () => (fuente || await modo()) === 'portal';

  function marca(texto) {                 // etiqueta discreta: solo la ve quien está leyendo de la Bitácora
    let b = document.getElementById('pf-marca');
    if (!texto) { if (b) b.remove(); return; }
    if (!document.body) return;
    if (!b) {
      b = document.createElement('div');
      b.id = 'pf-marca';
      b.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:9999;background:#1f1a15;color:#fff;border-radius:99px;padding:4px 12px;font:500 12px DM Sans,Inter,sans-serif;opacity:.85;pointer-events:none';
      document.body.appendChild(b);
    }
    b.textContent = texto;
  }

  function usar(f) {
    fuente = f;
    PlantaAPI._CACHE_KEY = f === 'portal' ? LLAVE_PORTAL : CU_LLAVE;
    PlantaAPI._CACHE_TTL = f === 'portal' ? 60 * 1000 : CU_TTL;
    try { localStorage.setItem(RECUERDO, f); } catch (e) { /* nada */ }
    marca('');   // ya no hace falta avisar de dónde salen los datos
  }

  PlantaAPI.fetchOPs = async function (opts) {
    if (await modo() === 'portal') {
      try { usar('portal'); return await leerPortal.call(this, opts); }
      catch (e) {
        if (oficialRecordado()) throw e;   // ya es oficial: no se muestran datos viejos de ClickUp
        console.warn('[Bitácora] no respondió, se lee ClickUp:', e.message);
        usar('clickup');
        marca('⚠ Leyendo ClickUp: la Bitácora no respondió');
        return CU.fetchOPs.call(this, opts);
      }
    }
    usar('clickup');
    try { return await CU.fetchOPs.call(this, opts); }
    catch (e) {
      // ClickUp rechazó la conexión: si la persona entró con su cuenta, se lee y se guarda en la Bitácora
      if (!/ClickUp 40[13]/.test(String(e && e.message))) throw e;
      const sb = typeof VistaProyectos !== 'undefined' ? VistaProyectos.sb : null;
      const s = sb ? await sb.auth.getSession() : null;
      if (!s || !s.data || !s.data.session) throw e;
      console.warn('[Bitácora] ClickUp no dejó entrar, se lee la Bitácora:', e.message);
      decision = Promise.resolve('portal');
      usar('portal');
      return leerPortal.call(this, opts);
    }
  };
  // Los campos se mandan según de dónde vino su id; estados y fecha límite, según lo que se está leyendo
  ['setField', 'removeField'].forEach(n => {
    if (CU[n]) PlantaAPI[n] = function (id, clave, ...mas) {
      if (!esUuid(clave)) return PO[n](id, clave, ...mas);
      if (oficialRecordado()) return Promise.reject(new Error('Esta página quedó abierta desde antes del cambio. Recárgala y vuelve a intentar.'));
      return CU[n].call(PlantaAPI, id, clave, ...mas);
    };
  });
  ['setDueDate', 'clearDueDate', 'setStatus', 'markComplete'].forEach(n => {
    if (CU[n]) PlantaAPI[n] = async function (...a) {
      return (await enPortal()) && PO[n] ? PO[n](...a) : CU[n].apply(PlantaAPI, a);
    };
  });

  // Una página abierta desde antes del cambio se recarga sola cuando se prende "Sistema oficial"
  setInterval(async () => {
    if (fuente !== 'clickup' || document.hidden) return;
    const a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
    const sb = typeof VistaProyectos !== 'undefined' ? VistaProyectos.sb : null;
    if (!sb) return;
    const { data } = await sb.auth.getSession();
    if (data && data.session && await esOficial(sb)) location.reload();
  }, 3 * 60 * 1000);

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
        sb.from('estados').select('aplica, clave, nombre, clickup_equivale').eq('aplica', 'op'),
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
  const leerPortal = async function ({ force = false, onProgress } = {}) {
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
    const visible = it => it.origen !== 'portal' || !/PR[ÁA]CTICA/i.test(it.nombre || '');   // todo menos las prácticas viejas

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

  async function actualizar(id, cambios) {
    const sb = await cliente();
    const r = await sb.from('items').update(cambios).eq('id', String(id)).select('id');
    if (r.error) throw new Error(r.error.message);
    if (!r.data || !r.data.length) throw new Error('La Bitácora no aceptó el cambio (¿tu usuario puede editar ahí?).');
  }

  async function ponerValor(id, clave, valor) {
    const sb = await cliente();
    const r = await sb.from('items').select('valores').eq('id', String(id)).single();     // se lee de nuevo para no pisar otros campos
    if (r.error) throw new Error(r.error.message);
    const v = Object.assign({}, r.data.valores || {});
    if (valor === null || valor === undefined || valor === '') delete v[clave]; else v[clave] = valor;
    await actualizar(id, { valores: v });
  }

  PO.setField = function (taskId, clave, value) {
    return enCola(taskId, async () => {
      await meta();
      const c = P.campos.get(clave);
      let v = value;
      if (c && c.tipo === 'fecha' && value !== null && value !== undefined && value !== '') v = new Date(Number(value)).toISOString();
      await ponerValor(taskId, clave, v);
      return {};
    });
  };
  PO.removeField = function (taskId, clave) {
    return enCola(taskId, async () => { await ponerValor(taskId, clave, null); });
  };
  PO.setDueDate = function (taskId, ms) {
    return enCola(taskId, async () => { await actualizar(taskId, { fecha_limite: new Date(Number(ms)).toISOString() }); return {}; });
  };
  PO.clearDueDate = function (taskId) {
    return enCola(taskId, async () => { await actualizar(taskId, { fecha_limite: null }); });
  };
  PO.setStatus = function (taskId, nombre) {
    return enCola(taskId, async () => {
      await meta();
      const n = normStr(nombre);
      const e = P.estados.find(x => normStr(x.clave) === n || normStr(x.nombre) === n)
        || P.estados.find(x => (x.clickup_equivale || []).some(c => normStr(c) === n));
      if (!e) throw new Error('El portal no tiene el estado "' + nombre + '".');
      await actualizar(taskId, { estado: e.clave });
      return {};
    });
  };
  PO.markComplete = function (opId, nombre) { return PlantaAPI.setStatus(opId, nombre || 'BODEGA'); };

  // Deja a alguien como opción de una columna de lista (EBANISTA / PINTOR) si todavía no está. Devuelve el id de la opción.
  PO.asegurarOpcion = async function (clave, nombre) {
    nombre = String(nombre || '').trim();
    if (!nombre) return null;
    const sb = await meta();
    const r = await sb.from('campos').select('clave, tipo, opciones').eq('clave', clave).maybeSingle();
    if (r.error) throw new Error(r.error.message);
    if (!r.data) throw new Error('No existe la columna ' + clave + '.');
    const ops = r.data.opciones || [];
    const ya = ops.find(o => normStr(o.nombre) === normStr(nombre));
    if (ya) { P.campos.set(clave, r.data); return ya.id; }
    const nueva = { id: crypto.randomUUID(), nombre, color: null, orden: ops.length };
    const w = await sb.from('campos').update({ opciones: ops.concat([nueva]) }).eq('clave', clave).select('clave');
    if (w.error) throw new Error(w.error.message);
    if (!w.data || !w.data.length) throw new Error('Tu usuario no puede agregar opciones a la columna ' + clave + ': pídeselo a un administrador.');
    P.campos.set(clave, Object.assign({}, r.data, { opciones: ops.concat([nueva]) }));
    return nueva.id;
  };
  PlantaAPI.asegurarOpcion = async function (clave, nombre) { return (await enPortal()) ? PO.asegurarOpcion(clave, nombre) : null; };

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
    const cuClickUp = Reprocesos._cu;
    Reprocesos._cu = async function (metodo, path, cuerpo) {
      if (!(await enPortal())) return cuClickUp.call(this, metodo, path, cuerpo);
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

  // ── 🔔 Actualizaciones: con la Bitácora, el resumen sale de su historial de estados (no le pregunta a ClickUp) ──
  //    (novedades.js se carga después de este archivo, por eso se parcha al terminar de cargar la página)
  function parcharNovedades() {
    if (typeof Novedades === 'undefined' || Novedades._pf) return;
    Novedades._pf = true;

    // En Planta, todos los pasos de instalación cuentan como "en instalación"
    const INST = new Set(['sin comenzar', 'en proceso', 'retoques', 'en reparacion', 'enviado a instalacion', 'instalaciones']);
    const llave = v => { const n = normStr(v || ''); return INST.has(n) ? 'en instalacion' : n; };

    async function eventos(sb, filtro) {
      const out = [];
      let ult = 0;
      for (;;) {
        let q = sb.from('actividad').select('id,item_id,antes,despues,creado_en').eq('tipo', 'estado').gt('id', ult);
        const r = await filtro(q).order('id').limit(1000);
        if (r.error) throw new Error('La Bitácora no entregó el historial de estados: ' + r.error.message);
        out.push(...r.data);
        if (r.data.length < 1000) return out;
        ult = r.data[r.data.length - 1].id;
      }
    }
    async function items(sb, ids) {
      const out = [];
      for (let i = 0; i < ids.length; i += 100) {
        const r = await sb.from('items').select('id,tipo,padre_id,nombre,valores,origen,unido_a').in('id', ids.slice(i, i + 100));
        if (r.error) throw new Error('La Bitácora no entregó las OPs: ' + r.error.message);
        out.push(...r.data);
      }
      return out;
    }

    async function leer({ from, to }) {
      const sb = await meta();
      const delPeriodo = await eventos(sb, q => q.gte('creado_en', from.toISOString()).lte('creado_en', to.toISOString()));
      const tocados = [...new Set(delPeriodo.map(e => e.item_id))];
      if (!tocados.length) return [];
      const ops = (await items(sb, tocados)).filter(o => o.tipo === 'op' && !o.unido_a && !(o.origen === 'portal' && /PR[ÁA]CTICA/i.test(o.nombre || '')));
      if (!ops.length) return [];
      const ids = ops.map(o => o.id);
      const historia = [];
      for (let i = 0; i < ids.length; i += 100) historia.push(...await eventos(sb, q => q.in('item_id', ids.slice(i, i + 100))));
      const de = new Map();
      for (const e of historia) {
        const ts = new Date(e.creado_en).getTime();
        if (!e.despues || !(ts > 0)) continue;
        if (!de.has(e.item_id)) de.set(e.item_id, []);
        de.get(e.item_id).push({ id: e.id, ts, antes: e.antes, despues: e.despues });
      }
      const padres = [...new Set(ops.map(o => o.padre_id).filter(Boolean))];
      const proyecto = new Map((await items(sb, padres)).map(p => [p.id, p.nombre || '']));

      const desdeMs = from.getTime(), hastaMs = to.getTime();
      const out = [];
      for (const o of ops) {
        const evs = (de.get(o.id) || []).sort((a, b) => a.ts - b.ts || a.id - b.id);
        // Última vez que la OP entró a cada etapa (igual que contaba ClickUp)
        const ultima = new Map();
        let previa = null;
        for (const e of evs) {
          const k = llave(e.despues);
          if (k !== previa) ultima.set(k, { k, ts: e.ts, antes: e.antes });
          previa = k;
        }
        const regs = [...ultima.values()].sort((a, b) => a.ts - b.ts);
        const lista = [];
        for (const r of regs) {
          const et = Novedades.ETAPAS[r.k];
          if (!et || r.ts < desdeMs || r.ts > hastaMs) continue;
          lista.push({ ts: new Date(r.ts), label: et.label, icon: et.icon, grupo: et.grupo, previo: r.antes ? Novedades._etq(llave(r.antes)) : null });
        }
        if (!lista.length) continue;
        const v = o.valores || {};
        out.push({
          op: { id: o.id, name: (o.nombre || '').trim(), noOp: v.no_op !== undefined && v.no_op !== null ? String(v.no_op).trim() : '' },
          proj: proyecto.get(o.padre_id) || '(Sin proyecto)',
          eventos: lista,
        });
      }
      return out;
    }

    const deClickUp = Novedades._leerClickUp;
    Novedades._leerDeClickUp = deClickUp;
    Novedades._leerClickUp = async function (rango) {
      return (await enPortal()) ? leer(rango) : deClickUp.call(this, rango);
    };
    // Los textos dicen de dónde salió
    const textos = h => (fuente === 'portal'
      ? h.replace(/Consultando ClickUp…/g, 'Consultando la Bitácora…').replace(/historial de estados de ClickUp/g, 'historial de estados de la Bitácora')
      : h);
    const docHtml = Novedades._docHtml;
    Novedades._docHtml = function (data) { return textos(docHtml.call(this, data)); };
    const build = Novedades._build;
    Novedades._build = function () {
      build.call(this);
      const n = document.querySelector('#nv-overlay .nv-nota');
      if (n) n.textContent = textos(n.textContent);
    };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', parcharNovedades); else parcharNovedades();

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
  window.addEventListener('pv-cambio', () => { if (fuente === 'portal') lecturaViva(); });
  document.addEventListener('visibilitychange', () => {
    if (fuente === 'portal' && !document.hidden && Date.now() - (P.ultima || 0) > 20000) lecturaViva();
  });

})();
