// ─────────────────────────────────────────────────────────────
// js/tablero.js — Tablero tab: priority board + production log
// ─────────────────────────────────────────────────────────────

// Proyectos = tareas raíz de ClickUp. Las cotizaciones de un mismo proyecto (mismo nombre antes
// de la primera "/") se juntan solas como un solo proyecto; también se pueden unir o separar
// a mano desde el Tablero (se guarda en la tabla proyectos_union).
const Grupos = {
  GRANDE_MIN: 10,                                          // 10 o más OPs = proyecto grande
  CERRADOS: new Set(['proyecto terminado', 'cancelado']),  // cotizaciones viejas: no cuentan para el proyecto
  // Estados de ClickUp de una OP que todavía falta por asignar en planta: en diseño o esperando
  // entrar a producción. Un proyecto sin ninguna OP así ya está todo asignado y sale de la lista.
  POR_ASIGNAR: new Set([
    'sin asignar', 'asignado', 'proximos a entrar', 'en dibujo', 'enviado a aprobacion',
    'revision de constructivo', 'correccion cotizacion',
    'enviado a fabrica', 'fabrica', 'pendiente por obra', 'pendiente chapilla', 'pendiente de revision',
  ]),

  base(name) {
    return normStr(String(name || '').split('/')[0]).replace(/\s+/g, ' ').trim();
  },

  // proyectos: [{ id, name, status, created, total, primerEnvio }]  (tareas raíz de ClickUp)
  // rootIdsActivos: ids de las tareas raíz que tienen OPs en planta
  // uniones: filas de proyectos_union
  build(proyectos, rootIdsActivos, uniones) {
    const cot = new Map(), grp = new Map();
    for (const u of uniones || []) (u.tipo === 'cotizacion' ? cot : grp).set(u.origen, u.destino);
    const seguir = k => { const v = new Set(); while (grp.has(k) && !v.has(k)) { v.add(k); k = grp.get(k); } return k; };

    const grupos = new Map();
    for (const p of proyectos || []) {
      if (this.CERRADOS.has(p.status) && !rootIdsActivos.has(p.id)) continue;
      const key = seguir(cot.has(p.id) ? cot.get(p.id) : (this.base(p.name) || ('sep:' + p.id)));
      let g = grupos.get(key);
      if (!g) { g = { key, roots: [], total: 0, pendientes: 0, primerEnvio: null, nombre: '' }; grupos.set(key, g); }
      g.roots.push(p);
      g.total += p.total || 0;
      g.pendientes += p.pendientes || 0;
      if (p.primerEnvio && (g.primerEnvio === null || p.primerEnvio < g.primerEnvio)) g.primerEnvio = p.primerEnvio;
    }

    // Nombre del proyecto = la cotización con más OPs (a igualdad, la más antigua): así una cotización
    // nueva y pequeña no le cambia el nombre. Las prioridades guardadas con el nombre de cualquier
    // cotización del grupo se siguen reconociendo (ver alias).
    const usados = new Map(), porRaiz = new Map(), alias = new Map(), ambiguos = new Set();
    for (const g of grupos.values()) {
      g.roots.sort((a, b) => ((b.total || 0) - (a.total || 0)) || (a.created - b.created) || a.name.localeCompare(b.name));
      let nombre = g.roots[0].name;
      const n = (usados.get(nombre) || 0) + 1;
      usados.set(nombre, n);
      if (n > 1) nombre += ` (${n})`;
      g.nombre = nombre;
      for (const r of g.roots) {
        porRaiz.set(r.id, g);
        if (alias.has(r.name) && alias.get(r.name) !== nombre) ambiguos.add(r.name);
        else alias.set(r.name, nombre);
      }
    }
    ambiguos.forEach(n => alias.delete(n));
    // Cotizaciones ya cerradas (proyecto terminado): si llega una nueva con el mismo nombre de proyecto,
    // el lugar que el proyecto tenía en la prioridad se le devuelve a la cotización nueva.
    for (const p of proyectos || []) {
      if (porRaiz.has(p.id) || alias.has(p.name)) continue;
      const g = grupos.get(seguir(cot.has(p.id) ? cot.get(p.id) : (this.base(p.name) || ('sep:' + p.id))));
      if (g) alias.set(p.name, g.nombre);
    }
    return { grupos, porRaiz, alias };
  },
};

