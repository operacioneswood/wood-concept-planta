// ──
// js/prioridades.js — 🔍 Revisar orden (solo lectura)
//
// Comprueba si las fechas límite de fábrica siguen el orden de prioridad
// del Tablero, intercalando los proyectos por "turnos con peso".
// Solo mira la COLA (OPs en "enviado a fábrica"), que es lo que ordena la
// regla de 30 días + 1 día por plano; lo que ya está en producción conserva
// su fecha y solo se cuenta aparte.
//
//   · cada proyecto con OPs en cola recibe un peso según su lugar en el
//     Tablero (por defecto #1 → 3, #2 → 2, el resto → 1);
//   · la k-ésima OP pendiente de un proyecto tiene turno = k ÷ peso
//     (dentro del proyecto se respeta el orden actual de sus fechas);
//   · todas las OPs forman una sola fila ordenada por turno (empate: va
//     primero el proyecto con mejor prioridad).
//   · los proyectos marcados "🏗 En instalación" van al frente: sus OPs
//     ocupan los primeros lugares de la fila (intercaladas entre ellos con
//     la misma regla) y después sigue el resto.
//
// La "fecha ideal" de cada OP es la misma lista de fechas que ya existen,
// repartida en ese orden: la 1ª fecha más temprana para el 1º de la fila,
// la 2ª para el 2º, etc. Así no se inventa capacidad: solo se mide si el
// orden de las fechas actuales coincide con el orden de prioridad.
//
// No escribe nada en ClickUp. (La marca de instalación la guarda el
// Cronograma con sus comentarios compartidos.)
// ──

