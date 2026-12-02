import 'dotenv/config';
import express from 'express';
import { getMediaRecordsFromSheets } from './services/googleSheets.js';
import {
  getPostgresDiagnostics,
  getPostgresRecords,
  getPostgresRecordDetails,
  getPostgresKPIStats,
  getPostgresFilterOptions,
  getPerspectiveSummaries,
  getEntityDeepDive,
  getPostgresCumulativeTrends,
  monitoreoTable,
  runWithFuente,
} from './services/postgres.js';
import { getComparativoActores } from './services/comparativo.js';
import { crearTokenComparativo, leerTokenComparativo, validarSolicitud } from './services/enlaceComparativo.js';
import {
  requiereSesion,
  aplicarAlcance,
  soloAdmin,
  tieneAlcance,
  faltaSecreto,
  crearToken,
  ponerCookieSesion,
  borrarCookieSesion,
  invalidarCacheUsuario,
} from './services/auth.js';
import {
  verificarCredenciales,
  registrarAcceso,
  listarUsuarios,
  buscarPorId,
  crearUsuario,
  actualizarUsuario,
  eliminarUsuario,
  contarAdminsActivos,
  passwordCoincide,
  obtenerTerritorios,
  validarPassword,
  esCorreoValido,
  esRol,
  normalizarUsuario,
  normalizarTerritorios,
  type CambiosUsuario,
} from './services/usuarios.js';

const app = express();

app.use(express.json());

// Data source per request: ?incluirFacebook=1 reads 'monitoreo_total', otherwise 'monitoreo'
app.use((req, res, next) => {
  const flag = String(req.query?.incluirFacebook ?? '');
  runWithFuente(flag === '1' || flag === 'true', next);
});

// Resilient URL normalizer for Vercel Serverless Functions and standalone Express
// Handles both Vercel rewrites (x-matched-path, query.__url) and standard proxying
app.use((req, res, next) => {
  const queryUrl = typeof req.query?.__url === 'string' ? req.query.__url : '';
  const matchedHeader = (req.headers['x-matched-path'] || req.headers['x-vercel-matched-path']) as string;
  
  if (queryUrl) {
    req.url = '/api/' + queryUrl.replace(/^\/+/, '');
  } else if (matchedHeader && matchedHeader.startsWith('/api')) {
    req.url = matchedHeader;
  } else if (req.originalUrl && req.originalUrl.startsWith('/api') && (!req.url || req.url === '/' || req.url === '/api')) {
    req.url = req.originalUrl;
  }

  // Prepend /api if it was stripped by a reverse proxy
  if (!req.url.startsWith('/api') && (
    req.url.startsWith('/records') ||
    req.url.startsWith('/postgres') ||
    req.url.startsWith('/health') ||
    req.url.startsWith('/architecture') ||
    req.url.startsWith('/auth') ||
    req.url.startsWith('/usuarios')
  )) {
    req.url = '/api' + req.url;
  }
  next();
});

// Every /api route requires a valid session except login, logout, health and the public comparativo.
// Then the user's territorial scope rewrites ?estados= / ?municipios= of every data query.
app.use(requiereSesion);
app.use(aplicarAlcance);

// Helper to parse query array parameters
function parseArrayParam(val: any): string[] {
  if (!val) return [];
  if (Array.isArray(val)) return val.map(String);
  return String(val).split(',').map(s => s.trim()).filter(Boolean);
}

// Health endpoint
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'Media Monitoring & Reputation BI Engine',
    timestamp: new Date().toISOString(),
    architecture: {
      phase1: { name: 'Google Sheets Relational Layer', status: 'active', quotaProtection: 'in-memory-caching' },
      phase2: { name: 'Postgres Repository Adapter', status: 'ready-for-migration', orm: 'Drizzle / Prisma compatible' }
    }
  });
});

// ==========================================
// SESIÓN
// ==========================================