const Tablero = {

  _MES: ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'],
  _orden: [],                 // todos los proyectos, en orden de prioridad (tal como se dibujó)
  _sec: { g: [], c: [] },     // proyectos de cada sección (g = grandes, c = chicos)
  _m: null,
  // Estados en los que la OP todavía no llegó a fábrica (diseño o esperando obra).
  NO_FABRICA: new Set(['pendiente por obra', 'sin asignar', 'asignado', 'proximos a entrar', 'en dibujo',
    'enviado a aprobacion', 'revision de constructivo', 'correccion cotizacion']),

  render({ ops, dbData }) {
    this._ensureUi();
    this._renderPriority(ops, dbData);
    this._renderContratistas(ops, dbData);
  },

  // Botón de imprimir y texto de ayuda de la columna de prioridades.
  _ensureUi() {
    if (this._uiOk) return;
    this._uiOk = true;
    this._ensureDragCss();
    const hdr = document.querySelector('#tablero-left .tablero-col-hdr');
    if (hdr && !el('tablero-print-btn')) {
      const mk = (id, txt, fn, cls) => {
        const b = document.createElement('button');
        b.id = id; b.type = 'button'; b.className = 'tablero-print-btn' + (cls || '');
        b.textContent = txt;
        b.addEventListener('click', fn);
        hdr.insertBefore(b, el('tablero-prio-count'));
      };
      mk('tablero-sort-btn', '📅 Ordenar por llegada', () => this._ordenarPorLlegada(), ' tablero-btn-first');
      mk('tablero-print-btn', '🖨 Imprimir', () => this._imprimir());
    }
    const hint = document.querySelector('#tablero-left .tablero-hint');
    if (hint) hint.textContent = 'Arrastra para reordenar dentro de cada grupo · Se guarda automáticamente';
  },

  _fmtLlegada(ms) {
    const d = new Date(ms);
    return `${d.getDate()} ${this._MES[d.getMonth()]} ${d.getFullYear()}`;
  },

  // Proyectos con OPs en planta, en orden de prioridad, separados en grandes y chicos
  // según cuántas OPs tiene el proyecto en ClickUp (no solo las que están en planta).
  _modelo(ops, dbData) {
    const priority = App.buildPriorities(dbData);
    const projectMap = new Map();
    for (const op of ops) {
      const proj = op.project || '(Sin proyecto)';
      if (!projectMap.has(proj)) projectMap.set(proj, []);
      projectMap.get(proj).push(op);
    }
    const todos = [...projectMap.keys()];
    const completo = [
      ...priority.filter(name => projectMap.has(name)),
      ...todos.filter(name => !priority.includes(name)),
    ];
    const info = new Map();
    for (const proj of completo) {
      const pops = projectMap.get(proj);
      const g = pops[0].projectKey && App._grupos ? App._grupos.grupos.get(pops[0].projectKey) : null;
      const total = Math.max(g ? g.total : 0, pops.length);
      // Pendiente = todavía tiene OPs en diseño o esperando entrar a producción. Si no, ya está todo asignado.
      const pendiente = (g ? g.pendientes > 0 : false) || pops.some(op => Grupos.POR_ASIGNAR.has(op.status));
      // En fábrica = al menos una OP ya salió de diseño / espera de obra (enviada a fábrica o más adelante).
      const enFabrica = pops.some(op => !this.NO_FABRICA.has(op.status));
      info.set(proj, { ops: pops, g, total, pendiente, enFabrica, grande: total >= Grupos.GRANDE_MIN, primerEnvio: g ? g.primerEnvio : null });
    }
    // La lista solo muestra los proyectos con algo por asignar y con algo ya en fábrica; los demás quedan
    // guardados (con su lugar en la prioridad) y vuelven solos cuando cambian de situación.
    const orden = completo.filter(n => info.get(n).pendiente && info.get(n).enFabrica);
    return {
      orden, info,
      sinFabrica: completo.filter(n => info.get(n).pendiente && !info.get(n).enFabrica),
      ocultos: completo.filter(n => !info.get(n).pendiente),
      grandes: orden.filter(n => info.get(n).grande),
      chicos:  orden.filter(n => !info.get(n).grande),
    };
  },

  // ── Left column: priority order (by project) ─────────────
  _renderPriority(ops, dbData) {
    const m = this._modelo(ops, dbData);
    this._m = m;
    this._orden = m.orden;
    this._sec = { g: m.grandes, c: m.chicos };

    el('tablero-prio-count').textContent = m.orden.length;

    const list = el('tablero-prio-list');
    if (!m.orden.length) {
      list.innerHTML = '<div class="empty-state-sm">No hay proyectos con OPs por asignar</div>' + this._ocultosHtml(m);
      return;
    }

    const min = Grupos.GRANDE_MIN;
    const seccion = (id, titulo, sub, nombres) => `
      <div class="tablero-sec tablero-sec-${id}">
        <div class="tablero-sec-hdr">
          <span class="tablero-sec-t">${titulo}</span>
          <span class="tablero-sec-s">${sub}</span>
          <span class="tablero-sec-n">${nombres.length}</span>
        </div>
        <div class="tablero-sec-list" data-sec="${id}">
          ${nombres.length
            ? nombres.map((p, i) => this._itemHtml(p, i, nombres.length, m.info.get(p))).join('')
            : '<div class="tablero-sec-empty">Ningún proyecto</div>'}
        </div>
      </div>`;

    list.innerHTML =
      seccion('g', 'Proyectos grandes', `${min} o más OPs`, m.grandes) +
      seccion('c', 'Proyectos chicos', `1 a ${min - 1} OPs`, m.chicos) +
      this._ocultosHtml(m);

    list.querySelectorAll('.tablero-sec-list').forEach(l => { this._bindMoveButtons(l); this._bindDrag(l); });
    list.querySelectorAll('.tablero-link-btn').forEach(b =>
      b.addEventListener('click', e => { e.stopPropagation(); this._abrirUnion(b.dataset.id); }));
  },

  // Proyectos que salieron de la lista porque ya no tienen OPs por asignar (solo informativo).
  _ocultosHtml(m) {
    const sf = m.sinFabrica || [];
    const htmlSf = !sf.length ? '' : `
      <details class="tablero-ocultos">
        <summary>Sin nada en fábrica todavía (${sf.length})</summary>
        <div class="tablero-ocultos-l">${sf.map(n => {
          const inf = m.info.get(n);
          return `<div class="tablero-ocultos-i"><span>${esc(n)}</span><small>${inf.ops.length} en diseño / pendiente por obra</small></div>`;
        }).join('')}</div>
        <div class="tablero-ocultos-n">Vuelven solos a la lista, en su mismo lugar de prioridad, cuando una OP llegue a fábrica.</div>
      </details>`;
    if (!m.ocultos.length) return htmlSf;
    return htmlSf + `
      <details class="tablero-ocultos">
        <summary>Ya asignados, sin OPs pendientes (${m.ocultos.length})</summary>
        <div class="tablero-ocultos-l">${m.ocultos.map(n => {
          const inf = m.info.get(n);
          return `<div class="tablero-ocultos-i"><span>${esc(n)}</span><small>${inf.ops.length} en planta</small></div>`;
        }).join('')}</div>
        <div class="tablero-ocultos-n">Vuelven solos a la lista, en su mismo lugar de prioridad, cuando tengan una OP nueva por asignar.</div>
      </details>`;
  },

  _itemHtml(proj, idx, cuantos, inf) {
    const projOps  = inf.ops;
    const statuses = [...new Set(projOps.map(op => op.status))];
    const anyRepro = projOps.some(op => !!op.inicioReproceso && !op.finReproceso);
    const n        = projOps.length;
    const conteo   = inf.total > n ? `${n} de ${inf.total} OPs` : `${n} OP${n !== 1 ? 's' : ''}`;
    const cotiz    = inf.g && inf.g.roots.length > 1 ? `<span class="tablero-cotiz" title="Cotizaciones juntas en este proyecto">${inf.g.roots.length} cotizaciones</span>` : '';
    const llegada  = inf.primerEnvio
      ? `<small>1er plano</small><b>${this._fmtLlegada(inf.primerEnvio)}</b>`
      : '<small>1er plano</small><b class="tablero-sin-fecha">sin fecha</b>';
    return `
        <div class="tablero-item" data-id="${esc(proj)}" data-name="${esc(proj)}">
          <span class="tablero-grip" title="Arrastra para cambiar la prioridad">⋮⋮</span>
          <div class="tablero-move-col">
            <button class="tablero-move-btn" data-dir="up" data-id="${esc(proj)}" ${idx === 0 ? 'disabled' : ''}>▲</button>
            <button class="tablero-move-btn" data-dir="dn" data-id="${esc(proj)}" ${idx === cuantos - 1 ? 'disabled' : ''}>▼</button>
          </div>
          <span class="tablero-rank">${idx + 1}</span>
          <div class="tablero-item-info">
            <div class="tablero-item-name" title="${esc(proj)}">${esc(proj)}</div>
            <div class="tablero-item-meta">
              <span>${conteo}</span>
              ${cotiz}
              ${anyRepro ? '<span class="badge-reproceso-sm">Reproceso</span>' : ''}
              ${statuses.map(s => this._statusBadgeSm(s)).join('')}
            </div>
          </div>
          <div class="tablero-side">
            <div class="tablero-llegada" title="Día en que se envió el primer plano a fábrica">${llegada}</div>
            <button class="tablero-link-btn" data-id="${esc(proj)}" title="Ver cotizaciones del proyecto / unir con otro proyecto">🔗</button>
          </div>
        </div>
      `;
  },

  // Guarda el orden tal como está en pantalla. Cada sección (grandes / chicos) tiene su propio orden;
  // el orden general se arma conservando los puestos que ya tenía cada grupo, para que la prioridad
  // entre un proyecto grande y uno chico no cambie sola.
  _guardarOrden(list) {
    const nuevo    = [...list.querySelectorAll('.tablero-item')].map(i => i.dataset.id);
    const miembros = new Set(this._sec[list.dataset.sec] || []);
    if (nuevo.length !== miembros.size) { this._renderPriority(App._data?.ops || [], App._dbData); return; }
    let k = 0;
    this._persistir(this._orden.map(n => miembros.has(n) ? nuevo[k++] : n));
  },

  // Guarda el orden general (lista de nombres) y vuelve a dibujar.
  // Los proyectos ocultos (ya asignados) conservan su lugar en la prioridad guardada.
  _persistir(visibles) {
    const antes = new Set(this._orden);                    // lo que se veía antes de reordenar
    const guardado = App.buildPriorities(App._dbData);     // prioridad completa guardada
    const orden = [];
    let k = 0;
    for (const n of guardado) orden.push(antes.has(n) && k < visibles.length ? visibles[k++] : n);
    while (k < visibles.length) orden.push(visibles[k++]);
    const rows = orden.map(n => ({ proyecto_id: n, proyecto_nombre: n }));
    App._dbData.prioridades = rows.map((r, i) => ({ ...r, orden: i }));
    DB.setPrioridades(rows).catch(e => console.error('[Tablero] priority save failed:', e.message));
    Tablero._renderPriority(App._data?.ops || [], App._dbData);
  },

  // Ordena grandes y chicos por orden de llegada: el primer plano más antiguo arriba
  // (los que no tienen fecha quedan al final de su grupo, sin moverse entre sí).
  _ordenarPorLlegada() {
    const m = this._m;
    if (!m || !m.orden.length) return;
    if (!confirm('¿Ordenar los proyectos por orden de llegada (el primer plano más antiguo arriba)?\n\nSe reemplaza el orden actual dentro de "grandes" y de "chicos".')) return;
    const ordenar = arr => arr
      .map((n, i) => ({ n, i, t: m.info.get(n).primerEnvio || Infinity }))
      .sort((a, b) => (a.t - b.t) || (a.i - b.i))
      .map(x => x.n);
    const nuevo = { g: ordenar(m.grandes), c: ordenar(m.chicos) };
    const k = { g: 0, c: 0 };
    const grandes = new Set(m.grandes);
    this._persistir(this._orden.map(n => { const s = grandes.has(n) ? 'g' : 'c'; return nuevo[s][k[s]++]; }));
  },

  _bindMoveButtons(list) {
    list.querySelectorAll('.tablero-move-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const dir    = btn.dataset.dir;
        const projId = btn.dataset.id;
        const items  = [...list.querySelectorAll('.tablero-item')];
        const idx    = items.findIndex(i => i.dataset.id === projId);

        if (dir === 'up' && idx > 0) {
          list.insertBefore(items[idx], items[idx - 1]);
        } else if (dir === 'dn' && idx < items.length - 1) {
          list.insertBefore(items[idx + 1], items[idx]);
        } else {
          return;
        }
        Tablero._guardarOrden(list);
      });
    });
  },

  // ── Cotizaciones del proyecto · unir con otro proyecto ────
  _cerrarUnion() { const o = el('tbu-ov'); if (o) o.remove(); },

  _abrirUnion(proj) {
    const inf = this._m && this._m.info.get(proj);
    const g = inf && inf.g;
    if (!g) { alert('Todavía no se carga la información de los proyectos. Espera a que termine de sincronizar (↻) y vuelve a intentar.'); return; }
    this._cerrarUnion();
    const ok = Array.isArray(App._dbData?.uniones);
    const otros = this._m.orden.filter(n => n !== proj);

    const cots = g.roots.map(r => `
        <div class="tbu-row">
          <div class="tbu-row-n">${esc(r.name)}</div>
          <div class="tbu-row-m">${r.total} OP${r.total !== 1 ? 's' : ''}</div>
          ${g.roots.length > 1 ? `<button class="tbu-btn tbu-btn-sec" data-sep="${esc(r.id)}" ${ok ? '' : 'disabled'}>Separar</button>` : ''}
        </div>`).join('');

    const sql = `create table if not exists proyectos_union (\n  id uuid primary key default gen_random_uuid(),\n  tipo text not null check (tipo in ('grupo','cotizacion')),\n  origen text not null,\n  destino text not null,\n  created_at timestamptz default now(),\n  unique(tipo, origen)\n);\nalter table proyectos_union disable row level security;`;

    const ov = document.createElement('div');
    ov.id = 'tbu-ov'; ov.className = 'tbu-ov';
    ov.innerHTML = `
      <div class="tbu-card">
        <div class="tbu-h"><b>${esc(proj)}</b><button class="tbu-x" title="Cerrar">✕</button></div>
        <div class="tbu-sec">Cotizaciones en este proyecto (${g.roots.length})</div>
        ${cots}
        <div class="tbu-note">Las cotizaciones con el mismo nombre de proyecto se juntan solas. Si una quedó mal unida, sepárala.</div>
        <div class="tbu-sec">Unir con otro proyecto</div>
        ${otros.length ? `
          <div class="tbu-unir-row">
            <select class="tbu-sel" ${ok ? '' : 'disabled'}>
              ${otros.map(n => `<option value="${esc(n)}">${esc(n)} · ${this._m.info.get(n).total} OPs</option>`).join('')}
            </select>
            <button class="tbu-btn tbu-unir" ${ok ? '' : 'disabled'}>Unir</button>
          </div>
          <div class="tbu-note">Todas las cotizaciones de este proyecto pasan al proyecto que elijas, y las nuevas con este nombre también.</div>`
          : '<div class="tbu-note">No hay otros proyectos en planta con quién unirlo.</div>'}
        ${ok ? '' : `
          <div class="tbu-warn">Para unir o separar a mano falta crear una tabla en Supabase (una sola vez). Pega esto en el SQL Editor y ejecútalo:
            <textarea readonly rows="9" onclick="this.select()">${esc(sql)}</textarea>
          </div>`}
      </div>`;
    document.body.appendChild(ov);

    ov.addEventListener('click', e => { if (e.target === ov) this._cerrarUnion(); });
    ov.querySelector('.tbu-x').addEventListener('click', () => this._cerrarUnion());
    ov.querySelectorAll('[data-sep]').forEach(b => b.addEventListener('click', () => this._separar(b.dataset.sep)));
    const bu = ov.querySelector('.tbu-unir');
    if (bu) bu.addEventListener('click', () => this._unir(g, ov.querySelector('.tbu-sel').value));
  },

  async _guardarUniones(rows) {
    try { await DB.setUniones(rows); }
    catch (e) { alert('No se pudo guardar: ' + (e.message || e)); return false; }
    const previas = (App._dbData.uniones || []).filter(u => !rows.some(r => r.tipo === u.tipo && r.origen === u.origen));
    App._dbData.uniones = [...previas, ...rows];
    this._cerrarUnion();
    App._renderAll();
    return true;
  },

  _separar(rootId) {
    return this._guardarUniones([{ tipo: 'cotizacion', origen: rootId, destino: 'sep:' + rootId }]);
  },

  _unir(g, nombreDestino) {
    const t = this._m.info.get(nombreDestino)?.g;
    if (!t || t.key === g.key) return;
    const rows = [], bases = new Set();
    for (const r of g.roots) {
      rows.push({ tipo: 'cotizacion', origen: r.id, destino: t.key });
      const b = Grupos.base(r.name);
      if (b && b !== t.key) bases.add(b);
    }
    // También por nombre base: así las cotizaciones nuevas con ese nombre se van al proyecto elegido.
    bases.forEach(b => rows.push({ tipo: 'grupo', origen: b, destino: t.key }));
    return this._guardarUniones(rows);
  },

  // ── Imprimir la lista de prioridades ─────────────────────
  _imprimir() {
    const m = this._m;
    if (!m || !m.orden.length) { alert('No hay proyectos para imprimir.'); return; }
    const hoy = new Date();
    const fechaHoy = `${hoy.getDate()} de ${['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'][hoy.getMonth()]} de ${hoy.getFullYear()}`;
    const min = Grupos.GRANDE_MIN;

    const tabla = (titulo, sub, nombres) => `
      <h2>${titulo} <span>${sub} · ${nombres.length}</span></h2>
      ${nombres.length ? `<table>
        <thead><tr><th class="c">#</th><th>Proyecto</th><th class="c">1er plano a fábrica</th></tr></thead>
        <tbody>${nombres.map((p, i) => {
          const inf = m.info.get(p);
          const cotiz = inf.g && inf.g.roots.length > 1 ? `<div class="s">${inf.g.roots.length} cotizaciones juntas</div>` : '';
          return `<tr><td class="c b">${i + 1}</td><td><b>${esc(p)}</b>${cotiz}</td><td class="c">${inf.primerEnvio ? this._fmtLlegada(inf.primerEnvio) : '—'}</td></tr>`;
        }).join('')}</tbody></table>` : '<p class="v">Ningún proyecto</p>'}`;

    const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Orden de prioridad — Planta</title>
<style>
@page{size:A4 portrait;margin:14mm}
*{box-sizing:border-box}
body{font-family:Arial,Helvetica,sans-serif;color:#111;font-size:11px;margin:0}
h1{font-size:18px;margin:0 0 2px}
.f{color:#666;font-size:11px;margin-bottom:12px}
h2{font-size:13px;margin:16px 0 6px;padding:5px 8px;background:#1c1b19;color:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
h2 span{font-weight:400;font-size:11px;opacity:.8;margin-left:6px}
table{width:100%;border-collapse:collapse}
th{background:#eee;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.3px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
th,td{border:1px solid #bbb;padding:5px 7px;vertical-align:top}
thead{display:table-header-group}
tr{break-inside:avoid}
.c{text-align:center;white-space:nowrap}
.b{font-weight:700}
.s{color:#666;font-size:10px;margin-top:1px}
.v{color:#777;font-style:italic}
</style></head><body>
<h1>Orden de prioridad — Planta</h1>
<div class="f">Impreso el ${fechaHoy} · ${m.orden.length} proyectos · Grande = ${min} o más OPs en el proyecto</div>
${tabla('Proyectos grandes', `${min} o más OPs`, m.grandes)}
${tabla('Proyectos chicos', `1 a ${min - 1} OPs`, m.chicos)}
</body></html>`;

    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    document.body.appendChild(f);
    const d = f.contentWindow.document;
    d.open(); d.write(html); d.close();
    const quitar = () => { try { f.remove(); } catch {} };
    f.contentWindow.onafterprint = quitar;
    setTimeout(() => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { quitar(); } }, 250);
    setTimeout(quitar, 180000);
  },

  // ── Arrastrar para reordenar (mouse, dedo y lápiz) ───────────
  // Con mouse se arrastra desde cualquier parte de la tarjeta; con dedo o
  // lápiz, desde el asa ⋮⋮ (así el resto de la tarjeta sigue permitiendo
  // desplazar la lista). Las flechas ▲▼ siguen funcionando.
  _ensureDragCss() {
    if (document.getElementById('tablero-drag-css')) return;
    const st = document.createElement('style');
    st.id = 'tablero-drag-css';
    st.textContent = `
.tablero-grip{flex:none;display:flex;align-items:center;justify-content:center;align-self:stretch;width:20px;margin:-10px 0 -10px -6px;color:#b5aca0;font-size:15px;letter-spacing:-3px;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none}
.tablero-grip:hover{color:#6b645c}
.tablet .tablero-grip{width:44px;font-size:24px;margin:-14px 0 -14px -10px}
.tablero-item{-webkit-user-select:none}
.tablero-item .tablero-move-btn{cursor:pointer}
.tablero-item.tablero-dragging{opacity:.28;outline:2px dashed #b5aca0;outline-offset:-2px}
.tablero-ghost{position:fixed;z-index:9999;pointer-events:none;margin:0;box-shadow:0 10px 28px rgba(0,0,0,.3);opacity:.96;transition:none}
body.tablero-drag-on,body.tablero-drag-on *{cursor:grabbing!important;user-select:none!important;-webkit-user-select:none!important}
.tablero-btn-first{margin-left:auto!important}
.tablero-print-btn:not(.tablero-btn-first){margin-left:0!important}
.tablero-print-btn{margin-left:auto;margin-right:8px;white-space:nowrap;background:#fff;border:1px solid var(--border,#ddd);border-radius:6px;padding:3px 10px;font-size:12px;font-weight:600;cursor:pointer;color:var(--text,#222)}
.tablero-print-btn:hover{background:var(--divider,#eee)}
.tablero-item-name{white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere;line-height:1.25}
.tablero-item-meta{flex-wrap:wrap;gap:4px 6px}
.tablero-item-meta>span:first-child,.tablero-cotiz,.tablero-item .status-badge-sm,.tablero-item .badge-reproceso-sm{white-space:nowrap}
.tablero-sec{margin-bottom:14px}
.tablero-ocultos{margin:4px 2px 10px;border:1px dashed var(--border,#ccc);border-radius:7px;background:rgba(0,0,0,.02)}
.tablero-ocultos>summary{cursor:pointer;padding:8px 12px;font-size:12px;font-weight:600;color:var(--muted,#777)}
.tablero-ocultos-l{padding:0 12px 4px}
.tablero-ocultos-i{display:flex;justify-content:space-between;gap:10px;padding:4px 0;border-top:1px solid var(--divider,#eee);font-size:12px}
.tablero-ocultos-i small{color:var(--faint,#999);white-space:nowrap}
.tablero-ocultos-n{padding:4px 12px 10px;font-size:11px;color:var(--faint,#999)}
.tablero-sec-hdr{display:flex;align-items:baseline;gap:8px;padding:6px 10px;margin:2px 0 8px;background:#1c1b19;color:#fff;border-radius:6px}
.tablero-sec-c .tablero-sec-hdr{background:#6b645c}
.tablero-sec-t{font-size:12px;font-weight:700;letter-spacing:.2px}
.tablero-sec-s{font-size:11px;opacity:.75}
.tablero-sec-n{margin-left:auto;background:rgba(255,255,255,.2);border-radius:20px;padding:0 8px;font-size:11px;font-weight:700}
.tablero-sec-empty{padding:10px;font-size:12px;color:var(--faint,#999);text-align:center}
.tablero-side{flex:none;display:flex;align-items:center;gap:8px;margin-left:6px}
.tablero-llegada{display:flex;flex-direction:column;align-items:flex-end;line-height:1.2;text-align:right;white-space:nowrap}
.tablero-llegada small{font-size:9px;text-transform:uppercase;letter-spacing:.3px;color:var(--faint,#999)}
.tablero-llegada b{font-size:12px;font-weight:700;color:var(--text,#222)}
.tablero-sin-fecha{font-weight:400!important;color:var(--faint,#999)!important;font-size:11px!important}
.tablero-link-btn{background:none;border:1px solid var(--divider,#ddd);border-radius:5px;padding:3px 6px;font-size:12px;cursor:pointer;line-height:1;touch-action:manipulation}
.tablero-link-btn:hover{background:var(--divider,#eee)}
.tablero-cotiz{background:#efe9ff;color:#533AB7;border-radius:3px;padding:1px 5px;font-size:10px;font-weight:600}
.tablet .tablero-link-btn{padding:8px 10px;font-size:16px}
.tbu-ov{position:fixed;inset:0;z-index:10000;background:rgba(20,18,15,.45);display:flex;align-items:center;justify-content:center;padding:16px}
.tbu-card{background:#fff;border-radius:10px;max-width:560px;width:100%;max-height:88vh;overflow:auto;padding:16px 18px;box-shadow:0 18px 50px rgba(0,0,0,.3)}
.tbu-h{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;font-size:15px;margin-bottom:6px}
.tbu-x{background:none;border:0;font-size:18px;cursor:pointer;color:#777}
.tbu-sec{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.4px;color:#6b645c;margin:14px 0 6px}
.tbu-row{display:flex;align-items:center;gap:10px;padding:7px 9px;border:1px solid #e5e0da;border-radius:6px;margin-bottom:5px}
.tbu-row-n{flex:1;min-width:0;font-size:13px;font-weight:600;overflow-wrap:anywhere}
.tbu-row-m{font-size:11px;color:#777;white-space:nowrap}
.tbu-btn{background:#1c1b19;color:#fff;border:0;border-radius:6px;padding:6px 14px;font-size:12px;font-weight:600;cursor:pointer}
.tbu-btn:disabled{opacity:.4;cursor:default}
.tbu-btn-sec{background:#fff;color:#8B1A1A;border:1px solid #8B1A1A;padding:4px 10px}
.tbu-note{font-size:11px;color:#777;margin:5px 0 0}
.tbu-unir-row{display:flex;gap:8px}
.tbu-sel{flex:1;min-width:0;padding:6px;font-size:13px;border:1px solid #ccc;border-radius:6px}
.tbu-warn{margin-top:14px;padding:10px;background:#fff5e0;border:1px solid #e8c77a;border-radius:6px;font-size:12px}
.tbu-warn textarea{width:100%;margin-top:6px;font-family:monospace;font-size:11px}
`;
    document.head.appendChild(st);
  },

  _scrollParent(el) {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const oy = getComputedStyle(p).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight + 1) return p;
    }
    return null;   // la página
  },

  _bindDrag(list) {
    this._ensureDragCss();
    list.querySelectorAll('.tablero-item').forEach(item => {
      item.addEventListener('pointerdown', e => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (e.target.closest('.tablero-move-btn, .tablero-link-btn')) return;
        if (e.pointerType !== 'mouse' && !e.target.closest('.tablero-grip')) return;
        this._startDrag(e, item, list);
      });
    });
  },

  _startDrag(e, item, list) {
    const pid = e.pointerId, startX = e.clientX, startY = e.clientY;
    const idsAntes = [...list.querySelectorAll('.tablero-item')].map(i => i.dataset.id).join('|');
    let dragging = false, ghost = null, offY = 0, lastY = startY, raf = null;

    // Coloca el hueco (la tarjeta original) donde corresponde según la posición del puntero.
    const mover = y => {
      ghost.style.top = (y - offY) + 'px';
      const otros = [...list.querySelectorAll('.tablero-item')].filter(i => i !== item);
      let ref = null;
      for (const o of otros) {
        const r = o.getBoundingClientRect();
        if (y < r.top + r.height / 2) { ref = o; break; }
      }
      if (ref !== item.nextElementSibling) list.insertBefore(item, ref);
    };

    // Desplaza la lista sola cuando el puntero se acerca al borde de arriba o de abajo.
    const tick = () => {
      if (!dragging) return;
      const sp = this._scrollParent(item);
      const r  = sp ? sp.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
      const borde = 60;
      let dy = 0;
      if (lastY < r.top + borde)         dy = -Math.ceil((r.top + borde - lastY) / 5);
      else if (lastY > r.bottom - borde) dy =  Math.ceil((lastY - (r.bottom - borde)) / 5);
      if (dy) { (sp || window).scrollBy(0, Math.max(-24, Math.min(24, dy))); mover(lastY); }
      raf = requestAnimationFrame(tick);
    };

    const onMove = ev => {
      if (ev.pointerId !== pid) return;
      lastY = ev.clientY;
      if (!dragging) {
        if (Math.abs(ev.clientY - startY) < 6 && Math.abs(ev.clientX - startX) < 6) return;
        dragging = true;
        const r = item.getBoundingClientRect();
        offY = startY - r.top;
        ghost = item.cloneNode(true);
        ghost.classList.add('tablero-ghost');
        ghost.style.width = r.width + 'px';
        ghost.style.left  = r.left + 'px';
        ghost.style.top   = r.top + 'px';
        document.body.appendChild(ghost);
        item.classList.add('tablero-dragging');
        document.body.classList.add('tablero-drag-on');
        raf = requestAnimationFrame(tick);
      }
      ev.preventDefault();
      mover(ev.clientY);
    };

    const fin = ev => {
      if (ev.pointerId !== pid) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', fin);
      window.removeEventListener('pointercancel', fin);
      if (!dragging) return;
      dragging = false;
      cancelAnimationFrame(raf);
      ghost.remove();
      item.classList.remove('tablero-dragging');
      document.body.classList.remove('tablero-drag-on');
      if (!list.contains(item)) return;   // la lista se volvió a dibujar mientras arrastrabas
      if (ev.type === 'pointercancel') { Tablero._renderPriority(App._data?.ops || [], App._dbData); return; }
      const idsDespues = [...list.querySelectorAll('.tablero-item')].map(i => i.dataset.id).join('|');
      if (idsDespues !== idsAntes) Tablero._guardarOrden(list);
    };

    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', fin);
    window.addEventListener('pointercancel', fin);
  },

  // ── Right column: active OPs assigned to contratistas ────
  _renderContratistas(ops, dbData) {
    const assignments  = App.buildAssignments(dbData);
    const contratistas = (dbData?.personas || [])
      .filter(p => p.tipo === 'contratista' && p.activo)
      .map(p => p.nombre)
      .sort();

    el('tablero-prod-count').textContent = contratistas.length;

    const container = el('tablero-prod-list');

    if (!contratistas.length) {
      container.innerHTML = '<div class="empty-state-sm">Sin contratistas registrados</div>';
      return;
    }

    const opMap = Object.fromEntries(ops.map(o => [o.id, o]));

    container.innerHTML = contratistas.map(name => {
      const myOpIds = Object.entries(assignments)
        .filter(([, arr]) => arr.some(a => a.person === name))
        .map(([opId]) => opId);
      const myOps = myOpIds.map(id => opMap[id]).filter(Boolean);

      return `
        <div class="prod-log-item">
          <div class="prod-log-top">
            <span class="prod-log-name">${esc(name)}</span>
            ${myOps.length ? `<span class="tbl-assignee">${myOps.length} OP${myOps.length !== 1 ? 's' : ''}</span>` : '<span class="muted-txt">Sin asignar</span>'}
          </div>
          ${myOps.map(op => {
            const stage = getCurrentStage(op);
            return `
              <div class="prod-log-meta" style="margin-top:4px">
                <span style="font-size:12px">${esc(op.name)}</span>
                ${stage ? `<span class="stage-pill-sm" style="color:${STAGE_COLORS[stage]}">${esc(STAGE_LABELS[stage])}</span>` : ''}
                ${this._statusBadgeSm(op.status)}
              </div>
            `;
          }).join('')}
        </div>
      `;
    }).join('');
  },

  _statusBadgeSm(status) {
    const info = STATUS_DISPLAY[status] || { label: status || '—', cls: 'sb-other' };
    return `<span class="status-badge-sm ${info.cls}">${esc(info.label)}</span>`;
  },
};
