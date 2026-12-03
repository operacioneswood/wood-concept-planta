// ─────────────────────────────────────────────────────────────
// js/calendario.js — Vista de calendario mensual (grande)
//
// Módulo compartido entre wood-concept-planta y wood-concept-instalacion.
// Recibe una lista de eventos y dibuja un mes completo con los ítems
// dentro de cada día. No toca datos: solo muestra.
//
//   Calendario.render(contenedor, {
//     key:    'fabrica',            // recuerda el mes que se está viendo
//     events: [{ start: Date, end?: Date, title, sub?, tag?, tip?, color, faded?, dashed? }],
//              (tag = nombre corto del proyecto, se muestra arriba del número de OP)
//     legend: [{ color, label }],   // opcional
//     note:   'texto bajo el mes',  // opcional (p. ej. "3 OPs sin fecha")
//     query:  'texto de búsqueda',  // opcional, filtra los ítems
//     printTitle: 'Fábrica · Fecha límite',  // opcional, encabezado al imprimir
//   });
//   Calendario.filter(contenedor, 'texto')   // filtra sin volver a dibujar
//
// El botón "🖨 Imprimir" deja elegir de qué mes a qué mes (por defecto el que
// se está viendo) e imprime un mes por hoja, con todos los ítems de cada día.
// ─────────────────────────────────────────────────────────────

