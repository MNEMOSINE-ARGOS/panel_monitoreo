/**
 * Sesión y límite territorial. SOLO SERVIDOR.
 *
 * Sesión = cookie HttpOnly firmada con HMAC-SHA256 (AUTH_SECRET) con {usuario, nombre, rol, exp}.
 * En cada petición se confirma contra app_usuario (caché de 30 s por usuario): el usuario debe
 * existir y estar activo, y se usan su rol, nombre y alcance VIGENTES.
 */
import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { buscarPorUsuario, normalizarUsuario, type RolUsuario, type UsuarioPublico } from './usuarios.js';

export const COOKIE_SESION = 'argos_sesion';
const DURACION_MS = 12 * 60 * 60 * 1000;
const CACHE_MS = 30 * 1000;

/** Valor imposible: si lo pedido queda fuera del alcance, la consulta devuelve 0 (nunca "sin filtro"). */
export const FUERA_DE_ALCANCE = '__FUERA_DE_ALCANCE__';

export interface Sesion {
  id: number;
  usuario: string;
  nombre: string;
  rol: RolUsuario;
  estados: string[];
  municipios: string[];
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      sesion?: Sesion;
    }
  }
}

function secreto(): string | null {
  const s = process.env.AUTH_SECRET?.trim();
  return s ? s : null;
}

export function faltaSecreto(): boolean {
  return secreto() === null;
}

// ------------------------------------------------------------------
// Token firmado
// ------------------------------------------------------------------

interface ContenidoToken {
  usuario: string;
  nombre: string;
  rol: RolUsuario;
  exp: number;
}

function firmar(datos: string, clave: string): string {
  return crypto.createHmac('sha256', clave).update(datos).digest('base64url');
}

export function crearToken(u: { usuario: string; nombre: string; rol: RolUsuario }): string {
  const clave = secreto();
  if (!clave) throw new Error('Falta la variable AUTH_SECRET en el servidor');
  const contenido: ContenidoToken = { usuario: u.usuario, nombre: u.nombre, rol: u.rol, exp: Date.now() + DURACION_MS };
  const datos = Buffer.from(JSON.stringify(contenido)).toString('base64url');
  return `${datos}.${firmar(datos, clave)}`;
}

