/**
 * Token de acceso al comparativo público (/comparativo?t=...). SOLO SERVIDOR.
 *
 * El token va CIFRADO y autenticado con AES-256-GCM: quien lo recibe no puede leer ni alterar
 * los actores, el periodo o el vencimiento. Clave: COMPARATIVO_SECRET o, si no existe, AUTH_SECRET
 * (derivada con SHA-256 para no reutilizar la misma clave de la sesión).
 * Para invalidar TODOS los enlaces emitidos basta con cambiar COMPARATIVO_SECRET.
 *
 * Vigencia: admin elige de 1 a MAX_DIAS_ADMIN días o sin vencimiento (dias = 0);
 * los demás roles, de 1 a MAX_DIAS_USUARIO días.
 */
import crypto from 'node:crypto';
import type { RolUsuario } from './usuarios.js';

export const MAX_DIAS_USUARIO = 5;
export const MAX_DIAS_ADMIN = 3650;
export const PERIODOS_COMPARATIVO = [7, 30, 90] as const;
const DIA_MS = 24 * 60 * 60 * 1000;
const VERSION = 1;

export interface EnlaceComparativo {
  actores: string[];
  periodo: number;
  /** ms desde epoch; null = sin vencimiento (solo admin). */
  vence: number | null;
  emitido: number;
  emisor: string;
}

interface Carga {
  v: number;
  a: string[];
  p: number;
  e: number; // 0 = sin vencimiento
  i: number;
  u: string;
}

function clave(): Buffer | null {
  const s = (process.env.COMPARATIVO_SECRET || process.env.AUTH_SECRET || '').trim();
  if (!s) return null;
  return crypto.createHash('sha256').update(`argos-comparativo:${s}`).digest();
}

/** Valida y normaliza lo pedido; devuelve un mensaje de error o null. */
export function validarSolicitud(
  actores: unknown,
  periodo: unknown,
  dias: unknown,
  rol: RolUsuario
): string | null {
  if (!Array.isArray(actores)) return 'Se requieren de 2 a 4 actores.';
  const lista = actores.map(a => String(a).trim()).filter(Boolean);
  if (lista.length < 2 || lista.length > 4) return 'Se requieren de 2 a 4 actores.';
  if (lista.some(a => a.length > 200 || a.includes('|'))) return 'Nombre de actor no válido.';
  if (!PERIODOS_COMPARATIVO.includes(Number(periodo) as 7)) return 'El periodo debe ser 7, 30 o 90.';
  const d = Number(dias);
  if (!Number.isInteger(d)) return 'La vigencia debe ser un número entero de días.';
  if (rol === 'admin') {
    if (d < 0 || d > MAX_DIAS_ADMIN) return `La vigencia debe ser de 1 a ${MAX_DIAS_ADMIN} días, o sin vencimiento.`;
  } else if (d < 1 || d > MAX_DIAS_USUARIO) {
    return `Tu rol puede generar enlaces de 1 a ${MAX_DIAS_USUARIO} días.`;
  }
  return null;
}

export function crearTokenComparativo(
  actores: string[],
  periodo: number,
  dias: number,
  emisor: string
): { token: string; vence: number | null } {
  const k = clave();
  if (!k) throw new Error('Falta COMPARATIVO_SECRET o AUTH_SECRET en el servidor');
  const ahora = Date.now();
  const vence = dias === 0 ? null : ahora + dias * DIA_MS;
  const carga: Carga = {
    v: VERSION,
    a: actores.map(a => a.trim()).filter(Boolean),
    p: periodo,
    e: vence ?? 0,
    i: ahora,
    u: emisor,
  };
  const iv = crypto.randomBytes(12);
  const cifrador = crypto.createCipheriv('aes-256-gcm', k, iv);
  const cuerpo = Buffer.concat([cifrador.update(JSON.stringify(carga), 'utf8'), cifrador.final()]);
  const tag = cifrador.getAuthTag();
  return { token: Buffer.concat([iv, cuerpo, tag]).toString('base64url'), vence };
}

export type ResultadoToken =
  | { ok: true; enlace: EnlaceComparativo }
  | { ok: false; motivo: 'falta' | 'invalido' | 'vencido'; vence?: number };

export function leerTokenComparativo(token: unknown): ResultadoToken {
  if (typeof token !== 'string' || !token) return { ok: false, motivo: 'falta' };
  const k = clave();
  if (!k || token.length > 4096) return { ok: false, motivo: 'invalido' };
  try {
    const bruto = Buffer.from(token, 'base64url');
    if (bruto.length < 12 + 16 + 1) return { ok: false, motivo: 'invalido' };
    const iv = bruto.subarray(0, 12);
    const tag = bruto.subarray(bruto.length - 16);
    const cuerpo = bruto.subarray(12, bruto.length - 16);
    const descifrador = crypto.createDecipheriv('aes-256-gcm', k, iv);
    descifrador.setAuthTag(tag);
    const json = Buffer.concat([descifrador.update(cuerpo), descifrador.final()]).toString('utf8');
    const c = JSON.parse(json) as Carga;
    if (
      c.v !== VERSION ||
      !Array.isArray(c.a) || c.a.length < 2 || c.a.length > 4 ||
      !PERIODOS_COMPARATIVO.includes(c.p as 7) ||
      typeof c.e !== 'number'
    ) {
      return { ok: false, motivo: 'invalido' };
    }
    if (c.e !== 0 && c.e <= Date.now()) return { ok: false, motivo: 'vencido', vence: c.e };
    return {
      ok: true,
      enlace: { actores: c.a.map(String), periodo: c.p, vence: c.e || null, emitido: c.i, emisor: String(c.u || '') },
    };
  } catch {
    // Firma GCM incorrecta, base64 o JSON dañados: el token fue alterado o es de otra clave.
    return { ok: false, motivo: 'invalido' };
  }
}
