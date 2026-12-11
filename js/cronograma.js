// ─────────────────────────────────────────────────────────────
// js/cronograma.js — Cronograma tab: Fábrica + Pintura schedules
// ─────────────────────────────────────────────────────────────

const Cronograma = {
  _ops:      [],
  _dbData:   null,
  _fieldIds: {},
  _sub:      'fabrica',
  _fabView:  'proyecto',   // 'proyecto' | 'urgencia'

  render({ ops, opsEmpaque, fieldIds, dbData }) {
    // Empaque no cuenta como "activo" para Panel/Tablero/Asignación, pero en
    // Cronograma sí queremos verlo (la Pintura sigue filtrando por su propio
    // estado, así que no se cuela ahí).
    this._ops      = [...(ops || []), ...(opsEmpaque || [])];
    this._fieldIds = fieldIds || {};
    this._dbData   = dbData;
    this._loadComments(dbData?.cronComentarios);
    this._autoComentarioEmpaque(opsEmpaque);
    this._autoFechaEmpaque(opsEmpaque);
    Reprocesos.refresh();   // mantiene al día el contador de reprocesos abiertos
    this._draw();
  },

  // The date used for display/sorting/urgency in Fábrica — always ClickUp's
  // real due date. (Priority-driven pushes are applied for real to this
  // field during sync — see App._reconcilePriorityDates — not computed here.)
  _effectiveDate(op) {
    return op.salidaFabrica;
  },

  // ── Comentarios compartidos (Supabase: cron_comentarios) ──────────────
  // Se guardan en la base de datos para que todos los equipos los vean. Si la
  // tabla no responde, se usa localStorage como respaldo (solo en ese equipo).
  _LS:    { fabrica: 'wp_cron_comment_', pintura: 'wp_cron_pintura_comment_', empaque: 'wp_cron_empaque_comment_', javier: 'wp_cron_javier_', instalacion: 'wp_cron_inst_', empaqueauto: 'wp_cron_empaque_auto_' },   // javier = '1' → la OP no sale en la impresión del cronograma de pintura
  _cmt:   {},      // 'tipo|opId' → texto
  _cmtOk: false,   // true cuando la tabla compartida está disponible
  _cmtT:  {},      // temporizadores de guardado pendientes

  _loadComments(rows) {
    this._cmtOk = Array.isArray(rows);
    if (!this._cmtOk) return;
    const next = {};
    for (const r of rows) next[r.tipo + '|' + r.op_id] = r.texto;
    // No pisar lo que se está escribiendo mientras llega una actualización.
    for (const k of Object.keys(this._cmtT)) if (this._cmtT[k] && k in this._cmt) next[k] = this._cmt[k];
    this._cmt = next;
    this._migrateLocalComments();
  },

  // Sube una sola vez los comentarios que estaban guardados solo en este navegador.
  _migrateLocalComments() {
    for (const tipo of Object.keys(this._LS)) {
      const prefix = this._LS[tipo];
      for (const key of Object.keys(localStorage).filter(x => x.startsWith(prefix))) {
        const opId  = key.slice(prefix.length);
        const local = localStorage.getItem(key) || '';
        const k     = tipo + '|' + opId;
        if (!local || this._cmt[k]) { localStorage.removeItem(key); continue; }   // vacío, o ya hay uno compartido
        this._cmt[k] = local;
        DB.setCronComentario(opId, tipo, local)
          .then(() => localStorage.removeItem(key))
          .catch(e => console.warn('[Cronograma] no se pudo subir el comentario:', e.message));
      }
    }
  },

  _cmtGet(tipo, opId) {
    if (this._cmtOk) return this._cmt[tipo + '|' + opId] || '';
    return localStorage.getItem(this._LS[tipo] + opId) || '';
  },

  _cmtSet(tipo, opId, val) {
    const k = tipo + '|' + opId;
    val = (val || '').trim();
    this._cmt[k] = val;
    const local = () => { if (val) localStorage.setItem(this._LS[tipo] + opId, val); else localStorage.removeItem(this._LS[tipo] + opId); };
    if (!this._cmtOk) { local(); return; }
    clearTimeout(this._cmtT[k]);
    this._cmtT[k] = setTimeout(async () => {
      this._cmtT[k] = null;
      try { await DB.setCronComentario(opId, tipo, val); }
      catch (e) { console.warn('[Cronograma] comentario no guardado en la base de datos:', e.message); local(); }
    }, 500);
  },

  // Cuando una OP pasa a Empaque, su comentario del Cronograma de Fábrica queda en "Empaque".
  // Solo si estaba vacío y solo una vez por OP (marca 'empaqueauto'), para no pisar lo que el equipo escriba después.
  _autoComentarioEmpaque(opsEmpaque) {
    try {
      for (const op of (opsEmpaque || [])) {
        if (!op || !op.id) continue;
        if (this._cmtGet('empaqueauto', op.id)) continue;
        this._cmtSet('empaqueauto', op.id, '1');
        if (!this._cmtGet('fabrica', op.id)) this._cmtSet('fabrica', op.id, 'Empaque');
      }
    } catch (e) { console.warn('[Cronograma] comentario automático de Empaque:', e.message); }
  },

  // Una OP en Empaque ya salió de fábrica: se le quita la fecha límite (también en ClickUp / portal).
  // Una sola vez por OP (marca 'empaquefecha'); si falla, no se marca y se reintenta en la próxima carga.
  async _autoFechaEmpaque(opsEmpaque) {
    if (this._fechaEmpBusy) return;
    this._fechaEmpBusy = true;
    let hubo = false;
    try {
      for (const op of (opsEmpaque || [])) {
        if (!op || !op.id || this._cmtGet('empaquefecha', op.id)) continue;
        if (op.salidaFabrica) {
          try { await PlantaAPI.clearDueDate(op.id); op.salidaFabrica = null; hubo = true; }
          catch (e) { console.warn('[Cronograma] no se pudo quitar la fecha límite de', op.noOp || op.id, e.message); continue; }
        }
        this._cmtSet('empaquefecha', op.id, '1');
      }
    } finally { this._fechaEmpBusy = false; }
    if (hubo) this._draw();
  },

  _shiftsBannerHtml() {
    const av = App._colaAviso;
    if (!av || (!av.nuevos.length && !av.corridos.length)) return '';
    const nom = o => esc(o.noOp ? `${o.noOp} · ${o.name}` : o.name);
    const nuevos = av.nuevos.map(s => `
      <li>🆕 ${nom(s.op)} — entra a la cola con ${s.delante} ítem${s.delante !== 1 ? 's' : ''} delante: <strong>${this._fmtShort(s.fecha)}</strong> <span class="cron-faint">(30 + ${s.delante} × ${COLA_DIAS_POR_ITEM} = ${Math.round(s.dias * 100) / 100} días hábiles)</span></li>
    `).join('');
    const corridos = av.corridos.map(s => `
      <li>${nom(s.op)} — ${this._fmtShort(s.oldDate)} → <strong>${this._fmtShort(s.newDate)}</strong></li>
    `).join('');
    return `
      <div class="cron-shift-banner">
        <div class="cron-shift-hdr">
          <span>📌 Fechas de la cola "Enviado a fábrica" actualizadas: ${av.nuevos.length} ingreso${av.nuevos.length !== 1 ? 's' : ''}${av.corridos.length ? `, ${av.corridos.length} fecha${av.corridos.length !== 1 ? 's' : ''} corrida${av.corridos.length !== 1 ? 's' : ''} (${COLA_DIAS_POR_ITEM} día${COLA_DIAS_POR_ITEM !== 1 ? 's' : ''} hábil${COLA_DIAS_POR_ITEM !== 1 ? 'es' : ''} por ingreso)` : ''}</span>
          <button class="cron-shift-dismiss" id="btn-dismiss-shifts">✕</button>
        </div>
        <ul class="cron-shift-list">${nuevos}${corridos}</ul>
      </div>
    `;
  },

  _draw() {
    const wrap = el('cronograma-container');
    if (!wrap) return;
    wrap.innerHTML = `
      ${this._shiftsBannerHtml()}
      <div class="cron-subtabs">
        <button class="cron-subtab ${this._sub === 'fabrica' ? 'active' : ''}" data-sub="fabrica">🏭 Fábrica</button>
        <button class="cron-subtab ${this._sub === 'pintura' ? 'active' : ''}" data-sub="pintura">🎨 Pintura</button>
<button class="cron-subtab ${this._sub === 'empaque' ? 'active' : ''}" data-sub="empaque">📦 Empaque (${this._empaqueOps().length})</button>
      </div>
      <div class="cron-body">
        <div class="asign-search-wrap" style="padding-top:12px"><input type="search" id="cron-search" class="asign-search-input" placeholder="Buscar proyecto, número OP o nombre..." value="${esc(this._search || '')}"></div>
${this._sub === 'fabrica' ? this._renderFabrica() : this._renderPintura()}
      </div>
    `;
    wrap.querySelector('#btn-dismiss-shifts')?.addEventListener('click', () => {
      App._colaAviso = null;
      this._draw();
    });
    wrap.querySelectorAll('.cron-subtab').forEach(btn => {
      btn.addEventListener('click', () => {
        this._sub = btn.dataset.sub;
        this._draw();
      });
    });
    wrap.querySelectorAll('.cron-view-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this._fabView = btn.dataset.view;
        this._draw();
      });
    });
    const printBtn = wrap.querySelector('#btn-print-pintura');
    if (printBtn) printBtn.addEventListener('click', () => this._printPintura());
    this._bindEdits(wrap);
    if (this._sub === 'fabrica' && this._fabView === 'calendario') this._mountCalendario(wrap);
    if (this._sub === 'fabrica' && this._fabView === 'orden' && typeof RevisionOrden !== 'undefined') RevisionOrden.render(wrap.querySelector('#cron-orden'), {
      ops: this._ops, priority: App.buildPriorities(this._dbData), onChange: () => this._draw(),
      // Marca "🏗 En instalación" por proyecto (op_id = 'proj:' + nombre del proyecto).
      esUrgente:  p => !!(this._cmtGet('instalacion', 'proj:' + p) || localStorage.getItem(this._LS.instalacion + 'proj:' + p)),
      setUrgente: (p, on) => { this._cmtSet('instalacion', 'proj:' + p, on ? '1' : ''); if (!on) localStorage.removeItem(this._LS.instalacion + 'proj:' + p); },
    });
