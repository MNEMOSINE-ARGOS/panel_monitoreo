/**
 * Clave de comparación para nombres capturados a mano (Actor, Medio, Reportero, Tema).
 *
 * La base guarda el mismo nombre de varias formas: con espacios de más ("Tereso Medina Ramírez "),
 * en mayúsculas ("BANCO DE MÉXICO") o sin acentos ("Omar Garcia Harfuch"). Todo el panel agrupa y
 * filtra por esta clave: minúsculas, sin acentos, espacios colapsados y sin espacios en los extremos.
 *
 * Debe coincidir EXACTAMENTE con nombreNormSql() de src/services/postgres.ts (y con los índices de
 * scripts/crear_indices.ts, que se generan con esa misma función).
 */
export const ACENTOS = 'áéíóúüñÁÉÍÓÚÜÑ';
export const SIN_ACENTOS = 'aeiouunAEIOUUN';

const RE_ACENTOS = new RegExp(`[${ACENTOS}]`, 'g');

export function normalizarNombre(nombre: string | null | undefined): string {
  if (!nombre) return '';
  return String(nombre)
    .replace(RE_ACENTOS, (c) => SIN_ACENTOS[ACENTOS.indexOf(c)])
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}
