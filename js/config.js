// ─────────────────────────────────────────────────────────────
// js/config.js — Plant configuration and shared utilities
// ─────────────────────────────────────────────────────────────

// ── Production stages in order ────────────────────────────────
const STAGES = [
  { id: 'corte',        label: 'Corte',        color: '#3B6D11' },
  { id: 'enchape',      label: 'Enchape',      color: '#533AB7' },
  { id: 'ebanisteria',  label: 'Ebanistería',  color: '#8B3A1C' },
  { id: 'pintura',      label: 'Pintura',      color: '#9B5C0A' },
];

const STAGE_IDS    = STAGES.map(s => s.id);
const STAGE_LABELS = Object.fromEntries(STAGES.map(s => [s.id, s.label]));
const STAGE_COLORS = Object.fromEntries(STAGES.map(s => [s.id, s.color]));

// Field key names → ClickUp custom field property names (must match ClickUp field labels after camelCase normalization)
const STAGE_INICIO = { corte: 'inicioCorte', enchape: 'inicioEnchape', ebanisteria: 'inicioArmado', pintura: 'inicioPintura' };
const STAGE_FIN    = { corte: 'finCorte',    enchape: 'finEnchape',    ebanisteria: 'finArmado',    pintura: 'finPintura'    };

// ── ClickUp statuses that count as "in plant" ─────────────────
const ACTIVE_STATUSES = new Set(['fabrica', 'corte', 'enchape', 'ebanisteria', 'en ebanisteria', 'en pintura', 'pendiente de revision', 'reproceso', 'pendiente por obra', 'pendiente chapilla']);

// Statuses that haven't entered any concrete production stage yet — only
// these are eligible for the priority-based fecha límite push. An OP
// already in corte/enchape/ebanistería/pintura is in progress and its
// date should not move.
const PRIORITY_SHIFTABLE_STATUSES = new Set(['enviado a fabrica']);

const STATUS_DISPLAY = {
  'fabrica':               { label: 'Fábrica',              cls: 'sb-green'  },
  'en ebanisteria':        { label: 'En Ebanistería',       cls: 'sb-amber'  },
  'en pintura':            { label: 'En Pintura',           cls: 'sb-purple' },
  'pendiente de revision': { label: 'Pend. Revisión',       cls: 'sb-gray'   },
  'reproceso':             { label: 'Reproceso',            cls: 'sb-repro'  },
  'pendiente por obra':    { label: 'Pend. por Obra',       cls: 'sb-obra'   },
  'pendiente chapilla':    { label: 'Pend. Chapilla',       cls: 'sb-chapilla' },
  'empaque':               { label: 'Empaque',              cls: 'sb-other'  },
};

// Los ítems enviados a fábrica ahora llegan con el estado "enviado a fabrica";
// "fabrica" queda solo para las tareas (proyectos).
ACTIVE_STATUSES.add('enviado a fabrica');
STATUS_DISPLAY['enviado a fabrica'] = { label: 'Enviado a fábrica', cls: 'sb-green' };

// ── Priority-based fecha límite push ────────────────────────────
// When brand-new OPs show up in a ranked project (Tablero priority list),
// a pending proposal is created to push out the fecha límite of every
// "Fábrica" OP belonging to a project ranked *after* it — by (# of new
// OPs) × the real median days-per-OP duration in ebanistería, computed
// live from historial. Requires manual approval from the global banner
// before anything is written to ClickUp. This constant is only the
// fallback used before there's enough history to compute that duration.
const PRIORITY_PUSH_DAYS = 5;

// ── Fecha límite de la cola "Enviado a fábrica" ──────────────────
// Un ítem que entra a la cola queda con: hoy + 30 días hábiles (fabricación) +
// 1 día hábil por cada ítem que tiene delante (espera para asignarse).
// Cada ingreso nuevo corre COLA_DIAS_POR_ITEM días hábiles a los ítems que quedan detrás en prioridad.
// (Si se vuelve a usar un valor con decimales, p. ej. 0.75, hace falta la tabla cola_fechas en Supabase.)
const COLA_DIAS_FABRICACION = 30;
const COLA_DIAS_POR_ITEM    = 1;

