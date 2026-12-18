// ─────────────────────────────────────────────────────────────
// js/asignacion.js — Asignación tab: assign people+stage to OPs
// ─────────────────────────────────────────────────────────────

// Etapas de fábrica ↔ estado de la OP. Lo usan Asignación, el Panel y el reloj de Tiempos.
// Regla: el estado solo se mueve hacia adelante. Una fecha vieja se guarda, pero no devuelve la OP.
const Etapas = {
  ESTADO:   { corte: 'corte', enchape: 'enchape', ebanisteria: 'en ebanistería', pintura: 'en pintura', empaque: 'empaque' },
  DE_ETAPA: { corte: 70, enchape: 80, ebanisteria: 90, pintura: 100, empaque: 110 },
  DESTINO:  { corte: 'enchape', enchape: 'ebanisteria', ebanisteria: 'pintura', pintura: 'empaque' },
  nombre(e) { return STAGE_LABELS[e] || ({ empaque: 'Empaque', reproceso: 'Reproceso', instalacion: 'Instalación' })[e] || e; },
  // Qué pasa si esta persona avanza: el plano cambia de etapa solo cuando avanza la última persona de su etapa
  plan(op, persona, etapa) {
    // Cuentan quienes siguen en su misma etapa o en una anterior: el plano está en la etapa de lo que va más atrasado
    const orden = STAGE_IDS.indexOf(etapa);
    const otros = (App.buildAssignments(App._dbData)[op?.id] || [])
      .filter(a => orden < 0 ? a.stage === etapa : STAGE_IDS.includes(a.stage) && STAGE_IDS.indexOf(a.stage) <= orden)
      .filter(a => !(a.person === persona && a.stage === etapa))
      .map(a => a.stage === etapa ? a.person : a.person + ' (' + this.nombre(a.stage) + ')');
    const destino = this.DESTINO[etapa] || null;
    return { otros, destino, mueve: !otros.length && !!destino && this.puede(op, destino) };
  },
  // ⏭ Avanzar: la persona termina (se le cuenta en Rendimiento) y, si era la última de su etapa, el plano pasa a la siguiente
  async terminar(ids, persona, etapa, fieldIds) {
    if (!etapa || etapa === '_') { alert('Esta asignación no tiene etapa. Bórrala con la ✕ y vuelve a asignar eligiendo la etapa.'); return false; }
    const op0 = this.op(ids[0]);
    if (!op0) { alert('No encontré este plano. Recarga la página.'); return false; }
    const p0 = this.plan(op0, persona, etapa);
    const sigue = p0.mueve ? 'El plano pasa a ' + this.nombre(p0.destino) + '.'
      : p0.otros.length ? 'El plano se queda donde está, porque todavía está ' + p0.otros.join(', ') + '.'
      : 'El plano se queda donde está.';
    const textoOk = persona + ' termina ' + this.nombre(etapa) + ' en ' + (op0.noOp || op0.name) + ' y se le cuenta en su rendimiento.\n' + sigue;
    let pintorElegido = null;   // null = no se preguntó
    if (p0.mueve && p0.destino === 'pintura') {
      const espera0 = (App.buildAssignments(App._dbData)[ids[0]] || []).find(a => a.stage === 'pintura');
      const r = await this.elegirPintor(textoOk, op0, fieldIds, espera0 ? espera0.person : '');
      if (!r) return false;
      pintorElegido = r.pintor;
    } else if (!confirm(textoOk)) return false;
    const roles = App.buildPersonasMap(App._dbData);
    const contratista = roles[persona] === 'contratista' || CONTRATISTAS_CONOCIDOS.has(persona.toLowerCase());
    for (const id of ids) {
      const op = this.op(id);
      const fila = (App._dbData.asignaciones || []).find(a => a.op_id === id && a.persona === persona && (STAGE_ALIASES[a.etapa] || a.etapa) === etapa);
      if (op) {
        const p = this.plan(op, persona, etapa);
        const poner = async k => {
          if (!fieldIds?.[k] || op[k]) return;
          await PlantaAPI.setField(id, fieldIds[k], Date.now());
          op[k] = new Date();
        };
        if (p.mueve) {
          const llaves = etapa !== 'ebanisteria' ? [STAGE_FIN[etapa]] : (contratista ? ['finEbanisteria'] : ['finArmado', 'finEbanisteria']);
          const espera = (App.buildAssignments(App._dbData)[id] || []).find(a => a.stage === p.destino);
          for (const k of llaves) await poner(k);
          await this.avanzar([id], p.destino, pintorElegido !== null ? pintorElegido : (espera ? espera.person : ''), fieldIds);
        } else if (etapa === 'reproceso' && !p.otros.length && op.inicioReproceso) {
          await poner('finReproceso');
        }
      }
      const llaveInicio = STAGE_INICIO[etapa];
      const inicio = op?.[llaveInicio] || (etapa === 'ebanisteria' ? op?.inicioEbanisteria : null);
      const registro = {
        op_id: id, etapa, persona,
        fecha_inicio: inicio ? inicio.toISOString().slice(0, 10) : (fila?.fecha_asignacion || null),
        fecha_fin: todayIso(), es_reproceso: etapa === 'reproceso',
        comentario: fila?.comentario || '', subprocesos: fila?.subprocesos || '',
      };
      await DB.upsertHistorial(registro);   // primero se le cuenta; si esto falla, la asignación se queda
      App._dbData.historial = [registro, ...(App._dbData.historial || []).filter(h => !(h.op_id === id && h.etapa === etapa && h.persona === persona))];
      await DB.removeAsignacion(id, persona, fila ? fila.etapa : etapa);
      App._dbData.asignaciones = App._dbData.asignaciones.filter(a => !(a.op_id === id && a.persona === persona && (STAGE_ALIASES[a.etapa] || a.etapa) === etapa));
    }
    return true;
  },
  // ✕: se asignó por error. Solo se borra la asignación.
  async borrar(ids, persona, etapa) {
    if (!confirm('¿Borrar la asignación de ' + persona + '?\nÚsalo si se asignó por error: no se le cuenta nada y el plano se queda como está.')) return false;
    for (const id of ids) {
      const fila = (App._dbData.asignaciones || []).find(a => a.op_id === id && a.persona === persona && (STAGE_ALIASES[a.etapa] || a.etapa) === (etapa || '_'));
      await DB.removeAsignacion(id, persona, fila ? fila.etapa : (etapa || null));
      App._dbData.asignaciones = App._dbData.asignaciones.filter(a => !(a.op_id === id && a.persona === persona && (STAGE_ALIASES[a.etapa] || a.etapa) === (etapa || '_')));
    }
    return true;
  },
  // ── Pasar a Pintura: aviso para elegir quién pinta ─────────
  // Aparecen todas las personas con rol "pintor" (se agregan o quitan en Configuración). Lo que se elige llena
  // la casilla PINTOR de la tabla de proyectos.
  pintores() {
    const quitados = App.buildDeactivatedSet(App._dbData);
    const mapa = App.buildPersonasMap(App._dbData);
    const deLaTabla = ((App._data && App._data.pintores) || []).filter(n => !mapa[n] || mapa[n] === 'pintor');
    const reg = (App._dbData?.personas || []).filter(p => p.tipo === 'pintor' && p.activo !== false).map(p => p.nombre);
    return [...new Set([...reg, ...deLaTabla])].filter(n => n && !quitados.has(normStr(n))).sort((a, b) => a.localeCompare(b, 'es'));
  },
  elegirPintor(texto, op, fieldIds, previo) {
    const lista = this.pintores();
    const opts = (fieldIds && fieldIds.pintorOpts) || {};
    const ya = previo || (op && op.pintor) || '';
    return new Promise(resolve => {
      if (!document.getElementById('pnt-css')) {
        const st = document.createElement('style'); st.id = 'pnt-css';
        st.textContent = '.pnt-ov{position:fixed;inset:0;z-index:100000;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:16px}'
          + '.pnt-caja{background:#fff;color:#111;border-radius:12px;max-width:430px;width:100%;padding:18px 20px;box-shadow:0 10px 40px rgba(0,0,0,.4)}'
          + '.pnt-caja h3{margin:0 0 8px;font-size:17px}.pnt-txt{margin:0 0 12px;font-size:13px;color:#475569;line-height:1.4}'
          + '.pnt-lbl{display:block;font-size:13px;font-weight:600;margin-bottom:6px}.pnt-sel{display:block;width:100%;margin-top:4px;padding:8px;font-size:15px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;color:#111}'
          + '.pnt-aviso{margin-top:8px;font-size:12px;color:#92400e;background:#fffbeb;border:1px solid #fcd34d;border-radius:6px;padding:6px 8px}.pnt-aviso[hidden]{display:none}'
          + '.pnt-bot{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}.pnt-bot button{padding:8px 14px;border-radius:8px;font-size:14px;cursor:pointer;border:1px solid #cbd5e1;background:#fff;color:#111}'
          + '.pnt-bot .pnt-si{background:#d97706;border-color:#d97706;color:#fff;font-weight:600}';
        document.head.appendChild(st);
      }
      const ov = document.createElement('div'); ov.className = 'pnt-ov';
      ov.innerHTML = '<div class="pnt-caja" role="dialog" aria-label="Elegir pintor"><h3>Pasar a Pintura</h3>'
        + '<p class="pnt-txt">' + esc(texto).replace(/\n/g, '<br>') + '</p>'
        + '<label class="pnt-lbl">¿Quién pinta?<select class="pnt-sel"><option value="">— Sin pintor por ahora —</option>'
        + lista.map(n => '<option value="' + esc(n) + '"' + (normStr(n) === normStr(ya) ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select></label>'
        + (lista.length ? '' : '<div class="pnt-aviso">No hay personas con rol “pintor”. Agrégalas en Configuración.</div>')
        + '<div class="pnt-aviso" hidden></div>'
        + '<div class="pnt-bot"><button type="button" class="pnt-no">Cancelar</button><button type="button" class="pnt-si">Pasar a Pintura</button></div></div>';
      document.body.appendChild(ov);
      const sel = ov.querySelector('.pnt-sel'), av = ov.querySelector('.pnt-aviso[hidden]');
      const revisar = () => {
        const n = sel.value;
        if (n && !opts[normStr(n)]) { av.textContent = 'ℹ ' + n + ' se agrega solo como opción de la columna PINTOR de la tabla.'; av.hidden = false; }
        else av.hidden = true;
      };
      const fin = v => { document.removeEventListener('keydown', tecla, true); ov.remove(); resolve(v); };
      const tecla = e => { if (e.key === 'Escape') { e.stopPropagation(); fin(null); } };
      document.addEventListener('keydown', tecla, true);
      sel.addEventListener('change', revisar); revisar();
      ov.addEventListener('click', e => { if (e.target === ov) fin(null); });
      ov.querySelector('.pnt-no').onclick = () => fin(null);
      ov.querySelector('.pnt-si').onclick = () => fin({ pintor: sel.value });
      sel.focus();
    });
  },
  pintarTodo() {
    PlantaAPI.clearCache();
    App.renderPanel();
    Proyectos.render({ ...App._data, dbData: App._dbData });
    Asignacion._rerender();
  },
  ORDEN:    { 'enviado a fabrica': 60, 'fabrica': 60, 'corte': 70, 'enchape': 80, 'pendiente chapilla': 85, 'ebanisteria': 90, 'en ebanisteria': 90, 'pintura': 100, 'en pintura': 100 },
  op(id) {
    const d = App._data || {};
    return [...(d.ops || []), ...(d.opsEmpaque || [])].find(o => o.id === id);
  },
  // La etapa en la que está la OP: manda su estado; si el estado no es de una etapa, sus fechas
  actual(op) {
    const s = normStr(op.status || '');
    if (STATUS_TO_STAGE[s]) return STATUS_TO_STAGE[s];
    return s === 'enviado a fabrica' ? null : getCurrentStage(op);
  },
  siguiente(op) {
    const s = normStr(op.status || '');
    if (s === 'enviado a fabrica') return 'corte';
    if (s === 'pendiente chapilla') return 'ebanisteria';
    const e = this.actual(op);
    return e ? (this.DESTINO[e] || null) : null;
  },
  // Gente asignada en una etapa anterior a esta: mientras quede alguien, el plano no pasa a ella
  atras(opId, etapa) {
    const meta = this.DE_ETAPA[etapa] || 0;
    return (App.buildAssignments(App._dbData)[opId] || [])
      .filter(a => STAGE_IDS.includes(a.stage) && this.DE_ETAPA[a.stage] < meta);
  },
  puede(op, etapa) {
    if (!op || !this.ESTADO[etapa]) return false;
    const s = normStr(op.status || ''), meta = this.DE_ETAPA[etapa];
    if (s === 'pendiente por obra' || s === 'pendiente de revision') {
      let llego = 0;   // en pausa: hasta dónde dicen las fechas que había llegado
      for (const e of STAGE_IDS) if (op[STAGE_INICIO[e]] || op[STAGE_FIN[e]]) llego = Math.max(llego, this.DE_ETAPA[e]);
      if (op.inicioEbanisteria || op.finEbanisteria) llego = Math.max(llego, 90);
      return meta >= llego;
    }
    const o = this.ORDEN[s];
    return o !== undefined && meta > o;   // reproceso, empaque, instalación: no se tocan
  },
  async cambiar(op, etapa) {
    const estado = this.ESTADO[etapa];
    await PlantaAPI.setStatus(op.id, estado);
    op.status = normStr(estado);
    op.statusRaw = estado.toUpperCase();
  },
  async ponerPersona(op, etapa, persona, fieldIds) {
    const campo = etapa === 'ebanisteria' ? 'ebanista' : etapa === 'pintura' ? 'pintor' : null;
    if (!campo || !persona || !fieldIds?.[campo]) return null;
    let id = (fieldIds[campo + 'Opts'] || {})[normStr(persona)];
    if (!id && PlantaAPI.asegurarOpcion) {   // quien tiene el rol y aún no es opción de la columna: se agrega solo
      const rol = App.buildPersonasMap(App._dbData)[persona];
      if (campo === 'pintor' ? rol === 'pintor' : (rol === 'ebanista' || rol === 'contratista')) {
        try { id = await PlantaAPI.asegurarOpcion(campo, persona); if (id) (fieldIds[campo + 'Opts'] ||= {})[normStr(persona)] = id; }
        catch (e) { console.warn('[Etapas] opción de columna:', e.message); }
      }
    }
    if (!id) return campo === 'ebanista' ? persona + ' no está en la lista de la columna Ebanista, por eso no sale ahí.' : null;
    if (op[campo] === persona) return null;
    await PlantaAPI.setField(op.id, fieldIds[campo], id);
    op[campo] = persona;
    return null;
  },
  // Asignar a alguien inicia la etapa: fecha de inicio (si está vacía), persona en su columna y estado.
  async alAsignar(ids, etapa, persona, fecha, fieldIds) {
    const avisos = [];
    if (!this.ESTADO[etapa]) return avisos;
    if (fecha && fecha > todayIso()) return avisos;   // asignación programada para después: todavía no arranca
    const ts = fecha && fecha !== todayIso() ? isoToDate(fecha).getTime() : Date.now();
    const roles = App.buildPersonasMap(App._dbData);
    const contratista = roles[persona] === 'contratista' || CONTRATISTAS_CONOCIDOS.has(persona.toLowerCase());
    const llaves = etapa !== 'ebanisteria' ? [STAGE_INICIO[etapa]] : (contratista ? ['inicioEbanisteria'] : ['inicioArmado', 'inicioEbanisteria']);
    for (const id of ids) {
      const op = this.op(id);
      if (!op) continue;
      const mover = this.puede(op, etapa) && !this.atras(id, etapa).length;
      const quien = op.noOp || op.name;
      for (const k of llaves) {
        if (!fieldIds?.[k] || op[k]) continue;
        try { await PlantaAPI.setField(id, fieldIds[k], ts); op[k] = new Date(ts); }
        catch (e) { avisos.push(quien + ': no se guardó la fecha de inicio (' + e.message + ')'); }
      }
      try { const a = await this.ponerPersona(op, etapa, persona, fieldIds); if (a) avisos.push(a); }
      catch (e) { avisos.push(quien + ': no se guardó ' + persona + ' en su columna (' + e.message + ')'); }
      if (mover) {
        try { await this.cambiar(op, etapa); }
        catch (e) { avisos.push(quien + ': no se pudo cambiar el estado (' + e.message + ')'); }
      }
    }
    return [...new Set(avisos)];
  },
  // Avanzar: solo cambia el estado. Las fechas las llena la Bitácora sola.
  async avanzar(ids, etapa, persona, fieldIds) {
    for (const id of ids) {
      const op = this.op(id);
      if (!op || !this.puede(op, etapa)) continue;
      if (etapa === 'empaque' && fieldIds?.finPintura && !op.finPintura) {
        await PlantaAPI.setField(id, fieldIds.finPintura, Date.now());
        op.finPintura = new Date();
      }
      await this.cambiar(op, etapa);
      if (etapa === 'pintura' && fieldIds?.entregaPintura && !op.entregaPintura) {
        await PlantaAPI.setField(id, fieldIds.entregaPintura, Date.now());
        op.entregaPintura = new Date();
      }
      await this.ponerPersona(op, etapa, persona, fieldIds);
    }
  },
};

const Asignacion = {
  _collapsed:      new Set(),
  _ebanistas:      [],
  _fieldIds:       {},
  _planosMap:      {},
  _stageStatusMap: {},
  _filterActive:   false,

  render({ ops: activeOps, opsEmpaque, ebanistas, dbData, fieldIds }) {
// Las OPs en Empaque también se muestran, para poder asignar pendientes o retoques.
const ops = [...(activeOps || []), ...(opsEmpaque || [])];
    this._ebanistas      = ebanistas;
    this._fieldIds       = fieldIds || {};
    this._planosMap      = App.buildPlanosMap(dbData);
    this._stageStatusMap = App.buildStageStatusMap(ops);

    const body = el('asignacion-body');
    if (!ops.length) {
      body.innerHTML = '<div class="empty-state"><div class="empty-icon">📋</div><p>Sin OPs activos para asignar.</p></div>';
      return;
    }

    const assignments = App.buildAssignments(dbData);
    const priority    = App.buildPriorities(dbData);
    const personasMap = App.buildPersonasMap(dbData);
    const groups      = this._groupByProject(ops, priority);

    const groupsHtml = [...groups.entries()].map(([proj, projOps]) =>
      this._renderGroup(proj, projOps, assignments, ebanistas, personasMap, dbData)
    ).join('');

    const activeCount = ops.filter(op => (assignments[op.id] || []).length > 0).length;

    body.innerHTML = `
      <div class="asign-search-wrap">
        <input type="search" id="asign-search" class="asign-search-input" placeholder="Buscar proyecto, número OP o nombre...">
        <button class="asign-filter-btn ${this._filterActive ? 'asign-filter-on' : ''}" id="asign-filter-btn" type="button">
          Activas <span class="asign-filter-count">${activeCount}</span>
        </button>
      </div>
      ${groupsHtml}
    `;

    this._bindEvents(ops, ebanistas, fieldIds || {});
    this._bindSearch();
  },

  _rerender() {
    const searchVal = document.getElementById('asign-search')?.value || '';
    const scrollY   = window.scrollY;
    App.renderAsignacion();
    const input = document.getElementById('asign-search');
    if (input && searchVal) {
      input.value = searchVal;
      input.dispatchEvent(new Event('input'));
    }
    requestAnimationFrame(() => window.scrollTo(0, scrollY));
  },

  _groupByProject(ops, priority) {
    const priorityIdx = name => { const i = priority.indexOf(name); return i === -1 ? 999 : i; };
    const map = new Map();
    for (const op of ops) {
      const key = op.project || '(Sin proyecto)';
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(op);
    }
    return new Map([...map.entries()].sort((a, b) => priorityIdx(a[0]) - priorityIdx(b[0])));
  },

  _renderGroup(projName, projOps, assignments, ebanistas, personasMap = {}, dbData) {
    const collapsed     = this._collapsed.has(projName);
    const safeId        = 'ag-' + projName.replace(/[^a-zA-Z0-9]/g, '_');
    const assignedCount = projOps.filter(op => (assignments[op.id] || []).length > 0).length;
    const linkGroups    = App.groupLinkedOps(projOps, dbData);
    const linkedIds     = new Set(Object.keys(App.buildLinkMap(dbData)));

    return `
      <div class="proj-group asign-group" data-proj="${esc(projName)}">
        <div class="proj-group-hdr asign-group-hdr" data-group="${safeId}">
          <span class="proj-group-arrow">${collapsed ? '▶' : '▼'}</span>
          <span class="proj-group-name">${esc(projName)}</span>
          <span class="proj-group-count">${projOps.length} OP${projOps.length !== 1 ? 's' : ''}</span>
          <span class="asign-group-assigned">${assignedCount}/${projOps.length} asignados</span>
        </div>
        <div class="asign-group-body ${collapsed ? 'proj-group-collapsed' : ''}" id="${safeId}">
          <div class="asign-cards">
            ${linkGroups.map(g => {
              const linkedOp    = g.ops[1] || null;
              // Other OPs in this project not already linked to something else — candidates to link with
              const linkOptions = projOps.filter(o => o.id !== g.ops[0].id && !linkedIds.has(o.id));
              return this._renderRow(g.ops[0], assignments, ebanistas, personasMap, linkedOp, g.vinculoId || null, linkOptions);
            }).join('')}
          </div>
        </div>
      </div>
    `;
  },

  _renderRow(op, assignments, ebanistas, personasMap = {}, linkedOp = null, vinculoId = null, linkOptions = []) {
    const opAssigns  = assignments[op.id] || [];
    const isAssigned = opAssigns.length > 0;
    const stage      = Etapas.actual(op)
      || opAssigns.find(a => a.stage && a.stage !== '_' && a.stage !== 'reproceso')?.stage
      || null;
    const hasRepro   = !!op.inicioReproceso && !op.finReproceso;
    // ClickUp statuses like "Pendiente Chapilla" aren't a production stage —
    // show them as their own badge instead of folding into the stage pill.
    const statusInfo = STATUS_DISPLAY[normStr(op.status || '')];

    // Determine if the person assigned to the current stage is a contratista
    const stageAssign    = stage ? opAssigns.find(a => a.stage === stage) : null;
    const stagePersonName = stageAssign?.person || '';
    const isContratista  = personasMap[stagePersonName] === 'contratista'
      || CONTRATISTAS_CONOCIDOS.has(stagePersonName.toLowerCase());
    const isContratistaEban = stage === 'ebanisteria' && isContratista;
    const inicioKey = stage ? (isContratistaEban ? 'inicioEbanisteria' : STAGE_INICIO[stage]) : null;
    const finKey    = stage ? (isContratistaEban ? 'finEbanisteria'    : STAGE_FIN[stage])    : null;

    // Next stage — lets the user advance without being forced to close the current one first
    const nextStage = Etapas.siguiente(op);
    const nextAssign     = nextStage ? opAssigns.find(a => a.stage === nextStage) : null;
    const nextPersonName = nextAssign?.person || '';
    const nextIsContratista  = personasMap[nextPersonName] === 'contratista'
      || CONTRATISTAS_CONOCIDOS.has(nextPersonName.toLowerCase());
    // Si queda alguien asignado atrás, se avanza desde su recuadro
    const canAdvance = !!nextStage && Etapas.puede(op, nextStage) && !Etapas.atras(op.id, nextStage).length;

    const personOpts = ebanistas.map(n =>
      `<option value="${esc(n)}">${esc(n)}</option>`
    ).join('');

    const stageOpts = [
      `<option value="">— Etapa —</option>`,
      ...STAGES.map(s => `<option value="${s.id}">${s.label}</option>`),
      `<option value="reproceso">Reproceso</option>`,
    ].join('');

    const chips = opAssigns.map(a => {
      const subsList   = (a.subprocesos || '').split(',').filter(Boolean);
      const subsLabels = subsList.map(id => subproLabel(id));

      const chipPartes  = (App._dbData?.partes || []).filter(p => p.op_id === op.id && p.persona === a.person);
      const activeParts = chipPartes.filter(p => !p.fecha_fin);
      const doneParts   = chipPartes.filter(p => !!p.fecha_fin);
      const fmtP = iso => {
        if (!iso) return '';
        const d = new Date(iso + 'T12:00:00');
        const M = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
        return `${d.getDate()} ${M[d.getMonth()]}`;
      };
      const chipStage = a.stage || '_';
      const activeRows = activeParts.map(p => `
        <span class="chip-parte-tag" data-id="${esc(p.id)}">
          <span class="chip-parte-nombre">${esc(p.nombre)}</span>
          <span class="chip-parte-fecha">${fmtP(p.fecha_inicio)}</span>
          <button class="btn-chip-fin-parte" data-id="${esc(p.id)}">✓ Fin</button>
          <button class="btn-chip-del-parte" data-id="${esc(p.id)}">✕</button>
        </span>`).join('');
      const doneRows = doneParts.map(p => {
        const days = p.fecha_inicio && p.fecha_fin ? Math.round((new Date(p.fecha_fin)-new Date(p.fecha_inicio))/86400000) : null;
        return `<span class="chip-parte-tag chip-parte-done">
          <span class="chip-parte-nombre">${esc(p.nombre)}</span>
          <span class="chip-parte-fecha">${fmtP(p.fecha_inicio)}→${fmtP(p.fecha_fin)}${days!==null?` (${days}d)`:''}</span>
          <button class="btn-chip-del-parte" data-id="${esc(p.id)}">✕</button>
        </span>`;
      }).join('');
      const parteOpts = PARTES_PREDEFINIDAS.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('') +
        `<option value="_otro">Otro...</option>`;

      return `
        <div class="asign-chip" data-op="${esc(op.id)}" data-person="${esc(a.person)}" data-stage="${esc(a.stage || '')}">
          <span class="chip-name">${esc(a.person)}</span>
          ${a.stage && a.stage !== '_' ? `<span class="chip-stage">${esc(STAGE_LABELS[a.stage] || a.stage)}</span>` : ''}
          ${a.estimatedDate ? `<span class="chip-date" style="font-size:11.5px;color:var(--muted);white-space:nowrap;margin-left:4px">Asig. ${fmtDate(isoToDate(String(a.estimatedDate).slice(0, 10)))}</span>` : ''}
          ${subsLabels.length ? `<span class="chip-subs">${subsLabels.map(esc).join(', ')}</span>` : ''}
          ${chipPartes.length ? `<div class="chip-partes">${activeRows}${doneRows}</div>` : ''}
          <div class="chip-partes-add-form" style="display:none"
               data-opid="${esc(op.id)}" data-persona="${esc(a.person)}" data-stage="${esc(chipStage)}">
            <select class="chip-parte-sel">${parteOpts}</select>
            <input class="chip-parte-custom" type="text" placeholder="Nombre..." style="display:none">
            <input class="chip-parte-fecha-inp" type="date" value="${todayIso()}">
            <button class="btn-chip-save-parte btn-primary btn-sm">✓</button>
            <button class="btn-chip-cancel-parte btn-sm">✕</button>
          </div>
          <input type="text" class="chip-comment"
            data-op="${esc(op.id)}" data-op2="${esc(linkedOp?.id || '')}" data-person="${esc(a.person)}" data-stage="${esc(a.stage || '')}"
            value="${esc(a.comentario || '')}" placeholder="Qué hizo...">
          <div class="chip-footer-row">
            <button class="btn-add-chip-parte">+ Parte</button>
            ${a.stage && a.stage !== '_' ? (() => { const p = Etapas.plan(op, a.person, a.stage); return `<button class="btn-stage-inicio btn-sm btn-avanzar-etapa btn-chip-avanzar" data-op="${esc(op.id)}" data-op2="${esc(linkedOp?.id || '')}" data-person="${esc(a.person)}" data-stage="${esc(a.stage)}">⏭ Avanzar${p.mueve ? ' a ' + esc(Etapas.nombre(p.destino)) : ''}</button>`; })() : ''}
            <button class="btn-chip-remove" title="Borrar la asignación (se asignó por error)" data-op="${esc(op.id)}" data-op2="${esc(linkedOp?.id || '')}" data-person="${esc(a.person)}" data-stage="${esc(a.stage || '')}">✕</button>
          </div>
        </div>
      `;
    }).join('');

    const searchText = `${op.project || ''} ${op.noOp || ''} ${op.name || ''}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

    const op2Attr = ` data-op2="${esc(linkedOp?.id || '')}"`;

    return `
      <div class="asign-card ${isAssigned ? 'asign-row-assigned' : 'asign-row-empty'}" data-op-id="${esc(op.id)}" data-search="${esc(searchText)}">
        <div class="asign-card-hdr">
          <div class="asign-name">
            <div>
              ${op.noOp ? `<span class="asign-op-num">${esc(op.noOp)}</span> ` : ''}${esc(op.name)}
              ${linkedOp ? `<span class="asign-op-num">+ ${esc(linkedOp.noOp || '')}</span> ${esc(linkedOp.name)}` : ''}
              ${hasRepro ? '<span class="badge-reproceso-sm">Reproceso</span>' : ''}
              ${op.extra ? '<span class="badge-extra-sm">⭐ Extra</span>' : ''}
            </div>
            ${op.project ? `<div class="asign-proj-sub">${esc(op.project)}</div>` : ''}
            <label class="asign-extra-toggle" title="Marcar como Extra en ClickUp">
              <input type="checkbox" class="chk-extra" data-op="${esc(op.id)}"${op2Attr} ${op.extra ? 'checked' : ''}>
              Extra
            </label>
            ${linkedOp
              ? `<div class="asign-link-row">
                  <span class="asign-link-badge">🔗 Vinculada con ${esc(linkedOp.noOp || linkedOp.name)}</span>
                  <button class="btn-unlink-op" data-vinculo="${esc(vinculoId || '')}" title="Separar estas dos OPs">✕ Desvincular</button>
                </div>`
              : (linkOptions.length ? `
                <div class="asign-link-row">
                  <button class="btn-link-op" data-op="${esc(op.id)}">🔗 Vincular con otra OP</button>
                  <select class="asign-link-picker" data-op="${esc(op.id)}" style="display:none">
                    <option value="">— Elige la otra OP —</option>
                    ${linkOptions.map(o => `<option value="${esc(o.id)}">${esc(o.noOp || '')} ${esc(o.name)}</option>`).join('')}
                  </select>
                  <button class="btn-link-confirm btn-primary btn-sm" data-op="${esc(op.id)}" style="display:none">✓</button>
                  <button class="btn-link-cancel btn-sm" style="display:none">✕</button>
                </div>` : '')
            }
          </div>
          <div class="asign-card-right">
            ${statusInfo
              ? `<span class="status-badge ${statusInfo.cls}">${esc(statusInfo.label)}</span>`
              : (stage
                  ? `<span class="stage-pill-sm" style="color:${STAGE_COLORS[stage]}">${esc(STAGE_LABELS[stage])}</span>`
                  : '<span class="muted-txt">—</span>')}
            ${canAdvance ? `
              <button class="btn-stage-inicio btn-sm btn-avanzar-etapa"
                data-op="${esc(op.id)}"${op2Attr}
                data-stage="${esc(nextStage)}"
                data-person="${esc(nextPersonName)}"
                title="Pasar el plano a ${esc(Etapas.nombre(nextStage))}">
                ⏭ Avanzar a ${esc(Etapas.nombre(nextStage))}
              </button>
            ` : ''}
          </div>
        </div>
        ${opAssigns.length > 0 ? `<div class="asign-chips">${chips}</div>` : ''}
        <div class="asign-plano-row">
          <span class="asign-plano-icon">📐</span>
          <span class="asign-plano-lbl">Plano:</span>
          <select class="asign-plano-sel" data-op="${esc(op.id)}"${op2Attr}>
            <option value="">— Nadie —</option>
            ${ebanistas.map(n => `<option value="${esc(n)}" ${this._planosMap[op.id] === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}
          </select>
        </div>
        <div class="asign-card-add">
          <select class="asign-select asign-person" data-op="${esc(op.id)}">
            <option value="">— Agregar persona —</option>
            ${personOpts}
          </select>
          <select class="asign-select asign-stage" data-op="${esc(op.id)}" ${op.extra ? 'disabled' : ''}>
            ${op.extra ? `<option value="ebanisteria" selected>Ebanistería (auto — Extra)</option>` : stageOpts}
          </select>
          <input type="date" class="asign-date" data-op="${esc(op.id)}">
          <button class="btn-save-asign btn-primary btn-sm" data-op="${esc(op.id)}"${op2Attr}>✓</button>
          <button class="btn-complete-op btn-secondary btn-sm" data-op="${esc(op.id)}"${op2Attr} data-name="${esc(op.name)}">✔ Listo</button>
          <button class="btn-tiempos-asign btn-secondary btn-sm" data-op="${esc(op.id)}">⏱</button>
        </div>
        <div class="asign-subprocesos" id="asign-sub-${esc(op.id)}" style="display:none"></div>
      </div>
    `;
  },

  _bindSearch() {
    const searchInput = document.getElementById('asign-search');
    const filterBtn   = document.getElementById('asign-filter-btn');

    const applyFilters = () => {
      const q = normStr(searchInput?.value || '');
      document.querySelectorAll('.asign-card').forEach(card => {
        const matchSearch = !q || (card.dataset.search || '').includes(q);
        const matchFilter = !this._filterActive || card.classList.contains('asign-row-assigned');
        card.style.display = (matchSearch && matchFilter) ? '' : 'none';
      });
      document.querySelectorAll('.asign-group').forEach(group => {
        const anyVisible = [...group.querySelectorAll('.asign-card')].some(c => c.style.display !== 'none');
        group.style.display = anyVisible ? '' : 'none';
      });
    };

    searchInput?.addEventListener('input', applyFilters);

    filterBtn?.addEventListener('click', () => {
      this._filterActive = !this._filterActive;
      filterBtn.classList.toggle('asign-filter-on', this._filterActive);
      applyFilters();
    });

    if (this._filterActive || searchInput?.value) applyFilters();
  },

  _bindEvents(ops, ebanistas, fieldIds) {
    const rerender = () => this._rerender();

    // ── Extra toggle — syncs ClickUp's "Extra" checkbox field ──
    document.querySelectorAll('.chk-extra').forEach(chk => {
      chk.addEventListener('change', async () => {
        const opId    = chk.dataset.op;
        const opId2   = chk.dataset.op2 || null;
        const fieldId = fieldIds?.extra;
        const checked = chk.checked;

        if (!fieldId) {
          alert('Campo "Extra" no encontrado en ClickUp');
          chk.checked = !checked;
          return;
        }

        chk.disabled = true;
        try {
          const ids = [opId, opId2].filter(Boolean);
          await Promise.all(ids.map(id => PlantaAPI.setField(id, fieldId, checked)));
          for (const id of ids) {
            const op = App._data?.ops.find(o => o.id === id);
            if (op) op.extra = checked;
          }
          PlantaAPI.clearCache();
          rerender();
        } catch (e) {
          alert('Error al marcar Extra: ' + e.message);
          chk.checked = !checked;
          chk.disabled = false;
        }
      });
    });

    // ── Collapse/expand groups ────────────────────────────────
    document.querySelectorAll('.asign-group-hdr').forEach(hdr => {
      hdr.addEventListener('click', e => {
        if (e.target.closest('select, input, button')) return;
        const proj   = hdr.closest('.asign-group').dataset.proj;
        const bodyId = hdr.dataset.group;
        const body   = el(bodyId);
        const arrow  = hdr.querySelector('.proj-group-arrow');
        if (!body) return;
        if (this._collapsed.has(proj)) {
          this._collapsed.delete(proj);
          body.classList.remove('proj-group-collapsed');
          if (arrow) arrow.textContent = '▼';
        } else {
          this._collapsed.add(proj);
          body.classList.add('proj-group-collapsed');
          if (arrow) arrow.textContent = '▶';
        }
      });
    });

    // ── Plano holder ─────────────────────────────────────────
    document.querySelectorAll('.asign-plano-sel').forEach(sel => {
      sel.addEventListener('change', async () => {
        const opId    = sel.dataset.op;
        const opId2   = sel.dataset.op2 || null;
        const ids     = [opId, opId2].filter(Boolean);
        const persona = sel.value;
        for (const id of ids) {
          if (persona) {
            App._dbData.planos = App._dbData.planos.filter(p => p.op_id !== id);
            App._dbData.planos.push({ op_id: id, persona });
            this._planosMap[id] = persona;
            DB.setPlano(id, persona).catch(e => console.warn('[Asignacion] plano save:', e.message));
          } else {
            App._dbData.planos = App._dbData.planos.filter(p => p.op_id !== id);
            delete this._planosMap[id];
            DB.removePlano(id).catch(e => console.warn('[Asignacion] plano remove:', e.message));
          }
        }
        App.renderPanel();
      });
    });

    // ── Stage select → show sub-process checkboxes ────────────
    document.querySelectorAll('.asign-stage').forEach(sel => {
      sel.addEventListener('change', () => {
        const opId        = sel.dataset.op;
        const stageVal    = sel.value;
        const subContainer = document.getElementById(`asign-sub-${opId}`);
        if (!subContainer) return;
        const subs = STAGE_SUBPROCESOS[stageVal] || [];
        if (!subs.length) {
          subContainer.style.display = 'none';
          subContainer.innerHTML = '';
          return;
        }
        subContainer.style.display = 'flex';
        subContainer.innerHTML = `
          <span class="subpro-lbl">Subprocesos:</span>
          ${subs.map(s => `
            <label class="subpro-chk">
              <input type="checkbox" class="subpro-input" value="${esc(s.id)}">
              ${esc(s.label)}
            </label>
          `).join('')}
        `;
      });
    });

    // ── Add person (✓) ────────────────────────────────────────
    document.querySelectorAll('.btn-save-asign').forEach(btn => {
      btn.addEventListener('click', async () => {
        const opId  = btn.dataset.op;
        const opId2 = btn.dataset.op2 || null;
        const ids   = [opId, opId2].filter(Boolean);
        const card  = document.querySelector(`.asign-card[data-op-id="${opId}"]`);
        if (!card) return;
        const op     = App._data?.ops.find(o => o.id === opId);
        const person = card.querySelector('.asign-person').value;
        // Extra items always go straight to Ebanistería, automatically
        const stage  = op?.extra ? 'ebanisteria' : card.querySelector('.asign-stage').value;
        const date   = card.querySelector('.asign-date').value;
        if (!person) return;

        // Collect sub-processes
        const subContainer = document.getElementById(`asign-sub-${opId}`);
        const checkedSubs  = [...(subContainer?.querySelectorAll('.subpro-input:checked') || [])]
          .map(c => c.value).join(',');

        // Upsert in local cache (by op+persona+stage) — linked OPs get the same assignment mirrored
        for (const id of ids) {
          App._dbData.asignaciones = App._dbData.asignaciones.filter(
            a => !(a.op_id === id && a.persona === person && a.etapa === (stage || '_'))
          );
          App._dbData.asignaciones.push({
            op_id: id, etapa: stage || '_', persona: person,
            fecha_asignacion: date || todayIso(), comentario: '',
            subprocesos: checkedSubs,
          });
        }

        App.renderPanel();
        rerender();

        try {
          await Promise.all(ids.map(async id => {
            await DB.setAsignacion(id, stage || '_', person, date || null, null);
            if (checkedSubs) {
              await DB.updateSubprocesos(id, stage || '_', person, checkedSubs)
                .catch(e => console.warn('[Asignacion] subprocesos column may not exist:', e.message));
            }
          }));
          const avisos = await Etapas.alAsignar(ids, stage, person, date, fieldIds);
          PlantaAPI.clearCache();
          App.renderPanel();
          Proyectos.render({ ...App._data, dbData: App._dbData });
          rerender();
          if (avisos.length) alert('La asignación quedó guardada, pero:\n• ' + avisos.join('\n• '));
        } catch (e) {
          console.error('[Asignacion] save failed:', e.message);
        }
      });
    });

    // ── Mark complete (✔ Listo) ───────────────────────────────
    document.querySelectorAll('.btn-complete-op').forEach(btn => {
      btn.addEventListener('click', () => {
        const opIds = [btn.dataset.op, btn.dataset.op2].filter(Boolean);
        App.openCompleteModal(opIds, btn.dataset.name, ebanistas);
      });
    });

    // ── ⏱ Tiempos ─────────────────────────────────────────────
    document.querySelectorAll('.btn-tiempos-asign').forEach(btn => {
      btn.addEventListener('click', () => {
        const op = App._data?.ops.find(o => o.id === btn.dataset.op);
        if (op) Tiempos.open(op);
      });
    });

    // ── Chip comment save ────────────────────────────────────
    document.querySelectorAll('.chip-comment').forEach(input => {
      input.addEventListener('change', async () => {
        const opId      = input.dataset.op;
        const opId2     = input.dataset.op2 || null;
        const ids       = [opId, opId2].filter(Boolean);
        const person    = input.dataset.person;
        const stage     = input.dataset.stage;
        const comentario = input.value;
        try {
          for (const id of ids) {
            const row = App._dbData.asignaciones.find(
              a => a.op_id === id && a.persona === person && a.etapa === stage
            );
            if (row) {
              row.comentario = comentario;
              await DB.setAsignacion(id, row.etapa, person, row.fecha_asignacion, comentario);
            }
          }
        } catch (e) {
          console.error('[Asignacion] comment save:', e.message);
        }
      });
    });

    // ── Recuadro: ⏭ Avanzar (termina la persona) y ✕ (borrar por error) ──
    const enRecuadro = (selector, accion) => {
      document.querySelectorAll('#asignacion-body ' + selector).forEach(btn => {
        btn.addEventListener('click', async () => {
          const ids = [btn.dataset.op, btn.dataset.op2].filter(Boolean);
          btn.disabled = true;
          try {
            if (await accion(ids, btn.dataset.person, btn.dataset.stage)) Etapas.pintarTodo();
            else btn.disabled = false;
          } catch (e) {
            alert('No se pudo: ' + e.message);
            Etapas.pintarTodo();
          }
        });
      });
    };
    enRecuadro('.btn-chip-avanzar', (ids, p, e) => Etapas.terminar(ids, p, e, fieldIds));
    enRecuadro('.btn-chip-remove',  (ids, p, e) => Etapas.borrar(ids, p, e));

    // ── ⏭ Avanzar: cambia el estado a la etapa siguiente ────────
    document.querySelectorAll('.btn-avanzar-etapa:not(.btn-chip-avanzar)').forEach(btn => {
      btn.addEventListener('click', async () => {
        const ids  = [btn.dataset.op, btn.dataset.op2].filter(Boolean);
        const orig = btn.textContent;
        let quien = btn.dataset.person || '';
        if (btn.dataset.stage === 'pintura') {
          const op1 = Etapas.op(ids[0]);
          const r = await Etapas.elegirPintor('Pasar ' + ((op1 && (op1.noOp || op1.name)) || 'el plano') + ' a Pintura.', op1, fieldIds, quien);
          if (!r) return;
          quien = r.pintor;
        }
        btn.textContent = '...'; btn.disabled = true;
        try {
          await Etapas.avanzar(ids, btn.dataset.stage, quien, fieldIds);
          PlantaAPI.clearCache();
          App.renderPanel();
          Proyectos.render({ ...App._data, dbData: App._dbData });
          rerender();
        } catch (e) {
          alert('No se pudo avanzar: ' + e.message);
          btn.textContent = orig; btn.disabled = false;
        }
      });
    });

    // ── Partes desde Asignación ───────────────────────────────

    document.querySelectorAll('.btn-add-chip-parte').forEach(btn => {
      btn.addEventListener('click', () => {
        const chip = btn.closest('.asign-chip');
        const form = chip.querySelector('.chip-partes-add-form');
        const showing = form.style.display !== 'none';
        form.style.display = showing ? 'none' : 'flex';
      });
    });

    document.querySelectorAll('.chip-parte-sel').forEach(sel => {
      sel.addEventListener('change', () => {
        const form   = sel.closest('.chip-partes-add-form');
        const custom = form.querySelector('.chip-parte-custom');
        custom.style.display = sel.value === '_otro' ? '' : 'none';
        if (sel.value === '_otro') custom.focus();
      });
    });

    document.querySelectorAll('.btn-chip-cancel-parte').forEach(btn => {
      btn.addEventListener('click', () => {
        btn.closest('.chip-partes-add-form').style.display = 'none';
      });
    });

    document.querySelectorAll('.btn-chip-save-parte').forEach(btn => {
      btn.addEventListener('click', async () => {
        const form   = btn.closest('.chip-partes-add-form');
        const sel    = form.querySelector('.chip-parte-sel');
        const custom = form.querySelector('.chip-parte-custom');
        const fecha  = form.querySelector('.chip-parte-fecha-inp');
        const nombre = sel.value === '_otro' ? custom.value.trim() : sel.value;
        if (!nombre) { (sel.value === '_otro' ? custom : sel).focus(); return; }

        const orig = btn.textContent; btn.textContent = '...'; btn.disabled = true;
        try {
          const row = await DB.addParte({
            op_id:        form.dataset.opid,
            etapa:        form.dataset.stage,
            persona:      form.dataset.persona,
            nombre,
            fecha_inicio: fecha.value || todayIso(),
          });
          App._dbData.partes = App._dbData.partes || [];
          App._dbData.partes.push(row);
          App.renderPanel();
          rerender();
        } catch (e) {
          alert('Error al guardar parte: ' + e.message);
          btn.textContent = orig; btn.disabled = false;
        }
      });
    });

    document.querySelectorAll('.btn-chip-fin-parte').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id   = btn.dataset.id;
        const orig = btn.textContent; btn.textContent = '...'; btn.disabled = true;
        try {
          const today = todayIso();
          await DB.finParte(id, today);
          const p = (App._dbData.partes || []).find(p => p.id === id);
          if (p) p.fecha_fin = today;
          App.renderPanel();
          rerender();
        } catch (e) {
          alert('Error: ' + e.message);
          btn.textContent = orig; btn.disabled = false;
        }
      });
    });

    document.querySelectorAll('.btn-chip-del-parte').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm('¿Eliminar esta parte?')) return;
        try {
          await DB.deleteParte(btn.dataset.id);
          App._dbData.partes = (App._dbData.partes || []).filter(p => p.id !== btn.dataset.id);
          App.renderPanel();
          rerender();
        } catch (e) {
          alert('Error: ' + e.message);
        }
      });
    });

    // ── Vincular OP con otra (comparten un solo plano) ─────────
    document.querySelectorAll('.btn-link-op').forEach(btn => {
      btn.addEventListener('click', () => {
        const row = btn.closest('.asign-link-row');
        btn.style.display = 'none';
        row.querySelector('.asign-link-picker').style.display = '';
        row.querySelector('.btn-link-confirm').style.display  = '';
        row.querySelector('.btn-link-cancel').style.display   = '';
      });
    });

    document.querySelectorAll('.btn-link-cancel').forEach(btn => {
      btn.addEventListener('click', () => {
        const row = btn.closest('.asign-link-row');
        row.querySelector('.btn-link-op').style.display       = '';
        row.querySelector('.asign-link-picker').style.display = 'none';
        row.querySelector('.btn-link-confirm').style.display  = 'none';
        btn.style.display = 'none';
      });
    });

    document.querySelectorAll('.btn-link-confirm').forEach(btn => {
      btn.addEventListener('click', async () => {
        const row    = btn.closest('.asign-link-row');
        const picker = row.querySelector('.asign-link-picker');
        const opId   = btn.dataset.op;
        const opId2  = picker.value;
        if (!opId2) { alert('Elige la otra OP'); return; }

        const orig = btn.textContent; btn.textContent = '...'; btn.disabled = true;
        try {
          const row2 = await DB.addVinculo(opId, opId2);
          App._dbData.vinculos = App._dbData.vinculos || [];
          App._dbData.vinculos.push(row2);
          rerender();
        } catch (e) {
          alert('Error al vincular: ' + e.message);
          btn.textContent = orig; btn.disabled = false;
        }
      });
    });

    document.querySelectorAll('.btn-unlink-op').forEach(btn => {
      btn.addEventListener('click', async () => {
        const vinculoId = btn.dataset.vinculo;
        if (!vinculoId) return;
        if (!confirm('¿Separar estas dos OPs? Cada una volverá a mostrarse por separado.')) return;

        const orig = btn.textContent; btn.textContent = '...'; btn.disabled = true;
        try {
          await DB.removeVinculo(vinculoId);
          App._dbData.vinculos = (App._dbData.vinculos || []).filter(v => v.id !== vinculoId);
          rerender();
        } catch (e) {
          alert('Error al desvincular: ' + e.message);
          btn.textContent = orig; btn.disabled = false;
        }
      });
    });
  },
};
