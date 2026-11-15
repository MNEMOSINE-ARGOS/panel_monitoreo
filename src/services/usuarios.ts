/**
 * Usuarios de la plataforma (tabla app_usuario en PostgreSQL). SOLO SERVIDOR.
 *
 * - La tabla se crea con CREATE TABLE IF NOT EXISTS la primera vez que se necesita (asegurarUsuarios).
 * - Las consultas de datos siguen pasando por executeReadOnlyQuery (candado de solo lectura);
 *   esta tabla usa executeUserTableQuery, que solo acepta sentencias sobre app_usuario.
 * - Contraseñas con bcrypt (costo 12). Nunca se devuelven ni se registran.
 */
import bcrypt from 'bcryptjs';
import { executeReadOnlyQuery, executeUserTableQuery } from './postgres.js';

export type RolUsuario = 'admin' | 'analista' | 'lector';
export const ROLES: RolUsuario[] = ['admin', 'analista', 'lector'];
export const COSTO_BCRYPT = 12;

export interface UsuarioPublico {
  id: number;
  usuario: string;
  nombre: string;
  rol: RolUsuario;
  activo: boolean;
  estados: string[];
  municipios: string[];
  creado_en: string;
  creado_por: string | null;
  ultimo_acceso: string | null;
}

interface UsuarioFila extends UsuarioPublico {
  password_hash: string;
}

const COLUMNAS_PUBLICAS =
  'id, usuario, nombre, rol, activo, estados, municipios, creado_en, creado_por, ultimo_acceso';

// ------------------------------------------------------------------
// Tabla
// ------------------------------------------------------------------

let asegurado: Promise<void> | null = null;

/** Crea la tabla app_usuario si no existe. Se ejecuta una sola vez por proceso. */
export function asegurarUsuarios(): Promise<void> {
  if (!asegurado) {
    asegurado = executeUserTableQuery(`
      CREATE TABLE IF NOT EXISTS app_usuario (
        id serial PRIMARY KEY,
        usuario text UNIQUE NOT NULL,
        nombre text NOT NULL,
        rol text NOT NULL DEFAULT 'lector' CHECK (rol IN ('admin','analista','lector')),
        password_hash text NOT NULL,
        activo boolean NOT NULL DEFAULT true,
        estados text[] NOT NULL DEFAULT '{}',
        municipios text[] NOT NULL DEFAULT '{}',
        creado_en timestamptz NOT NULL DEFAULT now(),
        creado_por text,
        ultimo_acceso timestamptz
      )
    `).then(
      () => undefined,
      (err) => {
        asegurado = null; // reintentar en la siguiente petición
        throw err;
      }
    );
  }
  return asegurado;
}

// ------------------------------------------------------------------
// Normalización y validación
// ------------------------------------------------------------------

export function normalizarUsuario(valor: unknown): string {
  return String(valor ?? '').trim().toLowerCase();
}

/** Estados / municipios: MAYÚSCULAS, sin espacios sobrantes y sin repetidos (igual que en la tabla de datos). */
export function normalizarTerritorios(valor: unknown): string[] {
  const lista = Array.isArray(valor) ? valor : typeof valor === 'string' ? valor.split(',') : [];
  const out: string[] = [];
  for (const v of lista) {
    const limpio = String(v ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
    if (limpio && !out.includes(limpio)) out.push(limpio);
  }
  return out;
}

export function esCorreoValido(usuario: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(usuario) && usuario.length <= 254;
}

/** Devuelve el mensaje de error, o null si la contraseña es válida. */
export function validarPassword(password: unknown): string | null {
  if (typeof password !== 'string') return 'La contraseña es obligatoria.';
  if (password.length < 10) return 'La contraseña debe tener al menos 10 caracteres.';
  if (password.length > 72 || Buffer.byteLength(password, 'utf8') > 72) {
    return 'La contraseña no puede tener más de 72 caracteres.';
  }
  if (!/\p{L}/u.test(password) || !/\d/.test(password)) {
    return 'La contraseña debe combinar letras y números.';
  }
  return null;
}

export function esRol(valor: unknown): valor is RolUsuario {
  return typeof valor === 'string' && (ROLES as string[]).includes(valor);
}

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, COSTO_BCRYPT);
}