app.post('/api/auth/login', async (req, res) => {
  const usuario = normalizarUsuario(req.body?.usuario);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!usuario || !password) {
    return res.status(400).json({ error: 'Usuario y contraseña requeridos' });
  }
  if (faltaSecreto()) {
    return res.status(500).json({ error: 'Falta la variable AUTH_SECRET en el servidor' });
  }

  try {
    const u = await verificarCredenciales(usuario, password);
    if (!u) return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
    if (!u.activo) {
      return res.status(403).json({ error: 'Tu usuario está inactivo. Pide a un administrador que lo active.' });
    }
    await registrarAcceso(u.id);
    invalidarCacheUsuario(u.usuario);
    ponerCookieSesion(req, res, crearToken(u));
    return res.json({
      success: true,
      user: { usuario: u.usuario, nombre: u.nombre, rol: u.rol, estados: u.estados, municipios: u.municipios },
    });
  } catch (err) {
    console.error('Error en autenticación:', err);
    return res.status(500).json({ error: 'Error interno en el servidor de autenticación.' });
  }
});

app.post('/api/auth/logout', (req, res) => {
  borrarCookieSesion(req, res);
  res.json({ success: true });
});

app.get('/api/auth/me', (req, res) => {
  const s = req.sesion!;
  res.json({ usuario: s.usuario, nombre: s.nombre, rol: s.rol, estados: s.estados, municipios: s.municipios });
});

// Cambiar MI contraseña (pide la actual)
app.post('/api/auth/password', async (req, res) => {
  try {
    const s = req.sesion!;
    const actual = typeof req.body?.actual === 'string' ? req.body.actual : '';
    const nueva = req.body?.nueva;
    if (!(await passwordCoincide(s.id, actual))) {
      return res.status(400).json({ error: 'La contraseña actual no es correcta.' });
    }
    const error = validarPassword(nueva);
    if (error) return res.status(400).json({ error });
    await actualizarUsuario(s.id, { password: nueva });
    res.json({ success: true });
  } catch (err) {
    console.error('Error al cambiar contraseña:', err);
    res.status(500).json({ error: 'No se pudo cambiar la contraseña.' });
  }
});

// ==========================================
// ADMINISTRACIÓN DE USUARIOS (solo admin)
// ==========================================

app.get('/api/usuarios', soloAdmin, async (req, res) => {
  try {
    res.json({ yo: req.sesion!.usuario, usuarios: await listarUsuarios() });
  } catch (err) {
    console.error('Error al listar usuarios:', err);
    res.status(500).json({ error: 'No se pudieron consultar los usuarios.' });
  }
});

app.get('/api/usuarios/territorios', soloAdmin, async (_req, res) => {
  try {
    res.json(await obtenerTerritorios());
  } catch (err) {
    console.error('Error al consultar territorios:', err);
    res.status(500).json({ error: 'No se pudieron consultar los estados y municipios.' });
  }
});

app.post('/api/usuarios', soloAdmin, async (req, res) => {
  try {
    const b = req.body || {};
    const usuario = normalizarUsuario(b.usuario);
    const nombre = String(b.nombre ?? '').trim();
    if (!esCorreoValido(usuario)) return res.status(400).json({ error: 'El usuario debe ser un correo válido.' });
    if (!nombre) return res.status(400).json({ error: 'El nombre es obligatorio.' });
    const errorPassword = validarPassword(b.password);
    if (errorPassword) return res.status(400).json({ error: errorPassword });
    const rol = b.rol ?? 'lector';
    if (!esRol(rol)) return res.status(400).json({ error: 'Rol no válido.' });

    const creado = await crearUsuario({
      usuario,
      nombre,
      password: b.password,
      rol,
      activo: b.activo === undefined ? true : Boolean(b.activo),
      estados: normalizarTerritorios(b.estados),
      municipios: normalizarTerritorios(b.municipios),
      creadoPor: req.sesion!.usuario,
    });
    if (!creado) return res.status(409).json({ error: 'Ya existe un usuario con ese correo.' });
    res.status(201).json({ success: true, usuario: creado });
  } catch (err) {
    console.error('Error al crear usuario:', err);
    res.status(500).json({ error: 'No se pudo crear el usuario.' });
  }
});