export function verificarToken(token: string | undefined): ContenidoToken | null {
  const clave = secreto();
  if (!clave || !token) return null;
  const [datos, firma, ...resto] = token.split('.');
  if (!datos || !firma || resto.length > 0) return null;

  const esperada = Buffer.from(firmar(datos, clave));
  const recibida = Buffer.from(firma);
  if (esperada.length !== recibida.length || !crypto.timingSafeEqual(esperada, recibida)) return null;

  try {
    const contenido = JSON.parse(Buffer.from(datos, 'base64url').toString('utf8')) as ContenidoToken;
    if (typeof contenido.usuario !== 'string' || typeof contenido.exp !== 'number') return null;
    if (contenido.exp <= Date.now()) return null;
    return contenido;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------
// Cookie
// ------------------------------------------------------------------

function esHttps(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return req.secure || proto === 'https';
}

function leerCookie(req: Request, nombre: string): string | undefined {
  const cabecera = req.headers.cookie;
  if (!cabecera) return undefined;
  for (const parte of cabecera.split(';')) {
    const i = parte.indexOf('=');
    if (i < 0) continue;
    if (parte.slice(0, i).trim() === nombre) return decodeURIComponent(parte.slice(i + 1).trim());
  }
  return undefined;
}

export function ponerCookieSesion(req: Request, res: Response, token: string): void {
  const partes = [
    `${COOKIE_SESION}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${Math.floor(DURACION_MS / 1000)}`,
  ];
  if (esHttps(req)) partes.push('Secure');
  res.append('Set-Cookie', partes.join('; '));
}

export function borrarCookieSesion(req: Request, res: Response): void {
  const partes = [`${COOKIE_SESION}=`, 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=0'];
  if (esHttps(req)) partes.push('Secure');
  res.append('Set-Cookie', partes.join('; '));
}

// ------------------------------------------------------------------
// Confirmación contra la base (caché de 30 s)
// ------------------------------------------------------------------

const cacheUsuarios = new Map<string, { at: number; usuario: UsuarioPublico | null }>();

/** Borra la caché de un usuario (llamar al modificarlo, desactivarlo o eliminarlo). */
export function invalidarCacheUsuario(usuario: string): void {
  cacheUsuarios.delete(normalizarUsuario(usuario));
}

async function usuarioVigente(usuario: string): Promise<UsuarioPublico | null> {
  const clave = normalizarUsuario(usuario);
  const ahora = Date.now();
  const hit = cacheUsuarios.get(clave);
  if (hit && ahora - hit.at < CACHE_MS) return hit.usuario;
  const fila = await buscarPorUsuario(clave);
  cacheUsuarios.set(clave, { at: ahora, usuario: fila });
  return fila;
}

/** Lee la cookie y devuelve la sesión vigente (usuario existente y activo), o null. */
export async function obtenerSesion(req: Request): Promise<Sesion | null> {
  const contenido = verificarToken(leerCookie(req, COOKIE_SESION));
  if (!contenido) return null;
  const u = await usuarioVigente(contenido.usuario);
  if (!u || !u.activo) return null;
  return { id: u.id, usuario: u.usuario, nombre: u.nombre, rol: u.rol, estados: u.estados, municipios: u.municipios };
}

// ------------------------------------------------------------------
// Middlewares
// ------------------------------------------------------------------

/**
 * Rutas /api que no exigen sesión:
 *  - login, logout y health;
 *  - /api/postgres/comparativo: página pública (/comparativo), pero exige un token cifrado con
 *    vencimiento (?t=...) que valida el propio endpoint (ver enlaceComparativo.ts).
 *    Generar el token (/api/postgres/comparativo/enlace) SÍ exige sesión.
 */
const RUTAS_PUBLICAS = new Set([
  '/api/auth/login',
  '/api/auth/logout',
  '/api/health',
  '/api/postgres/comparativo',
]);

export async function requiereSesion(req: Request, res: Response, next: NextFunction) {
  const ruta = req.path.replace(/\/+$/, '') || '/';
  if (!ruta.startsWith('/api') || RUTAS_PUBLICAS.has(ruta)) return next();

  try {
    const sesion = await obtenerSesion(req);
    if (!sesion) {
      borrarCookieSesion(req, res);
      return res.status(401).json({ error: 'No autenticado' });
    }
    req.sesion = sesion;
    next();
  } catch (err) {
    next(err);
  }
}

export function soloAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.sesion?.rol !== 'admin') {
    return res.status(403).json({ error: 'Solo un administrador administra usuarios' });
  }
  next();
}

export function tieneAlcance(sesion: Sesion | undefined): boolean {
  return Boolean(sesion && (sesion.estados.length > 0 || sesion.municipios.length > 0));
}

function listaDeQuery(valor: unknown): string[] {
  if (valor === undefined || valor === null || valor === '') return [];
  const crudo = Array.isArray(valor) ? valor : [valor];
  return crudo
    .flatMap((v) => String(v).split(','))
    .map((v) => v.trim())
    .filter(Boolean);
}

/**
 * Intersección de lo pedido con lo permitido:
 *  - sin límite en esa dimensión → lo pedido, sin tocar;
 *  - no pide nada → todo lo permitido;
 *  - pide algo fuera del alcance → valor imposible (la consulta devuelve 0).
 */
export function intersectarAlcance(pedidos: string[], permitidos: string[]): string[] {
  if (permitidos.length === 0) return pedidos;
  if (pedidos.length === 0) return [...permitidos];
  const porClave = new Map(permitidos.map((p) => [p.trim().toUpperCase(), p]));
  const out: string[] = [];
  for (const p of pedidos) {
    const permitido = porClave.get(p.trim().toUpperCase());
    if (permitido && !out.includes(permitido)) out.push(permitido);
  }
  return out.length > 0 ? out : [FUERA_DE_ALCANCE];
}

/**
 * Reescribe ?estados= y ?municipios= de TODA petición /api con sesión según el alcance del usuario.
 * Estados y municipios se combinan con Y en las consultas, igual que los filtros de la pantalla.
 */
export function aplicarAlcance(req: Request, _res: Response, next: NextFunction) {
  const sesion = req.sesion;
  if (!tieneAlcance(sesion)) return next();
  const q = req.query as Record<string, unknown>;
  if (sesion!.estados.length > 0) q.estados = intersectarAlcance(listaDeQuery(q.estados), sesion!.estados);
  if (sesion!.municipios.length > 0) q.municipios = intersectarAlcance(listaDeQuery(q.municipios), sesion!.municipios);
  next();
}
