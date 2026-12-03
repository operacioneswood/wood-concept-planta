// ─────────────────────────────────────────────────────────────
// js/panel.js — Panel tab: per-person workload overview
// ─────────────────────────────────────────────────────────────

const Panel = {
  _fieldIds:       {},
  _planosMap:      {},
  _personasMap:    {},
  _stageStatusMap: {},
  _sub:            'personal',   // 'personal' | 'reprocesos' | 'muestras'
  _subOk:          false,

  // Pestañas del Panel: "Personal" (lo de siempre), "Reprocesos" y "Muestras", más el botón Actualizaciones.
  _initSubtabs() {
    if (this._subOk) return;
    this._subOk = true;
    document.querySelectorAll('#panel-subtabs .cron-subtab').forEach(b => {
      b.addEventListener('click', () => { this._sub = b.dataset.psub; this._applySub(); });
    });
    el('btn-novedades')?.addEventListener('click', () => Novedades.open());
  },

  _applySub() {
    const rep = this._sub === 'reprocesos';
    const mue = this._sub === 'muestras';
    document.querySelectorAll('#panel-subtabs .cron-subtab').forEach(b => b.classList.toggle('active', b.dataset.psub === this._sub));
    el('panel-metrics').style.display  = rep || mue ? 'none' : '';
    el('panel-body').style.display     = rep || mue ? 'none' : '';
    el('panel-repro').style.display    = rep ? '' : 'none';
    el('panel-muestras').style.display = mue ? '' : 'none';
    if (rep) Reprocesos.mount(el('panel-repro'), { ops: [...(App._data?.ops || []), ...(App._data?.opsEmpaque || [])] });
    if (mue) Muestras.mount(el('panel-muestras'));
  },

  render({ ops, ebanistas, dbData, fieldIds }) {
    this._initSubtabs();
    Reprocesos.refresh();   // mantiene al día el contador de reprocesos abiertos
    Muestras.refresh();     // y el de muestras abiertas
    this._fieldIds       = fieldIds || {};
    this._planosMap      = App.buildPlanosMap(dbData);
    this._stageStatusMap = App.buildStageStatusMap(ops);
    const assignments = App.buildAssignments(dbData);
    const personasMap = App.buildPersonasMap(dbData);
    this._personasMap = personasMap;

    const personData = ebanistas.map(name => {
      const role  = personasMap[name] || 'ebanista';
      const myOps = [...ops, ...(App._data?.opsEmpaque || [])].filter(op => (assignments[op.id] || []).some(a => a.person === name));
      return { name, role, myOps };
    });

    const ebanistasData    = personData.filter(p => p.role === 'ebanista');
    const pintoresData     = personData.filter(p => p.role === 'pintor');
    const contratistasData = personData.filter(p => p.role === 'contratista');
    const unknownData      = personData.filter(p => !personasMap[p.name]);

    const plantaPeople  = [...ebanistasData, ...pintoresData, ...(ebanistasData.length ? [] : unknownData)];
    const unassignedOps = ops.filter(op => !(assignments[op.id]?.length > 0));
    const noWorkPeople  = plantaPeople.filter(p => p.myOps.length === 0);

    el('panel-metrics').innerHTML = `
      <div class="metric-card">
        <div class="metric-val">${ops.length}</div>
        <div class="metric-lbl">OPs activos</div>
      </div>
      <div class="metric-card">
        <div class="metric-val">${plantaPeople.length}</div>
        <div class="metric-lbl">Personal planta</div>
      </div>
      <div class="metric-card ${unassignedOps.length > 0 ? 'metric-warn' : ''}">
        <div class="metric-val">${unassignedOps.length}</div>
        <div class="metric-lbl">Sin asignar</div>
      </div>
      <div class="metric-card ${noWorkPeople.length > 0 ? 'metric-alert' : ''}">
        <div class="metric-val">${noWorkPeople.length}</div>
        <div class="metric-lbl">Sin trabajo</div>
      </div>
    `;

    const noWorkNames = noWorkPeople.map(p => esc(p.name)).join(', ');
    el('panel-body').innerHTML = `
      ${noWorkPeople.length ? `<div class="panel-alert-banner">⚠ Sin asignación: ${noWorkNames}</div>` : ''}
      ${this._renderSection('Ebanistas', ebanistasData.length ? ebanistasData : unknownData, assignments)}
      ${contratistasData.length ? this._renderSection('Contratistas', contratistasData, assignments) : ''}
      ${pintoresData.length     ? this._renderSection('Pintores', pintoresData, assignments) : ''}
      ${ops.length === 0 ? '<div class="empty-state"><div class="empty-icon">🏭</div><p>Sin OPs activos en planta.</p><p class="muted">Verifica la conexión en ⚙ Configuración.</p></div>' : ''}
    `;

    this._bindMove();
    this._bindActions();
    this._bindPartes();
    if (this._sub === 'reprocesos') this._applySub();   // refresca la lista de reprocesos con las OPs actuales
  },

  _renderSection(title, people, assignments) {
    if (!people.length) return '';
    return `
      <div class="panel-section">
        <div class="panel-section-hdr">${esc(title)}</div>
        <div class="panel-table">
          <div class="panel-table-head">
            <div>Persona</div>
            <div>Tareas asignadas</div>
          </div>
          ${people.map(p => this._renderRow(p, assignments)).join('')}
        </div>
      </div>
    `;
  },

  _renderRow({ name, role, myOps }, assignments) {
    const noWork = myOps.length === 0;

    const savedOrder = this._getOrder(name);
    const orderedOps = savedOrder.length
      ? [...myOps].sort((a, b) => {
          const ai = savedOrder.indexOf(a.id);
          const bi = savedOrder.indexOf(b.id);
          return (ai === -1 ? 9999 : ai) - (bi === -1 ? 9999 : bi);
        })
      : myOps;

    const orderedGroups = App.groupLinkedOps(orderedOps, App._dbData);

    const taskList = orderedGroups.map((group, idx) => {
      const op       = group.ops[0];
      const linkedOp = group.ops[1] || null;
      const op2Attr  = ` data-op2="${esc(linkedOp?.id || '')}"`;
      const personAssigns = (assignments[op.id] || []).filter(x => x.person === name);

      // Earliest assignment date for this person+OP
      const assignDate = personAssigns.reduce((earliest, a) => {
        if (!a.estimatedDate) return earliest;
        return (!earliest || a.estimatedDate < earliest) ? a.estimatedDate : earliest;
      }, null);
      const assignDateFmt = assignDate ? fmtDate(isoToDate(assignDate)) : null;

      const stageInfos = personAssigns.map(a => {
        const stageId    = a.stage && a.stage !== '_' && a.stage !== 'reproceso' ? a.stage : null;
        const stageLabel = stageId ? STAGE_LABELS[stageId] : null;
        const stageColor = stageId ? STAGE_COLORS[stageId] : null;
        const isContratistaEban = stageId === 'ebanisteria' && role === 'contratista';
        const inicioKey  = stageId
          ? (isContratistaEban ? 'inicioEbanisteria' : STAGE_INICIO[stageId])
          : null;
        const finKey     = stageId
          ? (isContratistaEban ? 'finEbanisteria' : STAGE_FIN[stageId])
          : null;
        const stageStarted = inicioKey && op[inicioKey];
        const stageClosed  = finKey && op[finKey];
        const fieldId      = finKey ? (this._fieldIds[finKey] || '') : '';
        const showCerrar   = stageStarted && !stageClosed && fieldId;

        // Next stage — lets the user advance without being forced to close the current one first
        const opAssigns  = assignments[op.id] || [];
        const stageIdx   = stageId ? STAGE_IDS.indexOf(stageId) : -1;
        const nextStage  = stageIdx >= 0 && stageIdx < STAGE_IDS.length - 1 ? STAGE_IDS[stageIdx + 1] : null;
        const nextAssign     = nextStage ? opAssigns.find(a2 => a2.stage === nextStage) : null;
        const nextPersonName = nextAssign?.person || '';
        const nextIsContratista = this._personasMap[nextPersonName] === 'contratista'
          || CONTRATISTAS_CONOCIDOS.has(nextPersonName.toLowerCase());
        const nextIsContratistaEban = nextStage === 'ebanisteria' && nextIsContratista;
        // Advancing into Pintura marks the handoff date (Entrega Pintura), not
        // Inicio Pintura — that one is only set when painting actually begins.
        const nextInicioKey = nextStage
          ? (nextIsContratistaEban ? 'inicioEbanisteria' : (nextStage === 'pintura' ? 'entregaPintura' : STAGE_INICIO[nextStage]))
          : null;
        const nextStatusRaw = nextStage ? (this._stageStatusMap[nextStage] || null) : null;
        // Available regardless of whether the current stage has started — lets
        // the user skip a stage entirely instead of just advancing past an
        // already-open one.
        const canAdvance = nextStage && nextInicioKey && !op[nextInicioKey];

        // Sub-process labels for this stage
        const subsList   = (a.subprocesos || '').split(',').filter(Boolean);
        const subsLabels = subsList.map(id => subproLabel(id));

        return {
          stageId, stageLabel, stageColor, finKey, fieldId, showCerrar, subsLabels,
          canAdvance, nextStage, nextInicioKey, nextStatusRaw, nextIsContratista, nextPersonName,
        };
      });

      const pills = stageInfos
        .filter(s => s.stageLabel)
        .map(s => {
          const subsHtml = s.subsLabels.length
            ? `<span class="panel-subs-lbl">${s.subsLabels.map(esc).join(', ')}</span>`
            : '';
          return `<span class="stage-pill-sm" style="color:${s.stageColor}">${esc(s.stageLabel)}</span>${subsHtml}`;
        })
        .join('');

      const finBtns = stageInfos
        .filter(s => s.stageId)
        .map(s => `
          <button class="panel-btn-fin"
            data-op="${esc(op.id)}"${op2Attr}
            data-person="${esc(name)}"
            data-stage="${esc(s.stageId)}">■ Fin${stageInfos.length > 1 ? ' ' + esc(s.stageLabel) : ''}</button>
        `).join('');

      const cerrarBtns = stageInfos
        .filter(s => s.showCerrar)
        .map(s => `
          <button class="panel-btn-cerrar"
            data-op="${esc(op.id)}"${op2Attr}
            data-stage="${esc(s.stageId)}"
            data-fieldid="${esc(s.fieldId)}"
            data-datekey="${esc(s.finKey)}">✓ Cerrar${stageInfos.length > 1 ? ' ' + esc(s.stageLabel) : ''}</button>
        `).join('');

      const avanzarBtns = stageInfos
        .filter(s => s.canAdvance)
        .map(s => `
          <button class="panel-btn-avanzar"
            data-op="${esc(op.id)}"${op2Attr}
            data-stage="${esc(s.nextStage)}"
            data-iniciokey="${esc(s.nextInicioKey || '')}"
            data-newstatus="${esc(s.nextStatusRaw || '')}"
            data-iscontratista="${s.nextIsContratista ? '1' : '0'}"
            data-person="${esc(s.nextPersonName)}"
            title="Avanzar a ${esc(STAGE_LABELS[s.nextStage])} sin cerrar ${esc(s.stageLabel)} — puedes cerrarla después"
            >⏭ Avanzar a ${esc(STAGE_LABELS[s.nextStage])}</button>
        `).join('');

      // ── Reproceso pill + buttons ────────────────────────────────
      const hasReproAssign  = personAssigns.some(a => a.stage === 'reproceso');
      const reproFinFieldId = hasReproAssign ? (this._fieldIds['finReproceso'] || '') : '';
      const reproOpen       = hasReproAssign && op.inicioReproceso && !op.finReproceso;
      const reproPill       = hasReproAssign
        ? `<span class="stage-pill-sm stage-pill-repro">⚠ Reproceso</span>`
        : '';
      const reproBtns = hasReproAssign ? `
        <button class="panel-btn-fin"
          data-op="${esc(op.id)}"${op2Attr} data-person="${esc(name)}" data-stage="reproceso">■ Fin</button>
        ${reproOpen && reproFinFieldId ? `
          <button class="panel-btn-fin-repro"
            data-op="${esc(op.id)}"${op2Attr} data-person="${esc(name)}"
            data-fieldid="${esc(reproFinFieldId)}">✓ Fin Reproceso</button>
        ` : ''}
      ` : '';

      const isFirst = idx === 0;
      const isLast  = idx === orderedGroups.length - 1;

      return `
        <div class="panel-task-row ${isFirst ? 'panel-task-current' : ''}"
             data-person="${esc(name)}"
             data-opid="${esc(op.id)}">
          <div class="panel-move-btns">
            <button class="panel-move-btn" data-dir="up" data-person="${esc(name)}" data-opid="${esc(op.id)}" ${isFirst ? 'disabled' : ''}>▲</button>
            <button class="panel-move-btn" data-dir="dn" data-person="${esc(name)}" data-opid="${esc(op.id)}" ${isLast  ? 'disabled' : ''}>▼</button>
          </div>
          ${op.noOp    ? `<span class="panel-op-num">${esc(op.noOp)}</span>` : ''}
          ${op.project ? `<span class="panel-proj-lbl">${esc(op.project)}</span>` : ''}
          <span class="panel-task-name">${esc(op.name)}${linkedOp ? ` <span class="panel-link-lbl">🔗 + ${esc(linkedOp.noOp || linkedOp.name)}</span>` : ''}</span>
          ${assignDateFmt ? `<span class="panel-assign-date">Asig. ${assignDateFmt}</span>` : ''}
          ${this._planosMap[op.id] ? `<span class="panel-plano-lbl">📐 ${esc(this._planosMap[op.id])}</span>` : ''}
          ${pills}${reproPill}${op.extra ? '<span class="badge-extra-sm">⭐ Extra</span>' : ''}
          ${this._renderPartes(op.id, name, stageInfos)}
          <div class="panel-task-actions">
            ${finBtns}
            ${cerrarBtns}
            ${avanzarBtns}
            ${reproBtns}
          </div>
        </div>
      `;
    }).join('');

    return `
      <div class="panel-row ${noWork ? 'panel-row-alert' : ''}">
        <div class="panel-person">
          ${noWork ? '<span class="alert-dot-red"></span>' : ''}
          <span>${esc(name)}</span>
          ${myOps.length > 0 ? `<span class="panel-op-count">${myOps.length}</span>` : ''}
        </div>
        <div class="panel-tasks-col">
          ${noWork ? '<span class="muted-txt">Sin asignación</span>' : taskList}
        </div>
      </div>
    `;
  },

  // ── Partes (sub-components) ───────────────────────────────

  _fmtParte(iso) {
    if (!iso) return '';
    const d = new Date(iso + 'T12:00:00');
    const M = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
    return `${d.getDate()} ${M[d.getMonth()]}`;
  },

  _renderPartes(opId, persona, stageInfos) {
    const partes  = (App._dbData?.partes || []).filter(p => p.op_id === opId && p.persona === persona);
    const stage   = stageInfos.find(s => s.stageId)?.stageId || '_';
    const active  = partes.filter(p => !p.fecha_fin);
    const done    = partes.filter(p => !!p.fecha_fin);

    const activeRows = active.map(p => `
      <span class="parte-tag" data-id="${esc(p.id)}">
        <span class="parte-tag-nombre">${esc(p.nombre)}</span>
        <span class="parte-tag-fecha">${this._fmtParte(p.fecha_inicio)}</span>
        <button class="btn-fin-parte" data-id="${esc(p.id)}" title="Marcar fin hoy">✓ Fin</button>
        <button class="btn-del-parte" data-id="${esc(p.id)}" title="Eliminar">✕</button>
      </span>`).join('');

    const doneRows = done.map(p => {
      const days = p.fecha_inicio && p.fecha_fin
        ? Math.round((new Date(p.fecha_fin) - new Date(p.fecha_inicio)) / 86400000)
        : null;
      return `
        <span class="parte-tag parte-tag-done" data-id="${esc(p.id)}">
          <span class="parte-tag-nombre">${esc(p.nombre)}</span>
          <span class="parte-tag-fecha">${this._fmtParte(p.fecha_inicio)} → ${this._fmtParte(p.fecha_fin)}${days !== null ? ` (${days}d)` : ''}</span>
          <button class="btn-del-parte" data-id="${esc(p.id)}" title="Eliminar">✕</button>
        </span>`;
    }).join('');

    const opts = PARTES_PREDEFINIDAS.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('') +
      `<option value="_otro">Otro...</option>`;

    return `
      <div class="partes-section" data-opid="${esc(opId)}" data-persona="${esc(persona)}" data-stage="${esc(stage)}">
        ${active.length || done.length ? `<div class="partes-list">${activeRows}${doneRows}</div>` : ''}
        <div class="partes-add-form" style="display:none">
          <select class="parte-sel">${opts}</select>
          <input class="parte-custom-inp" type="text" placeholder="Nombre..." style="display:none">
          <input class="parte-fecha-inp" type="date" value="${todayIso()}">
          <button class="btn-save-parte btn-primary btn-sm">✓</button>
          <button class="btn-cancel-parte btn-sm">✕</button>
        </div>
        <button class="btn-add-parte">+ Parte</button>
      </div>`;
  },

  _bindPartes() {
    const root = document.getElementById('panel-body');
    if (!root) return;

    root.querySelectorAll('.btn-add-parte').forEach(btn => {
      btn.addEventListener('click', () => {
        const form = btn.closest('.partes-section').querySelector('.partes-add-form');
        const showing = form.style.display !== 'none';
        form.style.display = showing ? 'none' : 'flex';
        btn.style.display  = showing ? '' : 'none';
      });
    });

    root.querySelectorAll('.parte-sel').forEach(sel => {
      sel.addEventListener('change', () => {
        const form   = sel.closest('.partes-add-form');
        const custom = form.querySelector('.parte-custom-inp');
        custom.style.display = sel.value === '_otro' ? '' : 'none';
        if (sel.value === '_otro') custom.focus();
      });
    });

    root.querySelectorAll('.btn-cancel-parte').forEach(btn => {
      btn.addEventListener('click', () => {
        const section = btn.closest('.partes-section');
        section.querySelector('.partes-add-form').style.display = 'none';
        section.querySelector('.btn-add-parte').style.display   = '';
      });
    });

    root.querySelectorAll('.btn-save-parte').forEach(btn => {
      btn.addEventListener('click', async () => {
        const form    = btn.closest('.partes-add-form');
        const section = form.closest('.partes-section');
        const sel     = form.querySelector('.parte-sel');
        const custom  = form.querySelector('.parte-custom-inp');
        const fecha   = form.querySelector('.parte-fecha-inp');
        const nombre  = sel.value === '_otro' ? custom.value.trim() : sel.value;
        if (!nombre) { custom.focus(); return; }

        const orig = btn.textContent; btn.textContent = '...'; btn.disabled = true;
        try {
          const row = await DB.addParte({
            op_id:        section.dataset.opid,
            etapa:        section.dataset.stage,
            persona:      section.dataset.persona,
            nombre,
            fecha_inicio: fecha.value || todayIso(),
          });
          App._dbData.partes = App._dbData.partes || [];
          App._dbData.partes.push(row);
          App.renderPanel();
        } catch (e) {
          alert('Error al guardar parte: ' + e.message);
          btn.textContent = orig; btn.disabled = false;
        }
      });
    });

    root.querySelectorAll('.btn-fin-parte').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id   = btn.dataset.id;
        const orig = btn.textContent; btn.textContent = '...'; btn.disabled = true;
        try {
          const today = todayIso();
          await DB.finParte(id, today);
          const p = (App._dbData.partes || []).find(p => p.id === id);
          if (p) p.fecha_fin = today;
          App.renderPanel();
        } catch (e) {
          alert('Error: ' + e.message);
          btn.textContent = orig; btn.disabled = false;
        }
      });
    });

    root.querySelectorAll('.btn-del-parte').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm('¿Eliminar esta parte?')) return;
        try {
          await DB.deleteParte(btn.dataset.id);
          App._dbData.partes = (App._dbData.partes || []).filter(p => p.id !== btn.dataset.id);
          App.renderPanel();
        } catch (e) {
          alert('Error: ' + e.message);
        }
      });
    });
  },

  // ── Order persistence ─────────────────────────────────────
  // Primary: in-memory map (survives auto-refresh re-renders).
  // Backup: localStorage (survives F5 / browser refresh).
  _orders: {},   // { [personName]: [opId, opId, ...] }

  _getOrder(name) {
    // In-memory takes priority — always up-to-date within the session
    if (this._orders[name]?.length) return this._orders[name];
    // Fallback to localStorage on first load
    try {
      const saved = JSON.parse(localStorage.getItem('wp_panel_order_' + name));
      if (Array.isArray(saved) && saved.length) {
        this._orders[name] = saved;   // warm the in-memory cache
        return saved;
      }
    } catch {}
    return [];
  },

  _setOrder(name, ids) {
    this._orders[name] = ids;         // always update in-memory
    try { localStorage.setItem('wp_panel_order_' + name, JSON.stringify(ids)); }
    catch (e) { console.warn('[Panel] order save failed:', e.message); }
  },

  // ── ▲/▼ move buttons ─────────────────────────────────────
  _bindMove() {
    document.querySelectorAll('.panel-move-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const dir    = btn.dataset.dir;
        const person = btn.dataset.person;
        const opid   = btn.dataset.opid;

        const container = btn.closest('.panel-tasks-col');
        if (!container) return;
        const allRows = [...container.querySelectorAll('.panel-task-row[data-opid]')];
        const ids     = allRows.map(r => r.dataset.opid);
        const idx     = ids.indexOf(opid);

        if (dir === 'up' && idx > 0) {
          [ids[idx - 1], ids[idx]] = [ids[idx], ids[idx - 1]];
        } else if (dir === 'dn' && idx < ids.length - 1) {
          [ids[idx], ids[idx + 1]] = [ids[idx + 1], ids[idx]];
        } else {
          return;
        }

        this._setOrder(person, ids);
        App.renderPanel();
      });
    });
  },

  // ── Fin / Cerrar actions ─────────────────────────────────
  _bindActions() {
    // ■ Fin — logs historial, removes assignment for that specific stage
    document.querySelectorAll('.panel-btn-fin').forEach(btn => {
      btn.addEventListener('click', async () => {
        const opId   = btn.dataset.op;
        const opId2  = btn.dataset.op2 || null;
        const ids    = [opId, opId2].filter(Boolean);
        const person = btn.dataset.person;
        const stage  = btn.dataset.stage;

        const orig = btn.textContent;
        btn.textContent = '...'; btn.disabled = true;

        try {
          const today      = todayIso();
          const inicioKey  = STAGE_INICIO[stage];

          for (const id of ids) {
            const op          = App._data?.ops.find(o => o.id === id);
            const fechaInicio = op?.[inicioKey] ? op[inicioKey].toISOString().slice(0, 10) : null;

            // Grab sub-processes from assignment before it's removed
            const assignRow   = App._dbData.asignaciones.find(a => a.op_id === id && a.persona === person && a.etapa === stage);
            const subprocesos = assignRow?.subprocesos || '';

            const histEntry = {
              op_id: id, etapa: stage, persona: person,
              fecha_inicio: fechaInicio, fecha_fin: today,
              es_reproceso: stage === 'reproceso', comentario: '', subprocesos,
            };
            App._dbData.historial = (App._dbData.historial || []).filter(
              h => !(h.op_id === id && h.etapa === stage && h.persona === person)
            );
            App._dbData.historial.unshift(histEntry);
            DB.upsertHistorial(histEntry).catch(e => console.warn('[Panel] historial:', e.message));

            App._dbData.asignaciones = App._dbData.asignaciones.filter(
              a => !(a.op_id === id && a.persona === person && a.etapa === stage)
            );
            DB.removeAsignacion(id, person, stage).catch(e => console.warn('[Panel] remove:', e.message));
          }

          App.renderPanel();
          Proyectos.render({ ...App._data, dbData: App._dbData });
          Asignacion._rerender();
        } catch (e) {
          alert('Error: ' + e.message);
          btn.textContent = orig; btn.disabled = false;
        }
      });
    });

    // ✓ Fin Reproceso — sets finReproceso in ClickUp + removes assignment
    document.querySelectorAll('.panel-btn-fin-repro').forEach(btn => {
      btn.addEventListener('click', async () => {
        const opId    = btn.dataset.op;
        const opId2   = btn.dataset.op2 || null;
        const ids     = [opId, opId2].filter(Boolean);
        const person  = btn.dataset.person;
        const fieldId = btn.dataset.fieldid;

        if (!confirm('¿Confirmar fin de Reproceso?\nEsto marcará la fecha en ClickUp y eliminará la asignación.')) return;

        const orig = btn.textContent;
        btn.textContent = '...'; btn.disabled = true;

        try {
          await Promise.all(ids.map(id => PlantaAPI.setField(id, fieldId, Date.now())));
          for (const id of ids) {
            const op = App._data?.ops.find(o => o.id === id);
            if (op) op.finReproceso = new Date();
            App._dbData.asignaciones = App._dbData.asignaciones.filter(
              a => !(a.op_id === id && a.persona === person && a.etapa === 'reproceso')
            );
            DB.removeAsignacion(id, person, 'reproceso').catch(e => console.warn('[Panel] repro remove:', e.message));
          }
          PlantaAPI.clearCache();

          App.renderPanel();
          Proyectos.render({ ...App._data, dbData: App._dbData });
          Asignacion._rerender();
        } catch (e) {
          alert('Error: ' + e.message);
          btn.textContent = orig; btn.disabled = false;
        }
      });
    });

    // ✓ Cerrar etapa — sets ClickUp fin date
    document.querySelectorAll('.panel-btn-cerrar').forEach(btn => {
      btn.addEventListener('click', async () => {
        const opId   = btn.dataset.op;
        const opId2  = btn.dataset.op2 || null;
        const ids    = [opId, opId2].filter(Boolean);
        const stage  = btn.dataset.stage;
        const fieldId = btn.dataset.fieldid;
        const dateKey = btn.dataset.datekey;
        const label  = STAGE_LABELS[stage] || stage;

        if (!confirm(`¿Confirmar cierre de ${label}?\nEsto marcará la fecha de fin en ClickUp.`)) return;

        const orig = btn.textContent;
        btn.textContent = '...'; btn.disabled = true;

        try {
          await Promise.all(ids.map(id => PlantaAPI.setField(id, fieldId, Date.now())));
          for (const id of ids) {
            const op = App._data?.ops.find(o => o.id === id);
            if (op) op[dateKey] = new Date();
          }
          PlantaAPI.clearCache();
          App.renderPanel();
          Proyectos.render({ ...App._data, dbData: App._dbData });
          Asignacion._rerender();
        } catch (e) {
          alert('Error al cerrar etapa: ' + e.message);
          btn.textContent = orig; btn.disabled = false;
        }
      });
    });

    // ⏭ Avanzar a la siguiente etapa — sin cerrar la actual
    document.querySelectorAll('.panel-btn-avanzar').forEach(btn => {
      btn.addEventListener('click', async () => {
        const opId    = btn.dataset.op;
        const opId2   = btn.dataset.op2 || null;
        const ids     = [opId, opId2].filter(Boolean);
        const stage   = btn.dataset.stage;
        const dateKey = btn.dataset.iniciokey;
        const fieldId = this._fieldIds[dateKey] || '';
        const op      = App._data?.ops.find(o => o.id === opId);

        if (!fieldId) { alert('Campo de inicio no encontrado en ClickUp'); return; }
        if (op?.[dateKey]) { return; }

        const orig = btn.textContent;
        btn.textContent = '...'; btn.disabled = true;

        try {
          await Promise.all(ids.map(id => PlantaAPI.setField(id, fieldId, Date.now())));
          for (const id of ids) {
            const o = App._data?.ops.find(x => x.id === id);
            if (o) o[dateKey] = new Date();
          }

          // For contratistas doing ebanistería, also fill the Ebanista dropdown
          if (btn.dataset.iscontratista === '1' && stage === 'ebanisteria') {
            const personName   = btn.dataset.person || '';
            const ebanistaOpts = this._fieldIds?.ebanistaOpts || {};
            const optId = ebanistaOpts[normStr(personName)];
            if (optId && this._fieldIds?.ebanista) {
              await Promise.all(ids.map(id => PlantaAPI.setField(id, this._fieldIds.ebanista, optId).catch(e =>
                console.warn('[Panel] No se pudo asignar ebanista dropdown:', e.message)
              )));
            }
          }
          // Advancing into Pintura with a known painter — fill the Pintor dropdown
          if (stage === 'pintura') {
            const personName = btn.dataset.person || '';
            const pintorOpts  = this._fieldIds?.pintorOpts || {};
            const optId = pintorOpts[normStr(personName)];
            if (optId && this._fieldIds?.pintor) {
              await Promise.all(ids.map(id => PlantaAPI.setField(id, this._fieldIds.pintor, optId).catch(e =>
                console.warn('[Panel] No se pudo asignar pintor dropdown:', e.message)
              )));
              for (const id of ids) {
                const o = App._data?.ops.find(x => x.id === id);
                if (o) o.pintor = personName;
              }
            }
          }
          // ⏭ Avanzar also moves the ClickUp task's actual status forward
          const newStatus = btn.dataset.newstatus;
          if (newStatus) {
            await Promise.all(ids.map(id => PlantaAPI.setStatus(id, newStatus).catch(e =>
              console.warn('[Panel] No se pudo actualizar el estado en ClickUp:', e.message)
            )));
            for (const id of ids) {
              const o = App._data?.ops.find(x => x.id === id);
              if (o) { o.statusRaw = newStatus; o.status = normStr(newStatus); }
            }
          }

          PlantaAPI.clearCache();
          App.renderPanel();
          Proyectos.render({ ...App._data, dbData: App._dbData });
          Asignacion._rerender();
        } catch (e) {
          alert('Error al avanzar etapa: ' + e.message);
          btn.textContent = orig; btn.disabled = false;
        }
      });
    });
  },
};