app.patch('/api/usuarios/:id', soloAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Identificador no válido.' });
    const actual = await buscarPorId(id);
    if (!actual) return res.status(404).json({ error: 'El usuario no existe.' });

    const b = req.body || {};
    const cambios: CambiosUsuario = {};
    if (b.nombre !== undefined) {
      const nombre = String(b.nombre).trim();
      if (!nombre) return res.status(400).json({ error: 'El nombre es obligatorio.' });
      cambios.nombre = nombre;
    }
    if (b.rol !== undefined) {
      if (!esRol(b.rol)) return res.status(400).json({ error: 'Rol no válido.' });
      cambios.rol = b.rol;
    }
    if (b.activo !== undefined) cambios.activo = Boolean(b.activo);
    if (b.estados !== undefined) cambios.estados = normalizarTerritorios(b.estados);
    if (b.municipios !== undefined) cambios.municipios = normalizarTerritorios(b.municipios);
    if (b.password !== undefined) {
      const errorPassword = validarPassword(b.password);
      if (errorPassword) return res.status(400).json({ error: errorPassword });
      cambios.password = b.password;
    }

    const esYo = actual.id === req.sesion!.id;
    if (esYo && cambios.activo === false) {
      return res.status(400).json({ error: 'No puedes desactivarte a ti mismo.' });
    }
    if (esYo && cambios.rol !== undefined && cambios.rol !== 'admin') {
      return res.status(400).json({ error: 'No puedes quitarte el rol de administrador.' });
    }
    const dejaDeSerAdminActivo =
      actual.rol === 'admin' && actual.activo &&
      (cambios.activo === false || (cambios.rol !== undefined && cambios.rol !== 'admin'));
    if (dejaDeSerAdminActivo && (await contarAdminsActivos(actual.id)) === 0) {
      return res.status(400).json({ error: 'Debe quedar al menos un administrador activo.' });
    }

    const actualizado = await actualizarUsuario(id, cambios);
    invalidarCacheUsuario(actual.usuario);
    res.json({ success: true, usuario: actualizado });
  } catch (err) {
    console.error('Error al actualizar usuario:', err);
    res.status(500).json({ error: 'No se pudo actualizar el usuario.' });
  }
});

app.delete('/api/usuarios/:id', soloAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Identificador no válido.' });
    const actual = await buscarPorId(id);
    if (!actual) return res.status(404).json({ error: 'El usuario no existe.' });
    if (actual.id === req.sesion!.id) {
      return res.status(400).json({ error: 'No puedes eliminarte a ti mismo.' });
    }
    if (actual.rol === 'admin' && actual.activo && (await contarAdminsActivos(actual.id)) === 0) {
      return res.status(400).json({ error: 'Debe quedar al menos un administrador activo.' });
    }
    await eliminarUsuario(id);
    invalidarCacheUsuario(actual.usuario);
    res.json({ success: true });
  } catch (err) {
    console.error('Error al eliminar usuario:', err);
    res.status(500).json({ error: 'No se pudo eliminar el usuario.' });
  }
});

// Users with a territorial scope never get data from a source that ignores it (Google Sheets fallback).
const MSG_SIN_RESPALDO = 'La base de datos no respondió y no hay respaldo disponible para tu alcance territorial.';

