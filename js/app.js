// ─────────────────────────────────────────────────────────────
// js/app.js — Application bootstrap, routing, auto-refresh
// ─────────────────────────────────────────────────────────────

const App = {
  _data:             null,   // ClickUp data: { ops, ebanistas, fieldIds, lastSync }
  _dbData:           null,   // Supabase data: { asignaciones, prioridades, produccion, personas }
  _refreshTimer:     null,
  _REFRESH_INTERVAL: 5 * 60 * 1000,
  _lastPriorityShifts: [],
  _lastPriorityShiftProject: null,
  _pendingShifts: [],

  // ── DB data helpers (used by all tabs) ───────────────────
  buildAssignments(dbData) {
    const map = {};
    for (const row of (dbData?.asignaciones || [])) {
      if (!map[row.op_id]) map[row.op_id] = [];
      const stage = STAGE_ALIASES[row.etapa] || row.etapa;
      map[row.op_id].push({ person: row.persona, stage, estimatedDate: row.fecha_asignacion, comentario: row.comentario || '', subprocesos: row.subprocesos || '' });
    }
    return map;
  },

  // Orden de prioridad por nombre de proyecto. Los nombres guardados de cotizaciones que ahora
  // están unidas a un proyecto se traducen al nombre del proyecto (la primera posición manda).
  buildPriorities(dbData) {
    const alias = this._grupos?.alias;
    const out = [], visto = new Set();
    for (const r of (dbData?.prioridades || []).slice().sort((a, b) => a.orden - b.orden)) {
      const n = (alias && alias.get(r.proyecto_id)) || r.proyecto_id;
      if (visto.has(n)) continue;
      visto.add(n);
      out.push(n);
    }
    return out;
  },

  // Junta las cotizaciones de un mismo proyecto (mismo nombre antes de la primera "/", o unidas a mano)
  // y deja en cada OP el nombre del proyecto unido: así todo el sistema las ve como un solo proyecto.
  applyProjectGroups() {
    const d = this._data;
    if (!d) return;
    const ops = [...(d.ops || []), ...(d.opsEmpaque || [])];
    const rootIds = new Set(ops.map(o => o.rootId).filter(Boolean));
    const info = Grupos.build(d.proyectos || [], rootIds, this._dbData?.uniones || []);
    this._grupos = info;
    for (const op of ops) {
      if (!op.projectRoot) op.projectRoot = op.project;
      const g = op.rootId && info.porRaiz.get(op.rootId);
      op.project    = g ? g.nombre : op.projectRoot;
      op.projectKey = g ? g.key : null;
    }
  },

  buildPlanosMap(dbData) {
    const map = {};
    for (const p of (dbData?.planos || [])) map[p.op_id] = p.persona;
    return map;
  },

  buildPersonasMap(dbData) {
    const map = {};
    for (const p of (dbData?.personas || [])) {
      map[p.nombre] = p.tipo;
    }
    return map;
  },

  // Names explicitly deleted from the web app — stays hidden even if the
  // name is still a live option in ClickUp's EBANISTA/pintor dropdown.
  buildDeactivatedSet(dbData) {
    return new Set(
      (dbData?.personas || []).filter(p => p.activo === false).map(p => normStr(p.nombre))
    );
  },

  // stage id → the exact raw ClickUp status text used for it in this
  // workspace (discovered live, since casing/wording isn't hardcoded
  // the same way across every list — e.g. "en pintura", "en ebanistería").
  buildStageStatusMap(ops) {
    const map = {};
    for (const op of ops || []) {
      const stage = STATUS_TO_STAGE[op.status];
      if (stage && !map[stage]) map[stage] = op.statusRaw;
    }
    return map;
  },

  // op_id → { partnerId, vinculoId } for OPs linked as one (shared plano)
  buildLinkMap(dbData) {
    const map = {};
    for (const row of (dbData?.vinculos || [])) {
      map[row.op_id_1] = { partnerId: row.op_id_2, vinculoId: row.id };
      map[row.op_id_2] = { partnerId: row.op_id_1, vinculoId: row.id };
    }
    return map;
  },

  // Collapses linked OP pairs into a single display unit, preserving input order.
  // Returns [{ ops: [op] }] for singles, or [{ ops: [opA, opB], vinculoId }] for a linked pair.
  groupLinkedOps(ops, dbData) {
    const linkMap = this.buildLinkMap(dbData);
    const byId = new Map(ops.map(o => [o.id, o]));
    const seen = new Set();
    const groups = [];
    for (const op of ops) {
      if (seen.has(op.id)) continue;
      const link    = linkMap[op.id];
      const partner = link && byId.get(link.partnerId);
      if (partner && !seen.has(partner.id)) {
        groups.push({ ops: [op, partner], vinculoId: link.vinculoId });
        seen.add(op.id); seen.add(partner.id);
      } else {
        groups.push({ ops: [op] });
        seen.add(op.id);
      }
    }
    return groups;
  },

  // ── Init ─────────────────────────────────────────────────
  async init() {
    DB.init();
    this._setupNav();
    this._setupSettings();
    this._setupCompleteModal();
    this._setupTiemposModal();

    // Load Supabase data in parallel with ClickUp cache render
    this._dbData = { asignaciones: [], prioridades: [], produccion: [], personas: [], partes: [], vinculos: [] };
    const [cached] = await Promise.allSettled([
      this._loadDbData(),
    ]);

    // Instant render from ClickUp cache
    const clickupCache = PlantaAPI._getCache();
    if (clickupCache) {
      this._data = clickupCache;
      this._renderAll();
      this._setStatus('⚡ Desde caché', 'ok');
    } else {
      this._setStatus('Conectando...', 'loading');
    }

    // Fresh fetch from ClickUp
    await this._sync({ silent: !!clickupCache });

    // Auto-refresh
    this._refreshTimer = setInterval(() => this._sync({ silent: true }), this._REFRESH_INTERVAL);
  },

  async _loadDbData() {
    try {
      const [asignaciones, prioridades, produccion, personas, historial, tiempos, planos, partes, vinculos] = await Promise.all([
        DB.getAsignaciones(),
        DB.getPrioridades(),
        DB.getProduccion(),
        DB.getPersonas(),
        DB.getHistorial(),
        DB.getAllTiempos(),
        DB.getPlanos(),
        DB.getPartes(),
        DB.getVinculos().catch(e => { console.warn('[App] op_vinculos table missing?', e.message); return []; }),
      ]);
      this._dbData = {
        asignaciones: asignaciones || [],
        prioridades:  prioridades  || [],
        produccion:   produccion   || [],
        personas:     personas     || [],
        historial:    historial    || [],
        tiempos:      tiempos      || [],
        planos:       planos       || [],
        partes:       partes       || [],
        vinculos:     vinculos     || [],
      };
      // Comentarios compartidos del Cronograma (null = la tabla no responde; se usa localStorage).
      this._dbData.cronComentarios = await DB.getCronComentarios().catch(e => { console.warn('[App] cron_comentarios table missing?', e.message); return null; });
      // Uniones de proyectos hechas a mano (null = la tabla proyectos_union no existe todavía).
      this._dbData.uniones = await DB.getUniones().catch(e => { console.warn('[App] proyectos_union table missing?', e.message); return null; });
    } catch (e) {
      console.error('[App] DB load failed:', e.message);
    }
  },

  // ── Sync ─────────────────────────────────────────────────
  _syncPromise: null,

  // Dedupes overlapping calls (e.g. the 5-min auto-refresh firing while a
  // manual ↻ is still running) into a single in-flight sync.
  _sync(opts) {
    if (this._syncPromise) return this._syncPromise;
    this._syncPromise = this._doSync(opts).finally(() => { this._syncPromise = null; });
    return this._syncPromise;
  },

  async _doSync({ force = false, silent = false } = {}) {
    if (!silent) this._setStatus('Sincronizando...', 'loading');
    try {
      this._data = await PlantaAPI.fetchOPs({
        force,
        onProgress: msg => { if (!silent) this._setStatus(msg, 'loading'); },
      });
      // Refresh DB data on each sync
      await this._loadDbData();
      this.applyProjectGroups();
      // Seed personas from ClickUp ebanistas + pintores dropdowns
      await this._seedPersonas(this._data.ebanistas || [], this._data.pintores || []);
      // Hide people removed from ClickUp's dropdown (manually-added people are exempt)
      await this._pruneStalePersonas(this._data.ebanistas || [], this._data.pintores || []);
      // Auto-historial cross-reference
      await Sync.runAutoHistorial(this._data.ops || [], this._dbData.asignaciones);
      // Detect brand-new OPs in the top-priority project and, if found,
      // create/update a pending shift proposal (no ClickUp write yet —
      // that only happens once someone approves it from the banner)
      await this._actualizarFechasCola();
      this._renderAll();
      this._setStatus(this._syncLabel(), 'ok');
    } catch (e) {
      console.error('[App] Sync error:', e);
      this._setStatus('Error: ' + e.message, 'error');
    }
  },

  // ── Fecha límite de la cola "Enviado a fábrica" ───────────────────────
  // Reemplaza a la automatización de ClickUp (+85 días) y al viejo flujo de "propuesta + aprobar".
  // Cuando un ítem ENTRA a "Enviado a fábrica":
  //   · su fecha límite = hoy + 30 días hábiles + COLA_DIAS_POR_ITEM (1) por cada ítem que tiene delante en la cola
  //     (delante = proyectos con igual o mejor prioridad en el Tablero; los ya presentes en el mismo proyecto van primero)
  //   · los ítems que quedan detrás (proyectos con menor prioridad) se corren COLA_DIAS_POR_ITEM días hábiles.
  // Los que salen de la cola no mueven a nadie. Días hábiles = lunes a sábado sin feriados de Panamá.
  // El 0.75 se acumula en la tabla cola_fechas (base + dias fraccionarios) para no redondear en cada ingreso.
  // "Visto" se reclama en Supabase, así que cada ingreso se aplica una sola vez aunque haya varias pantallas abiertas.
  async _actualizarFechasCola() {
    this._pendingShifts = [];
    this._lastPriorityShifts = [];
    // Con la Bitácora como sistema oficial, esta fecha la pone la automatización de la base: aquí ya no se calcula.
    try { if (localStorage.getItem('wp_oficial') === '1') return; } catch (e) { /* nada */ }
    const ops = this._data?.ops;
    if (!ops?.length) return;

    let seenMap;
    try { seenMap = await DB.getSeenMap(); }
    catch (e) { console.warn('[App] cron_seen_ops no responde; fechas de la cola sin actualizar:', e.message); return; }

    const cola   = ops.filter(op => op.status === 'enviado a fabrica');

    // ¿Es un ingreso nuevo? Dos casos:
    //  1) nunca se había visto → se reclama con su propio id;
    //  2) ya se había visto, pero VOLVIÓ a entrar a la cola (p. ej. estaba en "pendiente por obra"): su fecha
    //     "ENVÍO A FÁBRICA" es de un día posterior a la última vez que se vio (y no es futura) → se reclama con
    //     la clave "id@AAAA-MM-DD", así cada reingreso se aplica una sola vez aunque haya varias pantallas abiertas.
    const hoyKey = diaKey(new Date());
    const claveDe = op => {
      const visto = seenMap.get(op.id);
      if (!visto) return op.id;
      const ev = op.envioFabrica ? diaKey(op.envioFabrica) : null;
      if (ev && ev > diaKey(visto) && ev <= hoyKey) { const k = `${op.id}@${ev}`; return seenMap.has(k) ? null : k; }
      return null;
    };
    const candidatos = cola.map(op => ({ op, clave: claveDe(op) })).filter(x => x.clave);
    if (!candidatos.length) return;

    // Primera vez que corre: solo se registra la cola actual como punto de partida.
    if (seenMap.size === 0) {
      await DB.markOpsSeen(candidatos.map(x => x.op.id)).catch(e => console.warn('[App] markOpsSeen:', e.message));
      return;
    }

    let claimed;
    try { claimed = await DB.claimOpsSeen(candidatos.map(x => x.clave)); }
    catch (e) { console.warn('[App] no se pudo reclamar los ingresos:', e.message); return; }
    const claveDeOp = new Map(candidatos.map(x => [x.op.id, x.clave]));
    const mios = candidatos.filter(x => claimed.has(x.clave)).map(x => x.op);
    if (!mios.length) return;

    // Estado fraccionario guardado (si la tabla no existe se sigue con redondeo y se avisa).
    const estado = new Map();
    // Con días enteros no hace falta guardar nada: el corrimiento es exacto desde la fecha actual.
    const usaTabla = !Number.isInteger(COLA_DIAS_POR_ITEM);
    this._colaTablaFalta = false;
    if (usaTabla) {
      try {
        (await DB.getColaFechas() || []).forEach(r => estado.set(r.op_id, { base: isoToDate(r.base), dias: Number(r.dias) }));
      } catch (e) { this._colaTablaFalta = true; console.warn('[App] tabla cola_fechas no existe:', e.message); }
    }

    const priority = this.buildPriorities(this._dbData);
    const rango = op => { const i = priority.indexOf(op.project); return i === -1 ? Infinity : i; };
    const hoy   = new Date(); hoy.setHours(0, 0, 0, 0);
    const porIngresar = new Set(mios.map(op => op.id));
    mios.sort((a, b) => (a.envioFabrica || 8.64e15) - (b.envioFabrica || 8.64e15) || String(a.noOp).localeCompare(String(b.noOp)));

    const aviso = { nuevos: [], corridos: [] };
    const filas = [];
    const reintentar = [];
    for (const n of mios) {
      porIngresar.delete(n.id);
      const enCola   = cola.filter(o => o.id !== n.id && !porIngresar.has(o.id));
      const rn       = rango(n);
      const delante  = enCola.filter(o => rango(o) <= rn).length;
      const detras   = enCola.filter(o => rango(o) > rn && o.salidaFabrica);
      const dias     = COLA_DIAS_FABRICACION + COLA_DIAS_POR_ITEM * delante;
      const fecha    = sumarDiasHabiles(hoy, dias);

      try { await PlantaAPI.setDueDate(n.id, fecha.getTime()); }
      catch (e) { console.warn('[App] no se pudo poner la fecha de', n.noOp, e.message); reintentar.push(claveDeOp.get(n.id)); continue; }
      const antes = n.salidaFabrica;
      n.salidaFabrica = fecha;
      estado.set(n.id, { base: hoy, dias });
      filas.push({ op_id: n.id, base: diaKey(hoy), dias });
      aviso.nuevos.push({ op: n, fecha, antes, delante, dias });

      for (const o of detras) {
        let st = estado.get(o.id);
        // Si alguien cambió la fecha a mano, el estado guardado ya no vale: se parte de la fecha actual.
        if (!st || diaKey(sumarDiasHabiles(st.base, st.dias)) !== diaKey(o.salidaFabrica)) st = { base: o.salidaFabrica, dias: 0 };
        st = { base: st.base, dias: st.dias + COLA_DIAS_POR_ITEM };
        const nueva = sumarDiasHabiles(st.base, st.dias);
        try {
          if (diaKey(nueva) !== diaKey(o.salidaFabrica)) await PlantaAPI.setDueDate(o.id, nueva.getTime());
        } catch (e) { console.warn('[App] no se pudo correr la fecha de', o.noOp, e.message); continue; }
        const vieja = o.salidaFabrica;
        o.salidaFabrica = diaKey(nueva) !== diaKey(vieja) ? nueva : vieja;
        estado.set(o.id, st);
        filas.push({ op_id: o.id, base: diaKey(st.base), dias: st.dias });
        if (diaKey(nueva) !== diaKey(vieja)) {
          const previo = aviso.corridos.find(c => c.op.id === o.id);
          if (previo) previo.newDate = nueva; else aviso.corridos.push({ op: o, oldDate: vieja, newDate: nueva });
        }
      }
    }

    if (reintentar.length) await DB.unmarkOpsSeen(reintentar).catch(e => console.warn('[App] unmarkOpsSeen:', e.message));
    if (filas.length && usaTabla && !this._colaTablaFalta) {
      // una fila por op (la última gana)
      const ultimo = new Map(filas.map(f => [f.op_id, f]));
      await DB.setColaFechas([...ultimo.values()]).catch(e => console.warn('[App] no se guardó cola_fechas:', e.message));
    }
    if (aviso.nuevos.length || aviso.corridos.length) { PlantaAPI.clearCache(); this._colaAviso = aviso; }
  },

  // Real historical pace: median days a single OP actually spends in
  // ebanistería (fecha_inicio → fecha_fin of that same OP), from Supabase
  // historial. Uses the median (not average) because completions are often
  // logged in batches on the same day, which would make a gap-between-
  // completions or mean-duration measure look artificially fast. Self-
  // corrects as more data comes in. Falls back to the config constant
  // until there's enough history to compute it (2+ OPs).
  _computeDaysPerOp() {
    const rows = (this._dbData?.historial || [])
      .filter(h => h.etapa === 'ebanisteria' && h.fecha_inicio && h.fecha_fin && !h.es_reproceso);
    const durations = rows
      .map(h => (new Date(h.fecha_fin) - new Date(h.fecha_inicio)) / 86400000)
      .filter(d => d > 0)
      .sort((a, b) => a - b);
    if (durations.length < 2) return PRIORITY_PUSH_DAYS;
    const mid = Math.floor(durations.length / 2);
    return durations.length % 2 ? durations[mid] : (durations[mid - 1] + durations[mid]) / 2;
  },

  // When a brand-new OP shows up *with "Fábrica" status* in ANY ranked
  // project (not just #1), this creates (or tops up) a pending shift
  // proposal for that project — it does NOT touch ClickUp. An OP that's
  // new but sitting in some other status (e.g. "pendiente por obra") does
  // NOT count as a trigger — only an actual arrival into the Fábrica
  // queue does. Each ranked project can have at most one open proposal at
  // a time: more Fábrica arrivals in the same project before it's
  // resolved add to the same count and push_days is recalculated from
  // the total. Reordering the Tablero list afterward does not cancel an
  // existing proposal — the affected projects (whichever rank *after* the
  // trigger) are resolved from the live order at approval time.
  // "Seen" is tracked in Supabase (shared across every device/tab), scoped
  // to Fábrica-status sightings only — so an OP that first appears in a
  // different status and only later moves into Fábrica is still correctly
  // detected as a new arrival at that point. An arrival is only ever
  // counted once; the very first sync just records the OPs already in
  // Fábrica as a baseline without proposing anything.
  async _refreshPendingShifts() {
    if (!this._data?.ops?.length) { this._pendingShifts = []; return; }

    const priority = this.buildPriorities(this._dbData);

    let seenIds;
    try {
      seenIds = await DB.getSeenOpIds();
    } catch (e) {
      console.warn('[App] cron_seen_ops table missing? Skipping priority detection:', e.message);
      return;
    }

    const isFirstRun = seenIds.size === 0;
    const fabricaOps  = this._data.ops.filter(op => op.status === 'enviado a fabrica');
    const unseenFabricaIds = fabricaOps.map(op => op.id).filter(id => !seenIds.has(id));
    if (unseenFabricaIds.length) {
      await DB.markOpsSeen(unseenFabricaIds).catch(e => console.warn('[App] markOpsSeen failed:', e.message));
    }

    let pending;
    try {
      pending = await DB.getPendingShifts();
    } catch (e) {
      console.warn('[App] cron_pending_shift table missing? Skipping priority detection:', e.message);
      return;
    }
    pending = pending || [];

    if (!isFirstRun) {
      for (const proj of priority) {
        const newCount = fabricaOps.filter(op => op.project === proj && !seenIds.has(op.id)).length;
        if (!newCount) continue;

        const existing   = pending.find(p => p.top_project === proj);
        const totalCount = (existing?.new_op_count || 0) + newCount;
        const pushDays   = totalCount * this._computeDaysPerOp();
        const updated = await DB.upsertPendingShift({
          id: existing?.id, top_project: proj, new_op_count: totalCount, push_days: pushDays,
        }).catch(e => { console.warn('[App] upsertPendingShift failed:', e.message); return null; });

        if (updated) {
          if (existing) Object.assign(existing, updated);
          else pending.push(updated);
        }
      }
    }

    // Una propuesta solo tiene sentido mientras el proyecto aún tenga OPs en estado Fábrica; si ya salieron (p. ej. pasaron a pintura), se descarta sola.
for (const p of [...pending]) { if (fabricaOps.some(op => op.project === p.top_project)) continue; await DB.resolvePendingShift(p.id, 'rejected').catch(e => console.warn('[App] auto-descarte falló:', e.message)); pending.splice(pending.indexOf(p), 1); }
this._pendingShifts = pending;
  },

  // Applies one pending shift for real: pushes out the fecha límite of
  // every OP still in a PRIORITY_SHIFTABLE_STATUSES status (i.e. not yet
  // in a concrete production stage — corte/enchape/ebanistería/pintura
  // are excluded, since those are already in progress) whose project
  // ranks *after* the one that triggered this proposal (in the live
  // Tablero order at approval time) — the
  // triggering project and anything ranked ahead of it are left alone.
  // Reads each qualifying OP's *current* fecha límite (not a stale
  // snapshot from detection time, in case it changed manually meanwhile)
  // and pushes it by the stored push_days — once, uniformly, no per-item
  // comparisons or chaining.
  async approvePendingShift(id) {
    const pending = this._pendingShifts.find(p => p.id === id);
    if (!pending || !this._data?.ops?.length) return;

    const priority = this.buildPriorities(this._dbData);
    const rank     = priority.indexOf(pending.top_project);

    const pushMs = pending.push_days * 86400000;
    const shifts = this._data.ops
      .filter(op => PRIORITY_SHIFTABLE_STATUSES.has(op.status) && op.salidaFabrica)
      .filter(op => {
        if (rank === -1) return false; // trigger project no longer ranked — nothing to shift
        const opRank = priority.indexOf(op.project);
        return opRank === -1 || opRank > rank;
      })
      .map(op => ({ op, oldDate: op.salidaFabrica, newDate: new Date(op.salidaFabrica.getTime() + pushMs) }));

    for (const { op, newDate } of shifts) {
      try {
        await PlantaAPI.setDueDate(op.id, newDate.getTime());
        op.salidaFabrica = newDate;
      } catch (e) {
        console.warn('[App] priority push failed for', op.noOp, e.message);
      }
    }
    if (shifts.length) PlantaAPI.clearCache();

    await DB.resolvePendingShift(pending.id, 'approved')
      .catch(e => console.warn('[App] resolvePendingShift failed:', e.message));

    this._lastPriorityShifts        = shifts;
    this._lastPriorityShiftProject  = pending.top_project;
    this._pendingShifts = this._pendingShifts.filter(p => p.id !== id);
    this._renderAll();
  },

  async rejectPendingShift(id) {
    const pending = this._pendingShifts.find(p => p.id === id);
    if (!pending) return;
    await DB.resolvePendingShift(pending.id, 'rejected')
      .catch(e => console.warn('[App] resolvePendingShift failed:', e.message));
    this._pendingShifts = this._pendingShifts.filter(p => p.id !== id);
    this._renderAll();
  },

  // Seed personas table with names from ClickUp EBANISTA dropdown (non-destructive)
  async _seedPersonas(ebanistas, pintores = []) {
    const existingMap = this.buildPersonasMap(this._dbData);
    let changed = false;

    for (const name of ebanistas) {
      if (existingMap[name]) continue;
      const tipo = CONTRATISTAS_CONOCIDOS.has(normStr(name)) ? 'contratista' : 'ebanista';
      try { await DB.seedPersonaIfMissing(name, tipo); changed = true; } catch (e) { console.warn('[App] seed:', name, e.message); }
    }
    for (const name of pintores) {
      if (existingMap[name]) continue;
      try { await DB.seedPersonaIfMissing(name, 'pintor'); changed = true; } catch (e) { console.warn('[App] seed:', name, e.message); }
    }

    if (changed) {
      this._dbData.personas = await DB.getPersonas().catch(() => this._dbData.personas);
    }
  },

  // Deactivate ClickUp-sourced personas whose name is no longer a live
  // dropdown option — people added manually from the app are left alone.
  async _pruneStalePersonas(ebanistas, pintores = []) {
    const current = new Set([...ebanistas, ...pintores].map(n => normStr(n)));
    const vivas = (this._dbData.personas || []).filter(p => p.activo && (p.origen || 'clickup') !== 'manual');
    const stale = vivas.filter(p => !current.has(normStr(p.nombre)));
    if (!stale.length) return;

    // Protección: si ClickUp respondió sin el desplegable (o con muchas menos opciones de golpe),
    // lo más probable es una lectura incompleta, no que se hayan borrado a todos. Desactivar es
    // permanente en la base y no se reactiva solo, así que en ese caso no se toca a nadie.
    if (!current.size || stale.length > Math.max(2, Math.floor(vivas.length / 3))) {
      console.warn(`[App] Personal NO desactivado: ClickUp devolvió ${current.size} opciones y ${stale.length} de ${vivas.length} parecerían sobrar. Se asume lectura incompleta.`);
      return;
    }

    for (const p of stale) {
      try { await DB.setPersonaActivo(p.nombre, false); } catch (e) { console.warn('[App] prune:', p.nombre, e.message); }
    }
    this._dbData.personas = this._dbData.personas.filter(p => !stale.includes(p));
  },

  _syncLabel() {
    const d = new Date(this._data?.lastSync || Date.now());
    return `↻ ${d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}`;
  },

  _setStatus(msg, type) {
    const s = el('sync-status');
    if (!s) return;
    s.textContent = msg;
    s.className   = `sync-status sync-${type}`;
  },

  // ── Render all tabs ───────────────────────────────────────
  _renderAll() {
    if (!this._data) return;
    this.applyProjectGroups();
    // Combine ClickUp people + anyone already in Supabase personas, minus deleted names
    const supabasePeople = (this._dbData.personas || []).filter(p => p.activo).map(p => p.nombre);
    const deactivated = this.buildDeactivatedSet(this._dbData);
    const allPeople = [...new Set([
      ...(this._data.ebanistas || []),
      ...(this._data.pintores  || []),
      ...supabasePeople,
    ])].filter(n => !isExcluded(n) && !deactivated.has(normStr(n)));
    const payload = { ...this._data, ebanistas: allPeople, dbData: this._dbData };
    Panel.render(payload);
    Tablero.render(payload);
    Proyectos.render(payload);
    Asignacion.render(payload);
    Cronograma.render(payload);
    Rendimiento.render(payload);
    this._renderRolesList();
    this._renderGlobalBanner();
  },

  // Persistent banner shown above every tab, listing every priority-driven
  // fecha límite shift awaiting approval or rejection (normally 0 or 1,
  // but a project further down the list can also have its own proposal).
  _renderGlobalBanner() {
    const box  = el('global-shift-banner');
    if (!box) return;
    const list = this._pendingShifts || [];
    if (!list.length && this._colaTablaFalta) {
      box.innerHTML = `<div class="gsb-inner"><span class="gsb-icon">⚠️</span><span class="gsb-text">Falta la tabla <strong>cola_fechas</strong> en Supabase: sin ella los corrimientos de 0.75 días se redondean a 1. Créala en Supabase → SQL Editor: <code>create table if not exists cola_fechas (op_id text primary key, base date not null, dias numeric not null, updated_at timestamptz default now()); alter table cola_fechas disable row level security;</code></span></div>`;
      box.classList.add('visible');
      document.body.classList.add('has-pending-shift');
      return;
    }
    if (!list.length) {
      box.innerHTML = '';
      box.classList.remove('visible');
      document.body.classList.remove('has-pending-shift');
      return;
    }

    box.innerHTML = list.map(p => {
      const pushDays = Math.round(p.push_days * 10) / 10;
      return `
        <div class="gsb-inner">
          <span class="gsb-icon">📌</span>
          <span class="gsb-text">${p.new_op_count} OP${p.new_op_count !== 1 ? 's' : ''} nueva${p.new_op_count !== 1 ? 's' : ''} en <strong>${esc(p.top_project)}</strong> — se propone mover <strong>${pushDays} día${pushDays !== 1 ? 's' : ''}</strong> las fechas límite de los proyectos con menor prioridad</span>
          <div class="gsb-actions">
            <button class="btn-primary btn-sm gsb-approve" data-id="${esc(p.id)}">✔ Aprobar</button>
            <button class="btn-secondary btn-sm gsb-reject" data-id="${esc(p.id)}">✕ Rechazar</button>
          </div>
        </div>
      `;
    }).join('');
    box.classList.add('visible');
    document.body.classList.add('has-pending-shift');

    box.querySelectorAll('.gsb-approve').forEach(btn =>
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        btn.closest('.gsb-inner').querySelectorAll('button').forEach(b => b.disabled = true);
        btn.textContent = '⏳ Aplicando...';
        this.approvePendingShift(btn.dataset.id);
      }));
    box.querySelectorAll('.gsb-reject').forEach(btn =>
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        btn.closest('.gsb-inner').querySelectorAll('button').forEach(b => b.disabled = true);
        btn.textContent = '⏳';
        this.rejectPendingShift(btn.dataset.id);
      }));
  },

  renderPanel() {
    if (this._data) Panel.render({ ...this._data, dbData: this._dbData });
  },

  renderAsignacion() {
    if (!this._data) return;
    const supabasePeople = (this._dbData.personas || []).filter(p => p.activo).map(p => p.nombre);
    const deactivated = this.buildDeactivatedSet(this._dbData);
    const allPeople = [...new Set([...(this._data.ebanistas || []), ...(this._data.pintores || []), ...supabasePeople])]
      .filter(n => !isExcluded(n) && !deactivated.has(normStr(n)));
    Asignacion.render({ ...this._data, ebanistas: allPeople, dbData: this._dbData });
  },

  rerender() {
    this._renderAll();
  },

  // ── Navigation ────────────────────────────────────────────
  _setupNav() {
    document.querySelectorAll('.nav-btn[data-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.nav-btn[data-tab]').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        document.querySelectorAll('.tab-screen').forEach(s => s.classList.remove('tab-active'));
        el('tab-' + btn.dataset.tab)?.classList.add('tab-active');
      });
    });

    el('btn-refresh')?.addEventListener('click', () => this._sync({ force: true }));
    el('btn-settings')?.addEventListener('click', () => this._openSettings());

    // ── Modo de pantalla: automático según el dispositivo ────
    const tactil = window.matchMedia('(max-width: 1024px), (pointer: coarse)');
    const aplicarModo = () => document.body.classList.toggle('tablet', tactil.matches);
    aplicarModo();
    if (tactil.addEventListener) tactil.addEventListener('change', aplicarModo);
  },

  // ── Settings modal ────────────────────────────────────────
  _setupSettings() {
    el('btn-settings-close')?.addEventListener('click', () => this._closeSettings());
    el('settings-overlay')?.addEventListener('click', e => {
      if (e.target === el('settings-overlay')) this._closeSettings();
    });
    el('cfg-sync-btn')?.addEventListener('click', async () => {
      const key = el('cfg-api-key')?.value.trim();
      const lid = el('cfg-list-id')?.value.trim();
      if (key) PlantaAPI.setApiKey(key);
      if (lid) PlantaAPI.setListId(lid);
      PlantaAPI.clearCache();
      const statusEl = el('cfg-sync-status');
      statusEl.textContent = 'Sincronizando...';
      statusEl.className   = 'cfg-sync-status';
      try {
        await this._sync({ force: true });
        statusEl.textContent = '✓ ' + this._syncLabel();
        statusEl.className   = 'cfg-sync-status cfg-sync-ok';
        this._renderRolesList();
      } catch (e) {
        statusEl.textContent = '✗ ' + e.message;
        statusEl.className   = 'cfg-sync-status cfg-sync-error';
      }
    });
  },

  _openSettings() {
    el('cfg-api-key').value = PlantaAPI.getApiKey();
    el('cfg-list-id').value = PlantaAPI.getListId();
    this._renderRolesList();
    el('settings-overlay').style.display = 'flex';
  },

  _closeSettings() { el('settings-overlay').style.display = 'none'; },

  // Quien se marca como pintor / ebanista / contratista queda también como opción de esa columna en la Bitácora
  async _opcionDeRol(nombre, tipo) {
    const campo = tipo === 'pintor' ? 'pintor' : (tipo === 'ebanista' || tipo === 'contratista') ? 'ebanista' : null;
    if (!campo || !nombre || !PlantaAPI.asegurarOpcion) return;
    try { await PlantaAPI.asegurarOpcion(campo, nombre); PlantaAPI.clearCache(); }
    catch (e) { console.warn('[App] opción de columna:', e.message); alert('Se guardó el rol, pero no se pudo agregar a ' + nombre + ' como opción de la columna ' + campo.toUpperCase() + ' de la tabla: ' + e.message); }
  },
  _renderRolesList() {
    const container = el('cfg-roles-list');
    if (!container) return;
    const deactivated   = this.buildDeactivatedSet(this._dbData);
    const clickupPeople = [...new Set([...(this._data?.ebanistas || []), ...(this._data?.pintores || [])])]
      .filter(n => !deactivated.has(normStr(n)));
    const manualPeople  = (this._dbData.personas || [])
      .filter(p => p.activo && (p.origen || 'clickup') === 'manual')
      .map(p => p.nombre);
    const people = [...new Set([...clickupPeople, ...manualPeople])].sort((a, b) => a.localeCompare(b));
    const personasMap = this.buildPersonasMap(this._dbData);
    const origenMap = {};
    for (const p of (this._dbData.personas || [])) origenMap[p.nombre] = p.origen || 'clickup';

    const addFormHtml = `
      <div class="role-add-row">
        <input type="text" id="role-add-name" class="role-add-input" placeholder="Nombre de la persona...">
        <select id="role-add-tipo" class="role-add-select">
          <option value="ebanista">Ebanista</option>
          <option value="pintor">Pintor</option>
          <option value="contratista">Contratista</option>
        </select>
        <button id="role-add-btn" class="role-add-btn">+ Agregar</button>
      </div>
      <div class="cfg-hint">Agregar aquí no crea la opción en ClickUp — solo permite asignarle trabajo dentro de la web app.</div>
    `;

    if (!people.length) {
      container.innerHTML = addFormHtml + '<div class="cfg-hint">Sincroniza con ClickUp para ver el personal del dropdown EBANISTA.</div>';
      this._bindRoleAddForm();
      return;
    }

    container.innerHTML = addFormHtml + people.map(name => {
      const tipo     = personasMap[name] || (CONTRATISTAS_CONOCIDOS.has(normStr(name)) ? 'contratista' : 'ebanista');
      const isManual = origenMap[name] === 'manual';
      return `
        <div class="role-row">
          <span class="role-name">${esc(name)}${isManual ? ' <span class="role-manual-tag">Manual</span>' : ''}</span>
          <div class="role-radios">
            <label class="role-label">
              <input type="radio" name="role-${esc(name.replace(/\s/g,'_'))}" value="ebanista"
                ${tipo === 'ebanista' ? 'checked' : ''}>
              Ebanista
            </label>
            <label class="role-label">
              <input type="radio" name="role-${esc(name.replace(/\s/g,'_'))}" value="pintor"
                ${tipo === 'pintor' ? 'checked' : ''}>
              Pintor
            </label>
            <label class="role-label">
              <input type="radio" name="role-${esc(name.replace(/\s/g,'_'))}" value="contratista"
                ${tipo === 'contratista' ? 'checked' : ''}>
              Contratista
            </label>
          </div>
          <button class="role-del-btn" data-name="${esc(name)}" title="Eliminar de la web app">🗑</button>
        </div>
      `;
    }).join('');

    container.querySelectorAll('input[type="radio"]').forEach(radio => {
      radio.addEventListener('change', async () => {
        const safeName = radio.name.replace(/^role-/, '');
        const name     = people.find(p => p.replace(/\s/g,'_') === safeName) || safeName.replace(/_/g,' ');
        // Optimistic update local cache
        const idx = this._dbData.personas.findIndex(p => p.nombre === name);
        if (idx !== -1) this._dbData.personas[idx].tipo = radio.value;
        else this._dbData.personas.push({ nombre: name, tipo: radio.value, activo: true });
        this._renderAll();
        // Persist
        try {
          await DB.upsertPersona(name, radio.value);
          await this._opcionDeRol(name, radio.value);
        } catch (e) {
          console.error('[App] role save failed:', e.message);
        }
      });
    });

    container.querySelectorAll('.role-del-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const name = btn.dataset.name;
        if (!confirm(`¿Eliminar a ${name} de la web app?\n\nNo borra la opción del dropdown EBANISTA en ClickUp — solo deja de estar disponible para asignar aquí. Puedes volver a agregarlo con "+ Agregar" cuando quieras.`)) return;

        const idx = this._dbData.personas.findIndex(p => p.nombre === name);
        if (idx !== -1) this._dbData.personas[idx].activo = false;
        else this._dbData.personas.push({ nombre: name, tipo: personasMap[name] || 'ebanista', activo: false, origen: 'clickup' });
        this._renderAll();
        try {
          await DB.setPersonaActivo(name, false);
        } catch (e) {
          alert('Error al eliminar: ' + e.message);
        }
      });
    });

    this._bindRoleAddForm();
  },

  _bindRoleAddForm() {
    el('role-add-btn')?.addEventListener('click', async () => {
      const nameInp = el('role-add-name');
      const tipoSel = el('role-add-tipo');
      const name = nameInp.value.trim();
      const tipo = tipoSel.value;
      if (!name) { nameInp.focus(); return; }

      const idx = (this._dbData.personas || []).findIndex(p => p.nombre === name);
      if (idx !== -1) { this._dbData.personas[idx] = { ...this._dbData.personas[idx], tipo, activo: true, origen: 'manual' }; }
      else { (this._dbData.personas ||= []).push({ nombre: name, tipo, activo: true, origen: 'manual' }); }
      this._renderAll();
      try {
        await DB.addPersonaManual(name, tipo);
        await this._opcionDeRol(name, tipo);
      } catch (e) {
        alert('Error al agregar: ' + e.message);
      }
    });
  },

  // ── Complete OP modal ─────────────────────────────────────
  _pendingCompleteOp: null,

  _setupCompleteModal() {
    el('btn-complete-close')?.addEventListener('click', () => this._closeCompleteModal());
    el('btn-complete-cancel')?.addEventListener('click', () => this._closeCompleteModal());
    el('complete-overlay')?.addEventListener('click', e => {
      if (e.target === el('complete-overlay')) this._closeCompleteModal();
    });
    el('btn-complete-confirm')?.addEventListener('click', () => this._confirmComplete());
  },

  openCompleteModal(opIds, opName, ebanistas) {
    const ids = Array.isArray(opIds) ? opIds : [opIds];
    this._pendingCompleteOp = { opIds: ids, opName };

    el('complete-op-name').textContent = opName;

    const people = ebanistas || this._data?.ebanistas || [];
    const sel    = el('complete-person');
    sel.innerHTML = '<option value="">— Persona —</option>' +
      people.map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join('');

    // Pre-select assigned person (first assigned, on the first OP)
    const assignments = this.buildAssignments(this._dbData);
    const a = (assignments[ids[0]] || [])[0];
    if (a?.person) sel.value = a.person;

    el('complete-date').value         = todayIso();
    el('complete-reproceso').checked  = false;
    el('complete-overlay').style.display = 'flex';
  },

  _closeCompleteModal() {
    el('complete-overlay').style.display = 'none';
    this._pendingCompleteOp = null;
  },

  async _confirmComplete() {
    const { opIds, opName } = this._pendingCompleteOp || {};
    if (!opIds?.length) return;

    const person      = el('complete-person').value;
    const dateVal     = el('complete-date').value;
    const isReproceso = el('complete-reproceso').checked;

    if (!person)  { alert('Selecciona una persona'); return; }
    if (!dateVal) { alert('Ingresa una fecha'); return; }

    const completedAt = isoToDate(dateVal);
    const assignments = this.buildAssignments(this._dbData);

    for (const opId of opIds) {
      const op          = this._data?.ops.find(o => o.id === opId);
      const firstDate   = op ? firstActivityDate(op) : null;
      const daysInPlant = (firstDate && completedAt) ? daysBetween(firstDate, completedAt) : null;
      const stage       = (assignments[opId] || [])[0]?.stage || null;

      // Optimistic update: add to local produccion
      this._dbData.produccion.unshift({
        op_id: opId, nombre_op: opName, proyecto: op?.project || '',
        persona: person, fecha_salida: dateVal,
        es_reproceso: isReproceso, dias_en_planta: daysInPlant,
      });

      // Remove from local asignaciones / prioridades
      this._dbData.asignaciones = this._dbData.asignaciones.filter(a => a.op_id !== opId);
      this._dbData.prioridades  = this._dbData.prioridades.filter(p => p.proyecto_id !== opId);
    }

    this._closeCompleteModal();
    this._renderAll();

    // Persist to Supabase
    try {
      await Promise.all(opIds.map(async opId => {
        const op = this._data?.ops.find(o => o.id === opId);
        const firstDate   = op ? firstActivityDate(op) : null;
        const daysInPlant = (firstDate && completedAt) ? daysBetween(firstDate, completedAt) : null;
        await DB.addProduccion({
          op_id:         opId,
          nombre_op:     opName,
          proyecto:      op?.project || '',
          persona:       person,
          fecha_salida:  dateVal,
          es_reproceso:  isReproceso,
          dias_en_planta: daysInPlant,
        });
        await DB.removeAsignacion(opId);
      }));
    } catch (e) {
      console.error('[App] complete save failed:', e.message);
    }

    // Mark complete in ClickUp (status = BODEGA)
    try {
      await Promise.all(opIds.map(opId => PlantaAPI.markComplete(opId, 'BODEGA')));
      // Force ClickUp refresh so the OP disappears from active list
      PlantaAPI.clearCache();
      await this._sync({ force: true, silent: true });
    } catch (e) {
      console.warn('[App] ClickUp status update failed:', e.message);
      // Non-fatal — OP will drop from list on next natural sync
    }
  },

  _setupTiemposModal() {
    el('btn-tiempos-close')?.addEventListener('click',  () => Tiempos.close());
    el('btn-tiempos-cancel')?.addEventListener('click', () => Tiempos.close());
    el('btn-tiempos-save')?.addEventListener('click',   () => Tiempos.save());
    el('tiempos-overlay')?.addEventListener('click', e => {
      if (e.target === el('tiempos-overlay')) Tiempos.close();
    });
  },
};

document.addEventListener('DOMContentLoaded', () => App.init());