// Hash con el que se compara cuando el usuario no existe, para que la respuesta tarde lo mismo.
let hashFalso: Promise<string> | null = null;
function obtenerHashFalso(): Promise<string> {
  if (!hashFalso) hashFalso = bcrypt.hash(`sin-usuario-${Math.random()}-0`, COSTO_BCRYPT);
  return hashFalso;
}

function aPublico(fila: any): UsuarioPublico {
  return {
    id: Number(fila.id),
    usuario: fila.usuario,
    nombre: fila.nombre,
    rol: fila.rol,
    activo: Boolean(fila.activo),
    estados: fila.estados || [],
    municipios: fila.municipios || [],
    creado_en: fila.creado_en ? new Date(fila.creado_en).toISOString() : '',
    creado_por: fila.creado_por ?? null,
    ultimo_acceso: fila.ultimo_acceso ? new Date(fila.ultimo_acceso).toISOString() : null,
  };
}

// ------------------------------------------------------------------
// Consultas
// ------------------------------------------------------------------

export async function buscarPorUsuario(usuario: string): Promise<UsuarioPublico | null> {
  await asegurarUsuarios();
  const filas = await executeUserTableQuery(
    `SELECT ${COLUMNAS_PUBLICAS} FROM app_usuario WHERE usuario = $1`,
    [normalizarUsuario(usuario)]
  );
  return filas[0] ? aPublico(filas[0]) : null;
}

export async function buscarPorId(id: number): Promise<UsuarioPublico | null> {
  await asegurarUsuarios();
  const filas = await executeUserTableQuery(`SELECT ${COLUMNAS_PUBLICAS} FROM app_usuario WHERE id = $1`, [id]);
  return filas[0] ? aPublico(filas[0]) : null;
}

/**
 * Compara la contraseña SIEMPRE contra un hash (el real o uno falso) y devuelve el usuario
 * solo si existe y la contraseña coincide. No distingue entre "no existe" y "contraseña errónea".
 */
export async function verificarCredenciales(usuario: string, password: string): Promise<UsuarioPublico | null> {
  await asegurarUsuarios();
  const filas = await executeUserTableQuery<UsuarioFila>(
    `SELECT ${COLUMNAS_PUBLICAS}, password_hash FROM app_usuario WHERE usuario = $1`,
    [normalizarUsuario(usuario)]
  );
  const fila = filas[0];
  const hash = fila?.password_hash || (await obtenerHashFalso());
  const coincide = await bcrypt.compare(String(password ?? ''), hash);
  return fila && coincide ? aPublico(fila) : null;
}

export async function registrarAcceso(id: number): Promise<void> {
  await executeUserTableQuery(`UPDATE app_usuario SET ultimo_acceso = now() WHERE id = $1`, [id]);
}

export async function listarUsuarios(): Promise<UsuarioPublico[]> {
  await asegurarUsuarios();
  const filas = await executeUserTableQuery(
    `SELECT ${COLUMNAS_PUBLICAS} FROM app_usuario
     ORDER BY CASE rol WHEN 'admin' THEN 0 WHEN 'analista' THEN 1 ELSE 2 END, usuario`
  );
  return filas.map(aPublico);
}

export async function contarAdminsActivos(excluirId?: number): Promise<number> {
  const filas = await executeUserTableQuery<{ n: number }>(
    `SELECT count(*)::int AS n FROM app_usuario WHERE rol = 'admin' AND activo AND ($1::int IS NULL OR id <> $1::int)`,
    [excluirId ?? null]
  );
  return filas[0]?.n ?? 0;
}

export interface NuevoUsuario {
  usuario: string;
  nombre: string;
  password: string;
  rol: RolUsuario;
  activo: boolean;
  estados: string[];
  municipios: string[];
  creadoPor: string | null;
}

/** Inserta el usuario. Devuelve null si ya existía (usuario duplicado). */
export async function crearUsuario(datos: NuevoUsuario): Promise<UsuarioPublico | null> {
  await asegurarUsuarios();
  const hash = await hashPassword(datos.password);
  const filas = await executeUserTableQuery(
    `INSERT INTO app_usuario (usuario, nombre, rol, password_hash, activo, estados, municipios, creado_por)
     VALUES ($1, $2, $3, $4, $5, $6::text[], $7::text[], $8)
     ON CONFLICT (usuario) DO NOTHING
     RETURNING ${COLUMNAS_PUBLICAS}`,
    [
      normalizarUsuario(datos.usuario),
      datos.nombre.trim(),
      datos.rol,
      hash,
      datos.activo,
      normalizarTerritorios(datos.estados),
      normalizarTerritorios(datos.municipios),
      datos.creadoPor,
    ]
  );
  return filas[0] ? aPublico(filas[0]) : null;
}