// Unified media records endpoint: Supports PostgreSQL (Fase 2) and Google Sheets (Fase 1 fallback)
app.get('/api/records', async (req, res) => {
  const source = (req.query.source as string)?.toLowerCase();
  const forceRefresh = req.query.refresh === 'true';

  // If explicit source is sheets, or if postgres is not available
  if (source === 'sheets') {
    if (tieneAlcance(req.sesion)) return res.status(503).json({ error: MSG_SIN_RESPALDO });
    try {
      const records = await getMediaRecordsFromSheets(forceRefresh);
      return res.json({
        success: true,
        source: 'Google Sheets (DATA!A2:U)',
        count: records.length,
        records
      });
    } catch (error) {
      console.error('Error fetching from Sheets:', error);
      return res.status(500).json({ error: 'Error al consultar Google Sheets', details: String(error) });
    }
  }

  // Default: Try PostgreSQL (Fase 2) first if configured
  try {
    const limit = parseInt(req.query.limit as string, 10) || 3000;
    const offset = parseInt(req.query.offset as string, 10) || 0;
    const pgResult = await getPostgresRecords({
      limit,
      offset,
      estados: parseArrayParam(req.query.estados),
      municipios: parseArrayParam(req.query.municipios),
    });
    return res.json({
      success: true,
      source: 'PostgreSQL 16+ (monitoreo • Fase 2)',
      readOnly: true,
      totalInDatabase: pgResult.total,
      count: pgResult.records.length,
      records: pgResult.records
    });
  } catch (pgError: any) {
    console.warn('PostgreSQL query notice, falling back to Sheets:', pgError);
    if (tieneAlcance(req.sesion)) return res.status(503).json({ error: MSG_SIN_RESPALDO });
    try {
      const records = await getMediaRecordsFromSheets(forceRefresh);
      return res.json({
        success: true,
        source: 'Google Sheets (DATA!A2:U • Fallback)',
        postgresConnected: false,
        postgresError: pgError?.message || 'Error al conectar con PostgreSQL',
        count: records.length,
        records
      });
    } catch (sheetsError) {
      return res.status(500).json({
        error: 'Error al consultar base de datos y fallback',
        postgresError: pgError?.message,
        details: String(sheetsError)
      });
    }
  }
});

// Architecture & Migration status endpoint (Fase 1 vs Fase 2)
app.get(['/api/architecture/status', '/architecture/status'], async (req, res) => {
  let postgresInfo: any = null;
  try {
    postgresInfo = await getPostgresDiagnostics();
  } catch (err: any) {
    postgresInfo = { status: 'error', error: err.message };
  }

  const dbLabel = postgresInfo?.database ? `PostgreSQL 16+ (${postgresInfo.database})` : 'PostgreSQL 16+';

  res.json({
    currentPhase: 2,
    activeEngine: dbLabel,
    securityPolicy: 'STRICT_READ_ONLY_ENFORCED',
    phase1: {
      name: 'Google Sheets (DATA!A2:U)',
      status: 'Fallback Activo',
      table: 'DATA',
      caching: { strategy: 'In-Memory Stale-While-Revalidate', ttlSeconds: 180 },
    },
    phase2: {
      name: dbLabel,
      status: postgresInfo?.status === 'connected' ? 'Operativo y Conectado' : 'Configurado',
      table: monitoreoTable(),
      readOnly: true,
      totalRecords: postgresInfo?.totalRecords || 122264,
      latencyMs: postgresInfo?.latencyMs || 0,
      enforcement: 'Database-level (default_transaction_read_only=on) & Application-level SELECT filtering'
    }
  });
});

// ==========================================
// FASE 2: POSTGRESQL READ-ONLY ENDPOINTS
// ==========================================

// Diagnostics & Health for PostgreSQL
app.get(['/api/postgres/health', '/api/postgres/diagnostics', '/postgres/health', '/postgres/diagnostics'], async (req, res) => {
  try {
    const diag = await getPostgresDiagnostics();
    res.json(diag);
  } catch (error: any) {
    res.status(500).json({ success: false, status: 'error', error: error.message });
  }
});

