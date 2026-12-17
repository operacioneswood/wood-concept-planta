// ─────────────────────────────────────────────────────────────
// js/muestras.js — Sección "🎨 Muestras" del Panel de Planta.
//
// Lee la tabla `muestras` de Supabase. Las respuestas del formulario de
// muestras llegan solas (las manda un Apps Script desde la hoja de
// respuestas). Igual que Reprocesos: abiertas / terminadas.
// Usa los estilos y utilidades de js/reprocesos.js.
// ─────────────────────────────────────────────────────────────

const Muestras = {
  _rows:     [],
  _ok:       null,          // null = sin cargar · true = tabla disponible · false = error
  _err:      null,
  _loadedAt: 0,
  _loading:  null,
  _root:     null,
  _f:        { q: '', tipo: '', ver: 'abiertos' },

  // ── Datos ────────────────────────────────────────────────────
  openCount() { return this._rows.filter(r => r.estado !== 'terminado').length; },

  _updateLabels() {
    document.querySelectorAll('[data-muestras-count]').forEach(e => { e.textContent = this.openCount(); });
  },

  refresh(force = false) {
    if (this._loading) return this._loading;
    if (!force && this._ok && Date.now() - this._loadedAt < 60000) return Promise.resolve();
    this._loading = (async () => {
      try {
        const { data, error } = await DB._sb.from('muestras').select('*')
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

  mount(root) {
    this._root = root;
    Reprocesos._ensureCss();
    this._draw();
    this.refresh(true);
  },

  // ── Dibujo ───────────────────────────────────────────────────
  _norm(s) { return Reprocesos._norm(s); },

  _filtrar() {
    const q = this._norm(this._f.q);
    return this._rows.filter(r => {
      if ((this._f.ver === 'terminados') !== (r.estado === 'terminado')) return false;
      if (this._f.tipo && !this._norm(r.tipo).includes(this._f.tipo)) return false;
      if (!q) return true;
      return this._norm([r.cliente, r.tipo, r.referencia, r.acabado, r.formato, r.comentarios, r.solicitante].join(' ')).includes(q);
    });
  },

  _tipoCls(t) {
    const k = this._norm(t);
    return k.startsWith('laca') ? 'dis' : k.startsWith('chapi') ? 'fab' : 'otr';
  },

  _card(r) {
    const term = r.estado === 'terminado';
    const imgs = (r.imagen_url || '').split(/[,\s]+/).filter(u => /^https?:\/\//.test(u));
    const detalle = [['Acabado', r.acabado], ['Formato', r.formato]]
      .filter(x => x[1]).map(x => `<span>${x[0]}: <b>${esc(x[1])}</b></span>`).join('');
    return `
      <div class="rp-card ${term ? 'rp-done' : ''}">
        <div class="rp-top">
          <span class="rp-badge rp-${this._tipoCls(r.tipo)}">${esc(r.tipo || 'Sin tipo')}</span>
          <span class="rp-op">Ref. <b>${esc(r.referencia || '—')}</b></span>
          <span class="rp-fecha">${esc(Reprocesos._fmt(r.fecha))}${term ? '' : ` · <i>${esc(Reprocesos._hace(r.fecha))}</i>`}</span>
        </div>
        ${r.cliente ? `<div class="mu-cli">Cliente: <b>${esc(r.cliente)}</b></div>` : ''}
        ${detalle ? `<div class="mu-det">${detalle}</div>` : ''}
        ${r.comentarios ? `<div class="rp-motivo">${esc(r.comentarios)}</div>` : ''}
        ${r.solicitante ? `<div class="rp-meta"><span>Solicitó: ${esc(r.solicitante)}</span></div>` : ''}
        ${imgs.length ? `<div class="rp-fotos">${imgs.map((u, i) => Reprocesos._foto(u, i, imgs.length)).join('')}</div>` : ''}
        <div class="rp-acts">
          ${term
            ? `<span class="rp-dim">Terminada ${r.terminado_en ? esc(Reprocesos._fmt(r.terminado_en)) : ''}</span>
               <button class="btn-secondary btn-sm" data-mu="reabrir" data-id="${esc(r.id)}">↩ Reabrir</button>
               <button class="btn-secondary btn-sm" data-mu="borrar" data-id="${esc(r.id)}" title="Borrar definitivamente">🗑</button>`
            : `<button class="btn-primary btn-sm" data-mu="terminar" data-id="${esc(r.id)}">✔ Terminada</button>`}
        </div>
      </div>`;
  },

  _draw() {
    const root = this._root;
    if (!root) return;
    this._ensureCss();
    const f = this._filtrar();
    const abiertas = this.openCount();
    const terminadas = this._rows.length - abiertas;

    // Agrupa por cliente: primero el que tiene la muestra más reciente.
    const grupos = new Map();
    f.forEach(r => { const k = (r.cliente || 'Sin cliente').trim().toUpperCase(); if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(r); });
    const orden = [...grupos.entries()].sort((a, b) => String(b[1][0].fecha || '').localeCompare(String(a[1][0].fecha || '')));

    const aviso = this._ok === false
      ? `<div class="rp-warn">⚠ No se pudo cargar la tabla de muestras (${esc(this._err || '')}). Si es la primera vez, falta crear la tabla <b>muestras</b> en Supabase.</div>`
      : '';

    root.innerHTML = `
      <div class="rp-wrap">
        <div class="rp-bar">
          <input type="search" class="asign-search-input rp-q" placeholder="Buscar cliente, referencia, acabado..." value="${esc(this._f.q)}">
          <select data-mu="f-tipo">
            <option value="">Laca y chapilla</option>
            <option value="laca" ${this._f.tipo === 'laca' ? 'selected' : ''}>Laca</option>
            <option value="chapilla" ${this._f.tipo === 'chapilla' ? 'selected' : ''}>Chapilla</option>
          </select>
        </div>
        <div class="rp-tabs">
          <button class="rp-tab ${this._f.ver === 'abiertos' ? 'on' : ''}" data-mu="ver" data-v="abiertos">Abiertas (${abiertas})</button>
          <button class="rp-tab ${this._f.ver === 'terminados' ? 'on' : ''}" data-mu="ver" data-v="terminados">Ver terminadas (${terminadas})</button>
          ${this._f.ver === 'terminados' && f.length ? `<button class="btn-secondary btn-sm" data-mu="borrar-todas" style="margin-left:auto;color:#b91c1c">🗑 ${f.length < terminadas ? `Eliminar las ${f.length} mostradas` : `Eliminar todas (${f.length})`}</button>` : ''}
        </div>
        ${aviso}
        ${this._ok === null ? '<div class="cron-empty">Cargando muestras…</div>'
          : !orden.length ? `<div class="cron-empty">${this._f.ver === 'terminados' ? 'No hay muestras terminadas.' : 'No hay muestras abiertas.'}</div>`
          : orden.map(([cli, items]) => `
            <div class="cron-block">
              <div class="cron-block-hdr"><span class="cron-hdr-name">${esc(cli)}</span><span class="cron-hdr-meta"><span class="cron-hdr-count">${items.length} muestra${items.length !== 1 ? 's' : ''}</span></span></div>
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
    root.onchange = e => { if (e.target.dataset?.mu === 'f-tipo') { this._f.tipo = e.target.value; this._draw(); } };
    root.onclick  = e => this._onClick(e);
  },

  _onClick(e) {
    const b = e.target.closest('button[data-mu]');
    if (!b) return;
    const a = b.dataset.mu, id = b.dataset.id;
    if (a === 'ver') { this._f.ver = b.dataset.v; this._draw(); }
    else if (a === 'terminar') this._update(id, { estado: 'terminado', terminado_en: new Date().toISOString() });
    else if (a === 'reabrir') this._update(id, { estado: 'abierto', terminado_en: null });
    else if (a === 'borrar') this._borrar(id);
    else if (a === 'borrar-todas') this._borrarTerminadas(b);
  },

  async _borrarTerminadas(boton) {
    const ids = this._filtrar().filter(r => r.estado === 'terminado').map(r => r.id);
    if (!ids.length) return;
    const total = this._rows.filter(r => r.estado === 'terminado').length;
    const que = ids.length < total ? `las ${ids.length} muestras terminadas que se están mostrando` : `TODAS las muestras terminadas (${ids.length})`;
    if (!confirm(`¿Eliminar definitivamente ${que}?\n\nNo se puede deshacer.`)) return;
    boton.disabled = true; boton.textContent = 'Eliminando…';
    try { await Reprocesos._borrarVarios('muestras', ids); }
    catch (e) { alert('No se pudieron eliminar todas: ' + (e.message || e)); }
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
      const { error } = await DB._sb.from('muestras').update(campos).eq('id', id);
      if (error) throw error;
    } catch (e) {
      Object.assign(r, antes);
      this._updateLabels();
      this._draw();
      alert('No se pudo guardar el cambio: ' + (e.message || e));
    }
  },

  async _borrar(id) {
    if (!confirm('¿Borrar esta muestra definitivamente? No se puede deshacer.')) return;
    try {
      const { error } = await DB._sb.from('muestras').delete().eq('id', id);
      if (error) throw error;
      this._rows = this._rows.filter(x => x.id !== id);
      this._updateLabels();
      this._draw();
    } catch (e) { alert('No se pudo borrar: ' + (e.message || e)); }
  },

  _ensureCss() {
    if (document.getElementById('mu-css')) return;
    const st = document.createElement('style');
    st.id = 'mu-css';
    st.textContent = '.mu-cli{font-size:14px;margin-top:6px;color:#6b645c}.mu-cli b{color:#1a1714;font-weight:600}.mu-det{display:flex;gap:16px;flex-wrap:wrap;font-size:13px;margin-top:6px;color:#6b645c}.mu-det b{color:#1a1714;font-weight:600}';
    document.head.appendChild(st);
  },
};
