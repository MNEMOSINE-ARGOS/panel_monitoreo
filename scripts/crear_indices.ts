/**
 * Índices de lectura para el panel sobre las tablas base de las vistas `monitoreo` y `monitoreo_total`.
 *
 *   npx tsx scripts/crear_indices.ts             # solo muestra lo que haría
 *   npx tsx scripts/crear_indices.ts --aplicar   # crea los índices que falten y actualiza estadísticas
 *
 * - Solo crea índices (CREATE INDEX CONCURRENTLY, sin bloquear inserciones) y corre ANALYZE.
 *   No modifica ni borra datos. Si una creación anterior quedó inválida (se interrumpió),
 *   borra ese índice inválido y lo vuelve a crear.
 * - Los índices de nombre usan nombreNormSql(), la MISMA expresión con la que el panel filtra y agrupa
 *   (Postgres solo usa un índice de expresión si el texto de la expresión es idéntico). Si esa función
 *   cambia, hay que borrar los índices *_norm y volver a correr este script.
 * - Necesita un usuario con permiso de crear índices en esas tablas (dueño o superusuario).
 */
import 'dotenv/config';
import { getPostgresPool, closePostgresPool, nombreNormSql } from '../src/services/postgres.js';

// monitoreo_social (la parte de Facebook de monitoreo_total) es una vista sobre otra vista con la fecha
// calculada, así que no admite índices; solo se consulta con el interruptor de Facebook encendido.
const TABLAS: Array<{ tabla: string; corto: string }> = [
  { tabla: 'monitoreo_digitales', corto: 'mdig' },
  { tabla: 'monitoreo_tradicionales', corto: 'mtrad' },
];

// btree (nombre normalizado + Fecha) sirve para filtrar por nombre dentro de un periodo.
// Reportero y Tema tienen filas con textos enormes (párrafos completos de más de 8 KB) que no caben en
// una entrada btree, así que van con hash: sin límite de tamaño, solo igualdad, que es lo que usa el filtro.
const COLUMNAS_NOMBRE: Array<{ col: string; metodo: 'btree' | 'hash' }> = [
  { col: 'Actor', metodo: 'btree' },
  { col: 'Medio', metodo: 'btree' },
  { col: 'Reportero', metodo: 'hash' },
  { col: 'Tema', metodo: 'hash' },
];

function indicesDe(tabla: string, corto: string): Array<{ nombre: string; ddl: string }> {
  const lista = [
    {
      nombre: `idx_${corto}_fecha`,
      ddl: `CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_${corto}_fecha ON public.${tabla} ("Fecha")`,
    },
  ];
  for (const { col, metodo } of COLUMNAS_NOMBRE) {
    const nombre = `idx_${corto}_${col.toLowerCase()}_norm`;
    const expr = `(${nombreNormSql(`"${col}"`)})`;
    lista.push({
      nombre,
      ddl:
        metodo === 'hash'
          ? `CREATE INDEX CONCURRENTLY IF NOT EXISTS ${nombre} ON public.${tabla} USING hash (${expr})`
          : `CREATE INDEX CONCURRENTLY IF NOT EXISTS ${nombre} ON public.${tabla} (${expr}, "Fecha")`,
    });
  }
  return lista;
}

async function main() {
  const aplicar = process.argv.includes('--aplicar');
  const pool = getPostgresPool();

  for (const { tabla, corto } of TABLAS) {
    const existe = await pool.query(`SELECT to_regclass($1) AS oid`, [`public.${tabla}`]);
    if (!existe.rows[0]?.oid) {
      console.log(`- ${tabla}: no existe, se omite`);
      continue;
    }
    console.log(`\n${tabla}`);
    for (const { nombre, ddl } of indicesDe(tabla, corto)) {
      const estado = await pool.query(
        `SELECT i.indisvalid AS valido FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid
         WHERE c.relname = $1 AND c.relnamespace = 'public'::regnamespace`,
        [nombre]
      );
      const ya = estado.rows[0];
      if (ya?.valido) {
        console.log(`  ✓ ${nombre} (ya existe)`);
        continue;
      }
      if (!aplicar) {
        console.log(`  + ${nombre}${ya ? ' (existe INVÁLIDO: se recrearía)' : ''}\n      ${ddl}`);
        continue;
      }
      if (ya && !ya.valido) {
        await pool.query(`DROP INDEX CONCURRENTLY IF EXISTS public.${nombre}`);
      }
      const t = Date.now();
      await pool.query(ddl);
      console.log(`  + ${nombre} creado en ${((Date.now() - t) / 1000).toFixed(1)} s`);
    }
    if (aplicar) {
      const t = Date.now();
      await pool.query(`ANALYZE public.${tabla}`);
      console.log(`  ANALYZE ${tabla} en ${((Date.now() - t) / 1000).toFixed(1)} s`);
    }
  }

  if (!aplicar) console.log('\nNo se aplicó nada. Para crear los índices: npx tsx scripts/crear_indices.ts --aplicar');
}

main()
  .catch((err) => {
    console.error('Error:', err?.message || err);
    process.exitCode = 1;
  })
  .finally(() => closePostgresPool());