// On-demand heavy fields (Contexto, Fragmento) for a few record ids: /api/postgres/records/details?ids=1,2,3
app.get(['/api/postgres/records/details', '/postgres/records/details'], async (req, res) => {
  try {
    const ids = parseArrayParam(req.query.ids);
    const details = await getPostgresRecordDetails(ids, {
      estados: parseArrayParam(req.query.estados),
      municipios: parseArrayParam(req.query.municipios),
    });
    res.set('Cache-Control', 'private, max-age=300');
    res.json({ success: true, details });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Server-side filtered & paginated records from PostgreSQL 'monitoreo' table
app.get(['/api/postgres/records', '/postgres/records'], async (req, res) => {
  try {
    const limit = parseInt(req.query.limit as string, 10) || 3000;
    const offset = parseInt(req.query.offset as string, 10) || 0;
    const search = req.query.search as string;
    const sortField = req.query.sortField as string;
    const sortDirection = req.query.sortDirection as 'asc' | 'desc';
    const startDate = req.query.startDate as string;
    const endDate = req.query.endDate as string;

    const actores = parseArrayParam(req.query.actores);
    const medios = parseArrayParam(req.query.medios);
    const temas = parseArrayParam(req.query.temas);
    const reporteros = parseArrayParam(req.query.reporteros);
    const calificaciones = parseArrayParam(req.query.calificaciones) as any;
    const estados = parseArrayParam(req.query.estados);
    const municipios = parseArrayParam(req.query.municipios);
    const categorias = parseArrayParam(req.query.categorias);

    const result = await getPostgresRecords({
      limit,
      offset,
      search,
      actores,
      medios,
      temas,
      reporteros,
      calificaciones,
      estados,
      municipios,
      categorias,
      startDate,
      endDate,
      sortField,
      sortDirection
    });

    res.json({
      success: true,
      engine: 'PostgreSQL 16+ (monitoreo)',
      readOnly: true,
      total: result.total,
      count: result.records.length,
      limit,
      offset,
      records: result.records
    });
  } catch (error: any) {
    console.warn('Error in /api/postgres/records, attempting fallback to Sheets:', error?.message);
    if (tieneAlcance(req.sesion)) return res.status(503).json({ error: MSG_SIN_RESPALDO });
    try {
      const all = await getMediaRecordsFromSheets();
      let filtered = [...all];
      const search = (req.query.search as string || '').trim().toLowerCase();
      const actores = parseArrayParam(req.query.actores);
      const medios = parseArrayParam(req.query.medios);
      const temas = parseArrayParam(req.query.temas);
      const reporteros = parseArrayParam(req.query.reporteros);
      const calificaciones = parseArrayParam(req.query.calificaciones);
      const startDate = req.query.startDate as string;
      const endDate = req.query.endDate as string;
      const limit = parseInt(req.query.limit as string, 10) || 3000;
      const offset = parseInt(req.query.offset as string, 10) || 0;

      if (search) {
        filtered = filtered.filter(r =>
          (r.titulo && r.titulo.toLowerCase().includes(search)) ||
          (r.resumen && r.resumen.toLowerCase().includes(search)) ||
          (r.actor && r.actor.toLowerCase().includes(search)) ||
          (r.medio && r.medio.toLowerCase().includes(search))
        );
      }
      if (actores.length > 0) filtered = filtered.filter(r => actores.includes(r.actor));
      if (medios.length > 0) filtered = filtered.filter(r => medios.includes(r.medio));
      if (temas.length > 0) filtered = filtered.filter(r => r.tema && temas.includes(r.tema));
      if (reporteros.length > 0) filtered = filtered.filter(r => reporteros.includes(r.reportero));
      if (calificaciones.length > 0) filtered = filtered.filter(r => calificaciones.map(c => c.toUpperCase()).includes(r.calificacion.toUpperCase()));
      if (startDate) filtered = filtered.filter(r => r.fecha >= startDate);
      if (endDate) filtered = filtered.filter(r => r.fecha <= endDate);

      const paged = filtered.slice(offset, offset + limit);
      res.json({
        success: true,
        engine: 'Google Sheets (Fallback)',
        readOnly: true,
        total: filtered.length,
        count: paged.length,
        limit,
        offset,
        records: paged
      });
    } catch (fallbackErr) {
      console.error('Error in /api/postgres/records:', error);
      res.status(500).json({ error: error.message });
    }
  }
});

// Fast server-side aggregated KPI stats over 122,264+ records in PostgreSQL
app.get('/api/postgres/stats', async (req, res) => {
  try {
    const search = req.query.search as string;
    const startDate = req.query.startDate as string;
    const endDate = req.query.endDate as string;

    const parseArrayParam = (val: any): string[] => {
      if (!val) return [];
      if (Array.isArray(val)) return val.map(String);
      return String(val).split(',').map(s => s.trim()).filter(Boolean);
    };

    const actores = parseArrayParam(req.query.actores);
    const medios = parseArrayParam(req.query.medios);
    const temas = parseArrayParam(req.query.temas);
    const reporteros = parseArrayParam(req.query.reporteros);
    const calificaciones = parseArrayParam(req.query.calificaciones) as any;
    const estados = parseArrayParam(req.query.estados);
    const municipios = parseArrayParam(req.query.municipios);
    const categorias = parseArrayParam(req.query.categorias);

    const stats = await getPostgresKPIStats({
      search,
      actores,
      medios,
      temas,
      reporteros,
      calificaciones,
      estados,
      municipios,
      categorias,
      startDate,
      endDate
    });

    res.json({
      success: true,
      engine: 'PostgreSQL 16+',
      stats
    });
  } catch (error: any) {
    console.warn('Error in /api/postgres/stats, attempting fallback:', error?.message);
    if (tieneAlcance(req.sesion)) return res.status(503).json({ error: MSG_SIN_RESPALDO });
    try {
      const all = await getMediaRecordsFromSheets();
      const pos = all.filter(r => r.calificacion === 'Positiva').length;
      const neg = all.filter(r => r.calificacion === 'Negativa').length;
      const neu = all.filter(r => r.calificacion === 'Neutral').length;
      const total = all.length;
      const positivePct = total > 0 ? Math.round((pos / total) * 100) : 0;
      const negativePct = total > 0 ? Math.round((neg / total) * 100) : 0;
      const neutralPct = total > 0 ? Math.round((neu / total) * 100) : 0;

      res.json({
        success: true,
        engine: 'Google Sheets (Fallback)',
        stats: {
          totalMenciones: total,
          positivas: pos,
          neutrales: neu,
          negativas: neg,
          netSentimentScore: positivePct - negativePct,
          actoresUnicos: new Set(all.map(r => r.actor)).size,
          mediosUnicos: new Set(all.map(r => r.medio)).size,
          temasUnicos: new Set(all.map(r => r.tema).filter(Boolean)).size,
          reporterosUnicos: new Set(all.map(r => r.reportero)).size,
          positivePct,
          negativePct,
          neutralPct,
        }
      });
    } catch {
      console.error('Error in /api/postgres/stats:', error);
      res.status(500).json({ error: error.message });
    }
  }
});

// Fast distinct options for Actores, Medios, Temas, Reporteros, Categorias from PostgreSQL
app.get('/api/postgres/filters', async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === 'true';
    const parseArrayParam = (val: any): string[] => {
      if (!val) return [];
      if (Array.isArray(val)) return val.map(String);
      return String(val).split(',').map(s => s.trim()).filter(Boolean);
    };

    const startDate = (req.query.startDate as string) || undefined;
    const endDate = (req.query.endDate as string) || undefined;
    const search = (req.query.search as string) || undefined;
    const estados = parseArrayParam(req.query.estados);
    const municipios = parseArrayParam(req.query.municipios);
    const categorias = parseArrayParam(req.query.categorias);
    const calificaciones = parseArrayParam(req.query.calificaciones) as any;
    const actores = parseArrayParam(req.query.actores);
    const medios = parseArrayParam(req.query.medios);
    const temas = parseArrayParam(req.query.temas);
    const reporteros = parseArrayParam(req.query.reporteros);

    const filters = await getPostgresFilterOptions(forceRefresh, {
      startDate,
      endDate,
      search,
      estados,
      municipios,
      categorias,
      calificaciones,
      actores,
      medios,
      temas,
      reporteros
    });
    // A limited user only sees the estados / municipios assigned to them. The estados list is computed
    // without the estados filter (and municipios without municipios), so restrict them here as well.
    const sesion = req.sesion;
    if (sesion && sesion.estados.length > 0) {
      const permitidos = new Set(sesion.estados.map(e => e.toUpperCase()));
      filters.estados = filters.estados.filter(e => permitidos.has(String(e.name).trim().toUpperCase()));
    }
    if (sesion && sesion.municipios.length > 0) {
      const permitidos = new Set(sesion.municipios.map(m => m.toUpperCase()));
      filters.municipios = filters.municipios.filter(m => permitidos.has(String(m.name).trim().toUpperCase()));
    }
    res.json({
      success: true,
      engine: 'PostgreSQL 16+',
      ...filters
    });
  } catch (error: any) {
    console.error('Error in /api/postgres/filters:', error);
    res.status(500).json({ error: error.message });
  }
});

// 3 Perspectives: Actores, Medios, Temas summaries with sentiment breakdowns and date range filtering
app.get('/api/postgres/perspectives', async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === 'true';
    const startDate = (req.query.startDate as string) || undefined;
    const endDate = (req.query.endDate as string) || undefined;
    const estados = parseArrayParam(req.query.estados as string | string[] | undefined);
    const municipios = parseArrayParam(req.query.municipios as string | string[] | undefined);
    const categorias = parseArrayParam(req.query.categorias as string | string[] | undefined);
    const calificaciones = parseArrayParam(req.query.calificaciones as string | string[] | undefined);

    const perspectives = await getPerspectiveSummaries(startDate, endDate, forceRefresh, estados, municipios, categorias, calificaciones);
    res.json({
      success: true,
      engine: 'PostgreSQL 16+ (monitoreo)',
      startDate,
      endDate,
      estados,
      municipios,
      categorias,
      calificaciones,
      ...perspectives
    });
  } catch (error: any) {
    console.error('Error in /api/postgres/perspectives:', error);
    res.status(500).json({ error: error.message });
  }
});

