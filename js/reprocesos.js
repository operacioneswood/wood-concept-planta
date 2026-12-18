// ─────────────────────────────────────────────────────────────
// js/reprocesos.js — Sección "⚠ Reprocesos" (la misma en la bitácora de
// Instalación y en la de Planta).
//
// Lee la tabla compartida `reprocesos` de Supabase. Las respuestas del
// formulario de reprocesos llegan solas (las manda un Apps Script desde la
// hoja de respuestas); "Nuevo reproceso" abre ese mismo formulario oficial. Cada reproceso se
// marca "En sitio" o "Regresa a fábrica" y, al terminar, se oculta de la
// lista de abiertos (queda guardado en "Ver terminados").
// ─────────────────────────────────────────────────────────────

const Reprocesos = {
  _rows:     [],
  _ok:       null,          // null = sin cargar · true = tabla disponible · false = error
  _err:      null,
  _loadedAt: 0,
  _loading:  null,
  _root:     null,
  _ops:      [],
  _opMap:    {},
  _f:        { q: '', atencion: '', origen: '', ver: 'abiertos' },
  _MESES:    ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'],

  // ── Datos ────────────────────────────────────────────────────
  // Los terminados quedan 20 días en la papelera y luego se borran solos (lo hace la base cada noche)
  _diasPapelera(r) {
    const t = new Date(r.terminado_en || r.created_at || Date.now()).getTime();
    return Math.max(0, 20 - Math.floor((Date.now() - t) / 86400000));
  },

  openCount() { return this._rows.filter(r => r.estado !== 'terminado').length; },

  _updateLabels() {
    document.querySelectorAll('[data-repro-count]').forEach(e => { e.textContent = this.openCount(); });
  },

  // Pide la tabla a la base. Se llama al sincronizar y al abrir la sección.
  refresh(force = false) {
    if (this._loading) return this._loading;
    if (!force && this._ok && Date.now() - this._loadedAt < 60000) return Promise.resolve();
    this._loading = (async () => {
      try {
        const { data, error } = await DB._sb.from('reprocesos').select('*')
          .order('fecha', { ascending: false, nullsFirst: false })
          .order('created_at', { ascending: false }).limit(3000);
        if (error) throw error;
        this._rows = data || [];
        this._ok = true; this._err = null;
      } catch (e) {
        this._ok = false; this._err = e.message || String(e);
      }
      this._loadedAt = Date.now();
      this._loading = null;
      this._updateLabels();
      if (this._root && document.body.contains(this._root)) this._draw();
    })();
    return this._loading;
  },

  _setOps(ops) {
    this._ops = ops || [];
    this._opMap = {};
    for (const o of this._ops) {
      if (!o.noOp) continue;
      const k = String(o.noOp).trim();
      this._opMap[k] = o;
      const m = k.match(/^(\d{4,6})-(\d{1,3})$/);          // "26027-5" también se encuentra como "26027-05"
      if (m) this._opMap[`${m[1]}-${String(m[2]).padStart(2, '0')}`] = this._opMap[`${m[1]}-${String(m[2]).padStart(2, '0')}`] || o;
    }
  },

  // "OP. 25177-02/03" → ['25177-02', '25177-03']
  _parseOps(texto) {
    const out = [];
    const pad = n => String(n).padStart(2, '0');
    const re = /(\d{4,6})\s*-\s*(\d{1,3})((?:\s*[\/,y&]\s*\d{1,3})*)/gi;
    let m;
    while ((m = re.exec(texto || ''))) {
      out.push(`${m[1]}-${pad(m[2])}`);
      (m[3].match(/\d{1,3}/g) || []).forEach(n => out.push(`${m[1]}-${pad(n)}`));
    }
    return out;
  },

  // OPs reales a las que se refiere el reproceso: por los números que traiga el texto,
  // o por el valor tal cual (p. ej. "26076", una OP sin guion).
  _opsDe(r) {
    const claves = this._parseOps(r.op_texto);
    const crudo = (r.op_texto || '').trim();
    if (crudo) claves.push(crudo);
    const vistos = new Set();
    const out = [];
    claves.forEach(k => { const o = this._opMap[k]; if (o && !vistos.has(o.id)) { vistos.add(o.id); out.push(o); } });
    return out;
  },

  // ── Entrada ──────────────────────────────────────────────────
  mount(root, { ops } = {}) {
    this._root = root;
    this._setOps(ops);
    this._ensureCss();
    this._draw();
    this.refresh(true);
  },

  // ── Dibujo ───────────────────────────────────────────────────
  _fmt(iso) {
    if (!iso) return '—';
    const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
    return `${d} ${this._MESES[m - 1]}`;
  },

  _hace(iso) {
    if (!iso) return '';
    const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
    const dias = Math.floor((Date.now() - new Date(y, m - 1, d, 12).getTime()) / 86400000);
    return dias <= 0 ? 'hoy' : dias === 1 ? 'hace 1 día' : `hace ${dias} días`;
  },

  _norm(s) { return (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim(); },

  _filtrar() {
    const q = this._norm(this._f.q);
    return this._rows.filter(r => {
      if ((this._f.ver === 'terminados') !== (r.estado === 'terminado')) return false;
      if (this._f.atencion === 'sin' && r.atencion) return false;
      if (this._f.atencion && this._f.atencion !== 'sin' && r.atencion !== this._f.atencion) return false;
      if (this._f.origen && this._norm(r.origen) !== this._f.origen) return false;
      if (!q) return true;
      return this._norm([r.cliente, r.op_texto, r.pieza, r.motivo, r.encargado, r.disenador, r.acabado].join(' ')).includes(q);
    });
  },

  _origenCls(o) {
    const k = this._norm(o);
    return k.startsWith('dise') ? 'dis' : k.startsWith('fabr') ? 'fab' : k.startsWith('inst') ? 'ins' : k.startsWith('clie') ? 'cli' : 'otr';
  },

  // Miniatura clicable (fotos de Google Drive). Si no carga (archivo privado u otro sitio), queda un enlace de texto.
  _foto(u, i, total) {
    const m = u.match(/[?&]id=([\w-]+)/) || u.match(/\/d\/([\w-]+)/);
    const etiqueta = '📎 Imagen' + (total > 1 ? ' ' + (i + 1) : '');
    if (!m && /\.(jpe?g|png|gif|webp)(\?|$)/i.test(u)) return '<a class="rp-foto" href="' + esc(u) + '" target="_blank" rel="noopener" title="Abrir imagen"><img src="' + esc(u) + '" alt="' + esc(etiqueta) + '" loading="lazy"></a>';
    if (!m) return `<a class="rp-lnk" href="${esc(u)}" target="_blank" rel="noopener">${etiqueta}</a>`;
    const big = `https://drive.google.com/file/d/${m[1]}/view`;
    const th  = `https://drive.google.com/thumbnail?id=${m[1]}&sz=w400`;
    return `<a class="rp-foto" href="${big}" target="_blank" rel="noopener" title="Abrir imagen">` +
           `<img src="${th}" alt="${etiqueta}" loading="lazy" ` +
           `onerror="this.parentNode.classList.add('rp-lnk');this.parentNode.textContent='${etiqueta}'"></a>`;
  },

  _card(r) {
    const term = r.estado === 'terminado';
    const ops  = this._opsDe(r);
    const opTxt = ops.length
      ? ops.map(o => `<b>${esc(o.noOp)}</b> · ${esc(o.name)}`).join('<br>')
      : `<b>${esc(r.op_texto || '—')}</b>`;
    const imgs = (r.imagen_url || '').split(/[,\s]+/).filter(u => /^https?:\/\//.test(u));
    return `
      <div class="rp-card ${term ? 'rp-done' : ''}" data-id="${esc(r.id)}">
        <div class="rp-top">
          <span class="rp-badge rp-${this._origenCls(r.origen)}">${esc(r.origen || 'Sin origen')}</span>
          <span class="rp-op">${opTxt}</span>
          <span class="rp-fecha">${esc(this._fmt(r.fecha))}${term ? '' : ` · <i>${esc(this._hace(r.fecha))}</i>`}</span>
        </div>
        <div class="rp-pieza">${esc(r.pieza || '—')}${r.cantidad ? ` <span class="rp-dim">× ${esc(r.cantidad)}</span>` : ''}${r.acabado ? ` <span class="rp-dim">· ${esc(r.acabado)}</span>` : ''}</div>
        ${r.motivo ? `<div class="rp-motivo">${esc(r.motivo)}</div>` : ''}
        <div class="rp-meta">
          ${r.encargado ? `<span>Reportó: ${esc(r.encargado)}</span>` : ''}
          ${r.disenador ? `<span>Diseñador: ${esc(r.disenador)}</span>` : ''}
          ${r.clickup_task_id && r.estado_previo ? `<span class="rp-cu">🔗 ClickUp: ${r.clickup_restaurado ? 'regresó a' : 'en Reproceso · antes:'} ${esc(r.estado_previo)}</span>` : ''}
        </div>
        ${imgs.length ? `<div class="rp-fotos">${imgs.map((u, i) => this._foto(u, i, imgs.length)).join('')}</div>` : ''}
        <div class="rp-acts">
          ${term
            ? `<span class="rp-dim">Terminado ${r.terminado_en ? esc(this._fmt(r.terminado_en)) : ''} · se borra en ${this._diasPapelera(r)} día${this._diasPapelera(r) === 1 ? '' : 's'}</span>
               <button class="btn-secondary btn-sm" data-rp="reabrir" data-id="${esc(r.id)}">↩ Reabrir</button>
               <button class="btn-secondary btn-sm" data-rp="borrar" data-id="${esc(r.id)}" title="Borrar definitivamente">🗑</button>`
            : `<label class="rp-sel">Se atiende:
                 <select data-rp="atencion" data-id="${esc(r.id)}">
                   <option value="" ${!r.atencion ? 'selected' : ''}>Sin definir</option>
                   <option value="sitio" ${r.atencion === 'sitio' ? 'selected' : ''}>En sitio</option>
                   <option value="fabrica" ${r.atencion === 'fabrica' ? 'selected' : ''}>Regresa a fábrica</option>
                 </select></label>
               <button class="btn-primary btn-sm" data-rp="terminar" data-id="${esc(r.id)}">✔ Terminado</button>`}
          <button class="btn-secondary btn-sm" data-rp="editar" data-id="${esc(r.id)}" title="Editar este reproceso">✏ Editar</button>
        </div>
      </div>`;
  },

  _draw() {
    const root = this._root;
    if (!root) return;
    const f = this._filtrar();
    const abiertos = this._rows.filter(r => r.estado !== 'terminado').length;
    const terminados = this._rows.length - abiertos;

    // Agrupa por cliente: primero el que tiene el reproceso más reciente.
    const grupos = new Map();
    f.forEach(r => { const k = (r.cliente || 'Sin cliente').trim().toUpperCase(); if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(r); });
    const orden = [...grupos.entries()].sort((a, b) => String(b[1][0].fecha || '').localeCompare(String(a[1][0].fecha || '')));

    const aviso = this._ok === false
      ? `<div class="rp-warn">⚠ No se pudo cargar la tabla de reprocesos (${esc(this._err || '')}). Si es la primera vez, falta crear la tabla <b>reprocesos</b> en Supabase (SQL pendiente).</div>`
      : '';

    root.innerHTML = `
      <div class="rp-wrap">
        <div class="rp-bar">
          <input type="search" class="asign-search-input rp-q" placeholder="Buscar cliente, OP, pieza o motivo..." value="${esc(this._f.q)}">
          <select class="rp-fa" data-rp="f-atencion">
            <option value="">Todos</option>
            <option value="sitio" ${this._f.atencion === 'sitio' ? 'selected' : ''}>En sitio</option>
            <option value="fabrica" ${this._f.atencion === 'fabrica' ? 'selected' : ''}>Regresa a fábrica</option>
            <option value="sin" ${this._f.atencion === 'sin' ? 'selected' : ''}>Sin definir</option>
          </select>
          <select class="rp-fo" data-rp="f-origen">
            <option value="">Cualquier origen</option>
            ${['diseno', 'fabrica', 'instalacion', 'cliente'].map(o => `<option value="${o}" ${this._f.origen === o ? 'selected' : ''}>${{ diseno: 'Diseño', fabrica: 'Fábrica', instalacion: 'Instalación', cliente: 'Cliente' }[o]}</option>`).join('')}
          </select>
          <button class="btn-primary btn-sm" data-rp="nuevo" title="Abre el formulario oficial de reprocesos">＋ Nuevo reproceso</button>
        </div>
        <div class="rp-tabs">
          <button class="rp-tab ${this._f.ver === 'abiertos' ? 'on' : ''}" data-rp="ver" data-v="abiertos">Abiertos (${abiertos})</button>
          <button class="rp-tab ${this._f.ver === 'terminados' ? 'on' : ''}" data-rp="ver" data-v="terminados" title="Los terminados se borran solos a los 20 días">🗑 Papelera (${terminados})</button>
          ${this._f.ver === 'terminados' && f.length ? `<button class="btn-secondary btn-sm" data-rp="borrar-todos" style="margin-left:auto;color:#b91c1c">🗑 ${f.length < terminados ? `Eliminar los ${f.length} mostrados` : `Eliminar todos (${f.length})`}</button>` : ''}
        </div>
        ${aviso}
        ${this._ok === null ? '<div class="cron-empty">Cargando reprocesos…</div>'
          : !orden.length ? `<div class="cron-empty">${this._f.ver === 'terminados' ? 'No hay reprocesos terminados.' : 'No hay reprocesos abiertos. 🎉'}</div>`
          : orden.map(([cli, items]) => `
            <div class="cron-block">
              <div class="cron-block-hdr"><span class="cron-hdr-name">${esc(cli)}</span><span class="cron-hdr-meta"><span class="cron-hdr-count">${items.length} reproceso${items.length !== 1 ? 's' : ''}</span></span></div>
              <div class="rp-list">${items.map(r => this._card(r)).join('')}</div>
            </div>`).join('')}
      </div>`;

    const q = root.querySelector('.rp-q');
    q.addEventListener('input', () => {
      this._f.q = q.value;
      const pos = q.selectionStart;
      this._draw();
      const nq = root.querySelector('.rp-q'); nq.focus(); nq.setSelectionRange(pos, pos);
    });
    root.onchange = e => this._onChange(e);
    root.onclick  = e => this._onClick(e);
  },

  _onChange(e) {
    const t = e.target, a = t.dataset?.rp;
    if (a === 'f-atencion') { this._f.atencion = t.value; this._draw(); }
    else if (a === 'f-origen') { this._f.origen = t.value; this._draw(); }
    else if (a === 'atencion') this._update(t.dataset.id, { atencion: t.value || null });
  },

  _onClick(e) {
    const b = e.target.closest('[data-rp]');
    if (!b) return;
    const a = b.dataset.rp, id = b.dataset.id;
    if (a === 'ver') { this._f.ver = b.dataset.v; this._draw(); }
    else if (a === 'nuevo') this._nuevo();
    else if (a === 'terminar') this._update(id, { estado: 'terminado', terminado_en: new Date().toISOString() });
    else if (a === 'reabrir') this._update(id, { estado: 'abierto', terminado_en: null });
    else if (a === 'borrar') this._borrar(id);
    else if (a === 'editar') this._editar(id);
    else if (a === 'borrar-todos') this._borrarTerminados(b);
  },

  // ── Eliminar en bloque los terminados ────────────────────────
  // Borra solo las filas indicadas que SIGAN terminadas (si alguien reabrió una
  // mientras tanto, se queda). Va por tandas para no pasarse del largo de la URL.
  async _borrarVarios(tabla, ids) {
    for (let i = 0; i < ids.length; i += 100) {
      const { error } = await DB._sb.from(tabla).delete().in('id', ids.slice(i, i + 100)).eq('estado', 'terminado');
      if (error) throw error;
    }
  },

  async _borrarTerminados(boton) {
    const ids = this._filtrar().filter(r => r.estado === 'terminado').map(r => r.id);
    if (!ids.length) return;
    const total = this._rows.filter(r => r.estado === 'terminado').length;
    const que = ids.length < total ? `los ${ids.length} reprocesos terminados que se están mostrando` : `TODOS los reprocesos terminados (${ids.length})`;
    if (!confirm(`¿Eliminar definitivamente ${que}?\n\nTambién desaparecen de la bitácora de instalación. No se puede deshacer.`)) return;
    boton.disabled = true; boton.textContent = 'Eliminando…';
    try { await this._borrarVarios('reprocesos', ids); }
    catch (e) { alert('No se pudieron eliminar todos: ' + (e.message || e)); }
    if (this._loading) await this._loading;
    await this.refresh(true);
  },

  async _update(id, campos) {
    const r = this._rows.find(x => x.id === id);
    if (!r) return;
    const antes = { ...r };
    Object.assign(r, campos);
    this._updateLabels();
    this._draw();
    try {
      const { error } = await DB._sb.from('reprocesos').update(campos).eq('id', id);
      if (error) throw error;
    } catch (e) {
      Object.assign(r, antes);
      this._updateLabels();
      this._draw();
      alert('No se pudo guardar el cambio: ' + (e.message || e));
      return;
    }
    // La OP cambió de estado en ClickUp al llegar el reproceso: al terminarlo vuelve a su estado, y al reabrirlo regresa a Reproceso.
    if (campos.estado === 'terminado' && antes.estado !== 'terminado') await this._alTerminar(r);
    else if (campos.estado === 'abierto' && antes.estado === 'terminado') await this._alReabrir(r);
  },

  // ── Estado de la OP en ClickUp ───────────────────────────────
  async _cu(metodo, path, cuerpo) {
    const res = await fetch('https://api.clickup.com/api/v2/' + path, {
      method: metodo,
      headers: { Authorization: PlantaAPI.getApiKey(), 'Content-Type': 'application/json' },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
    if (!res.ok) throw new Error(`ClickUp ${res.status}`);
    const txt = await res.text();
    return txt ? JSON.parse(txt) : {};
  },

  async _guardarExtra(id, campos) {
    const r = this._rows.find(x => x.id === id);
    if (r) Object.assign(r, campos);
    const { error } = await DB._sb.from('reprocesos').update(campos).eq('id', id);
    if (error) throw error;
  },

  // Reproceso terminado → la OP regresa al estado en que estaba (solo si sigue en "Reproceso").
  async _alTerminar(r) {
    if (!r.clickup_task_id || !r.estado_previo || r.clickup_restaurado) return;
    const previo = r.estado_previo;
    try {
      // Si la misma OP tiene otro reproceso abierto de fábrica, la OP sigue en Reproceso:
      // se le pasa a ese el estado anterior para que la regrese cuando termine.
      const otro = this._rows.find(x => x.id !== r.id && x.estado !== 'terminado' && x.atencion === 'fabrica' &&
        (x.op_texto || '').trim() && (x.op_texto || '').trim() === (r.op_texto || '').trim());
      if (otro) {
        await this._guardarExtra(otro.id, { clickup_task_id: r.clickup_task_id, estado_previo: r.estado_previo });
        await this._guardarExtra(r.id, { clickup_task_id: null, estado_previo: null });
        this._draw();
        alert('La OP sigue en estado Reproceso en ClickUp porque tiene otro reproceso abierto. Regresará a "' + previo + '" cuando termine ese.');
        return;
      }
      const t = await this._cu('GET', 'task/' + r.clickup_task_id);
      if (this._norm(t.status && t.status.status) !== 'reproceso') {
        await this._guardarExtra(r.id, { clickup_restaurado: true });
        this._draw();
        alert('Reproceso terminado. La OP ya no estaba en estado Reproceso en ClickUp (está en "' + (t.status && t.status.status) + '"), así que no se cambió.');
        return;
      }
      await this._cu('PUT', 'task/' + r.clickup_task_id, { status: r.estado_previo });
      await this._guardarExtra(r.id, { clickup_restaurado: true });
      this._draw();
    } catch (e) {
      alert('El reproceso quedó terminado, pero la OP no pudo regresar a "' + previo + '" en ClickUp (' + (e.message || e) + '). Cámbiala a mano en ClickUp.');
    }
  },

  // Reproceso reabierto → la OP vuelve a estado Reproceso.
  async _alReabrir(r) {
    if (!r.clickup_task_id || !r.clickup_restaurado) return;
    try {
      const t = await this._cu('GET', 'task/' + r.clickup_task_id);
      const lista = await this._cu('GET', 'list/' + (t.list && t.list.id));
      const est = (lista.statuses || []).find(s => this._norm(s.status) === 'reproceso');
      if (!est) throw new Error('la lista no tiene estado Reproceso');
      if (this._norm(t.status && t.status.status) !== 'reproceso') {
        await this._guardarExtra(r.id, { estado_previo: t.status && t.status.status });
        await this._cu('PUT', 'task/' + r.clickup_task_id, { status: est.status });
      }
      await this._guardarExtra(r.id, { clickup_restaurado: false });
      this._draw();
    } catch (e) {
      alert('El reproceso se reabrió, pero la OP no pudo pasar a Reproceso en ClickUp (' + (e.message || e) + ').');
    }
  },

  async _borrar(id) {
    if (!confirm('¿Borrar este reproceso definitivamente? No se puede deshacer.')) return;
    const r = this._rows.find(x => x.id === id);
    try {
      const { error } = await DB._sb.from('reprocesos').delete().eq('id', id);
      if (error) throw error;
      this._rows = this._rows.filter(x => x.id !== id);
      this._updateLabels();
      this._draw();
    } catch (e) { alert('No se pudo borrar: ' + (e.message || e)); return; }
    // Si estaba abierto y la OP sigue en Reproceso por este reproceso, se ofrece regresarla.
    if (r && r.estado !== 'terminado' && r.clickup_task_id && r.estado_previo && !r.clickup_restaurado &&
        confirm('Esta OP está en estado Reproceso en ClickUp.\n\n¿Regresarla a "' + r.estado_previo + '"?')) {
      await this._alTerminar(r);
    }
  },

  // ── Editar un reproceso (textos e imágenes) ──────────────────
  // Las imágenes nuevas se suben al almacenamiento de Supabase (bucket público "reprocesos-fotos")
  // y su enlace se agrega a imagen_url, igual que las que llegan del formulario.
  _BUCKET: 'reprocesos-fotos',

  _urlsImg(r) { return (r.imagen_url || '').split(/[,\s]+/).filter(u => /^https?:\/\//.test(u)); },

  _miniatura(u) {
    const m = u.match(/[?&]id=([\w-]+)/) || u.match(/\/d\/([\w-]+)/);
    return m ? 'https://drive.google.com/thumbnail?id=' + m[1] + '&sz=w200' : u;
  },

  // Reduce la foto (máx. 1600 px, JPEG) para que suba rápido desde el celular.
  _comprimir(file) {
    return new Promise(resolve => {
      if (!/^image\//.test(file.type)) { resolve(file); return; }
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => {
        const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * k));
        c.height = Math.max(1, Math.round(img.naturalHeight * k));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(b => resolve(b || file), 'image/jpeg', 0.82);
      };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
      img.src = url;
    });
  },

  // Ruta dentro del bucket a partir del enlace público (null si la imagen no es nuestra)
  _rutaDe(u) {
    const i = u.indexOf('/' + this._BUCKET + '/');
    return i < 0 ? null : decodeURIComponent(u.slice(i + this._BUCKET.length + 2).split('?')[0]);
  },

  _editar(id) {
    const r = this._rows.find(x => x.id === id);
    if (!r) return;
    document.getElementById('rp-modal')?.remove();
    const val = k => (r[k] == null ? '' : (k === 'fecha' ? String(r[k]).slice(0, 10) : String(r[k])));
    const campo = (k, lbl, tipo) => '<label>' + lbl + '<input type="' + (tipo || 'text') + '" data-k="' + k + '" value="' + esc(val(k)) + '"></label>';
    const base = ['Diseño', 'Fabrica', 'Instalacion', 'Cliente'];
    const orig0 = r.origen || '';
    const lista = base.some(o => this._norm(o) === this._norm(orig0)) ? base : [orig0].concat(base);
    const opsHtml = lista.map(o => '<option value="' + esc(o) + '"' + (this._norm(o) === this._norm(orig0) ? ' selected' : '') + '>' + esc(o || 'Sin origen') + '</option>').join('');
    let imgs = this._urlsImg(r);
    const subidas = [];                         // imágenes subidas en esta ventana: { ruta, url }

    const m = document.createElement('div');
    m.id = 'rp-modal';
    m.className = 'rp-ov';
    m.innerHTML = '<div class="rp-card-modal">'
      + '<div class="rp-mh"><b>✏ Editar reproceso</b><button class="rp-x" data-m="x">✕</button></div>'
      + '<div class="rp-mb">'
      + campo('fecha', 'Fecha', 'date') + campo('encargado', 'Nombre del encargado')
      + campo('cliente', 'Cliente') + campo('op_texto', 'OP')
      + campo('cantidad', 'Cantidad') + campo('acabado', 'Acabado')
      + campo('pieza', 'Pieza')
      + '<label>Origen del reproceso<select data-k="origen">' + opsHtml + '</select></label>'
      + campo('disenador', 'Nombre del diseñador')
      + '<label class="rp-full">Motivo del reproceso<textarea data-k="motivo" rows="3">' + esc(val('motivo')) + '</textarea></label>'
      + '<div class="rp-full"><div class="rp-ed-tit">Imágenes</div><div class="rp-fotos rp-ed-fotos"></div>'
      + '<div class="rp-ed-add"><button type="button" class="btn-secondary btn-sm" data-m="addimg">＋ Agregar imagen</button><span class="rp-dim rp-ed-msg"></span></div>'
      + '<input type="file" accept="image/*" multiple hidden class="rp-ed-file"></div>'
      + '</div>'
      + '<div class="rp-mf"><button class="btn-secondary" data-m="x">Cancelar</button><button class="btn-primary" data-m="ok">Guardar</button></div>'
      + '</div>';
    document.body.appendChild(m);

    const fotos = m.querySelector('.rp-ed-fotos'), msg = m.querySelector('.rp-ed-msg'), file = m.querySelector('.rp-ed-file');
    const pintar = () => {
      fotos.innerHTML = imgs.length
        ? imgs.map((u, i) => '<span class="rp-edfoto"><img src="' + esc(this._miniatura(u)) + '" alt="Imagen ' + (i + 1) + '">'
            + '<button type="button" class="rp-edfoto-x" data-m="delimg" data-i="' + i + '" title="Quitar esta imagen">✕</button></span>').join('')
        : '<span class="rp-dim">Sin imágenes</span>';
      fotos.querySelectorAll('img').forEach(im => im.addEventListener('error', () => {
        im.replaceWith(Object.assign(document.createElement('span'), { textContent: '📎', className: 'rp-dim' }));
      }));
    };
    pintar();

    const cerrar = descartar => {
      m.remove();
      if (descartar && subidas.length) {      // se canceló: las imágenes que ya se habían subido se borran
        Promise.resolve(DB._sb.storage.from(this._BUCKET).remove(subidas.map(s => s.ruta))).catch(() => {});
      }
    };

    file.addEventListener('change', async () => {
      const archivos = [...file.files];
      file.value = '';
      if (!archivos.length) return;
      const bk = DB._sb.storage.from(this._BUCKET);
      for (const f of archivos) {
        msg.textContent = 'Subiendo ' + f.name + '…';
        const blob = await this._comprimir(f);
        const ext = blob.type === 'image/jpeg' ? 'jpg' : ((f.name.split('.').pop() || 'img').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'img');
        const ruta = id + '/' + Date.now() + '-' + Math.random().toString(36).slice(2, 7) + '.' + ext;
        const { error } = await bk.upload(ruta, blob, { contentType: blob.type || f.type || 'image/jpeg', upsert: false });
        if (error) {
          msg.textContent = '';
          alert(/row-level|policy|not found|bucket/i.test(error.message)
            ? 'Todavía no está activado el guardado de imágenes en la base de datos (falta correr el SQL 27 en Supabase). Los textos sí se pueden editar.'
            : 'No se pudo subir ' + f.name + ': ' + error.message);
          return;
        }
        const url = bk.getPublicUrl(ruta).data.publicUrl;
        subidas.push({ ruta, url });
        imgs.push(url);
        pintar();
      }
      msg.textContent = '';
    });

    m.addEventListener('click', async e => {
      if (e.target === m) { cerrar(true); return; }
      const b = e.target.closest('[data-m]');
      if (!b) return;
      const a = b.dataset.m;
      if (a === 'x') { cerrar(true); return; }
      if (a === 'addimg') { file.click(); return; }
      if (a === 'delimg') { imgs.splice(Number(b.dataset.i), 1); pintar(); return; }
      if (a !== 'ok') return;

      const campos = {};
      m.querySelectorAll('[data-k]').forEach(inp => {
        const k = inp.dataset.k, nuevo = inp.value.trim() || null;
        const antes = (r[k] == null || String(r[k]).trim() === '') ? null : (k === 'fecha' ? String(r[k]).slice(0, 10) : String(r[k]).trim());
        if (nuevo !== antes) campos[k] = nuevo;
      });
      const orig = this._urlsImg(r);
      if (orig.length !== imgs.length || orig.some((u, i) => u !== imgs[i])) campos.imagen_url = imgs.length ? imgs.join(', ') : null;
      if (!Object.keys(campos).length) { cerrar(false); return; }
      const cli = 'cliente' in campos ? campos.cliente : r.cliente, op = 'op_texto' in campos ? campos.op_texto : r.op_texto;
      if (!cli && !op) { alert('Deja al menos el cliente o la OP.'); return; }

      b.disabled = true; b.textContent = 'Guardando…';
      try {
        const { error } = await DB._sb.from('reprocesos').update(campos).eq('id', id);
        if (error) throw error;
      } catch (e2) {
        b.disabled = false; b.textContent = 'Guardar';
        alert('No se pudo guardar: ' + (e2.message || e2));
        return;
      }
      Object.assign(r, campos);
      const quitar = subidas.filter(s => !imgs.includes(s.url)).map(s => s.ruta)
        .concat(orig.filter(u => !imgs.includes(u)).map(u => this._rutaDe(u)).filter(Boolean));
      if (quitar.length) Promise.resolve(DB._sb.storage.from(this._BUCKET).remove(quitar)).catch(() => {});
      m.remove();
      this._updateLabels();
      this._draw();
    });
  },

  // ── Nuevo reproceso: SIEMPRE por el formulario oficial ───────
  // El botón abre el formulario de Google en otra pestaña (con la fecha de hoy
  // ya puesta). Al enviarlo, la respuesta llega sola a esta lista.
  _FORM_URL: 'https://docs.google.com/forms/d/e/1FAIpQLSeBB2x_LCWqHBhl1GNYbBx5Px1FOeaRw8HMU6EaMXF_zER7sw/viewform',
  // Primero se elige la OP (buscador); el formulario se abre con la OP y el cliente ya llenos.
  _abrirForm(op) {
    const now = new Date();
    const p = new URLSearchParams({ usp: 'pp_url' });
    p.set('entry.1847747903_year',  String(now.getFullYear()));
    p.set('entry.1847747903_month', String(now.getMonth() + 1));
    p.set('entry.1847747903_day',   String(now.getDate()));
    if (op) {
      const nombre = (op.name || '').trim(), proy = (op.project || '').trim();
      let etiqueta = String(op.noOp).trim() + (nombre ? ' · ' + nombre : '') + (proy ? ' (' + proy + ')' : '');   // mismo formato que el botón de reproceso de la bitácora
      if (etiqueta.length > 250) etiqueta = etiqueta.slice(0, 247) + '...';
      p.set('entry.1674418086', proy);        // Cliente
      p.set('entry.1601530923', etiqueta);    // OP
    }
    window.open(`${this._FORM_URL}?${p.toString()}`, '_blank', 'noopener');
  },

  _nuevo() {
    document.getElementById('rp-modal')?.remove();
    const vistos = new Set();
    const ops = this._ops.filter(o => o.noOp && !vistos.has(o.id) && vistos.add(o.id))
      .sort((a, b) => String(a.project || '').localeCompare(String(b.project || '')) || String(a.noOp).localeCompare(String(b.noOp), undefined, { numeric: true }));
    const m = document.createElement('div');
    m.id = 'rp-modal';
    m.className = 'rp-ov';
    m.innerHTML = `
      <div class="rp-card-modal">
        <div class="rp-mh"><b>＋ Nuevo reproceso — elige la OP</b><button class="rp-x" data-m="x">✕</button></div>
        <div class="rp-pick">
          <input type="search" class="rp-pick-q" placeholder="Buscar por número de OP, descripción o proyecto..." autocomplete="off">
          <div class="rp-pick-list"></div>
          <div class="rp-pick-foot">
            <span class="rp-dim">Al elegir la OP se abre el formulario oficial con la OP y el cliente ya llenos.</span>
            <button class="btn-secondary btn-sm" data-m="sinop">Continuar sin elegir OP</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(m);
    const q = m.querySelector('.rp-pick-q'), list = m.querySelector('.rp-pick-list');
    const pintar = () => {
      const t = this._norm(q.value);
      const f = ops.filter(o => !t || this._norm(`${o.noOp} ${o.name} ${o.project}`).includes(t)).slice(0, 60);
      list.innerHTML = f.length
        ? f.map(o => `<button class="rp-pick-item" data-id="${esc(o.id)}"><span><b>${esc(o.noOp)}</b> · ${esc(o.name || '')}</span><span class="rp-dim">${esc(o.project || '')}</span></button>`).join('')
        : '<div class="rp-dim" style="padding:12px">Ninguna OP coincide. Puedes continuar sin elegir OP y escribirla en el formulario.</div>';
    };
    pintar();
    q.addEventListener('input', pintar);
    q.focus();
    m.addEventListener('click', e => {
      if (e.target === m || e.target.closest('[data-m="x"]')) { m.remove(); return; }
      if (e.target.closest('[data-m="sinop"]')) { m.remove(); this._abrirForm(null); return; }
      const it = e.target.closest('.rp-pick-item');
      if (!it) return;
      const op = ops.find(o => o.id === it.dataset.id);
      m.remove();
      this._abrirForm(op || null);
    });
  },

  // (Ya no se usa: formulario manual anterior, reemplazado por el formulario oficial.)
  _nuevoManual() {
    document.getElementById('rp-modal')?.remove();
    const hoy = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
    const m = document.createElement('div');
    m.id = 'rp-modal';
    m.className = 'rp-ov';
    const campo = (k, lbl, tipo = 'text', extra = '') => `<label>${lbl}<input type="${tipo}" data-k="${k}" ${extra}></label>`;
    m.innerHTML = `
      <div class="rp-card-modal">
        <div class="rp-mh"><b>＋ Nuevo reproceso</b><button class="rp-x" data-m="x">✕</button></div>
        <div class="rp-mb">
          ${campo('fecha', 'Fecha', 'date', `value="${hoy}"`)}
          ${campo('encargado', 'Nombre del encargado')}
          ${campo('cliente', 'Cliente')}
          ${campo('op_texto', 'OP', 'text', 'list="rp-ops" placeholder="ej. 26058-04"')}
          <datalist id="rp-ops">${this._ops.filter(o => o.noOp).slice(0, 400).map(o => `<option value="${esc(o.noOp)}">${esc(o.name)}</option>`).join('')}</datalist>
          ${campo('cantidad', 'Cantidad')}
          ${campo('acabado', 'Acabado')}
          ${campo('pieza', 'Pieza')}
          <label>Origen del reproceso
            <select data-k="origen"><option>Diseño</option><option>Fabrica</option><option>Instalacion</option><option>Cliente</option></select></label>
          ${campo('disenador', 'Nombre del diseñador')}
          <label>Se atiende
            <select data-k="atencion"><option value="">Sin definir</option><option value="sitio">En sitio</option><option value="fabrica">Regresa a fábrica</option></select></label>
          <label class="rp-full">Motivo del reproceso<textarea data-k="motivo" rows="3"></textarea></label>
        </div>
        <div class="rp-mf"><button class="btn-secondary" data-m="x">Cancelar</button><button class="btn-primary" data-m="ok">Guardar</button></div>
      </div>`;
    document.body.appendChild(m);
    m.addEventListener('click', async e => {
      const a = e.target.closest('[data-m]')?.dataset.m;
      if (a === 'x' || e.target === m) { m.remove(); return; }
      if (a !== 'ok') return;
      const rec = {};
      m.querySelectorAll('[data-k]').forEach(i => { rec[i.dataset.k] = i.value.trim() || null; });
      if (!rec.cliente && !rec.op_texto) { alert('Escribe al menos el cliente o la OP.'); return; }
      try {
        const { data, error } = await DB._sb.from('reprocesos').insert({ ...rec, estado: 'abierto' }).select().single();
        if (error) throw error;
        this._rows.unshift(data);
        this._updateLabels();
        m.remove();
        this._draw();
      } catch (e2) { alert('No se pudo guardar: ' + (e2.message || e2)); }
    });
  },

  // ── Estilos ──────────────────────────────────────────────────
  _ensureCss() {
    if (document.getElementById('rp-css')) return;
    const st = document.createElement('style');
    st.id = 'rp-css';
    st.textContent = `
.rp-bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding:12px 0 6px}
.rp-bar .rp-q{flex:1;min-width:200px}
.rp-bar select{font-size:14px;padding:7px 9px;border:1px solid #d8d2cb;border-radius:7px;background:#fff}
.rp-tabs{display:flex;gap:6px;margin:6px 0 12px}
.rp-tab{border:1px solid #d8d2cb;background:#fff;border-radius:18px;padding:5px 14px;font-size:13px;cursor:pointer}
.rp-tab.on{background:#1a1714;color:#fff;border-color:#1a1714}
.rp-warn{font-size:13px;color:#92400e;background:#fef3c7;border:1px solid #fcd34d;border-radius:8px;padding:8px 12px;margin-bottom:10px}
.rp-list{padding:6px 10px 10px}
.rp-card{border:1px solid #e3ddd4;border-radius:9px;background:#fff;padding:10px 12px;margin-top:8px}
.rp-card.rp-done{opacity:.75;background:#f7f4ef}
.rp-top{display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap}
.rp-op{flex:1;min-width:160px;font-size:13px}
.rp-op b{color:#8B1A1A}
.rp-fecha{font-size:12px;color:#6b645c;white-space:nowrap}
.rp-badge{font-size:11px;font-weight:700;border-radius:4px;padding:2px 8px;text-transform:uppercase;letter-spacing:.03em}
.rp-dis{background:#ede9fe;color:#5b21b6}.rp-fab{background:#ffedd5;color:#9a3412}.rp-ins{background:#dbeafe;color:#1e40af}.rp-cli{background:#fce7f3;color:#9d174d}.rp-otr{background:#eee;color:#555}
.rp-pieza{font-weight:600;margin-top:6px;font-size:14px}
.rp-dim{font-weight:400;color:#6b645c}
.rp-motivo{margin-top:4px;font-size:13px;white-space:pre-wrap}
.rp-meta{display:flex;gap:14px;flex-wrap:wrap;font-size:12px;color:#6b645c;margin-top:6px}
.rp-meta a{color:#8B1A1A}
.rp-fotos{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
.rp-foto{display:block;width:96px;height:96px;border-radius:8px;overflow:hidden;border:1px solid #e3ddd4;background:#f0ece6}
.rp-foto img{width:100%;height:100%;object-fit:cover;display:block}
.rp-lnk{font-size:12px;color:#8B1A1A;width:auto;height:auto;border:0;background:none}
.rp-cu{background:#f1ede6;border-radius:10px;padding:1px 8px;color:#4a443d}
.rp-acts{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:8px;padding-top:8px;border-top:1px dashed #e8e0db}
.rp-sel{font-size:12px;color:#6b645c;display:flex;gap:6px;align-items:center}
.rp-sel select{font-size:13px;padding:4px 6px;border:1px solid #d8d2cb;border-radius:6px;background:#fff}
.rp-ov{position:fixed;inset:0;z-index:9000;background:rgba(20,16,12,.55);display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:16px}
.rp-card-modal{background:#faf8f5;border-radius:12px;width:100%;max-width:620px}
.rp-mh{display:flex;justify-content:space-between;align-items:center;padding:12px 16px;background:#1a1714;color:#fff;border-radius:12px 12px 0 0}
.rp-x{background:none;border:0;color:#fff;font-size:20px;cursor:pointer}
.rp-mb{display:grid;grid-template-columns:1fr 1fr;gap:10px 12px;padding:14px 16px}
.rp-mb label{display:flex;flex-direction:column;gap:3px;font-size:12px;font-weight:600;color:#6b645c}
.rp-mb input,.rp-mb select,.rp-mb textarea{font-size:16px;padding:7px 9px;border:1px solid #d8d2cb;border-radius:7px;background:#fff;font-family:inherit}
.rp-full{grid-column:1/-1}
.rp-mf{display:flex;justify-content:flex-end;gap:8px;padding:0 16px 14px}
.rp-pick{padding:14px 16px}
.rp-pick-q{width:100%;font-size:16px;padding:9px 11px;border:1px solid #d8d2cb;border-radius:8px;background:#fff;font-family:inherit;box-sizing:border-box}
.rp-pick-list{margin-top:10px;max-height:52vh;overflow:auto;border:1px solid #e3ddd4;border-radius:8px;background:#fff}
.rp-pick-item{display:flex;flex-direction:column;gap:2px;width:100%;text-align:left;padding:9px 12px;border:0;border-bottom:1px solid #eee8df;background:#fff;font-size:14px;font-family:inherit;cursor:pointer}
.rp-pick-item:last-child{border-bottom:0}
.rp-pick-item:hover{background:#f4eeea}
.rp-pick-item b{color:#8B1A1A}
.rp-pick-item .rp-dim{font-size:12px}
.rp-pick-foot{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-top:12px;font-size:12px}
.rp-ed-tit{font-size:12px;font-weight:600;color:#6b645c;margin-bottom:6px}
.rp-edfoto{position:relative;display:inline-block;width:84px;height:84px;border-radius:8px;overflow:hidden;border:1px solid #e3ddd4;background:#f0ece6;text-align:center;line-height:84px}
.rp-edfoto img{width:100%;height:100%;object-fit:cover;display:block}
.rp-edfoto-x{position:absolute;top:3px;right:3px;width:22px;height:22px;border-radius:50%;border:0;background:rgba(26,23,20,.8);color:#fff;font-size:12px;line-height:22px;padding:0;cursor:pointer}
.rp-ed-add{display:flex;align-items:center;gap:10px;margin-top:8px}
@media(max-width:560px){.rp-mb{grid-template-columns:1fr}}
`;
    document.head.appendChild(st);
  },
};
