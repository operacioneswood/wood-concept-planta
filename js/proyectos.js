// ─────────────────────────────────────────────────────────────
// js/proyectos.js — tiempos promedio que se muestran en la pestaña Rendimiento
// ─────────────────────────────────────────────────────────────

const Proyectos = {
  // Los tiempos promedio (por etapa, por parte y de reproceso) viven ahora en la pestaña Rendimiento.
  // La lista de proyectos con tarjetas ya no existe: los proyectos se ven en la pestaña "Proyectos" (la tabla nueva).
  render({ ops, dbData }) {
    const box = el('rendimiento-promedios');
    if (!box) return;
    ops = ops || [];
    const avgMap    = this._calcAverages(dbData?.tiempos || []);
    const partesAvg = this._calcPartesAverages(dbData?.partes || []);
    box.innerHTML = `
      ${Object.keys(avgMap).length ? this._renderAverages(avgMap, ops) : ''}
      ${Object.keys(partesAvg).length ? this._renderPartesAverages(partesAvg, ops) : ''}
      ${ops.length ? this._renderReprocesos(ops) : ''}
    `;
    this._bindAverages();
  },

  // ── Averages ─────────────────────────────────────────────────
  _calcAverages(allTiempos) {
    const sums = {};
    for (const t of allTiempos) {
      if (!t.fecha_inicio || !t.fecha_fin) continue;
      const start = new Date(`${t.fecha_inicio}T${t.hora_inicio || '00:00'}`);
      const end   = new Date(`${t.fecha_fin}T${t.hora_fin || '00:00'}`);
      const mins  = Math.round((end - start) / 60000);
      if (isNaN(mins) || mins <= 0) continue;
      if (!sums[t.etapa]) sums[t.etapa] = { total: 0, count: 0, items: [] };
      sums[t.etapa].total += mins;
      sums[t.etapa].count++;
      sums[t.etapa].items.push({ op_id: t.op_id, etapa: t.etapa, nombre_op: t.nombre_op, mins, fecha_inicio: t.fecha_inicio, hora_inicio: t.hora_inicio, fecha_fin: t.fecha_fin, hora_fin: t.hora_fin });
    }
    const result = {};
    for (const [etapa, s] of Object.entries(sums)) {
      s.items.sort((a, b) => b.mins - a.mins);
      result[etapa] = { avg: Math.round(s.total / s.count), count: s.count, items: s.items };
    }
    return result;
  },

  _renderAverages(avgMap, ops) {
    const noOpMap = {};
    for (const op of (ops || [])) noOpMap[op.id] = op.noOp || '';

    const renderItem = (label, color, { avg, count, items }, isSub) => {
      const rows = items.map(it => `
        <div class="prom-op-row">
          <div class="parte-row-display">
            ${noOpMap[it.op_id] ? `<span class="prom-op-num">${esc(noOpMap[it.op_id])}</span>` : ''}
            <span class="prom-op-name">${esc(it.nombre_op || '—')}</span>
            <span class="prom-op-dur">${this._fmtMins(it.mins)}</span>
            <button class="btn-tiempo-edit" title="Editar"
              data-opid="${esc(it.op_id)}" data-etapa="${esc(it.etapa)}" data-nombre="${esc(it.nombre_op || '')}">✏</button>
          </div>
          <div class="parte-row-edit" style="display:none">
            ${noOpMap[it.op_id] ? `<span class="prom-op-num">${esc(noOpMap[it.op_id])}</span>` : ''}
            <input type="date" class="tiempo-edit-fi" value="${esc(it.fecha_inicio || '')}">
            <input type="time" class="tiempo-edit-hi" value="${esc(it.hora_inicio || '08:00')}">
            <span class="parte-edit-arrow">→</span>
            <input type="date" class="tiempo-edit-ff" value="${esc(it.fecha_fin || '')}">
            <input type="time" class="tiempo-edit-hf" value="${esc(it.hora_fin || '17:00')}">
            <button class="btn-tiempo-save"
              data-opid="${esc(it.op_id)}" data-etapa="${esc(it.etapa)}" data-nombre="${esc(it.nombre_op || '')}">✓</button>
            <button class="btn-tiempo-cancel">✕</button>
          </div>
        </div>
      `).join('');
      return `
        <div class="prom-item ${isSub ? 'prom-item-sub' : ''}">
          <span class="prom-etapa" style="color:${color}">${isSub ? '↳ ' : ''}${esc(label)}</span>
          <span class="prom-val">${this._fmtMins(avg)}</span>
          <span class="prom-count">${count} OP${count !== 1 ? 's' : ''}</span>
          <button class="prom-expand-btn" title="Ver OPs individuales">▼ ver</button>
          <div class="prom-op-list" style="display:none">${rows}</div>
        </div>
      `;
    };

    const items = [];
    for (const ts of TIEMPO_STAGES) {
      if (avgMap[ts.id]) items.push(renderItem(ts.label, ts.color, avgMap[ts.id], false));
      for (const sub of (ts.subs || [])) {
        if (avgMap[sub.id]) items.push(renderItem(sub.label, ts.color, avgMap[sub.id], true));
      }
    }
    if (!items.length) return '';
    return `
      <div class="promedios-strip">
        <div class="promedios-hdr">📊 Tiempos promedio por etapa</div>
        <div class="promedios-grid">${items.join('')}</div>
      </div>
    `;
  },

  _renderReprocesos(ops) {
    const done = ops
      .filter(op => op.inicioReproceso && op.finReproceso)
      .map(op => ({
        opId: op.id, noOp: op.noOp, name: op.name,
        inicioReproceso: op.inicioReproceso, finReproceso: op.finReproceso,
        days: Math.round((op.finReproceso - op.inicioReproceso) / 86400000),
      }))
      .filter(r => r.days >= 0)
      .sort((a, b) => b.days - a.days);

    const active = ops
      .filter(op => op.inicioReproceso && !op.finReproceso)
      .map(op => ({
        opId: op.id, noOp: op.noOp, name: op.name,
        inicioReproceso: op.inicioReproceso, finReproceso: null,
        days: Math.round((Date.now() - op.inicioReproceso) / 86400000),
      }))
      .sort((a, b) => b.days - a.days);

    if (!done.length && !active.length) return '';

    const avg    = done.length ? done.reduce((s, r) => s + r.days, 0) / done.length : null;
    const avgFmt = avg !== null ? (avg % 1 === 0 ? `${avg}d` : `${avg.toFixed(1)}d`) : '—';
    const total  = done.length + active.length;

    const isoD = d => d ? `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}` : '';
    const rows = [
      ...active.map(r => `
        <div class="prom-op-row">
          <div class="parte-row-display">
            ${r.noOp ? `<span class="prom-op-num">${esc(r.noOp)}</span>` : ''}
            <span class="prom-op-name">${esc(r.name)}</span>
            <span class="prom-op-dur" style="color:var(--amber)">⏳ ${r.days}d en curso</span>
            <button class="btn-repro-edit" title="Editar" data-opid="${esc(r.opId)}" data-fi="${esc(isoD(r.inicioReproceso))}" data-ff="">✏</button>
          </div>
          <div class="parte-row-edit" style="display:none">
            ${r.noOp ? `<span class="prom-op-num">${esc(r.noOp)}</span>` : ''}
            <input type="date" class="repro-edit-fi" value="${esc(isoD(r.inicioReproceso))}">
            <span class="parte-edit-arrow">→</span>
            <input type="date" class="repro-edit-ff" value="" placeholder="Fin">
            <button class="btn-repro-save" data-opid="${esc(r.opId)}">✓</button>
            <button class="btn-repro-cancel">✕</button>
          </div>
        </div>`),
      ...done.map(r => `
        <div class="prom-op-row">
          <div class="parte-row-display">
            ${r.noOp ? `<span class="prom-op-num">${esc(r.noOp)}</span>` : ''}
            <span class="prom-op-name">${esc(r.name)}</span>
            <span class="prom-op-dur">✓ ${r.days}d</span>
            <button class="btn-repro-edit" title="Editar" data-opid="${esc(r.opId)}" data-fi="${esc(isoD(r.inicioReproceso))}" data-ff="${esc(isoD(r.finReproceso))}">✏</button>
          </div>
          <div class="parte-row-edit" style="display:none">
            ${r.noOp ? `<span class="prom-op-num">${esc(r.noOp)}</span>` : ''}
            <input type="date" class="repro-edit-fi" value="${esc(isoD(r.inicioReproceso))}">
            <span class="parte-edit-arrow">→</span>
            <input type="date" class="repro-edit-ff" value="${esc(isoD(r.finReproceso))}">
            <button class="btn-repro-save" data-opid="${esc(r.opId)}">✓</button>
            <button class="btn-repro-cancel">✕</button>
          </div>
        </div>`),
    ].join('');

    return `
      <div class="promedios-strip">
        <div class="promedios-hdr">⚠ Tiempos de reproceso</div>
        <div class="promedios-grid">
          <div class="prom-item">
            <span class="prom-etapa" style="color:#713f12">Reproceso</span>
            <span class="prom-val">${avgFmt}</span>
            <span class="prom-count">${total} OP${total !== 1 ? 's' : ''}${active.length ? ` · ${active.length} en curso` : ''}</span>
            <button class="prom-expand-btn">▼ ver</button>
            <div class="prom-op-list" style="display:none">${rows}</div>
          </div>
        </div>
      </div>
    `;
  },

  _calcPartesAverages(partes) {
    const sums = {};
    for (const p of partes) {
      if (!p.fecha_inicio || !p.fecha_fin) continue;
      const days = Math.round((new Date(p.fecha_fin) - new Date(p.fecha_inicio)) / 86400000);
      if (isNaN(days) || days < 0) continue;
      if (!sums[p.nombre]) sums[p.nombre] = { total: 0, count: 0, items: [] };
      sums[p.nombre].total += days;
      sums[p.nombre].count++;
      sums[p.nombre].items.push({ id: p.id, op_id: p.op_id, persona: p.persona, days, fecha_inicio: p.fecha_inicio, fecha_fin: p.fecha_fin });
    }
    const result = {};
    for (const [nombre, s] of Object.entries(sums)) {
      s.items.sort((a, b) => b.days - a.days);
      result[nombre] = { avg: s.total / s.count, count: s.count, items: s.items };
    }
    return result;
  },

  _renderPartesAverages(avgMap, ops) {
    const noOpMap = {};
    for (const op of (ops || [])) noOpMap[op.id] = op.noOp || '';

    const items = Object.entries(avgMap)
      .sort((a, b) => b[1].count - a[1].count)
      .map(([nombre, { avg, count, items }]) => {
        const avgFmt = Number.isInteger(avg) ? `${avg}d` : `${avg.toFixed(1)}d`;
        const rows = items.map(it => `
          <div class="prom-op-row" data-parte-id="${esc(it.id)}">
            <div class="parte-row-display">
              ${noOpMap[it.op_id] ? `<span class="prom-op-num">${esc(noOpMap[it.op_id])}</span>` : ''}
              <span class="prom-op-name">${esc(it.persona || '—')}</span>
              <span class="prom-op-dur">${it.days}d</span>
              <button class="btn-parte-edit" data-id="${esc(it.id)}" title="Editar fechas">✏</button>
            </div>
            <div class="parte-row-edit" style="display:none">
              ${noOpMap[it.op_id] ? `<span class="prom-op-num">${esc(noOpMap[it.op_id])}</span>` : ''}
              <span class="prom-op-name">${esc(it.persona || '—')}</span>
              <input type="date" class="parte-edit-inicio" value="${esc(it.fecha_inicio || '')}" title="Inicio">
              <span class="parte-edit-arrow">→</span>
              <input type="date" class="parte-edit-fin" value="${esc(it.fecha_fin || '')}" title="Fin">
              <button class="btn-parte-save" data-id="${esc(it.id)}">✓</button>
              <button class="btn-parte-cancel">✕</button>
            </div>
          </div>
        `).join('');
        return `
          <div class="prom-item">
            <span class="prom-etapa">🪵 ${esc(nombre)}</span>
            <span class="prom-val">${avgFmt}</span>
            <span class="prom-count">${count} parte${count !== 1 ? 's' : ''}</span>
            <button class="prom-expand-btn" title="Ver registros individuales">▼ ver</button>
            <div class="prom-op-list" style="display:none">${rows}</div>
          </div>
        `;
      });

    return `
      <div class="promedios-strip">
        <div class="promedios-hdr">🪵 Tiempos promedio por parte</div>
        <div class="promedios-grid">${items.join('')}</div>
      </div>
    `;
  },

  _bindAverages() {
    document.querySelectorAll('.prom-expand-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const list   = btn.nextElementSibling;
        const isOpen = list.style.display !== 'none';
        list.style.display = isOpen ? 'none' : '';
        btn.textContent    = isOpen ? '▼ ver' : '▲ ocultar';
      });
    });

    // ── Edición tiempos por etapa ─────────────────────────────
    document.querySelectorAll('.btn-tiempo-edit').forEach(btn => {
      btn.addEventListener('click', () => {
        const row = btn.closest('.prom-op-row');
        row.querySelector('.parte-row-display').style.display = 'none';
        row.querySelector('.parte-row-edit').style.display    = '';
      });
    });

    document.querySelectorAll('.btn-tiempo-cancel').forEach(btn => {
      btn.addEventListener('click', () => {
        const row = btn.closest('.prom-op-row');
        row.querySelector('.parte-row-edit').style.display    = 'none';
        row.querySelector('.parte-row-display').style.display = '';
      });
    });

    document.querySelectorAll('.btn-tiempo-save').forEach(btn => {
      btn.addEventListener('click', async () => {
        const row    = btn.closest('.prom-op-row');
        const edit   = row.querySelector('.parte-row-edit');
        const opId   = btn.dataset.opid;
        const etapa  = btn.dataset.etapa;
        const nombre = btn.dataset.nombre;
        const fi     = edit.querySelector('.tiempo-edit-fi').value;
        const hi     = edit.querySelector('.tiempo-edit-hi').value;
        const ff     = edit.querySelector('.tiempo-edit-ff').value;
        const hf     = edit.querySelector('.tiempo-edit-hf').value;
        if (!fi || !ff) { alert('Ingresa fecha inicio y fin.'); return; }

        const orig = btn.textContent;
        btn.textContent = '...'; btn.disabled = true;
        try {
          await DB.upsertTiempo({ op_id: opId, nombre_op: nombre, etapa, fecha_inicio: fi, hora_inicio: hi, fecha_fin: ff, hora_fin: hf });
          const idx = (App._dbData.tiempos || []).findIndex(t => t.op_id === opId && t.etapa === etapa);
          const updated = { op_id: opId, nombre_op: nombre, etapa, fecha_inicio: fi, hora_inicio: hi, fecha_fin: ff, hora_fin: hf };
          if (idx !== -1) App._dbData.tiempos[idx] = { ...App._dbData.tiempos[idx], ...updated };
          else App._dbData.tiempos.push(updated);
          App.rerender();
        } catch (e) {
          alert('Error: ' + e.message);
          btn.textContent = orig; btn.disabled = false;
        }
      });
    });

    // ── Edición tiempos de reproceso (ClickUp) ────────────────
    document.querySelectorAll('.btn-repro-edit').forEach(btn => {
      btn.addEventListener('click', () => {
        const row = btn.closest('.prom-op-row');
        row.querySelector('.parte-row-display').style.display = 'none';
        row.querySelector('.parte-row-edit').style.display    = '';
      });
    });

    document.querySelectorAll('.btn-repro-cancel').forEach(btn => {
      btn.addEventListener('click', () => {
        const row = btn.closest('.prom-op-row');
        row.querySelector('.parte-row-edit').style.display    = 'none';
        row.querySelector('.parte-row-display').style.display = '';
      });
    });

    document.querySelectorAll('.btn-repro-save').forEach(btn => {
      btn.addEventListener('click', async () => {
        const row   = btn.closest('.prom-op-row');
        const edit  = row.querySelector('.parte-row-edit');
        const opId  = btn.dataset.opid;
        const fi    = edit.querySelector('.repro-edit-fi').value;
        const ff    = edit.querySelector('.repro-edit-ff').value;
        if (!fi) { alert('Ingresa la fecha de inicio de reproceso.'); return; }

        const fieldIds    = App._data?.fieldIds || {};
        const fieldInicio = fieldIds.inicioReproceso;
        const fieldFin    = fieldIds.finReproceso;
        if (!fieldInicio) { alert('No se encontró el campo "Inicio Reproceso" en ClickUp.'); return; }

        const orig = btn.textContent;
        btn.textContent = '...'; btn.disabled = true;
        try {
          await PlantaAPI.setField(opId, fieldInicio, new Date(fi + 'T12:00:00').getTime());
          if (ff && fieldFin) await PlantaAPI.setField(opId, fieldFin, new Date(ff + 'T12:00:00').getTime());
          const op = App._data?.ops.find(o => o.id === opId);
          if (op) {
            op.inicioReproceso = new Date(fi + 'T12:00:00');
            op.finReproceso    = ff ? new Date(ff + 'T12:00:00') : null;
          }
          PlantaAPI.clearCache();
          App.rerender();
        } catch (e) {
          alert('Error: ' + e.message);
          btn.textContent = orig; btn.disabled = false;
        }
      });
    });

    // ── Edición de fechas por parte ───────────────────────────
    document.querySelectorAll('.btn-parte-edit').forEach(btn => {
      btn.addEventListener('click', () => {
        const row = btn.closest('.prom-op-row');
        row.querySelector('.parte-row-display').style.display = 'none';
        row.querySelector('.parte-row-edit').style.display    = '';
      });
    });

    document.querySelectorAll('.btn-parte-cancel').forEach(btn => {
      btn.addEventListener('click', () => {
        const row = btn.closest('.prom-op-row');
        row.querySelector('.parte-row-edit').style.display    = 'none';
        row.querySelector('.parte-row-display').style.display = '';
      });
    });

    document.querySelectorAll('.btn-parte-save').forEach(btn => {
      btn.addEventListener('click', async () => {
        const row        = btn.closest('.prom-op-row');
        const id         = btn.dataset.id;
        const editDiv    = row.querySelector('.parte-row-edit');
        const inicio     = editDiv.querySelector('.parte-edit-inicio').value;
        const fin        = editDiv.querySelector('.parte-edit-fin').value;
        if (!inicio || !fin) { alert('Ingresa ambas fechas.'); return; }
        if (fin < inicio)    { alert('La fecha fin no puede ser anterior al inicio.'); return; }

        const orig = btn.textContent;
        btn.textContent = '...'; btn.disabled = true;

        try {
          const updated = await DB.updateParte(id, inicio, fin);
          const idx = (App._dbData.partes || []).findIndex(p => p.id === id);
          if (idx !== -1) {
            App._dbData.partes[idx].fecha_inicio = inicio;
            App._dbData.partes[idx].fecha_fin    = fin;
          }
          App.rerender();
        } catch (e) {
          alert('Error: ' + e.message);
          btn.textContent = orig; btn.disabled = false;
        }
      });
    });
  },

  _fmtMins(mins) {
    if (!mins || mins <= 0) return '—';
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h >= 24) {
      const d  = Math.floor(h / 24);
      const rh = h % 24;
      return rh ? `${d}d ${rh}h` : `${d}d`;
    }
    if (h === 0) return `${m}min`;
    return m === 0 ? `${h}h` : `${h}h ${m}min`;
  },

};