// Deep dive profile for a single Actor, Medio or Tema with optional date range
app.get('/api/postgres/perspectives/deepdive', async (req, res) => {
  try {
    const type = req.query.type as 'actor' | 'medio' | 'tema';
    const name = req.query.name as string;
    const startDate = (req.query.startDate as string) || undefined;
    const endDate = (req.query.endDate as string) || undefined;
    const estados = parseArrayParam(req.query.estados as string | string[] | undefined);
    const municipios = parseArrayParam(req.query.municipios as string | string[] | undefined);
    const categorias = parseArrayParam(req.query.categorias as string | string[] | undefined);
    const calificaciones = parseArrayParam(req.query.calificaciones as string | string[] | undefined);

    if (!type || !name) {
      return res.status(400).json({ error: 'Parámetros "type" y "name" requeridos' });
    }
    const deepDive = await getEntityDeepDive(type, name, startDate, endDate, estados, municipios, categorias, calificaciones);
    res.json({
      success: true,
      engine: 'PostgreSQL 16+',
      startDate,
      endDate,
      data: deepDive
    });
  } catch (error: any) {
    console.error('Error in /api/postgres/perspectives/deepdive:', error);
    res.status(500).json({ error: error.message });
  }
});

// Comparativo de actores: público SOLO con token (?t=...). El token va cifrado (AES-256-GCM)
// y fija actores, periodo y vencimiento; sin token, alterado o vencido → 403/410.
// Read-only, aggregated daily counts only.
const COMPARATIVO_TTL_MS = 5 * 60 * 1000;
const COMPARATIVO_MAX_PER_MIN = 60;
const comparativoCache = new Map<string, { at: number; body: unknown }>();
const comparativoHits = new Map<string, { windowStart: number; count: number }>();

