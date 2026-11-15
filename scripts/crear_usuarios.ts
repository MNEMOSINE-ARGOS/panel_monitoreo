/**
 * Alta de usuarios desde la terminal.
 *
 *   npx tsx scripts/crear_usuarios.ts "correo;Nombre;rol[;contraseña]" ... [--restablecer]
 *
 * - rol: admin | analista | lector
 * - Sin contraseña se genera una temporal aleatoria de 16 caracteres y se imprime UNA sola vez.
 * - Sin --restablecer, los usuarios que ya existen no se tocan.
 * - Con --restablecer, a los existentes se les pone la contraseña, nombre y rol indicados y quedan
 *   activos (su alcance territorial no cambia).
 * - Las contraseñas solo pasan por la línea de comandos; nunca se guardan en el repositorio.
 */
import 'dotenv/config';
import crypto from 'node:crypto';
import { closePostgresPool } from '../src/services/postgres.js';
import {
  asegurarUsuarios,
  buscarPorUsuario,
  crearUsuario,
  actualizarUsuario,
  esCorreoValido,
  esRol,
  normalizarUsuario,
  validarPassword,
} from '../src/services/usuarios.js';

const LETRAS = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
const DIGITOS = '23456789';

function passwordTemporal(longitud = 16): string {
  const todos = LETRAS + DIGITOS;
  for (;;) {
    let p = '';
    for (let i = 0; i < longitud; i++) p += todos[crypto.randomInt(todos.length)];
    if (validarPassword(p) === null) return p;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const restablecer = args.includes('--restablecer');
  const entradas = args.filter((a) => a !== '--restablecer');

  if (entradas.length === 0) {
    console.error('Uso: npx tsx scripts/crear_usuarios.ts "correo;Nombre;rol[;contraseña]" ... [--restablecer]');
    process.exit(1);
  }

  // Validar todo antes de escribir nada
  const filas = entradas.map((entrada, i) => {
    const [correo, nombre, rol, ...resto] = entrada.split(';');
    const password = resto.length > 0 ? resto.join(';') : '';
    const usuario = normalizarUsuario(correo);
    const errores: string[] = [];
    if (!esCorreoValido(usuario)) errores.push('correo no válido');
    if (!nombre || !nombre.trim()) errores.push('falta el nombre');
    if (!esRol(rol?.trim())) errores.push('rol debe ser admin, analista o lector');
    if (password) {
      const e = validarPassword(password);
      if (e) errores.push(e);
    }
    if (errores.length > 0) {
      console.error(`Entrada ${i + 1} (${usuario || 'sin correo'}): ${errores.join('; ')}`);
    }
    return { usuario, nombre: (nombre || '').trim(), rol: (rol || '').trim() as 'admin', password, ok: errores.length === 0 };
  });
  if (filas.some((f) => !f.ok)) process.exit(1);

  await asegurarUsuarios();

  for (const f of filas) {
    const generada = !f.password;
    const password = f.password || passwordTemporal();
    const existente = await buscarPorUsuario(f.usuario);

    if (existente && !restablecer) {
      console.log(`= ${f.usuario}: ya existe, no se modificó (usa --restablecer para cambiarlo).`);
      continue;
    }

    if (existente) {
      await actualizarUsuario(existente.id, { password, nombre: f.nombre, rol: f.rol, activo: true });
      console.log(`↻ ${f.usuario}: restablecido (${f.rol}, activo).`);
    } else {
      await crearUsuario({
        usuario: f.usuario,
        nombre: f.nombre,
        password,
        rol: f.rol,
        activo: true,
        estados: [],
        municipios: [],
        creadoPor: 'terminal',
      });
      console.log(`+ ${f.usuario}: creado (${f.rol}).`);
    }
    if (generada) console.log(`  Contraseña temporal (se muestra solo esta vez): ${password}`);
  }
}

main()
  .catch((err) => {
    console.error('Error:', err?.message || err);
    process.exitCode = 1;
  })
  .finally(() => closePostgresPool().catch(() => {}));
