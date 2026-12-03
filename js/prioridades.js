// ──
// js/prioridades.js — 🔍 Revisar orden (solo lectura)
//
// Revisa la COLA de fábrica (OPs en "enviado a fábrica", lo que ordena la
// regla de 30 días + 1 día por plano) y propone fechas que sigan el orden
// de prioridad del Tablero, moviendo lo menos posible:
//
//   · zona congelada: las OPs que vencen en los próximos N días (15 por
//     defecto) no se tocan nunca; la propuesta solo mueve las que están
//     más lejos;
//   · cada proyecto tiene un peso fijo según su lugar en el Tablero
//     (#1 → 3, #2 → 2, el resto → 1), así el peso no cambia cuando otros
//     proyectos mandan o terminan OPs;
//   · la k-ésima OP movible de un proyecto tiene turno = k ÷ peso (dentro
//     del proyecto se respeta el orden actual de sus fechas) y todas forman
//     una sola fila ordenada por turno (empate: mejor lugar en el Tablero);
//   · los proyectos marcados "🏗 En instalación" van al frente de la fila.
//
// La "fecha propuesta" reparte las MISMAS fechas que ya tienen las OPs
// movibles, en el orden de la fila: no se inventa capacidad, solo se cambia
// quién ocupa cada fecha. Lo que ya está en producción no se toca.
//
// Solo escribe en ClickUp cuando el usuario marca cambios (uno por uno o
// todos), revisa el resumen y confirma. El último lote aplicado se guarda en
// este navegador para poder deshacerlo. (La marca de instalación la guarda
// el Cronograma con sus comentarios compartidos.)
// ──

