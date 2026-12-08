/**
 * Botones del panel: un solo lenguaje visual (colores fijos, sin degradados ni sombras de color).
 *
 * - Respuesta inmediata al presionar (escala 0.97 en :active, 100 ms) y transiciones solo de color.
 * - Sin movimiento con prefers-reduced-motion.
 * - Jerarquía: un PRIMARIO por bloque; acciones de apoyo en TINTADO o SECUNDARIO.
 * - SECUNDARIO lleva texto oscuro sobre fondo claro: sigue legible aunque el navegador o una
 *   extensión de "modo oscuro" cambie el fondo del elemento.
 */

const NUCLEO =
  'inline-flex items-center justify-center gap-1.5 rounded-full text-[13px] font-semibold ' +
  'tracking-[-0.01em] whitespace-nowrap select-none cursor-pointer ' +
  'transition-[background-color,border-color,color,transform] duration-100 ease-out active:scale-[0.97] ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/60 focus-visible:ring-offset-2 ' +
  'focus-visible:ring-offset-white dark:focus-visible:ring-offset-slate-900 ' +
  'disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100 ' +
  'motion-reduce:transition-none motion-reduce:active:scale-100';

const BASE = `${NUCLEO} h-9 px-4`;

/** Acción principal: cian sólido. */
export const BTN_PRIMARIO = `${BASE} bg-cyan-600 text-white hover:bg-cyan-700 dark:bg-cyan-600 dark:hover:bg-cyan-500`;

/** Acción de apoyo con color: fondo cian tenue, texto cian. */
export const BTN_TINTADO =
  `${BASE} bg-cyan-600/10 text-cyan-800 hover:bg-cyan-600/15 dark:bg-cyan-400/10 dark:text-cyan-300 dark:hover:bg-cyan-400/15`;

/** Acción neutra: superficie con borde fino. */
export const BTN_SECUNDARIO =
  `${BASE} border border-slate-200 bg-white text-slate-800 hover:bg-slate-50 ` +
  'dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700';

/**
 * Enlace a la nota original: compacto, superficie clara con borde y texto cian oscuro.
 * Nunca blanco sobre color, para que no desaparezca si el navegador repinta el fondo del enlace.
 */
export const BTN_ENLACE =
  `${NUCLEO} h-8 px-3.5 border border-slate-200 bg-white text-cyan-800 hover:bg-slate-50 ` +
  'dark:border-slate-700 dark:bg-slate-800 dark:text-cyan-300 dark:hover:bg-slate-700';

/** Estado "hecho" (p. ej. PDF descargado). */
export const BTN_EXITO = `${BASE} bg-emerald-600 text-white hover:bg-emerald-700`;

/** Contenedor de control segmentado (estilo iOS). */
export const SEG_CONTENEDOR = 'inline-flex flex-wrap items-center gap-0.5 p-1 rounded-full bg-slate-100 dark:bg-slate-800/80';

/** Opción de un control segmentado; la activa se eleva como una tarjeta blanca. */
export function segItem(activo: boolean): string {
  return (
    'inline-flex items-center justify-center gap-1.5 h-8 px-3.5 rounded-full text-[13px] whitespace-nowrap select-none cursor-pointer ' +
    'transition-[background-color,color,box-shadow] duration-150 ease-out ' +
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/60 motion-reduce:transition-none ' +
    (activo
      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white font-semibold shadow-sm shadow-slate-900/10'
      : 'font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white')
  );
}

/** Ficha de periodo (Todo, Hoy, 7 Días…): igual que en el Monitor Global. */
export function chipItem(activo: boolean): string {
  return (
    'inline-flex items-center h-8 px-3 rounded-full text-[13px] whitespace-nowrap select-none cursor-pointer ' +
    'transition-[background-color,color,transform] duration-100 ease-out active:scale-[0.97] ' +
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/60 ' +
    'motion-reduce:transition-none motion-reduce:active:scale-100 ' +
    (activo
      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 font-semibold'
      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-medium hover:bg-slate-200 dark:hover:bg-slate-700')
  );
}