const prtEmp = wrap.querySelector('#btn-print-empaque');
if (prtEmp) prtEmp.addEventListener('click', () => this._printEmpaque());
wrap.querySelectorAll('.cron-empaque-comment-inp').forEach(inp => inp.addEventListener('input', () => this._cmtSet('empaque', inp.dataset.opid, inp.value)));
const searchInp = wrap.querySelector('#cron-search');
if (searchInp) {
const applySearch = () => { this._search = searchInp.value; const q = normStr(searchInp.value); wrap.querySelectorAll('.cron-block').forEach(block => { const hdrHit = !q || normStr(block.querySelector('.cron-hdr-name')?.textContent || '').includes(q); let any = false; block.querySelectorAll('tbody tr').forEach(tr => { const txt = normStr(tr.textContent + ' ' + [...tr.querySelectorAll('input[type=text]')].map(i => i.value).join(' ')); const show = hdrHit || txt.includes(q); tr.style.display = show ? '' : 'none'; if (show) any = true; }); block.style.display = any ? '' : 'none'; }); };
searchInp.addEventListener('input', applySearch);
applySearch();
          }
    wrap.querySelectorAll('.btn-print-proj').forEach(btn => {
      btn.addEventListener('click', () => {
        const projName = btn.dataset.proj;
        const projOps  = this._ops.filter(op => (op.project || 'Sin proyecto') === projName);
        this._printProyecto(projName, projOps);
      });
    });
  },

  // ── Fábrica ───────────────────────────────────────────────

  _fabViewToggle() {
    return `
      <div class="cron-view-toggle">
        <button class="cron-view-btn ${this._fabView === 'proyecto' ? 'active' : ''}" data-view="proyecto">Por proyecto</button>
        <button class="cron-view-btn ${this._fabView === 'urgencia' ? 'active' : ''}" data-view="urgencia">Por urgencia</button>
        <button class="cron-view-btn ${this._fabView === 'calendario' ? 'active' : ''}" data-view="calendario">📅 Calendario</button>
        <button class="cron-view-btn ${this._fabView === 'orden' ? 'active' : ''}" data-view="orden">🔍 Revisar orden</button>
      </div>
    `;
  },

  _renderFabrica() {
    if (this._fabView === 'calendario') return this._fabViewToggle() + '<div id="cron-cal"></div>';
    if (this._fabView === 'orden') return this._fabViewToggle() + '<div id="cron-orden"></div>';
    return this._fabView === 'urgencia'
      ? this._fabViewToggle() + this._renderFabricaUrgencia()
      : this._fabViewToggle() + this._renderFabricaProyecto();
  },

  _renderFabricaProyecto() {
    const byProject = {};
    for (const op of this._ops) {
      const proj = op.project || 'Sin proyecto';
      if (!byProject[proj]) byProject[proj] = [];
      byProject[proj].push(op);
    }

    const sorted = Object.entries(byProject).sort(([, a], [, b]) => {
      const earliest = arr => arr.reduce((min, op) => {
        const d = this._effectiveDate(op);
        return d && (!min || d < min) ? d : min;
      }, null);
      const da = earliest(a), db = earliest(b);
      if (!da && !db) return 0;
      if (!da) return 1;
      if (!db) return -1;
      return da - db;
    });

    if (!sorted.length) return '<div class="cron-empty">Sin OPs activos.</div>';

    return sorted.map(([project, ops]) => {
      const { overdue, urgent } = this._urgencyCounts(ops);
      const urgHtml = this._urgBadgesHtml(overdue, urgent);

      const opsorted = [...ops].sort((a, b) => {
        const da = this._effectiveDate(a), db = this._effectiveDate(b);
        if (!da && !db) return 0;
        if (!da) return 1;
        if (!db) return -1;
        return da - db;
      });

      const rowGroups = App.groupLinkedOps(opsorted, this._dbData);

      const rows = rowGroups.map(({ ops: groupOps }) => {
        const op = groupOps[0];
        const linkedOp = groupOps[1] || null;
        const opid2Attr = linkedOp ? ` data-opid2="${esc(linkedOp.id)}"` : '';
        const effDate   = this._effectiveDate(op);
        const st = this._statusInfo(effDate);
        const savedComment = this._cmtGet('fabrica', op.id);
        return `
          <tr>
            <td>
              ${op.noOp ? `<span class="cron-op-num">${esc(op.noOp)}</span>` : '<span class="cron-faint">—</span>'}
              ${linkedOp ? `<br><span class="cron-op-num">${esc(linkedOp.noOp || '')}</span>` : ''}
            </td>
            <td class="cron-name">${esc(op.name)}${linkedOp ? `<br>${esc(linkedOp.name)}` : ''}${this._contratistaTag(op)}</td>
            <td class="cron-etapa-cell">${this._opStatusBadge(op)}</td>
            <td class="cron-fecha-lbl cron-envio-lbl">${op.envioFabrica ? this._fmtShort(op.envioFabrica) : '<span class="cron-faint">—</span>'}</td>
            <td>
              <input type="date" class="cron-date-inp"
                data-opid="${esc(op.id)}"${opid2Attr}
                data-fieldkey="salidaFabrica"
                value="${this._toInputVal(op.salidaFabrica)}">
            </td>
            <td class="cron-fecha-lbl">${effDate ? this._fmtShort(effDate) : '<span class="cron-faint">—</span>'}</td>
            <td><span class="cron-badge ${st.cls}">${st.label}</span></td>
            <td><input type="text" class="cron-comment-inp" data-opid="${esc(op.id)}" placeholder="Notas…" value="${esc(savedComment)}"></td>
          </tr>
        `;
      }).join('');

      return `
        <div class="cron-block">
          <div class="cron-block-hdr">
            <span class="cron-hdr-name">${esc(project)}</span>
            <span class="cron-hdr-meta">
              <span class="cron-hdr-count">${ops.length} OP${ops.length !== 1 ? 's' : ''}</span>
              ${urgHtml}
              <button class="btn-print-proj cron-print-btn" data-proj="${esc(project)}" title="Imprimir cronograma de ${esc(project)}">🖨</button>
            </span>
          </div>
          <table class="cron-tbl">
            <thead><tr>
              <th>No. OP</th>
              <th>Descripción</th>
              <th>Etapa</th>
              <th>Envío Fáb.</th>
              <th>Fecha límite</th>
              <th>Fecha</th>
              <th>Estado</th>
              <th>Comentarios</th>
            </tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `;
    }).join('');
  },

  // ── 📅 Calendario: las OPs de fábrica en un mes, según su fecha límite ──
  _mountCalendario(wrap) {
    const root = wrap.querySelector('#cron-cal');
    if (!root || typeof Calendario === 'undefined') return;
    const COLORS = { 'cron-red': '#c0392b', 'cron-amber': '#d68910', 'cron-green': '#2e8b57' };
    // Lo pendiente por obra no sale en el calendario (todavía no está en fábrica).
    const visibles = this._ops.filter(op => normStr(op.status || '') !== 'pendiente por obra');
    const conFecha = visibles.filter(op => this._effectiveDate(op));
    const sinFecha = visibles.length - conFecha.length;
    const events = conFecha.map(op => {
      const d  = this._effectiveDate(op);
      const st = this._statusInfo(d);
      const k  = normStr(op.status || '');
      const etapa = (STATUS_DISPLAY[k] || {}).label || (typeof STAGE_LABELS !== 'undefined' && STAGE_LABELS[k]) || op.statusRaw || op.status || '';
      return {
        start:  d,
        tag:    (op.project || '').split('/')[0].trim(),   // solo el nombre del proyecto (lo que va antes del primer "/")
        title:  op.noOp || op.name,
        sub:    op.noOp ? op.name : '',
        search: `${op.project || ''} ${etapa}`,
        color:  COLORS[st.cls] || '#888',
        tip:    `${op.project || 'Sin proyecto'}\n${op.noOp ? op.noOp + ' · ' : ''}${op.name}\nEtapa: ${etapa || '—'}\nFecha límite: ${this._fmtLong(d)} (${st.label})`,
      };
    });
    Calendario.render(root, {
      key:    'planta-fabrica',
      printTitle: 'Fábrica · Fecha límite',
      events,
      query:  this._search || '',
      legend: [
        { color: COLORS['cron-red'],   label: 'Vencido / ≤ 3 días' },
        { color: COLORS['cron-amber'], label: '4–7 días' },
        { color: COLORS['cron-green'], label: 'Más de 7 días' },
      ],
      note: sinFecha ? `${sinFecha} OP${sinFecha !== 1 ? 's' : ''} sin fecha límite no aparece${sinFecha !== 1 ? 'n' : ''} en el calendario.` : '',
    });
    wrap.querySelector('#cron-search')?.addEventListener('input', e => Calendario.filter(root, e.target.value));
  },

  _renderFabricaUrgencia() {
    // All OPs except those in pintura, sorted most urgent first
    const fabOps = this._ops
      .filter(op => op.status !== 'en pintura' && op.status !== 'pendiente por obra')
      .sort((a, b) => {
        const da = this._effectiveDate(a), db = this._effectiveDate(b);
        if (!da && !db) return 0;
        if (!da) return 1;
        if (!db) return -1;
        return da - db;
      });

    if (!fabOps.length) return '<div class="cron-empty">Sin OPs en fábrica.</div>';

    const { overdue, urgent } = this._urgencyCounts(fabOps);

    const rowGroups = App.groupLinkedOps(fabOps, this._dbData);

    const rows = rowGroups.map(({ ops: groupOps }) => {
      const op = groupOps[0];
      const linkedOp = groupOps[1] || null;
      const opid2Attr = linkedOp ? ` data-opid2="${esc(linkedOp.id)}"` : '';
      const effDate  = this._effectiveDate(op);
      const st = this._statusInfo(effDate);
      return `
        <tr>
          <td><span class="cron-badge ${st.cls}">${st.label}</span></td>
          <td>
            ${op.noOp ? `<span class="cron-op-num">${esc(op.noOp)}</span>` : '<span class="cron-faint">—</span>'}
            ${linkedOp ? `<br><span class="cron-op-num">${esc(linkedOp.noOp || '')}</span>` : ''}
          </td>
          <td class="cron-proyecto">${esc(op.project || '—')}</td>
          <td class="cron-name">${esc(op.name)}${linkedOp ? `<br>${esc(linkedOp.name)}` : ''}${this._contratistaTag(op)}</td>
          <td class="cron-etapa-cell">${this._opStatusBadge(op)}</td>
          <td class="cron-fecha-lbl cron-envio-lbl">${op.envioFabrica ? this._fmtShort(op.envioFabrica) : '<span class="cron-faint">—</span>'}</td>
          <td>
            <input type="date" class="cron-date-inp"
              data-opid="${esc(op.id)}"${opid2Attr}
              data-fieldkey="salidaFabrica"
              value="${this._toInputVal(op.salidaFabrica)}">
          </td>
          <td class="cron-fecha-lbl">${effDate ? this._fmtShort(effDate) : '<span class="cron-faint">—</span>'}</td>
        </tr>
      `;
    }).join('');

    return `
      <div class="cron-block">
        <div class="cron-block-hdr">
          <span class="cron-hdr-name">Todos los OPs en fábrica</span>
          <span class="cron-hdr-meta">
            <span class="cron-hdr-count">${fabOps.length} OPs</span>
            ${this._urgBadgesHtml(overdue, urgent)}
          </span>
        </div>
        <table class="cron-tbl cron-tbl-wide">
          <thead><tr>
            <th>Estado</th>
            <th>No. OP</th>
            <th>Proyecto</th>
            <th>Descripción</th>
            <th>Etapa</th>
            <th>Envío Fáb.</th>
            <th>Fecha límite</th>
            <th>Fecha</th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  },

  // ── Pintura ───────────────────────────────────────────────

  _acabadoCategory(acabado) {
    const a = normStr(acabado || '');
    if (a.includes('alpi') || a.includes('chapilla')) return 'alpi';
    return 'laca';
  },

  // Botón "Javier" (solo en la tabla de Javier): activo = la OP no sale en la impresión.
  _javierBtnStyle(on) {
    return on
      ? 'background:#b45309;color:#fff;border:1px solid #b45309;border-radius:6px;padding:3px 10px;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap'
      : 'background:#fff;color:#b45309;border:1px solid #d6a46a;border-radius:6px;padding:3px 10px;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap';
  },

  _pinturaRowHtml(op, showJavier = false) {
    const st = this._statusInfo(op.salidaFabrica);
    const jOn = showJavier && !!this._cmtGet('javier', op.id);
    return `
      <tr${jOn ? ' style="opacity:.55"' : ''}>
        <td class="cron-proyecto">${esc(op.project || '—')}</td>
        <td>${op.noOp ? `<span class="cron-op-num">${esc(op.noOp)}</span>` : '<span class="cron-faint">—</span>'}</td>
        <td class="cron-name">${esc(op.name)}</td>
        <td>
          <input type="date" class="cron-date-inp"
            data-opid="${esc(op.id)}"
            data-fieldkey="inicioPintura"
            value="${this._toInputVal(op.inicioPintura)}"
            title="Inicio Pintura">
        </td>
        <td>
          <input type="date" class="cron-date-inp"
            data-opid="${esc(op.id)}"
            data-fieldkey="finPintura"
            value="${this._toInputVal(op.finPintura)}"
            title="Fin Pintura">
        </td>
        <td>
          <input type="date" class="cron-date-inp"
            data-opid="${esc(op.id)}"
            data-fieldkey="salidaFabrica"
            value="${this._toInputVal(op.salidaFabrica)}"
            title="Fecha Entrega (límite)">
        </td>
        <td>
          <input type="text" class="cron-text-inp"
            data-opid="${esc(op.id)}"
            data-fieldkey="acabado"
            value="${esc(op.acabado || '')}"
            placeholder="Acabado...">
        </td>
        <td><span class="cron-badge ${st.cls}">${st.label}</span></td>
        <td>
          <input type="text" class="cron-pintura-comment-inp"
            data-opid="${esc(op.id)}"
            placeholder="Notas…"
            value="${esc(this._cmtGet('pintura', op.id))}">
        </td>
        ${showJavier ? `<td>
          <button type="button" class="cron-javier-btn" data-opid="${esc(op.id)}" data-on="${jOn ? '1' : ''}"
            style="${this._javierBtnStyle(jOn)}"
            title="${jOn ? 'No sale en la impresión del cronograma. Clic para volver a incluirla.' : 'Clic para sacar esta OP de la impresión del cronograma.'}">Javier</button>
        </td>` : ''}
      </tr>
    `;
  },

  _pinturaSubTable(ops, subLabel, showJavier = false) {
    const rows = ops.map(op => this._pinturaRowHtml(op, showJavier)).join('');
    return `
      ${subLabel ? `<div class="cron-sub-hdr">${esc(subLabel)}</div>` : ''}
      <table class="cron-tbl cron-tbl-wide">
        <thead><tr>
          <th>Cliente</th>
          <th>No. OP</th>
          <th>Descripción</th>
          <th>Inicio Pintura</th>
          <th>Fin Pintura</th>
          <th>Fecha Entrega</th>
          <th>Acabado</th>
          <th>Estado</th>
          <th>Notas</th>
          ${showJavier ? '<th title="Activo = no sale en la impresión">Impresión</th>' : ''}
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
    `;
  },

  _renderPintura() {
if (this._sub === 'empaque') return this._renderEmpaque();
    const pinturaOps = this._ops.filter(op => op.status === 'en pintura' && op.pintor);

    const byPainter = {};
    for (const op of pinturaOps) {
      if (!byPainter[op.pintor]) byPainter[op.pintor] = [];
      byPainter[op.pintor].push(op);
    }

    const painters = Object.keys(byPainter).sort();

    if (!painters.length) {
      return `<div class="cron-empty">
        Sin OPs en pintura actualmente.
        <span class="cron-empty-hint">Aparecen aquí los OPs con estado "EN PINTURA" y un pintor asignado en ClickUp.</span>
      </div>`;
    }

    const paintTables = painters.map(painter => {
      const ops = [...byPainter[painter]].sort((a, b) => {
        if (!a.salidaFabrica && !b.salidaFabrica) return 0;
        if (!a.salidaFabrica) return 1;
        if (!b.salidaFabrica) return -1;
        return a.salidaFabrica - b.salidaFabrica;
      });

      const { overdue, urgent } = this._urgencyCounts(ops);
      const urgHtml = this._urgBadgesHtml(overdue, urgent);

      // Javier's schedule splits into Laca vs ALPI/Chapilla sub-tables
      let bodyHtml;
      if (normStr(painter) === 'javier') {
        const lacaOps = ops.filter(op => this._acabadoCategory(op.acabado) === 'laca');
        const alpiOps = ops.filter(op => this._acabadoCategory(op.acabado) === 'alpi');
        bodyHtml = [
          lacaOps.length ? this._pinturaSubTable(lacaOps, `Laca (${lacaOps.length})`, true) : '',
          alpiOps.length ? this._pinturaSubTable(alpiOps, `ALPI / Chapilla (${alpiOps.length})`, true) : '',
        ].join('');
      } else {
        bodyHtml = this._pinturaSubTable(ops, null);
      }

      return `
        <div class="cron-block">
          <div class="cron-block-hdr cron-painter-hdr">
            <span class="cron-hdr-name">🎨 ${esc(painter)}</span>
            <span class="cron-hdr-meta">
              <span class="cron-hdr-count">${ops.length} OP${ops.length !== 1 ? 's' : ''}</span>
              ${urgHtml}
            </span>
          </div>
          ${bodyHtml}
        </div>
      `;
    }).join('');

    return `
      <div class="cron-print-bar">
        <button class="cron-print-btn" id="btn-print-pintura">🖨 Imprimir cronogramas</button>
      </div>
      ${paintTables}
    `;
  },

  // ── Print single project schedule ─────────────────────────
  _printProyecto(projName, ops) {
    ops = ops.filter(op => normStr(op.status || '') !== 'pendiente por obra');   // lo pendiente por obra no sale en la impresión
    const today  = new Date();
    const months = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
    const todayFmt = `${today.getDate()} de ${months[today.getMonth()]} de ${today.getFullYear()}`;

    const sorted = [...ops].sort((a, b) => {
      if (!a.salidaFabrica && !b.salidaFabrica) return 0;
      if (!a.salidaFabrica) return 1;
      if (!b.salidaFabrica) return -1;
      return a.salidaFabrica - b.salidaFabrica;
    });

    const rows = sorted.map((op, idx) => {
      const saved      = this._cmtGet('fabrica', op.id);
      const comentario = saved || '';
      return `<tr>
        <td class="td-num">${idx + 1}</td>
        <td class="td-op">${esc(op.noOp || '—')}</td>
        <td class="td-desc">${esc(op.name)}</td>
        <td class="td-date">${op.salidaFabrica ? this._fmtLong(op.salidaFabrica) : '—'}</td>
        <td class="td-comment">${esc(comentario)}</td>
      </tr>`;
    }).join('');

    const html = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<title>Cronograma — ${esc(projName)}</title>
<style>
  @page { size: letter portrait; margin: 0.65in 0.75in; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Helvetica Neue', Arial, sans-serif; font-size: 11pt; color: #111; background: #fff; }
  .proj-hdr {
    display: flex; justify-content: space-between; align-items: flex-end;
    border-bottom: 2.5pt solid #4a7c59; padding-bottom: 8pt; margin-bottom: 12pt;
  }
  .proj-title { font-size: 15pt; font-weight: 700; color: #4a7c59; letter-spacing: -0.02em; }
  .proj-date  { font-size: 9.5pt; color: #666; }
  table { width: 100%; border-collapse: collapse; orphans: 3; widows: 3; }
  thead tr { background: #eef4f0; }
  th {
    font-size: 9pt; font-weight: 700; text-transform: uppercase;
    letter-spacing: 0.06em; color: #555;
    padding: 6pt 7pt; text-align: left;
    border-bottom: 1.5pt solid #a8c4b4; white-space: nowrap;
  }
  td { padding: 6.5pt 7pt; border-bottom: 0.5pt solid #ddeae0; vertical-align: middle; line-height: 1.35; }
  tr:last-child td { border-bottom: none; }
  tbody tr:nth-child(even) { background: #f7faf8; }
  .td-num  { width: 18pt; text-align: center; color: #888; font-size: 9.5pt; }
  .td-op   { width: 70pt; font-weight: 700; color: #4a7c59; white-space: nowrap; }
  .td-desc { color: #111; }
  .td-date { width: 90pt; white-space: nowrap; font-size: 10pt; }
  .td-comment { color: #555; font-size: 10pt; }
  .tbl-footer { margin-top: 10pt; font-size: 8.5pt; color: #aaa; text-align: right; }
</style>
</head>
<body>
<div class="proj-hdr">
  <div class="proj-title">Cronograma — ${esc(projName)}</div>
  <div class="proj-date">${todayFmt}</div>
</div>
<table>
  <thead>
    <tr>
      <th class="td-num">#</th>
      <th class="td-op">No. OP</th>
      <th class="td-desc">Descripción</th>
      <th class="td-date">Fecha</th>
      <th class="td-comment">Comentarios</th>
    </tr>
  </thead>
  <tbody>${rows}</tbody>
</table>
<div class="tbl-footer">${ops.length} ítem${ops.length !== 1 ? 's' : ''} · Wood Concept Planta</div>
</body>
</html>`;

    const win = window.open('', '_blank', 'width=900,height=700');
    if (!win) { alert('Permite ventanas emergentes para imprimir.'); return; }
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 400);
  },

  // ── Print pintura schedules ────────────────────────────────
  _printPintura() {
    const pinturaOps = this._ops.filter(op => op.status === 'en pintura' && op.pintor);
    const byPainter  = {};
    for (const op of pinturaOps) {
      if (!byPainter[op.pintor]) byPainter[op.pintor] = [];
      byPainter[op.pintor].push(op);
    }
    const painters = Object.keys(byPainter).sort();

    const today   = new Date();
    const months  = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
    const todayFmt = `${today.getDate()} de ${months[today.getMonth()]} de ${today.getFullYear()}`;

    // Javier's schedule prints as separate Laca / ALPI-Chapilla sections (each its own page)
    const printSections = [];
    for (const painter of painters) {
      const ops = [...byPainter[painter]].sort((a, b) => {
        if (!a.salidaFabrica && !b.salidaFabrica) return 0;
        if (!a.salidaFabrica) return 1;
        if (!b.salidaFabrica) return -1;
        return a.salidaFabrica - b.salidaFabrica;
      });
      if (normStr(painter) === 'javier') {
        const printable = ops.filter(op => !this._cmtGet('javier', op.id));   // las marcadas con el botón "Javier" no se imprimen
        const lacaOps = printable.filter(op => this._acabadoCategory(op.acabado) === 'laca');
        const alpiOps = printable.filter(op => this._acabadoCategory(op.acabado) === 'alpi');
        if (lacaOps.length) printSections.push({ title: `${painter} — Laca`, ops: lacaOps });
        if (alpiOps.length) printSections.push({ title: `${painter} — ALPI / Chapilla`, ops: alpiOps });
      } else {
        printSections.push({ title: painter, ops });
      }
    }

    const paintersHtml = printSections.map(({ title, ops }) => {
      const blankRow = `<tr class="td-blank-row">
          <td class="td-num"></td>
          <td class="td-proj"></td>
          <td class="td-op"></td>
          <td class="td-desc"></td>
          <td class="td-date"></td>
          <td class="td-date td-fin"></td>
          <td class="td-date"></td>
          <td class="td-aca"></td>
        </tr>`;

      const rows = ops.map((op, idx) => {
        return `<tr class="${idx % 2 === 1 ? 'row-alt' : ''}">
          <td class="td-num">${idx + 1}</td>
          <td class="td-proj">${esc(op.project || '—')}</td>
          <td class="td-op">${esc(op.noOp || '—')}</td>
          <td class="td-desc">${esc(op.name)}</td>
          <td class="td-date">${op.inicioPintura ? this._fmtLong(op.inicioPintura) : ''}</td>
          <td class="td-date td-fin"></td>
          <td class="td-date">${op.salidaFabrica ? this._fmtLong(op.salidaFabrica) : ''}</td>
          <td class="td-aca">${esc(op.acabado || '')}</td>
        </tr>${blankRow}`;
      }).join('');

      return `
        <div class="painter-page">
          <div class="painter-hdr">
            <div class="painter-title">Cronograma de Pintura — ${esc(title)}</div>
            <div class="painter-date">${todayFmt}</div>
          </div>
          <table>
            <thead>
              <tr>
                <th class="td-num">#</th>
                <th class="td-proj">Cliente / Proyecto</th>
                <th class="td-op">No. OP</th>
                <th class="td-desc">Descripción</th>
                <th class="td-date">Inicio Pintura</th>
                <th class="td-date td-fin">Fin Pintura</th>
                <th class="td-date">Fecha Entrega</th>
                <th class="td-aca">Acabado</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
          <div class="tbl-footer">${ops.length} ítem${ops.length !== 1 ? 's' : ''} · Wood Concept Planta</div>
        </div>
      `;
    }).join('');

    const html = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<title>Cronograma Pintura — ${todayFmt}</title>
<style>
  @page { size: letter portrait; margin: 0.65in 0.75in; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Helvetica Neue', Arial, sans-serif; font-size: 11pt; color: #111; background: #fff; }

  .painter-page { width: 100%; }

  /* ── Page header ── */
  .painter-hdr {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    border-bottom: 2.5pt solid #8B1A1A;
    padding-bottom: 8pt;
    margin-bottom: 12pt;
  }
  .painter-title { font-size: 15pt; font-weight: 700; color: #8B1A1A; letter-spacing: -0.02em; }
  .painter-date  { font-size: 9.5pt; color: #666; }

  /* ── Table ── */
  table { width: 100%; border-collapse: collapse; orphans: 3; widows: 3; }
  thead tr { background: #f4eeea; }
  th {
    font-size: 9pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: #555;
    padding: 6pt 7pt;
    text-align: left;
    border-bottom: 1.5pt solid #c8b8b0;
    white-space: nowrap;
  }
  td {
    padding: 6.5pt 7pt;
    border-bottom: 0.5pt solid #e8e0db;
    vertical-align: middle;
    line-height: 1.35;
  }
  tr:last-child td { border-bottom: none; }
  tr.row-alt { background: #faf8f6; }

  /* ── Column widths ── */
  .td-num  { width: 18pt;  text-align: center; color: #888; font-size: 9.5pt; }
  .td-proj { width: 115pt; font-size: 10pt; color: #111; }
  .td-op   { width: 58pt;  font-weight: 700; color: #8B1A1A; white-space: nowrap; }
  .td-desc { color: #111; }
  .td-date { width: 70pt;  white-space: nowrap; font-size: 10pt; }
  .td-fin  { background: #fffdf0; }
  .painter-page + .painter-page { page-break-before: always; }
  .painter-page:last-child { page-break-after: avoid; }
  .td-aca  { width: 82pt;  font-size: 10pt; }

  /* ── Blank row for hand-written urgent items ── */
  .td-blank-row td { height: 42pt; border-bottom: 1pt dashed #b0a099; }

  /* ── Footer ── */
  .tbl-footer { margin-top: 10pt; font-size: 8.5pt; color: #aaa; text-align: right; }
</style>
</head>
<body>
${paintersHtml}
</body>
</html>`;

    const win = window.open('', '_blank', 'width=900,height=700');
    if (!win) { alert('Permite ventanas emergentes para imprimir.'); return; }
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 400);
  },

  // ── Helpers ───────────────────────────────────────────────

  _empaqueOps() {
return this._ops.filter(op => op.status === 'empaque').sort((a, b) => (a.project || '').localeCompare(b.project || '') || ((a.salidaFabrica || 8.64e15) - (b.salidaFabrica || 8.64e15)));
},

_renderEmpaque() {
const ops = this._empaqueOps();
if (!ops.length) return '<div class="cron-empty">Sin OPs en estado Empaque.</div>';
const bar = `<div class="cron-print-bar"><button class="cron-print-btn" id="btn-print-empaque">🖨 Imprimir reporte de empaque</button></div>`;
const byProj = {};
for (const op of ops) { const p = op.project || 'Sin proyecto'; (byProj[p] = byProj[p] || []).push(op); }
const blocks = Object.entries(byProj).map(([project, list]) => {
const rows = list.map(op => { const st = this._statusInfo(op.salidaFabrica); return `<tr><td>${op.noOp ? `<span class="cron-op-num">${esc(op.noOp)}</span>` : '<span class="cron-faint">—</span>'}</td><td class="cron-name">${esc(op.name)}${this._contratistaTag(op)}</td><td class="cron-fecha-lbl">${op.salidaFabrica ? this._fmtShort(op.salidaFabrica) : '<span class="cron-faint">—</span>'}</td><td><span class="cron-badge ${st.cls}">${st.label}</span></td><td><input type="text" class="cron-empaque-comment-inp" data-opid="${esc(op.id)}" placeholder="Notas..." value="${esc(this._cmtGet('empaque', op.id))}" style="width:100%;padding:4px 8px;border:1px solid var(--border);border-radius:4px;font-family:inherit;font-size:0.78rem"></td></tr>`; }).join('');
return `<div class="cron-block"><div class="cron-block-hdr"><span class="cron-hdr-name">${esc(project)}</span><span class="cron-hdr-meta"><span class="cron-hdr-count">${list.length} OP${list.length !== 1 ? 's' : ''}</span></span></div><table class="cron-tbl"><thead><tr><th>No. OP</th><th>Descripción</th><th>Fecha límite</th><th>Estado</th><th>Comentarios</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}).join('');
return bar + blocks;
},

_printEmpaque() {
const ops = this._empaqueOps();
const today = new Date();
const months = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
const todayFmt = `${today.getDate()} de ${months[today.getMonth()]} de ${today.getFullYear()}`;
let n = 0, lastProj = null, rows = '';
for (const op of ops) {
const proj = op.project || 'Sin proyecto';
if (proj !== lastProj) { rows += `<tr class="grp"><td colspan="4">${esc(proj)}</td></tr>`; lastProj = proj; }
n++;
rows += `<tr><td class="td-num">${n}</td><td class="td-op">${esc(op.noOp || '—')}</td><td class="td-desc">${esc(op.name)}</td><td class="td-comment">${esc(this._cmtGet('empaque', op.id))}</td></tr>`;
}
// Semana siguiente (lunes a viernes), para el reporte de lo que se envía la próxima semana.
const dow = today.getDay() || 7;
const mon = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 8 - dow);
const fri = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 4);
const weekFmt = mon.getMonth() === fri.getMonth() ? `${mon.getDate()}-${fri.getDate()} de ${months[mon.getMonth()]} de ${fri.getFullYear()}` : `${mon.getDate()} de ${months[mon.getMonth()]} - ${fri.getDate()} de ${months[fri.getMonth()]} de ${fri.getFullYear()}`;
const html = `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>Reporte Empaque</title><style>
@page { size: letter portrait; margin: 0.65in 0.75in; }
* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: 'Segoe UI', 'Helvetica Neue', Arial, sans-serif; font-size: 11pt; color: #000; background: #fff; }
.proj-hdr { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2.5pt solid #4a7c59; padding-bottom: 8pt; margin-bottom: 12pt; }
.proj-title { font-size: 15pt; font-weight: 700; color: #4a7c59; }
.proj-date { font-size: 9.5pt; color: #444; }
table { width: 100%; border-collapse: collapse; }
thead tr { background: #eef4f0; }
th { font-size: 9pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #333; padding: 6pt 7pt; text-align: left; border-bottom: 1.5pt solid #a8c4b4; white-space: nowrap; }
td { padding: 6.5pt 7pt; border-bottom: 0.5pt solid #ddeae0; vertical-align: top; line-height: 1.35; font-size: 10.5pt; }
tr { break-inside: avoid; page-break-inside: avoid; }
tr.grp td { background: #f2f6f3; font-weight: 700; color: #2f5d40; font-size: 10pt; text-transform: uppercase; letter-spacing: 0.04em; border-bottom: 1pt solid #a8c4b4; }
.td-num { width: 18pt; text-align: center; color: #666; }
.td-op { width: 70pt; font-weight: 700; color: #2f5d40; white-space: nowrap; }
.gen { margin-top: 16pt; }
.gen h3 { font-size: 10pt; text-transform: uppercase; letter-spacing: 0.05em; color: #2f5d40; margin-bottom: 4pt; }
.gen div { min-height: 60pt; border: 0.75pt solid #a8c4b4; padding: 6pt 8pt; white-space: pre-wrap; font-size: 10.5pt; }
.tbl-footer { margin-top: 10pt; font-size: 8.5pt; color: #666; text-align: right; }
</style></head><body>
<div class="proj-hdr"><div class="proj-title">Reporte Empaque</div><div class="proj-date">${weekFmt}</div></div>
<table><thead><tr><th>#</th><th>No. OP</th><th>Descripción</th><th>Comentarios</th></tr></thead><tbody>${rows}</tbody></table>

<div class="tbl-footer">${ops.length} ítem${ops.length !== 1 ? 's' : ''} en empaque · Wood Concept Planta</div>
</body></html>`;
const win = window.open('', '_blank', 'width=900,height=700');
if (!win) { alert('Permite ventanas emergentes para imprimir.'); return; }
win.document.write(html);
win.document.close();
win.focus();
setTimeout(() => win.print(), 400);
},

_urgencyCounts(ops) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    let overdue = 0, urgent = 0;
    for (const op of ops) {
      const d = this._effectiveDate(op);
      if (!d) continue;
      const diff = Math.ceil((d - today) / 86400000);
      if (diff < 0) overdue++;
      else if (diff <= 7) urgent++;
    }
    return { overdue, urgent };
  },

  _contratistaTag(op) {
    const name = op.ebanista;
    if (!name || !CONTRATISTAS_CONOCIDOS.has(normStr(name))) return '';
    return `<span class="cron-contratista-tag">🔧 ${esc(name)}</span>`;
  },

  _urgBadgesHtml(overdue, urgent) {
    const parts = [];
    if (overdue > 0) parts.push(`<span class="cron-urg cron-red">${overdue} vencido${overdue > 1 ? 's' : ''}</span>`);
    if (urgent  > 0) parts.push(`<span class="cron-urg cron-amber">${urgent} urgente${urgent > 1 ? 's' : ''}</span>`);
    return parts.join('');
  },

  _opStatusBadge(op) {
    const key = normStr(op.status || '');
    const sd  = STATUS_DISPLAY[key];
    if (sd) return `<span class="status-badge ${sd.cls}">${esc(sd.label)}</span>`;
    const stageLabel = STAGE_LABELS[key];
    if (stageLabel) return `<span class="cron-etapa-pill" style="color:${STAGE_COLORS[key]}">${esc(stageLabel)}</span>`;
    return op.status ? `<span class="cron-etapa-lbl">${esc(op.statusRaw || op.status)}</span>` : '<span class="cron-faint">—</span>';
  },

  _statusInfo(d) {
    if (!d) return { label: 'Sin fecha', cls: 'cron-none' };
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const diff  = Math.ceil((d - today) / 86400000);
    if (diff < 0)   return { label: `Vencido ${-diff}d`, cls: 'cron-red'   };
    if (diff === 0) return { label: 'Hoy',                cls: 'cron-red'   };
    if (diff <= 3)  return { label: `${diff}d`,           cls: 'cron-red'   };
    if (diff <= 7)  return { label: `${diff}d`,           cls: 'cron-amber' };
    return               { label: `${diff}d`,           cls: 'cron-green' };
  },

  _fmtShort(d) {
    const months = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
    return `${d.getDate()} ${months[d.getMonth()]}`;
  },

  _fmtLong(d) {
    const months = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
    return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
  },

  _toInputVal(d) {
    if (!d) return '';
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  },

  // ── Edit bindings ─────────────────────────────────────────

  _bindEdits(root) {
    root.querySelectorAll('.cron-date-inp').forEach(inp => {
      inp.addEventListener('change', async () => {
        const { opid, opid2, fieldkey } = inp.dataset;
        const ids = [opid, opid2].filter(Boolean);
        const op = this._ops.find(o => o.id === opid);
        if (!op) return;
        const val = inp.value;
        const clearing = !val;   // fecha borrada → también se borra en ClickUp
        if (clearing) {
          // Editar un segmento de la fecha a mano también deja el campo vacío por un instante: se confirma antes de borrar.
          const prev = fieldkey === 'salidaFabrica' ? op.salidaFabrica : op[fieldkey];
          if (!prev) return;   // ya estaba vacía, nada que borrar
          if (!confirm('¿Quitar esta fecha también en ClickUp?')) { inp.value = this._toInputVal(prev); return; }
        }
        const ms = clearing ? null : new Date(val + 'T00:00:00').getTime();
        // La fecha límite solo puede ser de lunes a sábado.
        if (!clearing && fieldkey === 'salidaFabrica' && new Date(ms).getDay() === 0) {
          alert('La fecha límite no puede ser domingo. Elige un día de lunes a sábado.');
          inp.value = this._toInputVal(op.salidaFabrica);
          return;
        }
        inp.disabled = true;
        try {
          if (fieldkey === 'salidaFabrica') {
            // Built-in ClickUp due date
            await Promise.all(ids.map(id => clearing ? PlantaAPI.clearDueDate(id) : PlantaAPI.setDueDate(id, ms)));
          } else {
            // Custom date field (e.g. inicioPintura)
            const fid = this._fieldIds[fieldkey];
            if (!fid) {
              alert(`Campo ClickUp no detectado para "${fieldkey}". Haz ↻ forzar sincronización.`);
              inp.disabled = false;
              return;
            }
            await Promise.all(ids.map(id => clearing ? PlantaAPI.removeField(id, fid) : PlantaAPI.setField(id, fid, ms)));
          }
          for (const id of ids) {
            const o = this._ops.find(x => x.id === id);
            if (o) o[fieldkey] = clearing ? null : new Date(ms);
          }
          inp.style.outline = '2px solid var(--green)';
          setTimeout(() => { inp.style.outline = ''; inp.disabled = false; }, 1200);
          this._draw();
        } catch (e) {
          alert('Error al actualizar ClickUp: ' + e.message);
          inp.style.outline = '2px solid var(--red)';
          inp.disabled = false;
        }
      });
    });

    root.querySelectorAll('.cron-comment-inp').forEach(inp => {
      inp.addEventListener('input', () => {
        const { opid } = inp.dataset;
        if (!opid) return;
        this._cmtSet('fabrica', opid, inp.value);
      });
    });

    root.querySelectorAll('.cron-pintura-comment-inp').forEach(inp => {
      inp.addEventListener('input', () => {
        const { opid } = inp.dataset;
        if (!opid) return;
        this._cmtSet('pintura', opid, inp.value);
      });
    });

    root.querySelectorAll('.cron-javier-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const { opid } = btn.dataset;
        if (!opid) return;
        const on = !btn.dataset.on;
        this._cmtSet('javier', opid, on ? '1' : '');
        btn.dataset.on = on ? '1' : '';
        btn.setAttribute('style', this._javierBtnStyle(on));
        btn.title = on ? 'No sale en la impresión del cronograma. Clic para volver a incluirla.' : 'Clic para sacar esta OP de la impresión del cronograma.';
        const tr = btn.closest('tr');
        if (tr) tr.style.opacity = on ? '.55' : '';
      });
    });

    root.querySelectorAll('.cron-text-inp').forEach(inp => {
      inp.addEventListener('change', async () => {
        const { opid, fieldkey } = inp.dataset;
        const fid = this._fieldIds[fieldkey];
        const op  = this._ops.find(o => o.id === opid);
        if (!op || !fid) return;
        inp.disabled = true;
        try {
          await PlantaAPI.setField(opid, fid, inp.value.trim());
          op[fieldkey] = inp.value.trim();
          inp.style.outline = '2px solid var(--green)';
          setTimeout(() => { inp.style.outline = ''; inp.disabled = false; }, 1200);
        } catch (e) {
          alert('Error al actualizar ClickUp: ' + e.message);
          inp.style.outline = '2px solid var(--red)';
          inp.disabled = false;
        }
      });
    });
  },
};