const RevisionOrden = {
  _LS: 'wp_revision_orden_cfg',
  _LS_ULTIMO: 'wp_revision_orden_ultimo',
  _sel: new Set(),      // ids de OPs marcadas para aplicar
  _confirm: null,       // 'aplicar' | 'deshacer' | null
  _ocupado: false,
  _msg: null,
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
    const pos = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
    const ent = (v, d) => (v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v)) : d);
    return { p1: pos(c.p1, 3), p2: pos(c.p2, 2), resto: pos(c.resto, 1), tol: ent(c.tol, 3), congelar: ent(c.congelar, 15) };
  },
  _saveCfg(c) {
    try { localStorage.setItem(this._LS, JSON.stringify(c)); } catch (e) {}
  },
  _ultimo() {
    try { const u = JSON.parse(localStorage.getItem(this._LS_ULTIMO) || 'null'); return u && u.items && u.items.length ? u : null; } catch (e) { return null; }
  },
  _setUltimo(u) {
    try { if (u && u.items.length) localStorage.setItem(this._LS_ULTIMO, JSON.stringify(u)); else localStorage.removeItem(this._LS_ULTIMO); } catch (e) {}
  },
  _puedeEscribir() { return typeof PlantaAPI !== 'undefined' && typeof PlantaAPI.setDueDate === 'function'; },

  // Escribe en ClickUp una por una. items: [{ op, antes: Date, despues: Date }]
  async _escribir(items) {
    const hechos = [], errores = [];
    for (const it of items) {
      try {
        await PlantaAPI.setDueDate(it.op.id, it.despues.getTime());
        it.op.salidaFabrica = new Date(it.despues);
        hechos.push(it);
      } catch (err) {
        errores.push(`${it.op.noOp || it.op.name || it.op.id}: ${err.message}`);
      }
    }
    return { hechos, errores };
  },

  // ── Cálculo ──
  analizar(ops, priority, cfg, esUrgente = () => false) {
    const hoy    = this._dia(new Date());
    const limite = new Date(hoy); limite.setDate(limite.getDate() + cfg.congelar);

    const cola = (ops || []).filter(o => this._norm(o.status) === this._COLA);
    const enProduccion = (ops || []).filter(o => { const s = this._norm(o.status); return s !== this._COLA && !this._FUERA.includes(s); }).length;
    const conFecha = cola.filter(o => o.salidaFabrica);
    const sinFecha = cola.length - conFecha.length;

    const congeladas = conFecha.filter(o => this._dia(o.salidaFabrica) <= limite)
      .sort((a, b) => a.salidaFabrica - b.salidaFabrica);
    const movibles   = conFecha.filter(o => this._dia(o.salidaFabrica) > limite);

    // Peso fijo por lugar en el Tablero; en instalación primero.
    const idx = p => { const i = (priority || []).indexOf(p); return i === -1 ? Infinity : i; };
    const nombre = op => op.project || 'Sin proyecto';
    const proyectos = [...new Set(conFecha.map(nombre))].sort((a, b) =>
      ((esUrgente(b) ? 1 : 0) - (esUrgente(a) ? 1 : 0)) || (idx(a) - idx(b)) || a.localeCompare(b));
    const info = new Map();
    proyectos.forEach((p, r) => {
      const i = idx(p);
      const peso = i === 0 ? cfg.p1 : i === 1 ? cfg.p2 : cfg.resto;
      info.set(p, { rango: r, enTablero: i !== Infinity, peso, urgente: !!esUrgente(p), tablero: i !== Infinity ? i + 1 : null });
    });

    // Fila de las movibles: turno = k / peso, respetando el orden actual dentro del proyecto.
    const fila = [];
    for (const p of proyectos) {
      const { peso, rango, urgente } = info.get(p);
      movibles.filter(o => nombre(o) === p)
        .sort((a, b) => (a.salidaFabrica - b.salidaFabrica) || String(a.noOp || '').localeCompare(String(b.noOp || ''), undefined, { numeric: true }))
        .forEach((op, k) => fila.push({ op, proyecto: p, rango, peso, urgente, turno: (k + 1) / peso }));
    }
    fila.sort((a, b) => ((b.urgente ? 1 : 0) - (a.urgente ? 1 : 0)) || (a.turno - b.turno) || (a.rango - b.rango) || (a.op.salidaFabrica - b.op.salidaFabrica));

    // Fecha propuesta = las mismas fechas de las movibles, repartidas en el orden de la fila.
    const slots = movibles.map(o => this._dia(o.salidaFabrica)).sort((a, b) => a - b);
    fila.forEach((f, i) => {
      f.pos   = i + 1;
      f.real  = this._dia(f.op.salidaFabrica);
      f.ideal = slots[i];
      f.desv  = Math.round((f.ideal - f.real) / 86400000);   // + = la propuesta la atrasa, − = la adelanta
    });
    const cambios = fila.filter(f => f.desv !== 0).length;

    // Inversiones (entre movibles): una OP con turno posterior vence ANTES que una con turno anterior.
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

    // Capacidad por proyecto.
    const conMovibles = proyectos.filter(p => fila.some(f => f.proyecto === p));
    const sumaPesos = conMovibles.reduce((s, p) => s + info.get(p).peso, 0) || 1;
    const maxD = arr => arr.length ? new Date(Math.max(...arr.map(d => d.getTime()))) : null;
    const capacidad = proyectos.map(p => {
      const suyas = fila.filter(f => f.proyecto === p);
      const fijas = congeladas.filter(o => nombre(o) === p).map(o => this._dia(o.salidaFabrica));
      return {
        proyecto: p,
        ...info.get(p),
        n: suyas.length + fijas.length,
        fijas: fijas.length,
        pct: suyas.length ? Math.round(info.get(p).peso / sumaPesos * 100) : null,
        ultimaHoy:  maxD([...fijas, ...suyas.map(f => f.real)]),
        ultimaProp: maxD([...fijas, ...suyas.map(f => f.ideal)]),
      };
    });

    return { fila, congeladas, cambios, inversiones, pares, cumplimiento, sinFecha, enProduccion, capacidad, info, proyectos, limite };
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
    const prio = p => { const x = r.info.get(p); return `${x?.enTablero ? `#${x.tablero}` : '<span class="cron-faint" title="No está en el Tablero">—</span>'} <span class="cron-faint">(peso ${x?.peso})</span>`; };
    const opNum = op => op.noOp ? `<span class="cron-op-num">${e(op.noOp)}</span>` : '<span class="cron-faint">—</span>';

    const card = (num, label) =>
      `<div style="flex:1;min-width:150px;background:#fff;border:1px solid var(--border,#e5e2dc);border-radius:10px;padding:12px 14px">
         <div style="font-size:26px;font-weight:700">${num}</div>
         <div style="font-size:12px;color:var(--text-muted,#777)">${label}</div>
       </div>`;
    const tone = r.cumplimiento >= 90 ? 'color:#2e8b57' : r.cumplimiento >= 70 ? 'color:#d68910' : 'color:#c0392b';

    // Selección: solo filas movibles cuya fecha cambiaría.
    const cambiables = r.fila.filter(f => f.desv !== 0);
    const idsCambio = new Set(cambiables.map(f => f.op.id));
    for (const id of [...this._sel]) if (!idsCambio.has(id)) this._sel.delete(id);
    const marcadas = cambiables.filter(f => this._sel.has(f.op.id));
    const todas = cambiables.length > 0 && marcadas.length === cambiables.length;
    const puede = this._puedeEscribir();
    const ultimo = this._ultimo();
    const dd = n => (n > 0 ? `+${n} d` : `${n} d`);
    const nomOp = op => `${op.noOp ? `<strong>${e(op.noOp)}</strong> ` : ''}${e(op.name || '')}`;

    let panel = '';
    if (this._confirm === 'aplicar' && marcadas.length) {
      panel = `<div style="border:1px solid #d68910;background:#fff7e6;border-radius:10px;padding:12px 14px;margin:0 0 12px;font-size:13px">
        <div style="font-weight:700;margin-bottom:6px">Se van a cambiar ${marcadas.length} fecha${marcadas.length !== 1 ? 's' : ''} en ClickUp:</div>
        <ul style="margin:0 0 8px 18px;padding:0;line-height:1.6">${marcadas.map(f =>
          `<li>${e(this._corto(f.proyecto))} · ${nomOp(f.op)}: ${this._fmt(f.real)} → <strong>${this._fmt(f.ideal)}</strong> <span class="cron-faint">(${dd(f.desv)})</span></li>`).join('')}</ul>
        ${marcadas.length < cambiables.length ? '<div class="cron-faint" style="margin-bottom:8px">Marcaste solo algunas: puede que dos OPs queden con la misma fecha.</div>' : ''}
        <div style="display:flex;gap:8px">
          <button type="button" class="btn-primary btn-sm ro-ok" ${this._ocupado ? 'disabled' : ''}>${this._ocupado ? 'Escribiendo…' : 'Confirmar y escribir en ClickUp'}</button>
          <button type="button" class="btn-secondary btn-sm ro-cancel" ${this._ocupado ? 'disabled' : ''}>Cancelar</button>
        </div>
      </div>`;
    } else if (this._confirm === 'deshacer' && ultimo) {
      panel = `<div style="border:1px solid #d68910;background:#fff7e6;border-radius:10px;padding:12px 14px;margin:0 0 12px;font-size:13px">
        <div style="font-weight:700;margin-bottom:6px">Se van a devolver ${ultimo.items.length} fecha${ultimo.items.length !== 1 ? 's' : ''} a como estaban:</div>
        <ul style="margin:0 0 8px 18px;padding:0;line-height:1.6">${ultimo.items.map(it =>
          `<li><strong>${e(it.noOp || it.name || '')}</strong> ${it.noOp ? e(it.name || '') : ''}: ${this._fmt(new Date(it.despues))} → <strong>${this._fmt(new Date(it.antes))}</strong></li>`).join('')}</ul>
        <div class="cron-faint" style="margin-bottom:8px">Si alguna fecha se cambió después por otro lado, esa no se toca.</div>
        <div style="display:flex;gap:8px">
          <button type="button" class="btn-primary btn-sm ro-ok" ${this._ocupado ? 'disabled' : ''}>${this._ocupado ? 'Escribiendo…' : 'Confirmar y deshacer en ClickUp'}</button>
          <button type="button" class="btn-secondary btn-sm ro-cancel" ${this._ocupado ? 'disabled' : ''}>Cancelar</button>
        </div>
      </div>`;
    }
    const m = this._msg;
    const aviso = m ? `<div style="border:1px solid ${m.errores.length ? '#c0392b' : '#2e8b57'};background:${m.errores.length ? '#fdecea' : '#eaf7ef'};border-radius:10px;padding:10px 14px;margin:0 0 12px;font-size:13px">
        ${m.ok ? `✔ ${m.tipo === 'deshacer' ? 'Se devolvieron' : 'Se cambiaron'} ${m.ok} fecha${m.ok !== 1 ? 's' : ''} en ClickUp.` : ''}
        ${m.saltadas ? ` ${m.saltadas} no se tocaron porque su fecha ya había cambiado.` : ''}
        ${m.errores.length ? `<div style="margin-top:4px;color:#c0392b">No se pudo cambiar: ${m.errores.map(e).join(' · ')}</div>` : ''}
      </div>` : '';
    const barra = `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:0 0 12px;font-size:13px">
        <span><strong>${marcadas.length}</strong> de ${cambiables.length} cambios marcados</span>
        <button type="button" class="btn-secondary btn-sm ro-todos" ${cambiables.length && !todas ? '' : 'disabled'}>Marcar todos los cambios</button>
        <button type="button" class="btn-secondary btn-sm ro-ninguno" ${marcadas.length ? '' : 'disabled'}>Quitar marcas</button>
        <button type="button" class="btn-primary btn-sm ro-aplicar" ${marcadas.length && puede && !this._confirm ? '' : 'disabled'} ${puede ? '' : 'title="ClickUp no está conectado"'}>Aplicar ${marcadas.length || ''} cambio${marcadas.length !== 1 ? 's' : ''} en ClickUp…</button>
        ${ultimo ? `<button type="button" class="btn-secondary btn-sm ro-deshacer" style="margin-left:auto" ${puede && !this._confirm ? '' : 'disabled'} title="Lo aplicado desde este navegador">↩ Deshacer último cambio (${ultimo.items.length} OP${ultimo.items.length !== 1 ? 's' : ''}, ${this._fmt(new Date(ultimo.fecha))})</button>` : ''}
      </div>`;

    const filasCongeladas = r.congeladas.map(op => `<tr style="background:#f4f6f8">
        <td></td>
        <td class="cron-faint">🔒</td>
        <td class="cron-proyecto">${inst(op.project || 'Sin proyecto')}${e(this._corto(op.project))}</td>
        <td>${prio(op.project || 'Sin proyecto')}</td>
        <td>${opNum(op)}</td>
        <td class="cron-name">${e(op.name)}</td>
        <td class="cron-fecha-lbl">${this._fmt(this._dia(op.salidaFabrica))}</td>
        <td class="cron-fecha-lbl">${this._fmt(this._dia(op.salidaFabrica))}</td>
        <td><span class="cron-faint" title="Vence dentro de la zona congelada: no se mueve">congelada</span></td>
        <td class="cron-faint">—</td>
      </tr>`).join('');

    const filas = r.fila.map(f => {
      const grande = Math.abs(f.desv) > cfg.tol;
      const txt = f.desv === 0 ? 'sin cambio' : (f.desv > 0 ? `+${f.desv} d` : `${f.desv} d`);
      const cls = f.desv === 0 ? 'cron-green' : !grande ? 'cron-amber' : 'cron-red';
      const tip = f.desv > 0 ? 'La propuesta la atrasa' : f.desv < 0 ? 'La propuesta la adelanta' : 'Ya está en su lugar';
      return `<tr${f.urgente ? ' style="background:#fff7e6"' : ''}>
        <td>${f.desv !== 0 ? `<input type="checkbox" class="ro-sel" data-id="${e(f.op.id)}" ${this._sel.has(f.op.id) ? 'checked' : ''} ${this._confirm ? 'disabled' : ''} title="Marcar para aplicar">` : ''}</td>
        <td class="cron-faint">${f.pos}</td>
        <td class="cron-proyecto">${inst(f.proyecto)}${e(this._corto(f.proyecto))}</td>
        <td>${prio(f.proyecto)}</td>
        <td>${opNum(f.op)}</td>
        <td class="cron-name">${e(f.op.name)}</td>
        <td class="cron-fecha-lbl">${this._fmt(f.real)}</td>
        <td class="cron-fecha-lbl">${f.desv === 0 ? this._fmt(f.ideal) : `<strong>${this._fmt(f.ideal)}</strong>`}</td>
        <td><span class="cron-badge ${cls}" title="${tip}">${txt}</span></td>
        <td>${f.seAdelantaron ? `<span class="cron-badge cron-amber" title="OPs que deberían ir después y hoy vencen antes que esta">${f.seAdelantaron}</span>` : '<span class="cron-faint">0</span>'}</td>
      </tr>`;
    }).join('');

    const capacidad = r.capacidad.map(x => `<tr${x.urgente ? ' style="background:#fff7e6"' : ''}>
        <td class="cron-proyecto">${inst(x.proyecto)}${e(this._corto(x.proyecto))}</td>
        <td>${prio(x.proyecto)}</td>
        <td>${x.n}${x.fijas ? ` <span class="cron-faint">(🔒 ${x.fijas})</span>` : ''}</td>
        <td>${x.urgente ? '<span class="cron-faint" title="En instalación: va antes que todos">al frente</span>' : x.pct === null ? '<span class="cron-faint">todo congelado</span>' : `${x.pct}%`}</td>
        <td class="cron-fecha-lbl">${this._fmt(x.ultimaHoy)}</td>
        <td class="cron-fecha-lbl"><strong>${this._fmt(x.ultimaProp)}</strong></td>
      </tr>`).join('');

    const chips = r.proyectos.map(p => {
      const on = !!r.info.get(p)?.urgente;
      return `<button type="button" class="ro-inst" data-proj="${e(p)}" title="${e(p)}" ${setUrgente ? '' : 'disabled'}
        style="padding:4px 10px;border-radius:14px;font-size:12px;font-weight:600;cursor:pointer;border:1px solid ${on ? '#d68910' : 'var(--border,#ddd)'};background:${on ? '#fdebd0' : '#fff'};color:${on ? '#7e5109' : 'var(--text,#333)'}">${on ? '🏗 ' : ''}${e(this._corto(p))}</button>`;
    }).join('');

    const entero = k => k === 'tol' || k === 'congelar';
    const inp = (k, v, w = 52) => `<input type="number" min="${entero(k) ? 0 : 0.5}" step="${entero(k) ? 1 : 0.5}" data-rk="${k}" value="${v}" style="width:${w}px;padding:4px 6px;border:1px solid var(--border,#ddd);border-radius:6px">`;
    const movibles = r.fila.length;

    root.innerHTML = `
      <div style="margin:12px 0 6px;font-size:13px;color:var(--text-muted,#666);line-height:1.5">
        Revisa la <strong>cola</strong> (OPs en "enviado a fábrica") contra el orden del <strong>Tablero</strong>, intercalando los proyectos por peso.
        🔒 Lo que vence en los próximos <strong>${cfg.congelar} días</strong> (hasta el ${this._fmt(r.limite)}) queda congelado y no se mueve.
        Para el resto, la <strong>fecha propuesta</strong> reparte las mismas fechas que ya existen en el orden de prioridad: no se inventa capacidad, solo cambia qué OP ocupa cada fecha.
        Lo que ya está en producción no se toca. Nada cambia en ClickUp hasta que marques cambios en la tabla de abajo y confirmes.
      </div>
      <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:center;margin:8px 0 12px;font-size:13px">
        <span>Zona congelada ${inp('congelar', cfg.congelar)} días</span>
        <span>Peso proyecto #1 ${inp('p1', cfg.p1)}</span>
        <span>#2 ${inp('p2', cfg.p2)}</span>
        <span>Resto ${inp('resto', cfg.resto)}</span>
        <span>Marcar en rojo si se mueve más de ${inp('tol', cfg.tol)} días</span>
      </div>
      ${chips ? `<div style="margin:0 0 14px">
        <div style="font-size:12px;color:var(--text-muted,#666);margin-bottom:6px"><strong>🏗 En instalación:</strong> toca los proyectos que ya están instalando. Sus OPs movibles pasan al frente de la fila (antes que el resto, sin importar su lugar en el Tablero).</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">${chips}</div>
      </div>` : ''}
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px">
        ${card(`${r.cambios} <span style="font-size:14px;font-weight:600;color:var(--text-muted,#777)">de ${movibles}</span>`, 'Fechas que cambiarían con la propuesta (las demás se quedan igual)')}
        ${card(`<span style="${tone}">${r.cumplimiento}%</span>`, `Orden actual correcto (${r.inversiones} inversiones en ${r.pares} pares)`)}
        ${card(r.congeladas.length, `🔒 Congeladas: vencen en ${cfg.congelar} días o menos`)}
        ${card(r.congeladas.length + movibles, `OPs en cola${r.sinFecha ? ` · ${r.sinFecha} sin fecha` : ''}${r.enProduccion ? ` · ${r.enProduccion} ya en producción (no se tocan)` : ''}`)}
      </div>

      ${r.capacidad.length ? `
      <div class="cron-block">
        <div class="cron-block-hdr">
          <span class="cron-hdr-name">Capacidad por proyecto</span>
          <span class="cron-hdr-meta"><span class="cron-hdr-count">Cambia un peso y mira cómo se mueve la última OP de cada proyecto</span></span>
        </div>
        <table class="cron-tbl">
          <thead><tr><th>Proyecto</th><th>Prioridad</th><th>OPs en cola</th><th>% de los días</th><th>Última OP hoy</th><th>Última OP con la propuesta</th></tr></thead>
          <tbody>${capacidad}</tbody>
        </table>
      </div>` : ''}

      <div class="cron-block">
        <div class="cron-block-hdr">
          <span class="cron-hdr-name">Propuesta de fechas</span>
          <span class="cron-hdr-meta"><span class="cron-hdr-count">🔒 arriba las congeladas · luego la fila por prioridad</span></span>
        </div>
        <div style="padding:10px 12px 0">${aviso}${barra}${panel}</div>
        <table class="cron-tbl cron-tbl-wide">
          <thead><tr><th><input type="checkbox" class="ro-all" ${todas ? 'checked' : ''} ${cambiables.length && !this._confirm ? '' : 'disabled'} title="Marcar / quitar todos los cambios"></th><th>#</th><th>Proyecto</th><th>Prioridad</th><th>No. OP</th><th>Descripción</th><th>Fecha actual</th><th>Fecha propuesta</th><th>Cambio</th><th>Se le adelantaron</th></tr></thead>
          <tbody>${(filasCongeladas + filas) || '<tr><td colspan="10" class="cron-faint">No hay OPs con fecha límite en la cola.</td></tr>'}</tbody>
        </table>
      </div>
    `;

    const otraVez = () => (onChange ? onChange() : this.render(root, opts));
    const on = (sel, fn) => root.querySelectorAll(sel).forEach(el => el.addEventListener(el.type === 'checkbox' ? 'change' : 'click', () => fn(el)));
    on('.ro-sel', el => { this._msg = null; el.checked ? this._sel.add(el.dataset.id) : this._sel.delete(el.dataset.id); otraVez(); });
    on('.ro-all', el => { this._msg = null; if (el.checked) cambiables.forEach(f => this._sel.add(f.op.id)); else this._sel.clear(); otraVez(); });
    on('.ro-todos', () => { this._msg = null; cambiables.forEach(f => this._sel.add(f.op.id)); otraVez(); });
    on('.ro-ninguno', () => { this._msg = null; this._sel.clear(); otraVez(); });
    on('.ro-aplicar', () => { this._msg = null; this._confirm = 'aplicar'; otraVez(); });
    on('.ro-deshacer', () => { this._msg = null; this._confirm = 'deshacer'; otraVez(); });
    on('.ro-cancel', () => { this._confirm = null; otraVez(); });
    on('.ro-ok', async () => {
      if (this._ocupado || !puede) return;
      const tipo = this._confirm;
      let items = [], saltadas = 0;
      if (tipo === 'aplicar') {
        items = marcadas.map(f => ({ op: f.op, antes: f.real, despues: f.ideal }));
      } else if (tipo === 'deshacer' && ultimo) {
        for (const it of ultimo.items) {
          const op = (ops || []).find(o => o.id === it.id);
          if (!op || !op.salidaFabrica || this._dia(op.salidaFabrica).getTime() !== it.despues) { saltadas++; continue; }
          items.push({ op, antes: new Date(it.despues), despues: new Date(it.antes) });
        }
      } else return;
      this._ocupado = true; otraVez();
      const { hechos, errores } = await this._escribir(items);
      if (tipo === 'aplicar') {
        if (hechos.length) this._setUltimo({ fecha: Date.now(), items: hechos.map(h => ({ id: h.op.id, noOp: h.op.noOp || '', name: h.op.name || '', antes: h.antes.getTime(), despues: h.despues.getTime() })) });
      } else {
        const hechosIds = new Set(hechos.map(h => h.op.id));
        const quedan = ultimo.items.filter(it => errores.length && !hechosIds.has(it.id) && (ops || []).some(o => o.id === it.id && o.salidaFabrica && this._dia(o.salidaFabrica).getTime() === it.despues));
        this._setUltimo(quedan.length ? { ...ultimo, items: quedan } : null);
      }
      this._ocupado = false; this._confirm = null; this._sel.clear();
      this._msg = { tipo, ok: hechos.length, errores, saltadas };
      otraVez();
    });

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
