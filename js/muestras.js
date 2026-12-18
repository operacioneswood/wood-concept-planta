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
  // Enlace de la "aplicación web" del script de Google que manda el correo (Muestras_Solicitud.gs).
  // Mientras esté vacío, el botón "Nueva solicitud" no aparece y se sigue usando el formulario de Google.
  CORREO_URL: 'https://script.google.com/macros/s/AKfycbxG_BCd_gXLA3uv_Aw4NMQyWdyGdi94-LAdd-rUpZOZmVrcjR-G1EByU3vfawDJWFs/exec',

  // ── Datos ────────────────────────────────────────────────────
  // Las terminadas quedan 20 días en la papelera y luego se borran solas (lo hace la base cada noche)
  _diasPapelera(r) {
    const t = new Date(r.terminado_en || r.created_at || Date.now()).getTime();
    return Math.max(0, 20 - Math.floor((Date.now() - t) / 86400000));
  },

  // Dos clientes son el mismo si solo cambian las mayúsculas, las tildes o los espacios de sobra
  _claveCli(c) {
    return String(c || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
  },

  // Clientes que ya tienen muestras: se sugieren al escribir para no repetirlos con otra ortografía
  _listaClientes() {
    const vistos = new Map();
    (this._rows || []).forEach(r => { const k = this._claveCli(r.cliente); if (k && !vistos.has(k)) vistos.set(k, String(r.cliente).trim().replace(/\s+/g, ' ')); });
    return '<datalist id="mu-clientes">' + [...vistos.values()].sort((a, b) => a.localeCompare(b, 'es')).map(c => '<option value="' + esc(c) + '"></option>').join('') + '</datalist>';
  },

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
        ${(r.solicitud_id && r.correo_enviado === false && !term && this.CORREO_URL) ? `<div class="mu-sinc">✉ El correo de esta solicitud no ha salido <button class="btn-secondary btn-sm" data-mu="reenviar" data-sol="${esc(r.solicitud_id)}">Reenviar</button></div>` : ''}
        ${imgs.length ? `<div class="rp-fotos">${imgs.map((u, i) => Reprocesos._foto(u, i, imgs.length)).join('')}</div>` : ''}
        <div class="rp-acts">
          ${term
            ? `<span class="rp-dim">Terminada ${r.terminado_en ? esc(Reprocesos._fmt(r.terminado_en)) : ''} · se borra en ${this._diasPapelera(r)} día${this._diasPapelera(r) === 1 ? '' : 's'}</span>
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
    f.forEach(r => { const k = this._claveCli(r.cliente || 'Sin cliente'); if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(r); });
    const orden = [...grupos.entries()].map(([, it]) => [String(it[0].cliente || 'Sin cliente').trim().replace(/\s+/g, ' ').toUpperCase(), it]).sort((a, b) => String(b[1][0].fecha || '').localeCompare(String(a[1][0].fecha || '')));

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
          ${this.CORREO_URL ? '<button class="btn-primary btn-sm" data-mu="nueva" style="margin-left:auto">+ Nueva solicitud</button>' : ''}
        </div>
        <div class="rp-tabs">
          <button class="rp-tab ${this._f.ver === 'abiertos' ? 'on' : ''}" data-mu="ver" data-v="abiertos">Abiertas (${abiertas})</button>
          <button class="rp-tab ${this._f.ver === 'terminados' ? 'on' : ''}" data-mu="ver" data-v="terminados" title="Las terminadas se borran solas a los 20 días">🗑 Papelera (${terminadas})</button>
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
    else if (a === 'nueva') this._abrirForm();
    else if (a === 'reenviar') this._reenviar(b);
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

  // ── Nueva solicitud: varias muestras de un mismo cliente, un solo correo ──────────
  // Nombre de quien entró a la bitácora (el de su usuario del portal)
  async _nombreActual() {
    try {
      const V = typeof VistaProyectos !== 'undefined' ? VistaProyectos : null;
      if (!V) return '';
      if (V.yo && V.yo.nombre) return V.yo.nombre;
      if (V.sb) {
        const { data } = await V.sb.auth.getSession();
        const uid = data && data.session && data.session.user && data.session.user.id;
        if (uid) {
          const r = await V.sb.from('usuarios').select('nombre').eq('auth_id', uid).maybeSingle();
          if (r.data && r.data.nombre) return r.data.nombre;
        }
      }
    } catch (e) { /* se queda para escribir a mano */ }
    return '';
  },

  _fechaLarga(iso) {
    const p = String(iso).split('-').map(Number);
    const dias = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
    const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    return dias[new Date(p[0], p[1] - 1, p[2]).getDay()] + ' ' + p[2] + ' de ' + meses[p[1] - 1];
  },

  _filaFormHTML(tipo) {
    return `<div class="mu-fila">
      <div class="mu-fila-top"><b class="mu-num">Muestra</b><button type="button" class="mu-x" data-f="quitar" title="Quitar esta muestra">✕ Quitar</button></div>
      <div class="mu-grid">
        <label>Laca o chapilla<select data-k="tipo"><option value="Laca" ${tipo === 'Laca' ? 'selected' : ''}>Laca</option><option value="Chapilla" ${tipo === 'Chapilla' ? 'selected' : ''}>Chapilla</option></select></label>
        <label>Referencia<input data-k="referencia" type="text" autocomplete="off"></label>
        <label>Acabado<input data-k="acabado" type="text" autocomplete="off"></label>
        <label>Formato<select data-k="formato_op"><option value="">— sin formato —</option><option value="20cm x 14cm">20cm x 14cm</option><option value="30cm x 40cm">30cm x 40cm</option><option value="__otro">Otro…</option></select></label>
        <label class="mu-otro" style="display:none">¿Cuál formato?<input data-k="formato_otro" type="text" placeholder="Ej. 50cm x 50cm" autocomplete="off"></label>
      </div>
      <label>Comentarios (opcional)<input data-k="comentarios" type="text" autocomplete="off"></label>
      <label>Foto o archivo (opcional)<input data-k="archivos" type="file" multiple accept="image/*,.pdf"></label>
    </div>`;
  },

  _numerar(ov) {
    const filas = ov.querySelectorAll('.mu-fila');
    filas.forEach((f, i) => { f.querySelector('.mu-num').textContent = 'Muestra ' + (i + 1); f.querySelector('.mu-x').style.visibility = filas.length > 1 ? 'visible' : 'hidden'; });
  },

  _abrirForm() {
    if (document.getElementById('mu-modal')) return;
    this._ensureCss();
    const ov = document.createElement('div');
    ov.id = 'mu-modal'; ov.className = 'mu-ov';
    ov.innerHTML = `<div class="mu-box" role="dialog" aria-label="Nueva solicitud de muestras">
      <h3>Nueva solicitud de muestras</h3>
      <div class="mu-grid">
        <label>Tu nombre<input id="mu-nombre" type="text" placeholder="Cargando tu nombre…" autocomplete="off" disabled></label>
        <label>Cliente / proyecto<input id="mu-cliente" type="text" autocomplete="off" list="mu-clientes"></label>${this._listaClientes()}
        <label>Se necesita para (opcional)<input id="mu-para" type="date"></label>
      </div>
      <label>Nota general (opcional)<input id="mu-nota" type="text" autocomplete="off"></label>
      <div id="mu-filas">${this._filaFormHTML('Laca')}</div>
      <button type="button" class="btn-secondary btn-sm" data-f="agregar">+ Agregar otra muestra</button>
      <div id="mu-msg" class="mu-msg"></div>
      <div class="mu-acts"><button type="button" class="btn-secondary" data-f="cancelar">Cancelar</button><button type="button" class="btn-primary" data-f="enviar">Enviar solicitud</button></div>
    </div>`;
    document.body.appendChild(ov);
    this._numerar(ov);
    // El nombre sale solo de la cuenta con la que se entró; si no se puede saber, se escribe a mano
    this._nombreActual().then(n => {
      const i = ov.querySelector('#mu-nombre'); if (!i) return;
      i.disabled = false;
      if (n) { i.value = n; i.readOnly = true; i.style.background = '#f3efe9'; i.title = 'Es el nombre de tu cuenta'; }
      else i.placeholder = 'Escribe tu nombre';
    });
    ov.addEventListener('click', e => {
      const b = e.target.closest('button[data-f]');
      if (!b) return;
      const a = b.dataset.f;
      if (a === 'agregar') {
        const ult = ov.querySelectorAll('.mu-fila'); const tipo = ult[ult.length - 1].querySelector('[data-k="tipo"]').value;
        ov.querySelector('#mu-filas').insertAdjacentHTML('beforeend', this._filaFormHTML(tipo));
        this._numerar(ov);
        const fs = ov.querySelectorAll('.mu-fila'); const nueva = fs[fs.length - 1]; nueva.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        nueva.querySelector('[data-k="referencia"]').focus();
      } else if (a === 'quitar') {
        const fila = b.closest('.mu-fila');
        if (ov.querySelectorAll('.mu-fila').length > 1) { fila.remove(); this._numerar(ov); }
      } else if (a === 'cancelar') {
        if (ov._solId || !ov.querySelector('#mu-cliente').value.trim() || confirm('¿Cerrar sin enviar? Se pierde lo que escribiste.')) ov.remove();
      } else if (a === 'enviar') this._enviar(ov);
    });
    ov.addEventListener('change', e => {
      const s = e.target.closest('select[data-k="formato_op"]');
      if (!s) return;
      const otro = s.closest('.mu-fila').querySelector('.mu-otro');
      otro.style.display = s.value === '__otro' ? '' : 'none';
      if (s.value === '__otro') otro.querySelector('input').focus();
    });
  },

  async _enviar(ov) {
    const q = s => ov.querySelector(s);
    const msg = q('#mu-msg'), btn = q('[data-f="enviar"]');
    const aviso = (t, mal) => { msg.className = 'mu-msg' + (mal ? ' mu-err' : ''); msg.textContent = t; };

    // Si las muestras ya se guardaron y solo faltó el correo, se reintenta solo el correo
    if (ov._solId) {
      btn.disabled = true; aviso('Enviando el correo a fábrica…');
      const ok = await this._correo(ov._solId);
      btn.disabled = false;
      if (ok) { ov.remove(); this.refresh(true); this._toast('Correo enviado a fábrica ✔'); }
      else aviso('El correo todavía no sale. Las muestras ya están guardadas en la bitácora. Intenta de nuevo en un momento.', true);
      return;
    }

    const nombre = q('#mu-nombre').value.trim(), cliente = q('#mu-cliente').value.trim();
    if (!nombre) return aviso('Escribe tu nombre.', true);
    if (!cliente) return aviso('Escribe el cliente o proyecto.', true);
    const filas = [...ov.querySelectorAll('.mu-fila')].map(f => {
      const g = k => { const el = f.querySelector('[data-k="' + k + '"]'); return el ? el.value.trim() : ''; };
      const op = g('formato_op');
      return { tipo: g('tipo'), referencia: g('referencia'), acabado: g('acabado'), formato: op === '__otro' ? g('formato_otro') : op, comentarios: g('comentarios'), archivos: [...(f.querySelector('[data-k="archivos"]').files || [])] };
    });
    for (let i = 0; i < filas.length; i++) {
      const f = filas[i];
      if (!f.referencia || !f.acabado) return aviso('Muestra ' + (i + 1) + ': falta la referencia o el acabado.', true);
    }

    btn.disabled = true;
    const solId = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 's' + Date.now() + Math.random().toString(36).slice(2, 10);
    const para = q('#mu-para').value ? this._fechaLarga(q('#mu-para').value) : '';
    const nota = q('#mu-nota').value.trim();
    const hoy = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    try {
      aviso(filas.some(f => f.archivos.length) ? 'Subiendo archivos…' : 'Guardando…');
      const registros = [];
      for (let i = 0; i < filas.length; i++) {
        const f = filas[i], urls = [];
        for (const a of f.archivos) {
          const limpio = a.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.\-]+/g, '_');
          const ruta = solId + '/' + (i + 1) + '-' + Date.now() + '-' + limpio;
          const { error } = await DB._sb.storage.from('muestras').upload(ruta, a, { contentType: a.type || undefined });
          if (error) throw new Error('No se pudo subir "' + a.name + '": ' + error.message);
          urls.push(DB._sb.storage.from('muestras').getPublicUrl(ruta).data.publicUrl);
        }
        registros.push({
          form_id: 'portal|' + solId + '|' + String(i + 1).padStart(2, '0'),
          solicitud_id: solId, fecha: hoy, solicitante: nombre, cliente, tipo: f.tipo,
          referencia: f.referencia, acabado: f.acabado, formato: f.formato || null,
          comentarios: [para && 'Se requiere para: ' + para, nota && 'Nota general: ' + nota, f.comentarios].filter(Boolean).join('\n') || null,
          imagen_url: urls.length ? urls.join(', ') : null, estado: 'abierto', correo_enviado: false,
        });
      }
      aviso('Guardando las muestras…');
      const { error } = await DB._sb.from('muestras').insert(registros);
      if (error) throw new Error(error.message);
    } catch (e) {
      btn.disabled = false;
      return aviso('No se pudo guardar: ' + (e.message || e) + '. No se envió nada; puedes intentar de nuevo.', true);
    }

    ov._solId = solId;
    aviso('Muestras guardadas. Enviando el correo a fábrica…');
    const ok = await this._correo(solId);
    btn.disabled = false;
    this.refresh(true);
    if (ok) { ov.remove(); this._toast('Solicitud enviada ✔ (' + filas.length + ' muestra' + (filas.length !== 1 ? 's' : '') + ') y correo enviado a fábrica'); }
    else {
      btn.textContent = 'Reintentar correo';
      aviso('Las muestras quedaron guardadas en la bitácora, pero el correo todavía no salió. Toca "Reintentar correo".', true);
      const c = q('[data-f="cancelar"]'); if (c) c.textContent = 'Cerrar';
    }
  },

  // Le avisa al script de Google; el script marca correo_enviado en la base cuando manda el correo
  async _correo(solId) {
    if (!this.CORREO_URL) return false;
    try { await fetch(this.CORREO_URL, { method: 'POST', mode: 'no-cors', body: JSON.stringify({ solicitud_id: solId }) }); }
    catch (e) { return false; }
    for (let i = 0; i < 10; i++) {
      try {
        const { data } = await DB._sb.from('muestras').select('correo_enviado').eq('solicitud_id', solId).limit(1);
        if (data && data[0] && data[0].correo_enviado) return true;
      } catch (e) { /* se vuelve a mirar */ }
      await new Promise(r => setTimeout(r, 1500));
    }
    return false;
  },

  async _reenviar(b) {
    b.disabled = true; b.textContent = 'Enviando…';
    const ok = await this._correo(b.dataset.sol);
    await this.refresh(true);
    this._toast(ok ? 'Correo enviado a fábrica ✔' : 'El correo todavía no sale. Intenta de nuevo en un momento.');
  },

  _toast(t) {
    const d = document.createElement('div');
    d.className = 'mu-toast'; d.textContent = t;
    document.body.appendChild(d);
    setTimeout(() => d.remove(), 5000);
  },

  _ensureCss() {
    if (document.getElementById('mu-css')) return;
    const st = document.createElement('style');
    st.id = 'mu-css';
    st.textContent = '.mu-cli{font-size:14px;margin-top:6px;color:#6b645c}.mu-cli b{color:#1a1714;font-weight:600}.mu-det{display:flex;gap:16px;flex-wrap:wrap;font-size:13px;margin-top:6px;color:#6b645c}.mu-det b{color:#1a1714;font-weight:600}'
      + '.mu-sinc{margin-top:8px;font-size:13px;color:#b45309;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:6px 10px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}'
      + '.mu-ov{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:10000;display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:4vh 10px}'
      + '.mu-box{background:#fff;color:#1a1714;border-radius:12px;width:100%;max-width:760px;padding:18px 18px 16px;box-shadow:0 10px 40px rgba(0,0,0,.3)}'
      + '.mu-box h3{margin:0 0 12px;font-size:18px}'
      + '.mu-box label{display:flex;flex-direction:column;gap:4px;font-size:12.5px;color:#6b645c;margin-bottom:10px;font-weight:600}'
      + '.mu-box input,.mu-box select{font:inherit;font-size:16px;color:#1a1714;border:1px solid #d8d2cb;border-radius:8px;padding:8px 10px;background:#fff;width:100%;box-sizing:border-box}'
      + '.mu-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:0 12px}'
      + '.mu-fila{border:1px solid #e5e0d9;background:#faf8f5;border-radius:10px;padding:12px;margin:12px 0}'
      + '.mu-fila-top{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px}'
      + '.mu-x{border:0;background:none;color:#b91c1c;cursor:pointer;font-size:13px;padding:4px 6px}'
      + '.mu-msg{margin:12px 0 0;font-size:13.5px;color:#6b645c;min-height:18px}.mu-err{color:#b91c1c;font-weight:600}'
      + '.mu-acts{display:flex;justify-content:flex-end;gap:10px;margin-top:14px;flex-wrap:wrap}'
      + '.mu-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#1f1a15;color:#fff;padding:10px 18px;border-radius:99px;font-size:14px;z-index:10001;max-width:90vw;text-align:center}';
    document.head.appendChild(st);
  },
};
