/**
 * Decoupled Data Repository Layer
 * Repository over the PostgreSQL API (/api/postgres/*); the browser keeps no data source of its own
 */

import { DataSourceConfig, FilterState, MediaRecord, Calificacion } from '../types';
import { fetchConSesion } from './sesionHttp';
import { getTemaMetadata, matchesCategory } from '../data/temasCatalogo';

export interface IMediaRepository {
  getRecords(filters?: Partial<FilterState>): Promise<MediaRecord[]>;
  queryRecords(filters?: Partial<FilterState>, limit?: number, offset?: number): Promise<{ records: MediaRecord[]; total: number }>;
  getKPIStats(filters?: Partial<FilterState>): Promise<any | null>;
  addRecord(record: Omit<MediaRecord, 'id'>): Promise<MediaRecord>;
  syncFromSource(force?: boolean): Promise<{ count: number; source: string; timestamp: string }>;
  getConfig(): DataSourceConfig;
  updateConfig(config: Partial<DataSourceConfig>): Promise<DataSourceConfig>;
}

// Global internal data-source switch: false (default) = table 'monitoreo', true = 'monitoreo_total' (incluye Facebook).
// Deliberately not persisted, so every session starts without Facebook.
let incluirFacebook = false;

/**
 * Name lists (actores, medios, temas, reporteros) travel as a JSON array: many names contain commas
 * ("ABC Noticias, JC Ponce"), so a comma-joined list would split them. The server accepts both.
 */
function listaParam(valores: string[]): string {
  return JSON.stringify(valores);
}

function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  if (incluirFacebook) url += (url.includes('?') ? '&' : '?') + 'incluirFacebook=1';
  return fetchConSesion(url, init);
}

/**
 * Short-lived cache of GET answers (60 s, last 40 URLs): going 30 d → 90 d → 30 d, or reopening a
 * perspective, reuses what was already downloaded instead of asking the server again. Identical
 * requests in flight share one fetch. `force` (the "Actualizar datos" button) skips it.
 */
const CACHE_TTL_MS = 60_000;
const CACHE_MAX = 40;
const respuestas = new Map<string, { t: number; datos: unknown }>();
const enVuelo = new Map<string, Promise<unknown>>();

function limpiarCacheRespuestas(): void {
  respuestas.clear();
  enVuelo.clear();
}

/** GET JSON through the cache. Throws on network/HTTP error (errors are never cached). */
async function getJson<T = any>(url: string, force = false): Promise<T> {
  const clave = (incluirFacebook ? 'fb|' : '') + url.replace(/([?&])refresh=(true|false)(&|$)/, '$1').replace(/[?&]$/, '');
  if (!force) {
    const guardada = respuestas.get(clave);
    if (guardada && Date.now() - guardada.t < CACHE_TTL_MS) return guardada.datos as T;
    const pendiente = enVuelo.get(clave);
    if (pendiente) return pendiente as Promise<T>;
  }
  const peticion = (async () => {
    const resp = await apiFetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const datos = await resp.json();
    respuestas.delete(clave);
    respuestas.set(clave, { t: Date.now(), datos });
    while (respuestas.size > CACHE_MAX) respuestas.delete(respuestas.keys().next().value as string);
    return datos;
  })();
  enVuelo.set(clave, peticion);
  try {
    return (await peticion) as T;
  } finally {
    if (enVuelo.get(clave) === peticion) enVuelo.delete(clave);
  }
}

const STORAGE_KEY_CONFIG = 'mm_datasource_config';
const STORAGE_KEY_CUSTOM_RECORDS = 'mm_custom_records';
// Usuarios guardados en el navegador por versiones antiguas: solo se borran.
const STORAGE_KEY_CUSTOM_USERS = 'mm_custom_users';

class AppDataRepository implements IMediaRepository {
  private config: DataSourceConfig;
  private memoryRecords: MediaRecord[] = [];
  private cacheTimestamp: number = 0;
  private totalEnBase: number = 0;
  private isSyncing: boolean = false;

  constructor() {
    this.config = this.loadConfig();
    this.purgeObsoleteStorage();
  }