const RevisionOrden = {
  _LS: 'wp_revision_orden_cfg',
  _DEFAULT: { p1: 3, p2: 2, resto: 1, tol: 3 },
  _COLA: 'enviado a fabrica',                                  // la cola que ordena la regla 30 + 1
  _FUERA: ['en pintura', 'empaque', 'pendiente por obra'],     // ya salieron de fábrica o no ocupan capacidad

  _esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  },
  _norm(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  },
  _fmt(d) {
    const m = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
    return d ? `${d.getDate()} ${m[d.getMonth()]}` : '—';
  },
  _dia(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; },
  _corto(p) { return String(p || 'Sin proyecto').split('/')[0].trim(); },

  _cfg() {
    let c = {};
    try { c = JSON.parse(localStorage.getItem(this._LS) || '{}') || {}; } catch (e) {}
    const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
    return { p1: num(c.p1, 3), p2: num(c.p2, 2), resto: num(c.resto, 1), tol: Number.isFinite(Number(c.tol)) && Number(c.tol) >= 0 ? Number(c.tol) : 3 };
  },
  _saveCfg(c) {
    try { localStorage.setItem(this._LS, JSON.stringify(c)); } catch (e) {}
  },

  // ── Cálculo ──
  analizar(ops, priority, cfg, esUrgente = () => false) {
    const activas = (ops || []).filter(o => this._norm(o.status) === this._COLA);
    const enProduccion = (ops || []).filter(o => { const s = this._norm(o.status); return s !== this._COLA && !this._FUERA.includes(s); }).length;
    const conFecha = activas.filter(o => o.salidaFabrica);
    const sinFecha = activas.length - conFecha.length;

    // Proyectos activos ordenados por su lugar en el Tablero (los que no están, al final).
    const idx = p => { const i = (priority || []).indexOf(p); return i === -1 ? Infinity : i; };
    const porProyecto = new Map();
    for (const op of conFecha) {
      const p = op.project || 'Sin proyecto';
      if (!porProyecto.has(p)) porProyecto.set(p, []);
      porProyecto.get(p).push(op);
    }
    // Primero los proyectos en instalación, luego el resto; cada grupo por orden del Tablero.
    const proyectos = [...porProyecto.keys()].sort((a, b) =>
      ((esUrgente(b) ? 1 : 0) - (esUrgente(a) ? 1 : 0)) || (idx(a) - idx(b)) || a.localeCompare(b));
    const info = new Map();
    let rU = 0, rN = 0;
    proyectos.forEach((p, r) => {
      const enTablero = idx(p) !== Infinity;
      const urgente = !!esUrgente(p);
      const g = urgente ? rU++ : rN++;           // lugar dentro de su grupo
      const peso = !enTablero ? cfg.resto : g === 0 ? cfg.p1 : g === 1 ? cfg.p2 : cfg.resto;
      info.set(p, { rango: r, enTablero, peso, urgente, tablero: enTablero ? idx(p) + 1 : null });
    });

    // Turnos: k / peso, respetando el orden actual dentro de cada proyecto.
    const fila = [];
    for (const p of proyectos) {
      const { peso, rango, urgente } = info.get(p);
      porProyecto.get(p)
        .slice()
        .sort((a, b) => (a.salidaFabrica - b.salidaFabrica) || String(a.noOp || '').localeCompare(String(b.noOp || ''), undefined, { numeric: true }))
        .forEach((op, k) => fila.push({ op, proyecto: p, rango, peso, urgente, turno: (k + 1) / peso }));
    }
    fila.sort((a, b) => ((b.urgente ? 1 : 0) - (a.urgente ? 1 : 0)) || (a.turno - b.turno) || (a.rango - b.rango) || (a.op.salidaFabrica - b.op.salidaFabrica));

    // Fecha ideal = las mismas fechas, repartidas en el orden de la fila.
    const slots = conFecha.map(o => this._dia(o.salidaFabrica)).sort((a, b) => a - b);
    fila.forEach((f, i) => {
      f.pos   = i + 1;
      f.real  = this._dia(f.op.salidaFabrica);
      f.ideal = slots[i];
      f.desv  = Math.round((f.real - f.ideal) / 86400000);   // + = está más tarde de lo que le toca
    });

    // Inversiones: pares donde una OP con turno posterior vence ANTES que una con turno anterior.
    let inversiones = 0, pares = 0;
    for (let i = 0; i < fila.length; i++) {
      fila[i].seAdelantaron = 0;
      for (let j = i + 1; j < fila.length; j++) {
        if (fila[i].real.getTime() === fila[j].real.getTime()) continue;   // misma fecha: no cuenta
        pares++;
        if (fila[j].real < fila[i].real) { inversiones++; fila[i].seAdelantaron++; }
      }
    }
    const cumplimiento = pares ? Math.round((1 - inversiones / pares) * 100) : 100;
    const fuera = fila.filter(f => Math.abs(f.desv) > cfg.tol).length;

    // Capacidad por proyecto: qué parte de los días se lleva con su peso, y en qué
    // lugar de la fila queda su última OP (= días después de los 30 de base).
    const diasItem  = (typeof COLA_DIAS_POR_ITEM !== 'undefined' && Number(COLA_DIAS_POR_ITEM) > 0) ? Number(COLA_DIAS_POR_ITEM) : 1;
    const diasBase  = (typeof COLA_DIAS_FABRICACION !== 'undefined' && Number(COLA_DIAS_FABRICACION) > 0) ? Number(COLA_DIAS_FABRICACION) : 30;
    const sumaPesos = proyectos.reduce((s, p) => s + info.get(p).peso, 0) || 1;
    const capacidad = proyectos.map(p => {
      const suyas = fila.filter(f => f.proyecto === p);
      return {
        proyecto: p,
        ...info.get(p),
        n: suyas.length,
        pct: Math.round(info.get(p).peso / sumaPesos * 100),
        primera: suyas.length ? suyas[0].pos * diasItem : 0,
        ultima:  suyas.length ? suyas[suyas.length - 1].pos * diasItem : 0,
      };
    });

    return { fila, inversiones, pares, cumplimiento, fuera, sinFecha, enProduccion, capacidad, diasBase, info, proyectos };
  },

  // ── Vista ──
  //   esUrgente(proyecto) → true si está marcado "En instalación"
  //   setUrgente(proyecto, on) → guarda la marca (lo hace el Cronograma)
  render(root, opts) {
    if (!root) return;
    const { ops, priority, onChange, esUrgente = () => false, setUrgente } = opts;
    const cfg = this._cfg();
    const r   = this.analizar(ops, priority, cfg, esUrgente);
    const e   = s => this._esc(s);
    const inst = p => r.info.get(p)?.urgente ? '<span title="En instalación: sus OPs van al frente">🏗 </span>' : '';

    const card = (num, label, cls = '') =>
      `<div style="flex:1;min-width:150px;background:#fff;border:1px solid var(--border,#e5e2dc);border-radius:10px;padding:12px 14px">
         <div style="font-size:26px;font-weight:700" class="${cls}">${num}</div>
         <div style="font-size:12px;color:var(--text-muted,#777)">${label}</div>
       </div>`;
    const tone = r.cumplimiento >= 90 ? 'color:#2e8b57' : r.cumplimiento >= 70 ? 'color:#d68910' : 'color:#c0392b';

    const filas = r.fila.map(f => {
      const malo = Math.abs(f.desv) > cfg.tol;
      const desvTxt = f.desv === 0 ? '0' : (f.desv > 0 ? `+${f.desv}` : `${f.desv}`);
      const desvCls = !malo ? 'cron-green' : f.desv > 0 ? 'cron-red' : 'cron-amber';
      const desvTip = f.desv > 0 ? 'Vence más tarde de lo que le toca por prioridad' : f.desv < 0 ? 'Vence antes de lo que le toca por prioridad' : 'En su lugar';
      return `<tr${f.urgente ? ' style="background:#fff7e6"' : ''}>
        <td class="cron-faint">${f.pos}</td>
        <td class="cron-proyecto">${inst(f.proyecto)}${e(this._corto(f.proyecto))}</td>
        <td>${r.info.get(f.proyecto).enTablero ? `#${r.info.get(f.proyecto).tablero}` : '<span class="cron-faint" title="No está en el Tablero">—</span>'} <span class="cron-faint">(peso ${f.peso})</span></td>
        <td>${f.op.noOp ? `<span class="cron-op-num">${e(f.op.noOp)}</span>` : '<span class="cron-faint">—</span>'}</td>
        <td class="cron-name">${e(f.op.name)}</td>
        <td class="cron-fecha-lbl">${this._fmt(f.real)}</td>
        <td class="cron-fecha-lbl">${this._fmt(f.ideal)}</td>
        <td><span class="cron-badge ${desvCls}" title="${desvTip}">${desvTxt} d</span></td>
        <td>${f.seAdelantaron ? `<span class="cron-badge cron-amber" title="OPs que deberían ir después y vencen antes que esta">${f.seAdelantaron}</span>` : '<span class="cron-faint">0</span>'}</td>
      </tr>`;
    }).join('');

    const capacidad = r.capacidad.map(x => `<tr${x.urgente ? ' style="background:#fff7e6"' : ''}>
        <td class="cron-proyecto">${inst(x.proyecto)}${e(this._corto(x.proyecto))}</td>
        <td>${x.enTablero ? `#${x.tablero}` : '—'} <span class="cron-faint">(peso ${x.peso})</span></td>
        <td>${x.n}</td>
        <td>${x.urgente ? '<span class="cron-faint" title="En instalación: va antes que todos">al frente</span>' : `${x.pct}%`}</td>
        <td>${r.diasBase} + ${x.primera} días</td>
        <td><strong>${r.diasBase} + ${x.ultima} días</strong></td>
      </tr>`).join('');

    const chips = r.proyectos.map(p => {
      const on = !!r.info.get(p)?.urgente;
      return `<button type="button" class="ro-inst" data-proj="${e(p)}" title="${e(p)}" ${setUrgente ? '' : 'disabled'}
        style="padding:4px 10px;border-radius:14px;font-size:12px;font-weight:600;cursor:pointer;border:1px solid ${on ? '#d68910' : 'var(--border,#ddd)'};background:${on ? '#fdebd0' : '#fff'};color:${on ? '#7e5109' : 'var(--text,#333)'}">${on ? '🏗 ' : ''}${e(this._corto(p))}</button>`;
    }).join('');

    const inp = (k, v, w = 52) => `<input type="number" min="${k === 'tol' ? 0 : 0.5}" step="${k === 'tol' ? 1 : 0.5}" data-rk="${k}" value="${v}" style="width:${w}px;padding:4px 6px;border:1px solid var(--border,#ddd);border-radius:6px">`;

    root.innerHTML = `
      <div style="margin:12px 0 6px;font-size:13px;color:var(--text-muted,#666);line-height:1.5">
        Revisa la <strong>cola</strong> (OPs en "enviado a fábrica") contra el orden que tocaría según el <strong>Tablero</strong>, intercalando los proyectos por peso.
        La <strong>fecha ideal</strong> usa las mismas fechas que ya existen, repartidas en ese orden. Lo que ya está en producción conserva su fecha y no se reordena. Solo revisa: no cambia nada en ClickUp.
      </div>
      <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:center;margin:8px 0 12px;font-size:13px">
        <span>Peso proyecto #1 ${inp('p1', cfg.p1)}</span>
        <span>#2 ${inp('p2', cfg.p2)}</span>
        <span>Resto ${inp('resto', cfg.resto)}</span>
        <span>Tolerancia ${inp('tol', cfg.tol)} días</span>
      </div>
      ${chips ? `<div style="margin:0 0 14px">
        <div style="font-size:12px;color:var(--text-muted,#666);margin-bottom:6px"><strong>🏗 En instalación:</strong> toca los proyectos que ya están instalando. Sus OPs pasan al frente de la fila (antes que el resto, sin importar su lugar en el Tablero).</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">${chips}</div>
      </div>` : ''}
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px">
        ${card(`<span style="${tone}">${r.cumplimiento}%</span>`, 'Cumplimiento del orden (pares de OPs en el orden correcto)')}
        ${card(r.inversiones, `Inversiones (de ${r.pares} pares con fechas distintas)`)}
        ${card(r.fuera, `OPs a más de ${cfg.tol} día${cfg.tol !== 1 ? 's' : ''} de su fecha ideal`)}
        ${card(r.fila.length, `OPs en cola revisadas${r.sinFecha ? ` · ${r.sinFecha} sin fecha` : ''}${r.enProduccion ? ` · ${r.enProduccion} ya en producción (no se reordenan)` : ''}`)}
      </div>

      ${r.capacidad.length ? `
      <div class="cron-block">
        <div class="cron-block-hdr">
          <span class="cron-hdr-name">Capacidad por proyecto (con los pesos de arriba)</span>
          <span class="cron-hdr-meta"><span class="cron-hdr-count">Cambia un peso y mira cómo se mueve la última OP de cada proyecto</span></span>
        </div>
        <table class="cron-tbl">
          <thead><tr><th>Proyecto</th><th>Prioridad</th><th>OPs en cola</th><th>% de los días</th><th>Primera OP sale</th><th>Última OP sale</th></tr></thead>
          <tbody>${capacidad}</tbody>
        </table>
      </div>` : ''}

      <div class="cron-block">
        <div class="cron-block-hdr">
          <span class="cron-hdr-name">Fila ideal por prioridad</span>
          <span class="cron-hdr-meta"><span class="cron-hdr-count">+ días = vence más tarde de lo que le toca · − días = vence antes</span></span>
        </div>
        <table class="cron-tbl cron-tbl-wide">
          <thead><tr><th>#</th><th>Proyecto</th><th>Prioridad</th><th>No. OP</th><th>Descripción</th><th>Fecha real</th><th>Fecha ideal</th><th>Desviación</th><th>Se le adelantaron</th></tr></thead>
          <tbody>${filas || '<tr><td colspan="9" class="cron-faint">No hay OPs con fecha límite para revisar.</td></tr>'}</tbody>
        </table>
      </div>
    `;

    root.querySelectorAll('input[data-rk]').forEach(i => i.addEventListener('change', () => {
      const c = this._cfg();
      c[i.dataset.rk] = Number(i.value);
      this._saveCfg(c);
      if (onChange) onChange(); else this.render(root, opts);
    }));
    root.querySelectorAll('.ro-inst').forEach(b => b.addEventListener('click', () => {
      if (!setUrgente) return;
      const p = b.dataset.proj;
      setUrgente(p, !esUrgente(p));
      if (onChange) onChange(); else this.render(root, opts);
    }));
  },
};