// Generar enlace (requiere sesión). Admin: 1–3650 días o 0 = sin vencimiento; demás roles: 1–5 días.
app.post(['/api/postgres/comparativo/enlace', '/postgres/comparativo/enlace'], (req, res) => {
  try {
    const sesion = req.sesion!;
    const { actores, periodo, dias } = req.body || {};
    const error = validarSolicitud(actores, periodo, dias, sesion.rol);
    if (error) return res.status(400).json({ error });
    const { token, vence } = crearTokenComparativo(
      (actores as unknown[]).map(a => String(a).trim()).filter(Boolean),
      Number(periodo),
      Number(dias),
      sesion.usuario
    );
    console.log(`[comparativo] enlace emitido por ${sesion.usuario} (${sesion.rol}), vence: ${vence ? new Date(vence).toISOString() : 'nunca'}`);
    res.json({ success: true, token, vence: vence ? new Date(vence).toISOString() : null });
  } catch (error: any) {
    console.error('Error in /api/postgres/comparativo/enlace:', error);
    res.status(500).json({ error: 'No se pudo generar el enlace.' });
  }
});

app.get(['/api/postgres/comparativo', '/postgres/comparativo'], async (req, res) => {
  try {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    const now = Date.now();
    const hit = comparativoHits.get(ip);
    if (!hit || now - hit.windowStart > 60_000) {
      comparativoHits.set(ip, { windowStart: now, count: 1 });
    } else if (++hit.count > COMPARATIVO_MAX_PER_MIN) {
      return res.status(429).json({ error: 'Demasiadas solicitudes, intenta en un minuto.' });
    }

    // Actores y vigencia salen SOLO del token (?actores= se ignora). El periodo inicial también,
    // pero el lector puede cambiarlo con ?periodo=7|30|90.
    const lectura = leerTokenComparativo(req.query.t);
    if (!lectura.ok) {
      if (lectura.motivo === 'vencido') {
        return res.status(410).json({
          error: 'Este enlace ya venció. Solicita uno nuevo.',
          motivo: 'vencido',
          vence: new Date(lectura.vence!).toISOString(),
        });
      }
      return res.status(403).json({
        error: lectura.motivo === 'falta'
          ? 'Este enlace requiere un token de acceso. Solicita un enlace nuevo.'
          : 'El enlace no es válido. Solicita uno nuevo.',
        motivo: lectura.motivo,
      });
    }
    const { actores, vence } = lectura.enlace;
    const pedido = Number(req.query.periodo);
    const dias = [7, 30, 90].includes(pedido) ? pedido : lectura.enlace.periodo;
    const venceIso = vence ? new Date(vence).toISOString() : null;

    const cacheKey = `${monitoreoTable()}::${dias}::${actores.join('|').toLowerCase()}`;
    const cached = comparativoCache.get(cacheKey);
    let data: unknown;
    if (cached && now - cached.at < COMPARATIVO_TTL_MS) {
      data = cached.body;
    } else {
      data = await getComparativoActores(actores, dias);
      comparativoCache.set(cacheKey, { at: now, body: data });
    }
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, engine: 'PostgreSQL 16+', vence: venceIso, data });
  } catch (error: any) {
    console.error('Error in /api/postgres/comparativo:', error);
    res.status(500).json({ error: 'No se pudo generar el comparativo.' });
  }
});