  /**
   * Purges any huge local storage blobs that previously caused QuotaExceededError
   */
  private purgeObsoleteStorage(): void {
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem(STORAGE_KEY_CUSTOM_RECORDS);
        localStorage.removeItem(STORAGE_KEY_CUSTOM_USERS);
        localStorage.setItem('mm_active_source', 'postgres');
      } catch (e) {
        // Ignore storage exceptions
      }
    }
  }

  private loadConfig(): DataSourceConfig {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem(STORAGE_KEY_CONFIG);
        if (saved) {
          const parsed = JSON.parse(saved);
          parsed.sourceType = 'postgres';
          parsed.postgresConfigured = true;
          parsed.newsSheetName = 'monitoreo';
          return parsed;
        }
      } catch (e) {
        console.warn('Error reading saved config', e);
      }
    }

    return {
      sourceType: 'postgres',
      sheetId: '18GrnU-Q1Ci44zuiMj2fxjW169mHnKlrIRlfB-8PcPI0',
      newsSheetName: 'monitoreo',
      usersSheetName: 'USERS',
      cacheTtlSeconds: 60,
      lastSyncTime: new Date().toISOString(),
      status: 'connected',
      recordCount: 122264,
      userCount: 0,
      postgresConfigured: true
    };
  }

  private saveConfig(): void {
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(STORAGE_KEY_CONFIG, JSON.stringify(this.config));
      } catch (e) {
        console.warn('Error saving config', e);
      }
    }
  }

  public getConfig(): DataSourceConfig {
    return {
      ...this.config,
      recordCount: this.memoryRecords.length,
      userCount: 0
    };
  }

  public getIncluirFacebook(): boolean {
    return incluirFacebook;
  }

  /** Switches the global data source and drops everything cached from the previous one. */
  public setIncluirFacebook(value: boolean): void {
    if (incluirFacebook === value) return;
    incluirFacebook = value;
    this.memoryRecords = [];
    this.cacheTimestamp = 0;
    this.detailCache.clear();
    limpiarCacheRespuestas();
  }

  /** Drops every cached answer so the next reads go to the server ("Actualizar datos"). */
  public limpiarCache(): void {
    limpiarCacheRespuestas();
  }

  public async updateConfig(newConfig: Partial<DataSourceConfig>): Promise<DataSourceConfig> {
    this.config = {
      ...this.config,
      ...newConfig
    };
    this.saveConfig();
    await this.syncFromSource(true);
    return this.getConfig();
  }

  public async syncFromSource(force = false): Promise<{ count: number; source: string; timestamp: string }> {
    const now = Date.now();
    const ttlMs = (this.config.cacheTtlSeconds || 180) * 1000;

    // Check in-memory cache to respect quota limits
    if (!force && now - this.cacheTimestamp < ttlMs && this.memoryRecords.length > 0) {
      return {
        count: this.totalEnBase || this.memoryRecords.length,
        source: `Cache (${this.config.sourceType})`,
        timestamp: this.config.lastSyncTime || new Date().toISOString()
      };
    }

    if (this.isSyncing) {
      return {
        count: this.memoryRecords.length,
        source: 'Sync in progress',
        timestamp: this.config.lastSyncTime || new Date().toISOString()
      };
    }

    this.isSyncing = true;
    this.config.status = 'syncing';

    try {
      // 1. Prioritize PostgreSQL 16+ records from /api/records?source=postgres
      try {
        const apiResp = await apiFetch(`/api/records?source=postgres&limit=1&refresh=${force}`);
        if (apiResp.ok) {
          const apiJson = await apiResp.json();
          const isRealPostgres = apiJson.source && !apiJson.source.toLowerCase().includes('fallback') && !apiJson.source.toLowerCase().includes('sheets');

          if (isRealPostgres && Array.isArray(apiJson.records)) {
            this.memoryRecords = apiJson.records;
            this.totalEnBase = apiJson.totalInDatabase || 0;
            this.config.sourceType = 'postgres';
            this.config.postgresConfigured = true;
            this.config.status = 'connected';
            this.config.recordCount = apiJson.totalInDatabase || 122264;
            this.cacheTimestamp = now;
            this.config.lastSyncTime = new Date().toISOString();
            this.saveConfig();
            this.isSyncing = false;
            return {
              count: apiJson.totalInDatabase || this.memoryRecords.length,
              source: `PostgreSQL 16+ (monitoreo • ${apiJson.totalInDatabase?.toLocaleString() || '122,264'} notas)`,
              timestamp: this.config.lastSyncTime
            };
          } else if (apiJson.postgresError) {
            this.config.errorMessage = `PostgreSQL no respondió: ${apiJson.postgresError}`;
            console.warn('PostgreSQL returned error notice:', apiJson.postgresError);
          }
        }
      } catch (apiErr: any) {
        this.config.errorMessage = `Error al consultar /api/records: ${apiErr?.message || String(apiErr)}`;
        console.warn('PostgreSQL records endpoint sync failed:', apiErr);
      }

      // Sin respaldo en el navegador: la única fuente es el servidor (que aplica el alcance de cada usuario).
      this.config.status = 'error';
      this.config.lastSyncTime = new Date().toISOString();
      this.saveConfig();

      return {
        count: this.memoryRecords.length,
        source: 'Error (sin conexión con la base de datos)',
        timestamp: this.config.lastSyncTime
      };
    } catch (err: unknown) {
      console.error('Error during data repository sync:', err);
      this.config.status = 'error';
      this.config.errorMessage = err instanceof Error ? err.message : 'Error desconocido al sincronizar';
      return {
        count: this.memoryRecords.length,
        source: 'Error (Buffer activo)',
        timestamp: this.config.lastSyncTime || new Date().toISOString()
      };
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * Queries records directly from PostgreSQL when connected, returning matches and total
   */
  public async queryRecords(
    filters?: Partial<FilterState>,
    limit = 3000,
    offset = 0
  ): Promise<{ records: MediaRecord[]; total: number }> {
    try {
      const params = new URLSearchParams();
      params.set('limit', String(limit));
      params.set('offset', String(offset));
      if (filters?.search && filters.search.trim()) params.set('search', filters.search.trim());
      if (filters?.actores && filters.actores.length > 0) params.set('actores', listaParam(filters.actores));
      if (filters?.medios && filters.medios.length > 0) params.set('medios', listaParam(filters.medios));
      if (filters?.temas && filters.temas.length > 0) params.set('temas', listaParam(filters.temas));
      if (filters?.reporteros && filters.reporteros.length > 0) params.set('reporteros', listaParam(filters.reporteros));
      if (filters?.calificaciones && filters.calificaciones.length > 0) params.set('calificaciones', filters.calificaciones.join(','));
      if (filters?.estados && filters.estados.length > 0) params.set('estados', filters.estados.join(','));
      if (filters?.municipios && filters.municipios.length > 0) params.set('municipios', filters.municipios.join(','));
      if (filters?.categorias && filters.categorias.length > 0) params.set('categorias', filters.categorias.join(','));
      if (filters?.dateRange?.start) params.set('startDate', filters.dateRange.start);
      if (filters?.dateRange?.end) params.set('endDate', filters.dateRange.end);
      if (filters?.sortField) params.set('sortField', String(filters.sortField));
      if (filters?.sortDirection) params.set('sortDirection', filters.sortDirection);

      const json = await getJson(`/api/postgres/records?${params.toString()}`);
      if (json.records && Array.isArray(json.records)) {
        return { records: json.records, total: json.total ?? json.records.length };
      }
      return { records: [], total: 0 };
    } catch (e) {
      // No local fallback: the browser keeps no copy of the data. Callers keep what is on screen.
      console.warn('Postgres queryRecords failed:', e);
      throw e;
    }
  }

  private detailCache = new Map<string, { contexto?: string; fragmento?: string }>();

  /**
   * Loads Contexto/Fragmento on demand (the record listing omits them to keep payloads small)
   */
  async getRecordDetails(ids: string[]): Promise<Record<string, { contexto?: string; fragmento?: string }>> {
    const out: Record<string, { contexto?: string; fragmento?: string }> = {};
    const missing: string[] = [];
    for (const id of ids) {
      const hit = this.detailCache.get(id);
      if (hit) out[id] = hit;
      else missing.push(id);
    }

    for (let i = 0; i < missing.length; i += 100) {
      const chunk = missing.slice(i, i + 100);
      try {
        const resp = await apiFetch(`/api/postgres/records/details?ids=${encodeURIComponent(chunk.join(','))}`);
        if (!resp.ok) continue;
        const json = await resp.json();
        for (const [id, d] of Object.entries(json.details || {})) {
          this.detailCache.set(id, d as any);
          out[id] = d as any;
        }
      } catch (e) {
        console.warn('getRecordDetails failed:', e);
      }
    }
    return out;
  }

  /**
   * Fetches exact KPI metrics from PostgreSQL engine for any active filter set
   */
  public async getKPIStats(filters?: Partial<FilterState>): Promise<any | null> {
    try {
      const params = new URLSearchParams();
      if (filters?.search && filters.search.trim()) params.set('search', filters.search.trim());
      if (filters?.actores && filters.actores.length > 0) params.set('actores', listaParam(filters.actores));
      if (filters?.medios && filters.medios.length > 0) params.set('medios', listaParam(filters.medios));
      if (filters?.temas && filters.temas.length > 0) params.set('temas', listaParam(filters.temas));
      if (filters?.reporteros && filters.reporteros.length > 0) params.set('reporteros', listaParam(filters.reporteros));
      if (filters?.calificaciones && filters.calificaciones.length > 0) params.set('calificaciones', filters.calificaciones.join(','));
      if (filters?.estados && filters.estados.length > 0) params.set('estados', filters.estados.join(','));
      if (filters?.municipios && filters.municipios.length > 0) params.set('municipios', filters.municipios.join(','));
      if (filters?.categorias && filters.categorias.length > 0) params.set('categorias', filters.categorias.join(','));
      if (filters?.dateRange?.start) params.set('startDate', filters.dateRange.start);
      if (filters?.dateRange?.end) params.set('endDate', filters.dateRange.end);

      const json = await getJson(`/api/postgres/stats?${params.toString()}`);
      return json.stats;
    } catch (e) {
      console.warn('Postgres getKPIStats failed:', e);
    }
    return null;
  }

  public async getRecords(filters?: Partial<FilterState>): Promise<MediaRecord[]> {
    let result = [...this.memoryRecords];

    if (!filters) return result;

    if (filters.search) {
      const q = filters.search.toLowerCase();
      result = result.filter(r =>
        r.actor.toLowerCase().includes(q) ||
        r.medio.toLowerCase().includes(q) ||
        r.resumen.toLowerCase().includes(q) ||
        r.reportero.toLowerCase().includes(q) ||
        (r.municipio && r.municipio.toLowerCase().includes(q)) ||
        (r.estado && r.estado.toLowerCase().includes(q))
      );
    }

    if (filters.actores && filters.actores.length > 0) {
      result = result.filter(r => filters.actores!.includes(r.actor));
    }

    if (filters.medios && filters.medios.length > 0) {
      result = result.filter(r => filters.medios!.includes(r.medio));
    }

    if (filters.temas && filters.temas.length > 0) {
      result = result.filter(r => filters.temas!.includes(r.tema || r.categoria || ''));
    }

    if (filters.calificaciones && filters.calificaciones.length > 0) {
      result = result.filter(r => filters.calificaciones!.includes(r.calificacion));
    }

    if (filters.reporteros && filters.reporteros.length > 0) {
      result = result.filter(r => filters.reporteros!.includes(r.reportero));
    }

    if (filters.estados && filters.estados.length > 0) {
      result = result.filter(r => filters.estados!.includes(r.estado || r.region || ''));
    }

    if (filters.municipios && filters.municipios.length > 0) {
      result = result.filter(r => filters.municipios!.includes(r.municipio || ''));
    }

    if (filters.categorias && filters.categorias.length > 0) {
      result = result.filter(r => {
        if (r.categoria && filters.categorias!.includes(r.categoria)) return true;
        if (r.categoriaSecundaria && filters.categorias!.includes(r.categoriaSecundaria)) return true;
        const meta = getTemaMetadata(r.tema || '');
        if (meta) {
          const match = matchesCategory(meta, filters.categorias!);
          if (match.matches) return true;
        }
        return false;
      });
    }

    if (filters.dateRange) {
      const { start, end } = filters.dateRange;
      if (start) {
        result = result.filter(r => r.fecha >= start);
      }
      if (end) {
        result = result.filter(r => r.fecha <= end);
      }
    }

    if (filters.sortField) {
      const field = filters.sortField;
      const dir = filters.sortDirection === 'desc' ? -1 : 1;
      result.sort((a, b) => {
        const valA = a[field] ?? '';
        const valB = b[field] ?? '';
        if (valA < valB) return -1 * dir;
        if (valA > valB) return 1 * dir;
        return 0;
      });
    }

    return result;
  }

  public async fetchPostgresFilters(
    force = false,
    filterContext?: {
      startDate?: string;
      endDate?: string;
      categorias?: string[];
      estados?: string[];
      municipios?: string[];
      calificaciones?: Calificacion[];
      actores?: string[];
      medios?: string[];
      temas?: string[];
      reporteros?: string[];
      search?: string;
    }
  ): Promise<any> {
    try {
      const params = new URLSearchParams({ refresh: String(force) });
      if (filterContext?.startDate) params.set('startDate', filterContext.startDate);
      if (filterContext?.endDate) params.set('endDate', filterContext.endDate);
      if (filterContext?.search) params.set('search', filterContext.search);
      if (filterContext?.categorias && filterContext.categorias.length > 0) {
        params.set('categorias', filterContext.categorias.join(','));
      }
      if (filterContext?.estados && filterContext.estados.length > 0) {
        params.set('estados', filterContext.estados.join(','));
      }
      if (filterContext?.municipios && filterContext.municipios.length > 0) {
        params.set('municipios', filterContext.municipios.join(','));
      }
      if (filterContext?.calificaciones && filterContext.calificaciones.length > 0) {
        params.set('calificaciones', filterContext.calificaciones.join(','));
      }
      if (filterContext?.actores && filterContext.actores.length > 0) {
        params.set('actores', listaParam(filterContext.actores));
      }
      if (filterContext?.medios && filterContext.medios.length > 0) {
        params.set('medios', listaParam(filterContext.medios));
      }
      if (filterContext?.temas && filterContext.temas.length > 0) {
        params.set('temas', listaParam(filterContext.temas));
      }
      if (filterContext?.reporteros && filterContext.reporteros.length > 0) {
        params.set('reporteros', listaParam(filterContext.reporteros));
      }
      return await getJson(`/api/postgres/filters?${params.toString()}`, force);
    } catch (e) {
      console.warn('Error fetching postgres filters:', e);
    }
    return null;
  }

  /**
   * Type-ahead search inside a filter dropdown: names matching `texto` beyond the top-300 list,
   * scoped by the same context as fetchPostgresFilters. Returns [] on error or short text.
   */
  public async buscarOpcionesFiltro(
    campo: 'actores' | 'medios' | 'reporteros' | 'temas',
    texto: string,
    filterContext?: Parameters<AppDataRepository['fetchPostgresFilters']>[1],
    signal?: AbortSignal
  ): Promise<Array<{ name: string; count: number; categoria?: string; categoriaSecundaria?: string | null }>> {
    if (texto.trim().length < 2) return [];
    try {
      const params = new URLSearchParams({ campo, q: texto.trim() });
      const ctx = filterContext || {};
      if (ctx.startDate) params.set('startDate', ctx.startDate);
      if (ctx.endDate) params.set('endDate', ctx.endDate);
      if (ctx.search) params.set('search', ctx.search);
      if (ctx.categorias?.length) params.set('categorias', ctx.categorias.join(','));
      if (ctx.estados?.length) params.set('estados', ctx.estados.join(','));
      if (ctx.municipios?.length) params.set('municipios', ctx.municipios.join(','));
      if (ctx.calificaciones?.length) params.set('calificaciones', ctx.calificaciones.join(','));
      if (ctx.actores?.length) params.set('actores', listaParam(ctx.actores));
      if (ctx.medios?.length) params.set('medios', listaParam(ctx.medios));
      if (ctx.temas?.length) params.set('temas', listaParam(ctx.temas));
      if (ctx.reporteros?.length) params.set('reporteros', listaParam(ctx.reporteros));
      const resp = await apiFetch(`/api/postgres/filters/buscar?${params.toString()}`, { signal });
      if (resp.ok) {
        const json = await resp.json();
        return Array.isArray(json.items) ? json.items : [];
      }
    } catch (e: any) {
      if (e?.name !== 'AbortError') console.warn('Error buscando opciones de filtro:', e);
    }
    return [];
  }

  public async fetchPerspectives(
    force = false,
    startDate?: string,
    endDate?: string,
    estados?: string[],
    municipios?: string[],
    categorias?: string[],
    calificaciones?: string[]
  ): Promise<any> {
    try {
      const params = new URLSearchParams({ refresh: String(force) });
      if (startDate) params.append('startDate', startDate);
      if (endDate) params.append('endDate', endDate);
      if (estados && estados.length > 0) params.append('estados', estados.join(','));
      if (municipios && municipios.length > 0) params.append('municipios', municipios.join(','));
      if (categorias && categorias.length > 0) params.append('categorias', categorias.join(','));
      if (calificaciones && calificaciones.length > 0) params.append('calificaciones', calificaciones.join(','));
      return await getJson(`/api/postgres/perspectives?${params.toString()}`, force);
    } catch (e) {
      console.warn('Error fetching perspectives:', e);
    }
    return null;
  }

  public async fetchEntityDeepDive(
    type: 'actor' | 'medio' | 'tema',
    name: string,
    startDate?: string,
    endDate?: string,
    estados?: string[],
    municipios?: string[],
    categorias?: string[],
    calificaciones?: string[]
  ): Promise<any> {
    try {
      const params = new URLSearchParams({ type, name });
      if (startDate) params.append('startDate', startDate);
      if (endDate) params.append('endDate', endDate);
      if (estados && estados.length > 0) params.append('estados', estados.join(','));
      if (municipios && municipios.length > 0) params.append('municipios', municipios.join(','));
      if (categorias && categorias.length > 0) params.append('categorias', categorias.join(','));
      if (calificaciones && calificaciones.length > 0) params.append('calificaciones', calificaciones.join(','));
      const json = await getJson(`/api/postgres/perspectives/deepdive?${params.toString()}`);
      return json.data;
    } catch (e) {
      console.warn('Error fetching deepdive:', e);
    }
    return null;
  }

  public async fetchCumulativeTrends(
    filters?: Partial<FilterState>,
    granularity: 'week' | 'day' = 'week'
  ): Promise<any[]> {
    try {
      const params = new URLSearchParams();
      params.set('granularity', granularity);
      if (filters?.search && filters.search.trim()) params.set('search', filters.search.trim());
      if (filters?.actores && filters.actores.length > 0) params.set('actores', listaParam(filters.actores));
      if (filters?.medios && filters.medios.length > 0) params.set('medios', listaParam(filters.medios));
      if (filters?.temas && filters.temas.length > 0) params.set('temas', listaParam(filters.temas));
      if (filters?.reporteros && filters.reporteros.length > 0) params.set('reporteros', listaParam(filters.reporteros));
      if (filters?.calificaciones && filters.calificaciones.length > 0) params.set('calificaciones', filters.calificaciones.join(','));
      if (filters?.estados && filters.estados.length > 0) params.set('estados', filters.estados.join(','));
      if (filters?.municipios && filters.municipios.length > 0) params.set('municipios', filters.municipios.join(','));
      if (filters?.categorias && filters.categorias.length > 0) params.set('categorias', filters.categorias.join(','));
      if (filters?.dateRange?.start) params.set('startDate', filters.dateRange.start);
      if (filters?.dateRange?.end) params.set('endDate', filters.dateRange.end);

      const json = await getJson(`/api/postgres/trends/cumulative?${params.toString()}`);
      return json.data || [];
    } catch (e) {
      console.warn('Error fetching cumulative trends from postgres:', e);
    }
    return [];
  }

  public async getPostgresDiagnostics(): Promise<any> {
    try {
      const resp = await apiFetch('/api/postgres/diagnostics');
      if (resp.ok) {
        return await resp.json();
      }
      const errText = await resp.text();
      return { status: 'error', success: false, error: `HTTP ${resp.status}: ${errText}` };
    } catch (e: any) {
      console.warn('Error fetching diagnostics:', e);
      return { status: 'error', success: false, error: e?.message || 'Error de red al consultar diagnóstico' };
    }
  }

  public async addRecord(record: Omit<MediaRecord, 'id'>): Promise<MediaRecord> {
    throw new Error('Base de datos en modo SOLO LECTURA. No se permiten inserciones ni modificaciones.');
  }
}

export const repository = new AppDataRepository();