export interface CambiosUsuario {
  nombre?: string;
  rol?: RolUsuario;
  activo?: boolean;
  estados?: string[];
  municipios?: string[];
  password?: string;
}

export async function actualizarUsuario(id: number, cambios: CambiosUsuario): Promise<UsuarioPublico | null> {
  await asegurarUsuarios();
  const sets: string[] = [];
  const params: any[] = [];
  const agregar = (columna: string, valor: unknown, cast = '') => {
    params.push(valor);
    sets.push(`${columna} = $${params.length}${cast}`);
  };

  if (cambios.nombre !== undefined) agregar('nombre', cambios.nombre.trim());
  if (cambios.rol !== undefined) agregar('rol', cambios.rol);
  if (cambios.activo !== undefined) agregar('activo', cambios.activo);
  if (cambios.estados !== undefined) agregar('estados', normalizarTerritorios(cambios.estados), '::text[]');
  if (cambios.municipios !== undefined) agregar('municipios', normalizarTerritorios(cambios.municipios), '::text[]');
  if (cambios.password !== undefined) agregar('password_hash', await hashPassword(cambios.password));

  if (sets.length === 0) return buscarPorId(id);

  params.push(id);
  const filas = await executeUserTableQuery(
    `UPDATE app_usuario SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING ${COLUMNAS_PUBLICAS}`,
    params
  );
  return filas[0] ? aPublico(filas[0]) : null;
}

export async function eliminarUsuario(id: number): Promise<boolean> {
  await asegurarUsuarios();
  const filas = await executeUserTableQuery(`DELETE FROM app_usuario WHERE id = $1 RETURNING id`, [id]);
  return filas.length > 0;
}

/** Comprueba la contraseña actual de un usuario (para "cambiar mi contraseña"). */
export async function passwordCoincide(id: number, password: string): Promise<boolean> {
  const filas = await executeUserTableQuery<{ password_hash: string }>(
    `SELECT password_hash FROM app_usuario WHERE id = $1`,
    [id]
  );
  if (!filas[0]) return false;
  return bcrypt.compare(String(password ?? ''), filas[0].password_hash);
}

// ------------------------------------------------------------------
// Territorios disponibles (para el selector de alcance)
// ------------------------------------------------------------------

export interface Territorios {
  estados: Array<{ nombre: string; total: number }>;
  municipios: Array<{ nombre: string; estado: string | null; total: number }>;
}

const TERRITORIOS_TTL_MS = 60 * 60 * 1000;
let territoriosCache: { at: number; data: Territorios } | null = null;

/**
 * Estados y municipios presentes en la tabla de datos, con su número de notas.
 * El estado de cada municipio es el más frecuente (mode()), no MAX().
 * Usa la misma columna de estado que los filtros: "Estado" y, si viene vacío, "Region".
 */
export async function obtenerTerritorios(): Promise<Territorios> {
  const ahora = Date.now();
  if (territoriosCache && ahora - territoriosCache.at < TERRITORIOS_TTL_MS) return territoriosCache.data;

  const base = `
    WITH base AS (
      SELECT
        UPPER(COALESCE(NULLIF(TRIM("Estado"), ''), NULLIF(TRIM("Region"), ''))) AS estado,
        UPPER(NULLIF(TRIM("Municipio"), '')) AS municipio
      FROM monitoreo
    )`;

  const [estados, municipios] = await Promise.all([
    executeReadOnlyQuery<{ nombre: string; total: number }>(`${base}
      SELECT estado AS nombre, count(*)::int AS total
      FROM base WHERE estado IS NOT NULL
      GROUP BY estado ORDER BY total DESC, nombre`),
    executeReadOnlyQuery<{ nombre: string; estado: string | null; total: number }>(`${base}
      SELECT municipio AS nombre,
             mode() WITHIN GROUP (ORDER BY estado) AS estado,
             count(*)::int AS total
      FROM base WHERE municipio IS NOT NULL
      GROUP BY municipio ORDER BY total DESC, nombre`),
  ]);

  const data: Territorios = { estados, municipios };
  territoriosCache = { at: ahora, data };
  return data;
}
