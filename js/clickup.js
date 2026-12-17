// ─────────────────────────────────────────────────────────────
// js/clickup.js — ClickUp API integration for Planta
//
// Reads tasks from a List/Folder filtered to ACTIVE_STATUSES.
// Parses all custom date fields and the EBANISTA dropdown.
// Cache: 5 min TTL (matches auto-refresh interval).
//
// Depends on: config.js
// ─────────────────────────────────────────────────────────────

const PlantaAPI = {

  _CACHE_KEY:   'wp_tasks_cache',
  _CACHE_TTL:   5 * 60 * 1000,   // 5 min

  // ── Credential helpers ────────────────────────────────────
  getApiKey()   { return localStorage.getItem('wp_api_key')  || DEFAULT_API_KEY; },
  setApiKey(k)  { localStorage.setItem('wp_api_key', k.trim()); },
  getListId()   { return localStorage.getItem('wp_list_id')  || DEFAULT_LIST_ID; },
  setListId(id) { localStorage.setItem('wp_list_id', id.trim()); },

  // ── Cache ─────────────────────────────────────────────────
  _getCache() {
    try {
      const raw = localStorage.getItem(this._CACHE_KEY);
      if (!raw) return null;
      const c = JSON.parse(raw);
      if (!c || !c.timestamp || !Array.isArray(c.ops)) return null;
      // Re-hydrate Date objects (JSON.stringify kills them)
      c.ops = c.ops.map(op => this._rehydrateOp(op));
      c.opsEmpaque = (c.opsEmpaque || []).map(op => this._rehydrateOp(op));
      return c;
    } catch { return null; }
  },

  _rehydrateOp(op) {
    const dateKeys = [
      'inicioCorte','finCorte','inicioChapilla','finChapilla',
      'inicioEnchape','finEnchape','inicioArmado','finArmado',
      'inicioEbanisteria','finEbanisteria',
      'inicioPintura','finPintura','entregaPintura','inicioReproceso','finReproceso',
      'salidaFabrica','envioFabrica',
    ];
    const out = { ...op };
    for (const k of dateKeys) {
      if (out[k] && typeof out[k] === 'string') out[k] = new Date(out[k]);
      else if (!out[k]) out[k] = null;
    }
    return out;
  },

  _setCache(data) {
    try {
      localStorage.setItem(this._CACHE_KEY, JSON.stringify({ timestamp: Date.now(), ...data }));
    } catch (e) {
      console.warn('[PlantaAPI] Cache write failed:', e.message);
      try { localStorage.removeItem(this._CACHE_KEY); } catch {}
    }
  },

  clearCache() { localStorage.removeItem(this._CACHE_KEY); },

  isCacheFresh() {
    const c = this._getCache();
    return c ? (Date.now() - c.timestamp < this._CACHE_TTL) : false;
  },

  // ── Low-level HTTP ────────────────────────────────────────
  async _call(path, params = {}) {
    const apiKey = this.getApiKey();
    const url = new URL(`https://api.clickup.com/api/v2/${path}`);
    Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
    const res = await fetch(url.toString(), { headers: { Authorization: apiKey } });
    if (!res.ok) throw new Error(`ClickUp ${res.status} — ${path}`);
    return res.json();
  },

  // ── Resolve entered ID to a list of list-ids ─────────────
  async _resolveToListIds(id) {
    const [listRes, folderRes, spaceFolderRes, spaceListRes] = await Promise.allSettled([
      this._call(`list/${id}`),
      this._call(`folder/${id}/list`,  { archived: 'false' }),
      this._call(`space/${id}/folder`, { archived: 'false' }),
      this._call(`space/${id}/list`,   { archived: 'false' }),
    ]);

    // Space?
    const spaceFolders = spaceFolderRes.status === 'fulfilled' ? (spaceFolderRes.value.folders || []) : [];
    const spaceRoots   = spaceListRes.status   === 'fulfilled' ? (spaceListRes.value.lists     || []) : [];
    if (spaceFolders.length || spaceRoots.length) {
      const nested = (await Promise.all(
        spaceFolders.map(f => this._call(`folder/${f.id}/list`, { archived: 'false' })
          .then(d => (d.lists || []).map(l => l.id)).catch(() => []))
      )).flat();
      return { listIds: [...new Set([...nested, ...spaceRoots.map(l => l.id)])] };
    }

    // Folder?
    const folderLists = folderRes.status === 'fulfilled' ? (folderRes.value.lists || []) : [];
    if (folderLists.length) return { listIds: folderLists.map(l => l.id) };

    // List fallback
    return { listIds: [id] };
  },

  // ── Fetch all pages from a single list ───────────────────
  // Loop bound is a safety ceiling (20,000 tasks), not an expected limit —
  // the real stop condition is a short/last page. The main project list
  // already passed 2,000 tasks (20 pages), which used to be the loop cap
  // and silently dropped everything after it; don't reintroduce a cap
  // low enough to hit as the list keeps growing.
  async _fetchAllPages(listId, onProgress) {
    const tasks = [];
    for (let page = 0; page < 200; page++) {
      const data = await this._call(`list/${listId}/task`, {
        include_closed: 'true',
        subtasks:       'true',
        page:           String(page),
      });
      const batch = data.tasks || [];
      tasks.push(...batch);
      if (onProgress) onProgress(tasks.length);
      if (batch.length < 100 || data.last_page) break;
    }
    return tasks;
  },

  // ── Detect custom field IDs from raw tasks ────────────────
  _detectFields(rawTasks) {
    const fieldMap     = {};   // normalizedName → { id, type, typeConfig }
    const ebanistasSet = new Set();
    const ebanistaOpts = {};  // normStr(name) → ClickUp option UUID
    const pintoresSet  = new Set();
    const pintorOpts   = {};  // normStr(name) → ClickUp option UUID

    for (const t of rawTasks) {
      for (const cf of (t.custom_fields || [])) {
        const norm = normStr(cf.name);
        if (!fieldMap[norm]) {
          fieldMap[norm] = { id: cf.id, name: cf.name, type: cf.type, typeConfig: cf.type_config };
        }
        // Collect ebanista dropdown options
        if (norm.includes('ebanista') && cf.type === 'drop_down') {
          for (const opt of (cf.type_config?.options || [])) {
            if (opt.name) {
              ebanistasSet.add(opt.name);
              ebanistaOpts[normStr(opt.name)] = opt.id;
            }
          }
        }
        // Collect pintor dropdown options
        if (norm.includes('pintor') && cf.type === 'drop_down') {
          for (const opt of (cf.type_config?.options || [])) {
            if (opt.name) {
              pintoresSet.add(opt.name);
              pintorOpts[normStr(opt.name)] = opt.id;
            }
          }
        }
      }
    }

    const find = (...patterns) => {
      for (const [key, val] of Object.entries(fieldMap)) {
        if (patterns.some(p => key.includes(p))) return val.id;
      }
      return null;
    };

    console.log('[CU] _detectFields — all normalized field names:', Object.keys(fieldMap));

    const fieldIds = {
      inicioCorte:        find('inicio corte'),
      finCorte:           find('fin corte'),
      inicioChapilla:     find('inicio chapilla'),
      finChapilla:        find('fin chapilla'),
      inicioEnchape:      find('inicio enchape', 'inicio enchapillado'),
      finEnchape:         find('fin enchape', 'fin enchapillado'),
      inicioArmado:       find('inicio armado'),
      finArmado:          find('fin armado'),
      inicioEbanisteria:  find('inicio ebanisteria', 'incio ebanisteria'),
      finEbanisteria:     find('fin ebanisteria'),
      inicioPintura:      find('inicio pintura'),
      finPintura:         find('fin pintura'),
      entregaPintura:     find('entrega pintura'),
      inicioReproceso:    find('inicio reproceso'),
      finReproceso:       find('fin reproceso'),
      causaReproceso:     find('causa reproceso'),
      envioFabrica:       find('envio a fabrica', 'envío a fabrica', 'envio fabrica', 'ingreso fabrica', 'entrada fabrica', 'fecha fabrica', 'fecha envio', 'fecha ingreso'),
      noOp:               find('no. op', 'no op', 'nro. op', 'nro op', 'numero op', 'num op'),
      nivel:              find('nivel'),
      ebanista:           find('ebanista'),
      ebanistaOpts,
      cliente:            find('cliente'),
      acabado:            fieldMap['acabado']?.id || null,   // exact match — avoids 'inicio acabado' date fields
      pintor:             find('pintor'),
      pintorOpts,
      extra:              find('extra'),
    };
    console.log('[CU] _detectFields fieldIds:', JSON.stringify(fieldIds));

    return {
      fieldIds,
      ebanistas: [...ebanistasSet].sort(),
      pintores:  [...pintoresSet].sort(),
    };
  },

  // ── Parse a raw task into an OP object ───────────────────
  _parseTask(raw, fieldIds) {
    const getField = id => {
      if (!id) return null;
      const cf = (raw.custom_fields || []).find(f => f.id === id);
      if (!cf) return null;
      return cf.value ?? null;
    };

    // ClickUp dropdown fields return the selected option's orderindex (integer).
    // Look it up in type_config.options to get the name.
    const getDropdownName = id => {
      if (!id) return null;
      const cf = (raw.custom_fields || []).find(f => f.id === id);
      if (!cf) return null;
      const v = cf.value;
      if (v === null || v === undefined) return null;
      // Already an object with name (some ClickUp plans return this)
      if (typeof v === 'object' && v?.name) return v.name;
      // Plain string name
      if (typeof v === 'string' && isNaN(Number(v))) return v;
      // Numeric orderindex — look up in type_config.options
      const idx = typeof v === 'number' ? v : Number(v);
      if (!isNaN(idx)) {
        const opts = cf.type_config?.options || [];
        const opt  = opts.find(o => o.orderindex === idx) ||
                     opts.find(o => String(o.id) === String(v));
        return opt?.name || null;
      }
      return null;
    };

    const getDate = id => tsToDate(getField(id));

    const nivelRaw  = getField(fieldIds.nivel);
    const nivel     = nivelRaw !== null && nivelRaw !== '' ? (parseFloat(nivelRaw) || null) : null;

    const ebanista  = getDropdownName(fieldIds.ebanista);

    const clientVal = getField(fieldIds.cliente);
    const client    = typeof clientVal === 'string' ? clientVal :
                      (clientVal?.name || '');

    const causaRaw  = getField(fieldIds.causaReproceso);
    const causa     = typeof causaRaw === 'string' ? causaRaw :
                      (causaRaw?.name || null);

    const noOpRaw   = getField(fieldIds.noOp);
    const noOp      = noOpRaw !== null && noOpRaw !== undefined ? String(noOpRaw) : '';

    const extraRaw  = getField(fieldIds.extra);
    const extra     = extraRaw === true || extraRaw === 'true';

    return {
      id:                  raw.id,
      name:                raw.name || '',
      noOp,
      parent:              raw.parent || null,
      project:             raw.folder?.name || raw.list?.name || '',
      client,
      nivel,
      status:              normStr(raw.status?.status || ''),
      statusRaw:           raw.status?.status || '',
      ebanista,
      pintor:              getDropdownName(fieldIds.pintor),
      extra,
      // Stage dates
      inicioCorte:         getDate(fieldIds.inicioCorte),
      finCorte:            getDate(fieldIds.finCorte),
      inicioChapilla:      getDate(fieldIds.inicioChapilla),
      finChapilla:         getDate(fieldIds.finChapilla),
      inicioEnchape:       getDate(fieldIds.inicioEnchape),
      finEnchape:          getDate(fieldIds.finEnchape),
      inicioArmado:        getDate(fieldIds.inicioArmado),
      finArmado:           getDate(fieldIds.finArmado),
      inicioEbanisteria:   getDate(fieldIds.inicioEbanisteria),
      finEbanisteria:      getDate(fieldIds.finEbanisteria),
      inicioPintura:       getDate(fieldIds.inicioPintura),
      finPintura:          getDate(fieldIds.finPintura),
      entregaPintura:      getDate(fieldIds.entregaPintura),
      inicioReproceso:     getDate(fieldIds.inicioReproceso),
      finReproceso:        getDate(fieldIds.finReproceso),
      causaReproceso:      causa,
      envioFabrica:        getDate(fieldIds.envioFabrica),
      salidaFabrica:       tsToDate(raw.due_date || null),
      acabado: (() => {
        const v = getField(fieldIds.acabado);
        if (v === null || v === undefined) return '';
        if (typeof v === 'object') return v.name || '';
        return String(v);
      })(),
    };
  },

  // ── Set a custom date field value on a task ──────────────
  async setField(taskId, fieldId, valueMs) {
    const apiKey = this.getApiKey();
    console.log(`[CU] setField task=${taskId} field=${fieldId} value=${valueMs}`);
    const res = await fetch(`https://api.clickup.com/api/v2/task/${taskId}/field/${fieldId}`, {
      method:  'POST',
      headers: { Authorization: apiKey, 'Content-Type': 'application/json' },
      body:    JSON.stringify({ value: valueMs }),
    });
    console.log(`[CU] setField HTTP ${res.status}`);
    if (!res.ok) {
      const msg = await res.text().catch(() => String(res.status));
      console.error(`[CU] setField error body:`, msg);
      throw new Error(`ClickUp field ${res.status}: ${msg}`);
    }
    // ClickUp may return empty body on success — handle gracefully
    const text = await res.text();
    try { return text ? JSON.parse(text) : {}; }
    catch { return {}; }
  },

  // ── Set the built-in due date on a task ─────────────────
  async setDueDate(taskId, ms) {
    const apiKey = this.getApiKey();
    console.log(`[CU] setDueDate task=${taskId} ms=${ms}`);
    const res = await fetch(`https://api.clickup.com/api/v2/task/${taskId}`, {
      method:  'PUT',
      headers: { Authorization: apiKey, 'Content-Type': 'application/json' },
      body:    JSON.stringify({ due_date: ms, due_date_time: false }),
    });
    console.log(`[CU] setDueDate HTTP ${res.status}`);
    if (!res.ok) {
      const msg = await res.text().catch(() => String(res.status));
      throw new Error(`ClickUp due_date ${res.status}: ${msg}`);
    }
    const text = await res.text();
    try { return text ? JSON.parse(text) : {}; }
    catch { return {}; }
  },

  // ── Clear the built-in due date on a task ───────────────
  async clearDueDate(taskId) {
    const apiKey = this.getApiKey();
    const res = await fetch(`https://api.clickup.com/api/v2/task/${taskId}`, {
      method:  'PUT',
      headers: { Authorization: apiKey, 'Content-Type': 'application/json' },
      body:    JSON.stringify({ due_date: null }),
    });
    if (!res.ok) {
      const msg = await res.text().catch(() => String(res.status));
      throw new Error(`ClickUp due_date ${res.status}: ${msg}`);
    }
    // La respuesta es la tarea ya actualizada: si todavía trae fecha, ClickUp no la borró.
    const task = await res.json().catch(() => null);
    if (task && task.due_date) throw new Error('ClickUp no permitió quitar la fecha límite de esta tarea');
  },

  // ── Clear a custom field's value (ClickUp has no "set to null": it's a DELETE) ──
  async removeField(taskId, fieldId) {
    const apiKey = this.getApiKey();
    const res = await fetch(`https://api.clickup.com/api/v2/task/${taskId}/field/${fieldId}`, {
      method:  'DELETE',
      headers: { Authorization: apiKey },
    });
    if (!res.ok) {
      const msg = await res.text().catch(() => String(res.status));
      throw new Error(`ClickUp field ${res.status}: ${msg}`);
    }
  },

  // ── Mark OP complete in ClickUp ──────────────────────────
  async markComplete(opId, statusName = 'BODEGA') {
    const apiKey = this.getApiKey();
    const res = await fetch(`https://api.clickup.com/api/v2/task/${opId}`, {
      method:  'PUT',
      headers: { Authorization: apiKey, 'Content-Type': 'application/json' },
      body:    JSON.stringify({ status: statusName }),
    });
    if (!res.ok) {
      const msg = await res.text().catch(() => res.status);
      throw new Error(`ClickUp PUT ${res.status}: ${msg}`);
    }
    return res.json();
  },

  // ── Move a task to a different workflow status ───────────
  async setStatus(taskId, statusName) {
    const apiKey = this.getApiKey();
    const res = await fetch(`https://api.clickup.com/api/v2/task/${taskId}`, {
      method:  'PUT',
      headers: { Authorization: apiKey, 'Content-Type': 'application/json' },
      body:    JSON.stringify({ status: statusName }),
    });
    if (!res.ok) {
      const msg = await res.text().catch(() => res.status);
      throw new Error(`ClickUp status ${res.status}: ${msg}`);
    }
    return res.json();
  },

  // ── Main entry point ─────────────────────────────────────
  async fetchOPs({ force = false, onProgress } = {}) {
    const prog = msg => { if (onProgress) onProgress(msg); };

    // Cache hit
    if (!force) {
      const cached = this._getCache();
      // Un caché guardado antes de existir "proyectos" no sirve: se vuelve a pedir a ClickUp.
      const cacheNuevo = cached && Array.isArray(cached.proyectos) && (!cached.proyectos.length || 'pendientes' in cached.proyectos[0]);
      if (cacheNuevo && (Date.now() - cached.timestamp < this._CACHE_TTL)) {
        prog('⚡ Datos en caché');
        return cached;
      }
    }

    prog('Conectando con ClickUp...');
    const listId = this.getListId();

    // Resolve ID to list(s)
    const { listIds } = await this._resolveToListIds(listId);

    // Fetch all tasks from all lists
    let total = 0;
    const batches = await Promise.all(
      listIds.map(lid => this._fetchAllPages(lid, n => {
        total = n;
        prog(`Cargando tareas... (${total})`);
      }))
    );

    const seen = new Set();
    const rawTasks = batches.flat().filter(t => {
      if (seen.has(t.id)) return false;
      seen.add(t.id);
      return true;
    });

    prog(`Procesando ${rawTasks.length} tareas...`);

    // Detect fields
    const { fieldIds, ebanistas, pintores } = this._detectFields(rawTasks);

    // Build a full node map for chain traversal: id → { name, parent }
    const nodeMap = {};
    for (const t of rawTasks) {
      nodeMap[t.id] = { name: t.name || '', parent: t.parent || null };
    }

    // Walk up the parent chain from a task until we reach a root task (parent === null).
    // Returns the root task's id, or null if the chain breaks (parent not in nodeMap).
    const findRootId = id => {
      const seen = new Set();
      let curId = id;
      let cur = nodeMap[curId];
      while (cur) {
        if (!cur.parent) return curId;      // this node is the root
        if (seen.has(cur.parent)) return null; // cycle guard
        seen.add(cur.parent);
        curId = cur.parent;
        cur = nodeMap[curId];
      }
      return null; // parent not found in fetched tasks
    };

    // Only subtasks (parent !== null) with an active status are OPs.
    // Traverse the full chain to find the real root project name.
    // Skip any OP whose root project cannot be identified.
    const toOp = t => {
      const rootId = findRootId(t.id);
      const rootProject = rootId ? nodeMap[rootId].name : '';
      if (!rootProject) return null;        // no identifiable root → discard
      const op = this._parseTask(t, fieldIds);
      op.project     = rootProject;         // nombre de la tarea raíz (App lo cambia al del proyecto unido)
      op.projectRoot = rootProject;
      op.rootId      = rootId;
      op.parentId    = t.parent;
      return op;
    };

    // Proyectos (tareas raíz): cuántas OPs tiene cada uno en ClickUp (todas las del árbol,
    // sin las canceladas) y el día en que salió el primer plano a fábrica
    // (la fecha "ENVÍO A FÁBRICA" más antigua de sus OPs). Con esto el Tablero separa
    // proyectos grandes y chicos, y junta las cotizaciones de un mismo proyecto.
    const hijos = {};
    for (const t of rawTasks) if (t.parent) (hijos[t.parent] = hijos[t.parent] || []).push(t);
    const proyectos = rawTasks.filter(t => !t.parent).map(r => {
      let total = 0, pendientes = 0, primerEnvio = null;
      const vistos = new Set([r.id]);
      const pila = [...(hijos[r.id] || [])];
      while (pila.length) {
        const d = pila.pop();
        if (vistos.has(d.id)) continue;
        vistos.add(d.id);
        pila.push(...(hijos[d.id] || []));
        const est = normStr(d.status?.status || '');
        if (est === 'cancelado') continue;
        total++;
        if (Grupos.POR_ASIGNAR.has(est)) pendientes++;   // en diseño o esperando entrar a producción
        const cf = fieldIds.envioFabrica ? (d.custom_fields || []).find(f => f.id === fieldIds.envioFabrica) : null;
        const ms = cf && cf.value ? Number(cf.value) : 0;
        if (ms && (primerEnvio === null || ms < primerEnvio)) primerEnvio = ms;
      }
      return {
        id: r.id, name: r.name || '', status: normStr(r.status?.status || ''),
        created: Number(r.date_created) || 0, total, pendientes, primerEnvio,
      };
    });

    const ops = rawTasks
      .filter(t => t.parent && ACTIVE_STATUSES.has(normStr(t.status?.status || '')))
      .map(toOp)
      .filter(Boolean);

    // Empaque isn't a production status (nothing left to assign on the
    // floor), so it stays out of ACTIVE_STATUSES and out of `ops` — Panel,
    // Tablero and Asignación never see it. Cronograma wants it anyway, so
    // it gets its own list instead of widening ACTIVE_STATUSES.
    const opsEmpaque = rawTasks
      .filter(t => t.parent && normStr(t.status?.status || '') === 'empaque')
      .map(toOp)
      .filter(Boolean);

    prog(`${ops.length} OPs activos encontrados.`);

    const result = { ops, opsEmpaque, proyectos, ebanistas, pintores, fieldIds, lastSync: Date.now() };
    this._setCache(result);
    return result;
  },
};


// Si en este navegador quedó guardada una llave que ClickUp no acepta (por ejemplo, una clave que
// Chrome autocompletó en Configuración), se borra y se reintenta con la normal.
(function () {
  const antes = window.fetch.bind(window);
  let mala = null;
  window.fetch = async function (input, init) {
    const r = await antes(input, init);
    try {
      const u = typeof input === 'string' ? input : (input && input.url) || String(input);
      const usada = init && init.headers && init.headers.Authorization;
      if (r.status === 401 && usada && u.indexOf('https://api.clickup.com/') === 0) {
        const guardada = localStorage.getItem('wp_api_key');
        if (guardada && usada === guardada.trim()) { mala = usada; localStorage.removeItem('wp_api_key'); }
        if (usada === mala && PlantaAPI.getApiKey() !== usada) {
          return antes(input, Object.assign({}, init, { headers: Object.assign({}, init.headers, { Authorization: PlantaAPI.getApiKey() }) }));
        }
      }
    } catch (e) { /* queda la respuesta original */ }
    return r;
  };
})();