const Calendario = {
  _state: {},          // key → { y, m, open: Set(dayKey) }
  _MAX_PER_DAY: 6,
  _MONTHS: ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'],
  _DOW: ['Lun','Mar','Mié','Jue','Vie','Sáb','Dom'],

  _esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  },
  _norm(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  },
  _day(d) {
    const x = new Date(d); x.setHours(12, 0, 0, 0); return x;
  },
  _key(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  },

  _css() {
    if (document.getElementById('cal-css')) return;
    const s = document.createElement('style');
    s.id = 'cal-css';
    s.textContent = `
.cal-wrap{background:var(--surface,#fff);border:1px solid var(--border,#e5e2dc);border-radius:12px;padding:14px 14px 10px;margin:12px 0 24px}
.cal-top{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px}
.cal-title{font-size:20px;font-weight:600;margin:0 8px 0 4px;min-width:170px}
.cal-count{font-size:12px;color:var(--text-muted,#888)}
.cal-btn{background:#fff;border:1px solid var(--border,#ddd);border-radius:8px;padding:5px 12px;font-size:13px;font-weight:600;cursor:pointer;color:var(--text,#222)}
.cal-btn:hover{background:var(--divider,#f2f0ec)}
.cal-legend{display:flex;gap:12px;flex-wrap:wrap;margin-left:auto;font-size:12px;color:var(--text-muted,#666)}
.cal-legend span{display:inline-flex;align-items:center;gap:5px}
.cal-legend i{width:10px;height:10px;border-radius:3px;display:inline-block}
.cal-grid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));border-top:1px solid var(--border,#e5e2dc);border-left:1px solid var(--border,#e5e2dc)}
.cal-dow{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted,#777);padding:6px 8px;border-right:1px solid var(--border,#e5e2dc);border-bottom:1px solid var(--border,#e5e2dc);background:var(--divider,#f7f5f2)}
.cal-cell{min-height:130px;padding:4px 4px 6px;border-right:1px solid var(--border,#e5e2dc);border-bottom:1px solid var(--border,#e5e2dc);display:flex;flex-direction:column;gap:3px;min-width:0}
.cal-cell.cal-out{background:#faf9f7}
.cal-cell.cal-out .cal-num{color:#bbb}
.cal-cell.cal-wknd{background:#fcfbf9}
.cal-num{font-size:12px;font-weight:600;color:var(--text,#333);padding:2px 4px;align-self:flex-start;border-radius:10px}
.cal-cell.cal-today .cal-num{background:#c0392b;color:#fff}
.cal-ev{display:block;font-size:11.5px;line-height:1.3;padding:3px 6px;border-radius:5px;border-left:3px solid;overflow:hidden;cursor:default}
.cal-ev b{font-weight:700;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cal-ev .cal-sub{opacity:.8;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:11px}
.cal-ev .cal-tag{display:block;font-size:10px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;opacity:.65;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cal-ev.cal-cont{opacity:.7}
.cal-ev.cal-faded{opacity:.45}
.cal-ev.cal-dashed{border-left-style:dashed}
.cal-more{background:none;border:none;color:var(--text-muted,#666);font-size:11.5px;font-weight:600;text-align:left;padding:1px 6px;cursor:pointer}
.cal-more:hover{text-decoration:underline}
.cal-note{font-size:12px;color:var(--text-muted,#777);margin-top:8px}
.cal-hidden{display:none!important}
.cal-print{display:flex;align-items:center;gap:8px;flex-wrap:wrap;background:var(--divider,#f7f5f2);border:1px solid var(--border,#e5e2dc);border-radius:10px;padding:8px 12px;margin:0 0 10px;font-size:13px}
.cal-print select{padding:4px 6px;border:1px solid var(--border,#ddd);border-radius:6px;font-size:13px;background:#fff}
.cal-btn-dark{background:#222;color:#fff;border-color:#222}
.cal-btn-dark:hover{background:#000}
@media print{.cal-print,.cal-print-btn{display:none!important}}
@media (max-width:700px){.cal-cell{min-height:80px}.cal-ev .cal-sub{display:none}.cal-title{font-size:16px;min-width:0}}
`;
    document.head.appendChild(s);
  },

  render(root, opts) {
    if (!root) return;
    this._css();
    const key = opts.key || 'default';
    const now = new Date();
    const st  = this._state[key] || (this._state[key] = { y: now.getFullYear(), m: now.getMonth(), open: new Set() });
    st.query = opts.query || '';
    st._root = root;

    const byDay = this._byDay(opts.events);

    const first  = new Date(st.y, st.m, 1, 12);
    const offset = (first.getDay() + 6) % 7;                 // lunes = 0
    const start  = new Date(st.y, st.m, 1 - offset, 12);
    const last   = new Date(st.y, st.m + 1, 0, 12);
    const weeks  = Math.ceil((offset + last.getDate()) / 7);
    const todayK = this._key(now);

    let monthCount = 0;
    const seen = new Set();
    const cells = [];
    for (let i = 0; i < weeks * 7; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i);
      const k = this._key(d);
      const inMonth = d.getMonth() === st.m;
      const items = (byDay.get(k) || []).slice().sort((x, y) => (x.sort - y.sort) || String(x.ev.title).localeCompare(String(y.ev.title)));
      if (inMonth) for (const it of items) if (!seen.has(it.ev)) { seen.add(it.ev); monthCount++; }
      const open  = st.open.has(k);
      const limit = open ? Infinity : this._MAX_PER_DAY;
      const isMon = (i % 7) === 0;
      const chips = items.map((it, idx) => {
        const ev   = it.ev;
        const cont = it.multi && !it.first && !isMon;          // continuación de un evento de varios días
        const q    = this._norm(`${ev.tag || ''} ${ev.title} ${ev.sub || ''} ${ev.search || ''}`);
        const cls  = ['cal-ev', cont ? 'cal-cont' : '', ev.faded ? 'cal-faded' : '', ev.dashed ? 'cal-dashed' : '', idx >= limit ? 'cal-hidden cal-over' : ''].filter(Boolean).join(' ');
        const color = ev.color || '#888';
        return `<span class="${cls}" data-q="${this._esc(q)}" style="border-left-color:${color};background:${color}1f;color:#222" title="${this._esc(ev.tip || [ev.tag, ev.title, ev.sub].filter(Boolean).join('\n'))}">${ev.tag && !cont ? `<span class="cal-tag">${this._esc(ev.tag)}</span>` : ''}<b>${cont ? '↳ ' : ''}${this._esc(ev.title)}</b>${ev.sub && !cont ? `<span class="cal-sub">${this._esc(ev.sub)}</span>` : ''}</span>`;
      }).join('');
      const extra = items.length > this._MAX_PER_DAY
        ? `<button type="button" class="cal-more" data-day="${k}">${open ? 'Ver menos' : `+${items.length - this._MAX_PER_DAY} más`}</button>` : '';
      const wknd = (i % 7) >= 5;
      cells.push(`<div class="cal-cell${inMonth ? '' : ' cal-out'}${wknd ? ' cal-wknd' : ''}${k === todayK ? ' cal-today' : ''}"><span class="cal-num">${d.getDate()}</span>${chips}${extra}</div>`);
    }

    const legend = (opts.legend || []).map(l => `<span><i style="background:${l.color}"></i>${this._esc(l.label)}</span>`).join('');

    // Panel de impresión: de qué mes a qué mes (por defecto, el que se está viendo).
    let printPanel = '';
    if (st.print) {
      const meses = this._mesesDisponibles();
      const opt = sel => meses.map(([y, m]) => `<option value="${y}-${m}" ${y === sel[0] && m === sel[1] ? 'selected' : ''}>${this._MONTHS[m]} ${y}</option>`).join('');
      printPanel = `
        <div class="cal-print">
          <strong>🖨 Imprimir</strong>
          <span>desde</span><select data-pr="desde">${opt(st.print.desde)}</select>
          <span>hasta</span><select data-pr="hasta">${opt(st.print.hasta)}</select>
          <span style="color:var(--text-muted,#777);font-size:12px">Un mes por hoja, con todos los ítems${st.query ? ' (solo los que coinciden con la búsqueda)' : ''}.</span>
          <span style="margin-left:auto;display:flex;gap:6px">
            <button type="button" class="cal-btn cal-btn-dark" data-pr="ok">Imprimir</button>
            <button type="button" class="cal-btn" data-pr="cancel">Cancelar</button>
          </span>
        </div>`;
    }

    root.innerHTML = `
      <div class="cal-wrap">
        <div class="cal-top">
          <button type="button" class="cal-btn" data-nav="-1" title="Mes anterior">‹</button>
          <button type="button" class="cal-btn" data-nav="0">Hoy</button>
          <button type="button" class="cal-btn" data-nav="1" title="Mes siguiente">›</button>
          <span class="cal-title">${this._MONTHS[st.m]} ${st.y}</span>
          <span class="cal-count">${monthCount} ítem${monthCount !== 1 ? 's' : ''} este mes</span>
          <button type="button" class="cal-btn cal-print-btn" data-pr="open" title="Imprimir este mes u otros">🖨 Imprimir</button>
          ${legend ? `<span class="cal-legend">${legend}</span>` : ''}
        </div>
        ${printPanel}
        <div class="cal-grid">
          ${this._DOW.map(d => `<div class="cal-dow">${d}</div>`).join('')}
          ${cells.join('')}
        </div>
        ${opts.note ? `<div class="cal-note">${this._esc(opts.note)}</div>` : ''}
      </div>
    `;

    root.querySelectorAll('[data-nav]').forEach(btn => btn.addEventListener('click', () => {
      const n = Number(btn.dataset.nav);
      if (n === 0) { const t = new Date(); st.y = t.getFullYear(); st.m = t.getMonth(); }
      else { const t = new Date(st.y, st.m + n, 1); st.y = t.getFullYear(); st.m = t.getMonth(); }
      st.open.clear();
      this.render(root, opts);
    }));
    root.querySelectorAll('.cal-more').forEach(btn => btn.addEventListener('click', () => {
      const k = btn.dataset.day;
      if (st.open.has(k)) st.open.delete(k); else st.open.add(k);
      this.render(root, opts);
    }));
    root.querySelectorAll('[data-pr]').forEach(b => {
      if (b.tagName === 'SELECT') {
        b.addEventListener('change', () => { st.print[b.dataset.pr] = b.value.split('-').map(Number); });
        return;
      }
      b.addEventListener('click', () => {
        const a = b.dataset.pr;
        if (a === 'open') {
          // Arranca en el mes que está en pantalla si está dentro de los 10 meses; si no, en el mes actual.
          const ms = this._mesesDisponibles();
          const ini = ms.find(([y, m]) => y === st.y && m === st.m) || ms[0];
          st.print = st.print ? null : { desde: ini, hasta: ini };
          this.render(root, opts);
        }
        else if (a === 'cancel') { st.print = null; this.render(root, opts); }
        else if (a === 'ok') {
          let { desde, hasta } = st.print;
          if (desde[0] * 12 + desde[1] > hasta[0] * 12 + hasta[1]) [desde, hasta] = [hasta, desde];
          this._imprimir(opts, desde, hasta, st.query);
          st.print = null; this.render(root, opts);
        }
      });
    });
    if (opts.query) this.filter(root, opts.query);
  },

  // Cada evento se reparte en los días que cubre (de inicio a fin, inclusive).
  _byDay(evs) {
    const byDay = new Map();
    for (const ev of (evs || []).filter(e => e && e.start)) {
      const a = this._day(ev.start);
      let b = ev.end ? this._day(ev.end) : a;
      if (b < a) b = a;
      const multi = b > a;
      for (let d = new Date(a), i = 0; d <= b && i < 400; d.setDate(d.getDate() + 1), i++) {
        const k = this._key(d);
        if (!byDay.has(k)) byDay.set(k, []);
        byDay.get(k).push({ ev, first: i === 0, multi, sort: a.getTime() });
      }
    }
    return byDay;
  },

  // Meses que se pueden imprimir: del primer al último mes con ítems (y siempre el que se está viendo).
  // Meses que se pueden imprimir: el mes actual y los 9 siguientes (10 en total), nunca meses pasados.
  _mesesDisponibles() {
    const hoy = new Date(), lo = hoy.getFullYear() * 12 + hoy.getMonth();
    const out = [];
    for (let i = lo; i < lo + 10; i++) out.push([Math.floor(i / 12), i % 12]);
    return out;
  },

  // Imprime de un mes a otro: una hoja horizontal por mes, con todos los ítems de cada día.
  _imprimir(opts, desde, hasta, query) {
    const q = this._norm(query || '').trim();
    const evs = (opts.events || []).filter(ev => ev && ev.start && (!q || this._norm(`${ev.tag || ''} ${ev.title} ${ev.sub || ''} ${ev.search || ''}`).includes(q)));
    const byDay = this._byDay(evs);
    const e = s => this._esc(s);
    const hoy = new Date();
    const impreso = `${hoy.getDate()} ${this._MONTHS[hoy.getMonth()].toLowerCase()} ${hoy.getFullYear()}`;
    const legend = (opts.legend || []).map(l => `<span><i style="background:${l.color}"></i>${e(l.label)}</span>`).join('');
    const titulo = opts.printTitle || 'Calendario';

    const hojas = [];
    for (let i = desde[0] * 12 + desde[1]; i <= hasta[0] * 12 + hasta[1]; i++) {
      const y = Math.floor(i / 12), m = i % 12;
      const first = new Date(y, m, 1, 12);
      const offset = (first.getDay() + 6) % 7;
      const start = new Date(y, m, 1 - offset, 12);
      const last = new Date(y, m + 1, 0, 12);
      const weeks = Math.ceil((offset + last.getDate()) / 7);
      let n = 0;
      const seen = new Set();
      const cells = [];
      for (let c = 0; c < weeks * 7; c++) {
        const d = new Date(start); d.setDate(start.getDate() + c);
        const inMonth = d.getMonth() === m;
        const items = inMonth ? (byDay.get(this._key(d)) || []).slice().sort((x, z) => (x.sort - z.sort) || String(x.ev.title).localeCompare(String(z.ev.title))) : [];
        for (const it of items) if (!seen.has(it.ev)) { seen.add(it.ev); n++; }
        const isMon = (c % 7) === 0;
        const chips = items.map(it => {
          const ev = it.ev, cont = it.multi && !it.first && !isMon, color = ev.color || '#888';
          return `<div class="ev" style="border-left-color:${color};background:${color}22">${ev.tag && !cont ? `<span class="tg">${e(ev.tag)}</span>` : ''}<b>${cont ? '↳ ' : ''}${e(ev.title)}</b>${ev.sub && !cont ? `<span class="sb">${e(ev.sub)}</span>` : ''}</div>`;
        }).join('');
        cells.push(`<div class="c${inMonth ? '' : ' out'}"><span class="n">${inMonth ? d.getDate() : ''}</span>${chips}</div>`);
      }
      hojas.push(`<section class="hoja">
        <div class="hd"><h1>${e(titulo)} · ${this._MONTHS[m]} ${y}</h1><span class="mt">${n} ítem${n !== 1 ? 's' : ''}${q ? ` · búsqueda: "${e(query)}"` : ''} · impreso el ${impreso}</span></div>
        ${legend ? `<div class="lg">${legend}</div>` : ''}
        <div class="g">${this._DOW.map(d => `<div class="dw">${d}</div>`).join('')}${cells.join('')}</div>
      </section>`);
    }

    const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${e(titulo)}</title><style>
@page{size:letter landscape;margin:9mm}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font-family:"Segoe UI",Arial,sans-serif;color:#222;margin:0}
.hoja{break-after:page}.hoja:last-child{break-after:auto}
.hd{display:flex;align-items:baseline;gap:12px;margin-bottom:4px}
h1{font-size:16pt;margin:0}.mt{font-size:8.5pt;color:#666}
.lg{display:flex;gap:12px;font-size:8pt;color:#555;margin-bottom:5px}.lg span{display:inline-flex;align-items:center;gap:4px}.lg i{width:9px;height:9px;border-radius:2px;display:inline-block}
.g{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));border-top:1px solid #bbb;border-left:1px solid #bbb}
.dw{font-size:7.5pt;font-weight:700;text-transform:uppercase;color:#555;background:#f1efeb;padding:3px 5px;border-right:1px solid #bbb;border-bottom:1px solid #bbb}
.c{min-height:24mm;padding:2px 3px 3px;border-right:1px solid #bbb;border-bottom:1px solid #bbb;display:flex;flex-direction:column;gap:2px;min-width:0;break-inside:avoid}
.c.out{background:#f6f5f2}
.n{font-size:8pt;font-weight:700}
.ev{font-size:7pt;line-height:1.2;padding:1px 4px;border-left:3px solid;border-radius:3px;overflow:hidden}
.ev b{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ev .tg{display:block;font-size:6pt;font-weight:700;text-transform:uppercase;letter-spacing:.03em;opacity:.7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ev .sb{display:block;opacity:.85;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
</style></head><body>${hojas.join('')}</body></html>`;

    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    document.body.appendChild(f);
    const d = f.contentWindow.document;
    d.open(); d.write(html); d.close();
    const quitar = () => { try { f.remove(); } catch (err) {} };
    f.contentWindow.onafterprint = quitar;
    setTimeout(() => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (err) { quitar(); } }, 250);
    setTimeout(quitar, 180000);
  },

  // Oculta los ítems que no coinciden con la búsqueda (sin volver a dibujar).
  filter(root, query) {
    if (!root) return;
    const st = Object.values(this._state).find(s => s._root === root);
    if (st) st.query = query || '';
    const q = this._norm(query).trim();
    root.querySelectorAll('.cal-ev').forEach(chip => {
      const over = chip.classList.contains('cal-over');
      const hit  = !q || (chip.dataset.q || '').includes(q);
      chip.classList.toggle('cal-hidden', !hit || (over && !q));
    });
    root.querySelectorAll('.cal-more').forEach(b => b.classList.toggle('cal-hidden', !!q));
  },
};
