// ─────────────────────────────────────────────────────────────
// js/db.js — Supabase client + all CRUD operations
//
// Replaces localStorage for all operational data.
// Credentials are stored in localStorage only as config
// (URL + anon key), never operational data.
// ─────────────────────────────────────────────────────────────

const SUPABASE_URL     = 'https://uldbmnvstmeukkqdunnz.supabase.co';
const SUPABASE_ANON    = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVsZGJtbnZzdG1ldWtrcWR1bm56Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE4NzY2MDEsImV4cCI6MjA5NzQ1MjYwMX0.SvaLILKDyO-c9Hl4OQktBjQYysvMkK9wRsh-JxiNPmo';

const DB = {
  _sb: null,

  init() {
    this._sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON);
  },

  // ── Internal helper ───────────────────────────────────────
  async _q(fn) {
    const { data, error } = await fn(this._sb);
    if (error) { console.error('[DB]', error.message); throw error; }
    return data;
  },

  // ════════════════════════════════════════════════════════
  // PERSONAS
  // ════════════════════════════════════════════════════════
  // Fetches everyone, active AND inactive — the app needs to know who's
  // been deliberately deactivated so it can keep hiding them even though
  // they may still be a live option in ClickUp's EBANISTA dropdown.
  async getPersonas() {
    return this._q(sb => sb.from('personas').select('*').order('nombre'));
  },

  async upsertPersona(nombre, tipo) {
    return this._q(sb => sb.from('personas').upsert(
      { nombre, tipo, activo: true },
      { onConflict: 'nombre' }
    ));
  },

  // Creates a person only if the name doesn't exist at all — a DB-level
  // guarantee (ON CONFLICT DO NOTHING) that never touches an existing row,
  // even a deactivated one. Used by auto-seeding from ClickUp so a stale
  // local snapshot can never accidentally resurrect someone who was deleted.
  async seedPersonaIfMissing(nombre, tipo) {
    return this._q(sb => sb.from('personas').upsert(
      { nombre, tipo, activo: true },
      { onConflict: 'nombre', ignoreDuplicates: true }
    ));
  },

  // Added directly from the web app — not sourced from ClickUp's EBANISTA dropdown,
  // so it's exempt from the auto-prune that hides people removed from ClickUp.
  async addPersonaManual(nombre, tipo) {
    return this._q(sb => sb.from('personas').upsert(
      { nombre, tipo, activo: true, origen: 'manual' },
      { onConflict: 'nombre' }
    ));
  },

  async setPersonaActivo(nombre, activo) {
    return this._q(sb => sb.from('personas').update({ activo }).eq('nombre', nombre));
  },

  // ════════════════════════════════════════════════════════
  // ASIGNACIONES  (op_id + etapa + persona = unique)
  // ════════════════════════════════════════════════════════
  async getAsignaciones() {
    return this._q(sb => sb.from('asignaciones').select('*'));
  },

  async setAsignacion(op_id, etapa, persona, fecha_asignacion = null, comentario = null) {
    // Upsert by (op_id, etapa, persona) — allows multiple people per OP
    return this._q(sb => sb.from('asignaciones').upsert(
      { op_id, etapa, persona,
        fecha_asignacion: fecha_asignacion || new Date().toISOString().slice(0, 10),
        comentario: comentario ?? null,
      },
      { onConflict: 'op_id,etapa,persona' }
    ));
  },

  async removeAsignacion(op_id, persona = null, etapa = null) {
    let q = this._sb.from('asignaciones').delete().eq('op_id', op_id);
    if (persona) q = q.eq('persona', persona);
    if (etapa)   q = q.eq('etapa', etapa);
    const { error } = await q;
    if (error) throw error;
  },

  async updateSubprocesos(op_id, etapa, persona, subprocesos) {
    return this._q(sb => sb.from('asignaciones')
      .update({ subprocesos })
      .eq('op_id', op_id).eq('etapa', etapa).eq('persona', persona));
  },

  // ════════════════════════════════════════════════════════
  // HISTORIAL  (auto-generated from ClickUp×Supabase cross)
  // ════════════════════════════════════════════════════════
  async getHistorial() {
    return this._q(sb => sb.from('historial').select('*').order('fecha_fin', { ascending: false }));
  },

  async upsertHistorial({ op_id, etapa, persona, fecha_inicio, fecha_fin, es_reproceso, comentario, subprocesos = null }) {
    const row = { op_id, etapa, persona, fecha_inicio, fecha_fin, es_reproceso: !!es_reproceso, comentario: comentario ?? null };
    if (subprocesos) row.subprocesos = subprocesos;
    return this._q(sb => sb.from('historial').upsert(row, { onConflict: 'op_id,etapa,persona' }));
  },

  async deleteHistorial(op_id, etapa, persona) {
    const { error } = await this._sb.from('historial').delete()
      .eq('op_id', op_id).eq('etapa', etapa).eq('persona', persona);
    if (error) throw error;
  },

  // ════════════════════════════════════════════════════════
  // PRODUCCION  (log of completed OPs)
  // ════════════════════════════════════════════════════════
  async getProduccion() {
    return this._q(sb => sb.from('produccion').select('*').order('fecha_salida', { ascending: false }));
  },

  async addProduccion({ op_id, nombre_op, proyecto, persona, fecha_salida, es_reproceso, dias_en_planta }) {
    return this._q(sb => sb.from('produccion').insert(
      { op_id, nombre_op, proyecto, persona, fecha_salida, es_reproceso: !!es_reproceso, dias_en_planta: dias_en_planta ?? null }
    ));
  },

  // ════════════════════════════════════════════════════════
  // PRIORIDADES  (ordered list of project ids)
  // ════════════════════════════════════════════════════════
  async getPrioridades() {
    return this._q(sb => sb.from('prioridades').select('*').order('orden'));
  },

  async setPrioridades(orderedProjects) {
    // orderedProjects = [{ proyecto_id, proyecto_nombre }, ...]
    const rows = orderedProjects.map((p, i) => ({
      proyecto_id:     p.proyecto_id,
      proyecto_nombre: p.proyecto_nombre,
      orden:           i,
    }));
    // Delete all then re-insert to maintain order cleanly
    await this._q(sb => sb.from('prioridades').delete().neq('orden', -999));
    if (rows.length) {
      await this._q(sb => sb.from('prioridades').insert(rows));
    }
  },

  // ════════════════════════════════════════════════════════
  // TIEMPOS_OP  (manual time registration per stage)
  // ════════════════════════════════════════════════════════
  async getTiempos(opId) {
    return this._q(sb => sb.from('tiempos_op').select('*').eq('op_id', opId));
  },

  async getAllTiempos() {
    return this._q(sb => sb.from('tiempos_op').select('*'));
  },

  async upsertTiempo({ op_id, nombre_op, etapa, fecha_inicio, hora_inicio, fecha_fin, hora_fin }) {
    return this._q(sb => sb.from('tiempos_op').upsert(
      { op_id, nombre_op, etapa, fecha_inicio, hora_inicio, fecha_fin, hora_fin,
        updated_at: new Date().toISOString() },
      { onConflict: 'op_id,etapa' }
    ));
  },

  // ════════════════════════════════════════════════════════
  // PLANOS  (who currently holds the physical plan for an OP)
  // ════════════════════════════════════════════════════════
  async getPlanos() {
    return this._q(sb => sb.from('planos').select('*'));
  },

  async setPlano(op_id, persona) {
    return this._q(sb => sb.from('planos').upsert(
      { op_id, persona, updated_at: new Date().toISOString() },
      { onConflict: 'op_id' }
    ));
  },

  async removePlano(op_id) {
    const { error } = await this._sb.from('planos').delete().eq('op_id', op_id);
    if (error) throw error;
  },

  // ════════════════════════════════════════════════════════
  // PARTES_OP  (sub-components within an assignment)
  // ════════════════════════════════════════════════════════
  async getPartes() {
    return this._q(sb => sb.from('partes_op').select('*').order('created_at'));
  },

  async addParte({ op_id, etapa, persona, nombre, fecha_inicio = null, notas = null }) {
    return this._q(sb => sb.from('partes_op')
      .insert({ op_id, etapa, persona, nombre, fecha_inicio, notas })
      .select().single());
  },

  async finParte(id, fecha_fin) {
    return this._q(sb => sb.from('partes_op')
      .update({ fecha_fin }).eq('id', id).select().single());
  },

  async updateParte(id, fecha_inicio, fecha_fin) {
    return this._q(sb => sb.from('partes_op')
      .update({ fecha_inicio, fecha_fin }).eq('id', id).select().single());
  },

  async deleteParte(id) {
    const { error } = await this._sb.from('partes_op').delete().eq('id', id);
    if (error) throw error;
  },

  // ════════════════════════════════════════════════════════
  // CRON_SEEN_OPS  (which OPs the priority-push logic has already seen —
  // shared across every device so a new arrival only triggers one push)
  // ════════════════════════════════════════════════════════
  async getSeenOpIds() {
    const rows = await this._q(sb => sb.from('cron_seen_ops').select('op_id'));
    return new Set((rows || []).map(r => r.op_id));
  },

  // op_id → fecha en que se vio por primera vez (para detectar OPs que VUELVEN a entrar a la cola).
  async getSeenMap() {
    const rows = await this._q(sb => sb.from('cron_seen_ops').select('op_id, seen_at').limit(10000));
    return new Map((rows || []).map(r => [r.op_id, new Date(r.seen_at)]));
  },

  async markOpsSeen(opIds) {
    if (!opIds.length) return;
    const rows = opIds.map(op_id => ({ op_id }));
    return this._q(sb => sb.from('cron_seen_ops').upsert(rows, { onConflict: 'op_id', ignoreDuplicates: true }));
  },

  // Reclama los ids (solo los que nadie había visto) y devuelve un Set con los que SÍ reclamó
  // este equipo — así dos pantallas abiertas a la vez no aplican dos veces el mismo ingreso.
  async claimOpsSeen(opIds) {
    if (!opIds.length) return new Set();
    const rows = opIds.map(op_id => ({ op_id }));
    const data = await this._q(sb => sb.from('cron_seen_ops')
      .upsert(rows, { onConflict: 'op_id', ignoreDuplicates: true }).select('op_id'));
    return new Set((data || []).map(r => r.op_id));
  },

  // Deshace el reclamo (p. ej. si ClickUp rechazó la fecha) para que el próximo sync lo reintente.
  async unmarkOpsSeen(opIds) {
    if (!opIds.length) return;
    const { error } = await this._sb.from('cron_seen_ops').delete().in('op_id', opIds);
    if (error) throw error;
  },

  // ════════════════════════════════════════════════════════
  // COLA_FECHAS  (fecha límite de la cola "Enviado a fábrica":
  //   fecha = sumar(base, round(dias)) días hábiles; dias admite fracciones de 0.75
  //   para que los corrimientos no se redondeen en cada ingreso)
  // ════════════════════════════════════════════════════════
  async getColaFechas() {
    return this._q(sb => sb.from('cola_fechas').select('op_id,base,dias'));
  },

  async setColaFechas(rows) {
    if (!rows.length) return;
    return this._q(sb => sb.from('cola_fechas').upsert(rows, { onConflict: 'op_id' }));
  },

  // ════════════════════════════════════════════════════════
  // CRON_PENDING_SHIFT  (one accumulating fecha-límite proposal per
  // triggering project, awaiting manual approval — shared across every
  // device)
  // ════════════════════════════════════════════════════════
  async getPendingShifts() {
    return this._q(sb => sb.from('cron_pending_shift')
      .select('*').eq('status', 'pending').order('created_at', { ascending: true }));
  },

  async upsertPendingShift({ id, top_project, new_op_count, push_days }) {
    const row = { top_project, new_op_count, push_days, status: 'pending' };
    if (id) row.id = id;
    return this._q(sb => sb.from('cron_pending_shift').upsert(row).select().single());
  },

  async resolvePendingShift(id, status) {
    return this._q(sb => sb.from('cron_pending_shift')
      .update({ status, resolved_at: new Date().toISOString() }).eq('id', id));
  },

  // ════════════════════════════════════════════════════════
  // CRON_COMENTARIOS  (comentarios de Cronograma por OP y pestaña — compartidos
  // entre todos los equipos; tipo = 'fabrica' | 'pintura' | 'empaque')
  // ════════════════════════════════════════════════════════
  async getCronComentarios() {
    return this._q(sb => sb.from('cron_comentarios').select('op_id,tipo,texto'));
  },

  // Texto vacío = borra el comentario.
  async setCronComentario(op_id, tipo, texto) {
    if (!texto) {
      const { error } = await this._sb.from('cron_comentarios').delete().eq('op_id', op_id).eq('tipo', tipo);
      if (error) throw error;
      return;
    }
    return this._q(sb => sb.from('cron_comentarios')
      .upsert({ op_id, tipo, texto, updated_at: new Date().toISOString() }, { onConflict: 'op_id,tipo' }));
  },

  // ════════════════════════════════════════════════════════
  // VINCULOS  (2 OPs sharing one physical plano — linked as one)
  // ════════════════════════════════════════════════════════
  async getVinculos() {
    return this._q(sb => sb.from('op_vinculos').select('*'));
  },

  async addVinculo(op_id_1, op_id_2) {
    // Canonical order so (A,B) and (B,A) never create duplicate rows
    const [a, b] = [op_id_1, op_id_2].sort();
    return this._q(sb => sb.from('op_vinculos')
      .insert({ op_id_1: a, op_id_2: b })
      .select().single());
  },

  async removeVinculo(id) {
    const { error } = await this._sb.from('op_vinculos').delete().eq('id', id);
    if (error) throw error;
  },

  // ════════════════════════════════════════════════════════
  // PROYECTOS_UNION  (uniones hechas a mano en el Tablero)
  //   tipo 'grupo'      → origen = nombre base del proyecto, destino = proyecto al que se une
  //   tipo 'cotizacion' → origen = id de la tarea raíz (cotización), destino = proyecto al que va
  //                       ('sep:<id>' = separada, queda como proyecto propio)
  // ════════════════════════════════════════════════════════
  async getUniones() {
    return this._q(sb => sb.from('proyectos_union').select('tipo,origen,destino'));
  },

  async setUniones(rows) {
    if (!rows.length) return;
    return this._q(sb => sb.from('proyectos_union').upsert(rows, { onConflict: 'tipo,origen' }));
  },

  // ════════════════════════════════════════════════════════
  // SETUP — create tables if they don't exist (run once)
  // ════════════════════════════════════════════════════════
  async setupTables() {
    const sql = `
      create table if not exists personas (
        id               uuid primary key default gen_random_uuid(),
        nombre           text not null unique,
        tipo             text not null check (tipo in ('ebanista','pintor','ambos')),
        activo           boolean default true,
        origen           text not null default 'clickup',
        created_at       timestamptz default now()
      );

      create table if not exists asignaciones (
        id               uuid primary key default gen_random_uuid(),
        op_id            text not null,
        etapa            text not null,
        persona          text not null,
        fecha_asignacion date not null default current_date,
        created_at       timestamptz default now(),
        unique(op_id, etapa)
      );

      create table if not exists historial (
        id               uuid primary key default gen_random_uuid(),
        op_id            text not null,
        etapa            text not null,
        persona          text not null,
        fecha_inicio     date,
        fecha_fin        date,
        es_reproceso     boolean default false,
        created_at       timestamptz default now(),
        unique(op_id, etapa)
      );

      create table if not exists produccion (
        id               uuid primary key default gen_random_uuid(),
        op_id            text not null,
        nombre_op        text not null,
        proyecto         text,
        persona          text not null,
        fecha_salida     date not null,
        es_reproceso     boolean default false,
        dias_en_planta   integer,
        created_at       timestamptz default now()
      );

      create table if not exists prioridades (
        id               uuid primary key default gen_random_uuid(),
        proyecto_id      text not null unique,
        proyecto_nombre  text,
        orden            integer not null
      );

      create table if not exists cron_seen_ops (
        op_id            text primary key,
        seen_at          timestamptz not null default now()
      );

      create table if not exists cron_pending_shift (
        id               uuid primary key default gen_random_uuid(),
        created_at       timestamptz not null default now(),
        top_project      text not null,
        new_op_count     integer not null,
        push_days        numeric not null,
        status           text not null default 'pending',
        resolved_at      timestamptz
      );

      create table if not exists op_vinculos (
        id               uuid primary key default gen_random_uuid(),
        op_id_1          text not null,
        op_id_2          text not null,
        created_at       timestamptz default now(),
        unique(op_id_1, op_id_2)
      );

      create table if not exists proyectos_union (
        id               uuid primary key default gen_random_uuid(),
        tipo             text not null check (tipo in ('grupo','cotizacion')),
        origen           text not null,
        destino          text not null,
        created_at       timestamptz default now(),
        unique(tipo, origen)
      );

      create table if not exists cola_fechas (
        op_id            text primary key,
        base             date not null,
        dias             numeric not null,
        updated_at       timestamptz default now()
      );
      alter table cola_fechas disable row level security;
    `;
    const { error } = await this._sb.rpc('exec_sql', { sql }).single().catch(() => ({ error: null }));
    // exec_sql may not exist — caller should run SQL manually in Supabase dashboard
    return !error;
  },
};