// Cumulative Sentiment Trends endpoint: Week-over-week or day-over-day running totals
app.get(['/api/postgres/trends/cumulative', '/postgres/trends/cumulative'], async (req, res) => {
  try {
    const search = req.query.search as string;
    const startDate = (req.query.startDate as string) || undefined;
    const endDate = (req.query.endDate as string) || undefined;
    const granularity = (req.query.granularity as 'week' | 'day') || 'week';
    const actores = parseArrayParam(req.query.actores);
    const medios = parseArrayParam(req.query.medios);
    const temas = parseArrayParam(req.query.temas);
    const reporteros = parseArrayParam(req.query.reporteros);
    const calificaciones = parseArrayParam(req.query.calificaciones) as any;
    const estados = parseArrayParam(req.query.estados);
    const municipios = parseArrayParam(req.query.municipios);
    const categorias = parseArrayParam(req.query.categorias);

    const data = await getPostgresCumulativeTrends(
      {
        search,
        actores,
        medios,
        temas,
        reporteros,
        calificaciones,
        estados,
        municipios,
        categorias,
        startDate,
        endDate
      },
      granularity
    );

    res.json({
      success: true,
      granularity,
      count: data.length,
      data
    });
  } catch (error: any) {
    console.error('Error in /api/postgres/trends/cumulative:', error);
    res.status(500).json({ error: error.message });
  }
});

// Global error handler middleware to prevent serverless function crashes
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('Express Uncaught Error Handler:', err);
  if (!res.headersSent) {
    res.status(500).json({
      success: false,
      status: 'error',
      error: err?.message || 'Error interno del servidor',
    });
  }
});

export default app;