// Días hábiles de Wood Concept: lunes a sábado, menos los feriados de Panamá.
function _pascua(y) {                       // algoritmo de Meeus/Jones/Butcher
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(y, mes - 1, dia);
}
const _feriadosCache = {};
function feriadosPanama(y) {
  if (_feriadosCache[y]) return _feriadosCache[y];
  const key = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const set = new Set();
  [[1,1],[1,9],[5,1],[11,3],[11,4],[11,5],[11,10],[11,28],[12,8],[12,25]].forEach(([m, d]) => set.add(key(new Date(y, m - 1, d))));
  // Día de los Caídos / Duelo Nacional: 20 de dic.; si cae domingo se pasa al lunes 21.
  const duelo = new Date(y, 11, 20); if (duelo.getDay() === 0) duelo.setDate(21); set.add(key(duelo));
  const p = _pascua(y);
  [-48, -47, -2].forEach(off => { const d = new Date(p); d.setDate(d.getDate() + off); set.add(key(d)); });  // Carnaval (lun y mar) y Viernes Santo
  return (_feriadosCache[y] = set);
}
function esDiaHabil(d) {
  if (d.getDay() === 0) return false;       // domingo
  const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return !feriadosPanama(d.getFullYear()).has(k);
}
// Suma n días hábiles (entero) a una fecha; n = 0 devuelve la misma fecha.
function sumarDiasHabiles(date, n) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  let left = Math.round(n);
  while (left > 0) { d.setDate(d.getDate() + 1); if (esDiaHabil(d)) left--; }
  return d;
}
function diaKey(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

// ── Performance targets per role ─────────────────────────────
const TARGETS = {
  ebanista:   { weekly: 5,  monthly: 20 },
  pintor:     { weekly: 3,  monthly: 12 },
  contratista:{ weekly: 3,  monthly: 12 },
};

// ── Contratistas conocidos (auto-clasificados en primer sync) ─
const CONTRATISTAS_CONOCIDOS = new Set([
  'jose','simon','david','alex','valentin','lizardo','dimas',
]);

// ── Personas excluidas de la web app (siguen en ClickUp) ─────
const EXCLUDED_PERSONAS = new Set([
  'luis polo','manuel/camano','alvaro','andersson','carlos','edward',
  'jose escobar jr.','nolberto','equipo de corte y canteo',
]);
const isExcluded = name => EXCLUDED_PERSONAS.has(normStr(name));

// ── Default ClickUp connection ────────────────────────────────
// Key stored in localStorage takes priority over this default.
// Note: this file is in GitHub — keep repo private if this key is sensitive.
const DEFAULT_API_KEY = 'pk_88470791_HQLTVBC5M58X1SD3H6BHDSYQFLIX931H';
const DEFAULT_LIST_ID = '90090072307';

// ── Shared utilities ──────────────────────────────────────────

const normStr = s => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const esc     = s => (s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const el      = id => document.getElementById(id);

function tsToDate(ms) {
  if (ms === null || ms === undefined || ms === '') return null;
  const n = Number(ms);
  return isNaN(n) || n === 0 ? null : new Date(n);
}

function fmtDate(d) {
  if (!d) return '';
  return `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}`;
}

function fmtDateFull(d) {
  if (!d) return '';
  return `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}`;
}

function isoToDate(iso) {
  if (!iso) return null;
  const d = new Date(iso + 'T12:00:00');
  return isNaN(d) ? null : d;
}

function daysBetween(a, b) {
  if (!a || !b) return null;
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

function daysSince(d) {
  if (!d) return null;
  return Math.round((Date.now() - d.getTime()) / 86400000);
}

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

// ClickUp workflow statuses that map directly to a production stage.
const STATUS_TO_STAGE = {
  corte:            'corte',
  enchape:          'enchape',
  ebanisteria:      'ebanisteria',
  'en ebanisteria': 'ebanisteria',
  pintura:          'pintura',
  'en pintura':     'pintura',
};

function _dateStage(op) {
  for (let i = STAGES.length - 1; i >= 0; i--) {
    const s = STAGES[i].id;
    if (op[STAGE_INICIO[s]] && !op[STAGE_FIN[s]]) return s;
  }
  // No open stage — find the last completed one to suggest next
  for (let i = STAGES.length - 1; i >= 0; i--) {
    if (op[STAGE_FIN[STAGES[i].id]]) {
      return i < STAGES.length - 1 ? STAGES[i + 1].id : null;
    }
  }
  return null;
}

// Derive current stage from two signals — ClickUp's workflow status and the
// internal Inicio/Fin date fields — and trust whichever shows more progress.
// Either one can lag behind the other (ClickUp status changed manually without
// touching the app, or the app advanced a stage before ClickUp's status caught up),
// so neither source alone is reliable; the furthest-along stage wins.
function getCurrentStage(op) {
  const statusStage = STATUS_TO_STAGE[normStr(op.status || '')] || null;
  const dateStage    = _dateStage(op);

  if (!statusStage) return dateStage;
  if (!dateStage) return statusStage;

  const statusIdx = STAGE_IDS.indexOf(statusStage);
  const dateIdx   = STAGE_IDS.indexOf(dateStage);
  return statusIdx >= dateIdx ? statusStage : dateStage;
}

// Count how many stages are fully done
function countCompletedStages(op) {
  return STAGES.filter(s => !!op[STAGE_FIN[s.id]]).length;
}

// First date any work started on this OP
function firstActivityDate(op) {
  for (const s of STAGES) {
    if (op[STAGE_INICIO[s.id]]) return op[STAGE_INICIO[s.id]];
  }
  return null;
}

// Old stage IDs → new stage IDs (for data saved before renames)
const STAGE_ALIASES = { armado: 'ebanisteria', enchapillado: 'enchape' };

// Sub-processes per stage shown in assignment UI
const STAGE_SUBPROCESOS = {
  enchape: [
    { id: 'sabanas',  label: 'Sábanas'  },
    { id: 'canteo',   label: 'Canteo'   },
    { id: 'enchapar', label: 'Enchapar' },
  ],
  corte: [
    { id: 'ensamble', label: 'Ensamble' },
  ],
};

// Tiempos modal stages — 3 main rows with optional sub-process time rows
const TIEMPO_STAGES = [
  {
    id: 'corte', label: 'Corte', color: '#3B6D11',
    subs: [{ id: 'ensamble', label: 'Ensamble' }],
  },
  {
    id: 'enchape', label: 'Enchape', color: '#533AB7',
    subs: [
      { id: 'sabanas',  label: 'Sábanas'  },
      { id: 'canteo',   label: 'Canteo'   },
      { id: 'enchapar', label: 'Enchapar' },
    ],
  },
  {
    id: 'ebanisteria', label: 'Ebanistería', color: '#8B3A1C',
    subs: [],
  },
];

function subproLabel(id) {
  for (const subs of Object.values(STAGE_SUBPROCESOS)) {
    const found = subs.find(s => s.id === id);
    if (found) return found.label;
  }
  return id;
}

// Predefined part names for the hybrid dropdown
const PARTES_PREDEFINIDAS = [
  'Puerta(s)', 'Panel', 'Panelado', 'Mueble', 'Gaveta(s)',
  'Revestimiento', 'Estructura', 'Cubierta', 'Marco', 'Tapa', 'Cajonería',
];
