import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, KeyRound, MapPin, Plus, Trash2, X } from 'lucide-react';
import { ETIQUETAS_ROL, UserRole, UsuarioAdmin } from '../types';
import { pedirJson } from '../services/sesionHttp';
import { Dialogo, botonPrimario, botonSecundario, inputClase } from './CambiarPasswordModal';

// ------------------------------------------------------------------
// Tipos y utilidades
// ------------------------------------------------------------------

interface Territorios {
  estados: Array<{ nombre: string; total: number }>;
  municipios: Array<{ nombre: string; estado: string | null; total: number }>;
}

interface Alcance {
  estados: string[];
  municipios: string[];
}

const ROLES: UserRole[] = ['admin', 'analista', 'lector'];
const card = 'rounded-3xl border border-slate-200/70 dark:border-slate-800/70 bg-white dark:bg-slate-900 p-4 sm:p-6 shadow-sm';
const etiqueta = 'block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1';
const numero = new Intl.NumberFormat('es-MX');

function textoAlcance(a: Alcance): string {
  const partes = [...a.estados, ...a.municipios];
  return partes.length > 0 ? partes.join(' · ') : 'Toda la plataforma';
}

function formatoFecha(iso: string | null): string {
  if (!iso) return 'nunca';
  return new Date(iso).toLocaleString('es-MX', {
    timeZone: 'America/Mexico_City',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function validarPassword(p: string): string | null {
  if (p.length < 10) return 'La contraseña debe tener al menos 10 caracteres.';
  if (p.length > 72) return 'La contraseña no puede tener más de 72 caracteres.';
  if (!/\p{L}/u.test(p) || !/\d/.test(p)) return 'La contraseña debe combinar letras y números.';
  return null;
}

// ------------------------------------------------------------------
// Dropdown con buscador (escribir para filtrar) y chips
// ------------------------------------------------------------------

const ListaConBuscador: React.FC<{
  titulo: string;
  opciones: Array<{ nombre: string; total: number; detalle?: string | null }>;
  seleccion: string[];
  onChange: (valores: string[]) => void;
}> = ({ titulo, opciones, seleccion, onChange }) => {
  const [busqueda, setBusqueda] = useState('');
  const [abierto, setAbierto] = useState(false);
  const [activo, setActivo] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listaId = useId();

  const visibles = useMemo(() => {
    const q = busqueda.trim().toUpperCase();
    return opciones
      .filter((o) => !seleccion.includes(o.nombre))
      .filter((o) => !q || o.nombre.includes(q))
      .slice(0, 50);
  }, [opciones, seleccion, busqueda]);

  useEffect(() => setActivo(0), [busqueda, abierto]);

  const elegir = (nombre: string) => {
    onChange([...seleccion, nombre]);
    setBusqueda('');
    inputRef.current?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setAbierto(true);
      setActivo((i) => Math.min(i + 1, visibles.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActivo((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      if (abierto && visibles[activo]) {
        e.preventDefault();
        elegir(visibles[activo].nombre);
      }
    } else if (e.key === 'Escape') {
      if (abierto) {
        e.stopPropagation();
        setAbierto(false);
      }
    } else if (e.key === 'Backspace' && !busqueda && seleccion.length > 0) {
      onChange(seleccion.slice(0, -1));
    }
  };

  return (
    <div className="relative min-w-0">
      <span className={etiqueta}>{titulo}</span>
      <div
        onClick={() => inputRef.current?.focus()}
        className="flex min-h-[2.375rem] flex-wrap items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-2 py-1 cursor-text focus-within:ring-2 focus-within:ring-cyan-500/50 focus-within:border-cyan-500"
      >
        {seleccion.map((v) => (
          <span
            key={v}
            className="inline-flex items-center gap-1 rounded-full bg-slate-900 dark:bg-white px-2 py-0.5 text-[11px] font-semibold text-white dark:text-slate-900"
          >
            {v}
            <button
              type="button"
              aria-label={`Quitar ${v}`}
              onClick={(e) => {
                e.stopPropagation();
                onChange(seleccion.filter((s) => s !== v));
              }}
              className="cursor-pointer opacity-70 hover:opacity-100"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={abierto}
          aria-controls={listaId}
          aria-label={titulo}
          value={busqueda}
          onChange={(e) => {
            setBusqueda(e.target.value);
            setAbierto(true);
          }}
          onFocus={() => setAbierto(true)}
          onBlur={() => setAbierto(false)}
          onKeyDown={onKeyDown}
          placeholder={seleccion.length === 0 ? `Todos · escribe para buscar` : ''}
          className="min-w-[8rem] flex-1 bg-transparent px-1 py-1 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none"
        />
        <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
      </div>
      {abierto && (
        <ul
          id={listaId}
          role="listbox"
          className="absolute left-0 right-0 z-20 mt-1 max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 py-1 shadow-lg"
        >
          {visibles.length === 0 ? (
            <li className="px-3 py-2 text-xs text-slate-500">Sin coincidencias</li>
          ) : (
            visibles.map((o, i) => (
              <li
                key={o.nombre}
                role="option"
                aria-selected={i === activo}
                // mousedown + preventDefault: elegir sin que el input pierda el foco
                onMouseDown={(e) => {
                  e.preventDefault();
                  elegir(o.nombre);
                }}
                onMouseEnter={() => setActivo(i)}
                className={`flex items-center justify-between gap-2 px-3 py-1.5 text-xs cursor-pointer ${
                  i === activo ? 'bg-slate-100 dark:bg-slate-800' : ''
                }`}
              >
                <span className="truncate">
                  <span className="font-semibold">{o.nombre}</span>
                  {o.detalle && <span className="text-slate-500 dark:text-slate-400"> · {o.detalle}</span>}
                </span>
                <span className="shrink-0 tabular-nums text-slate-500 dark:text-slate-400">{numero.format(o.total)} notas</span>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
};

const SelectorAlcance: React.FC<{
  territorios: Territorios | null;
  valor: Alcance;
  onChange: (a: Alcance) => void;
}> = ({ territorios, valor, onChange }) => {
  const municipiosSugeridos = useMemo(() => {
    const todos = territorios?.municipios ?? [];
    const lista = valor.estados.length > 0 ? todos.filter((m) => m.estado && valor.estados.includes(m.estado)) : todos;
    return lista.map((m) => ({ nombre: m.nombre, total: m.total, detalle: m.estado }));
  }, [territorios, valor.estados]);

  if (!territorios) {
    return <p className="text-xs text-slate-500">Cargando estados y municipios…</p>;
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <ListaConBuscador
        titulo="Estados"
        opciones={territorios.estados}
        seleccion={valor.estados}
        onChange={(estados) => onChange({ ...valor, estados })}
      />
      <ListaConBuscador
        titulo="Municipios"
        opciones={municipiosSugeridos}
        seleccion={valor.municipios}
        onChange={(municipios) => onChange({ ...valor, municipios })}
      />
    </div>
  );
};

// ------------------------------------------------------------------
// Vista
// ------------------------------------------------------------------

type Pestana = 'todos' | 'activos' | 'inactivos';

export const UsuariosAdmin: React.FC = () => {
  const [usuarios, setUsuarios] = useState<UsuarioAdmin[]>([]);
  const [yo, setYo] = useState('');
  const [territorios, setTerritorios] = useState<Territorios | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [pestana, setPestana] = useState<Pestana>('todos');

  // Formulario "Crear usuario"
  const [nuevo, setNuevo] = useState({ usuario: '', nombre: '', password: '', rol: 'lector' as UserRole, activo: true });
  const [nuevoAlcance, setNuevoAlcance] = useState<Alcance>({ estados: [], municipios: [] });
  const [creando, setCreando] = useState(false);
  const [errorCrear, setErrorCrear] = useState<string | null>(null);

  // Diálogos
  const [editAlcance, setEditAlcance] = useState<{ u: UsuarioAdmin; valor: Alcance } | null>(null);
  const [restablecer, setRestablecer] = useState<{ u: UsuarioAdmin; password: string; error: string | null } | null>(null);
  const [eliminar, setEliminar] = useState<UsuarioAdmin | null>(null);
  const [renombrando, setRenombrando] = useState<{ id: number; nombre: string } | null>(null);
  const [guardando, setGuardando] = useState(false);

  const cargar = async () => {
    try {
      const json = await pedirJson<{ yo: string; usuarios: UsuarioAdmin[] }>('/api/usuarios');
      setUsuarios(json.usuarios);
      setYo(json.yo);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron cargar los usuarios.');
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    cargar();
    pedirJson<Territorios>('/api/usuarios/territorios')
      .then(setTerritorios)
      .catch(() => setTerritorios({ estados: [], municipios: [] }));
  }, []);

  const avisar = (msg: string) => {
    setAviso(msg);
    setTimeout(() => setAviso((a) => (a === msg ? null : a)), 4000);
  };

  const actualizar = async (u: UsuarioAdmin, cambios: Record<string, unknown>, mensaje?: string): Promise<boolean> => {
    setGuardando(true);
    try {
      const json = await pedirJson<{ usuario: UsuarioAdmin }>(`/api/usuarios/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify(cambios),
      });
      setUsuarios((lista) => lista.map((x) => (x.id === u.id ? json.usuario : x)));
      if (mensaje) avisar(mensaje);
      setError(null);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar el usuario.');
      return false;
    } finally {
      setGuardando(false);
    }
  };

  const crear = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorCrear(null);
    const errPass = validarPassword(nuevo.password);
    if (errPass) {
      setErrorCrear(errPass);
      return;
    }
    setCreando(true);
    try {
      await pedirJson('/api/usuarios', {
        method: 'POST',
        body: JSON.stringify({ ...nuevo, ...nuevoAlcance }),
      });
      avisar(`Usuario ${nuevo.usuario.trim().toLowerCase()} creado.`);
      setNuevo({ usuario: '', nombre: '', password: '', rol: 'lector', activo: true });
      setNuevoAlcance({ estados: [], municipios: [] });
      await cargar();
    } catch (err) {
      setErrorCrear(err instanceof Error ? err.message : 'No se pudo crear el usuario.');
    } finally {
      setCreando(false);
    }
  };

  const confirmarEliminar = async () => {
    if (!eliminar) return;
    setGuardando(true);
    try {
      await pedirJson(`/api/usuarios/${eliminar.id}`, { method: 'DELETE' });
      setUsuarios((lista) => lista.filter((x) => x.id !== eliminar.id));
      avisar(`Usuario ${eliminar.usuario} eliminado.`);
      setEliminar(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar el usuario.');
      setEliminar(null);
    } finally {
      setGuardando(false);
    }
  };

  const confirmarRestablecer = async () => {
    if (!restablecer) return;
    const errPass = validarPassword(restablecer.password);
    if (errPass) {
      setRestablecer({ ...restablecer, error: errPass });
      return;
    }
    const ok = await actualizar(restablecer.u, { password: restablecer.password }, `Contraseña de ${restablecer.u.usuario} restablecida.`);
    if (ok) setRestablecer(null);
  };

  const guardarNombre = async () => {
    if (!renombrando) return;
    const u = usuarios.find((x) => x.id === renombrando.id);
    const nombre = renombrando.nombre.trim();
    setRenombrando(null);
    if (u && nombre && nombre !== u.nombre) await actualizar(u, { nombre }, 'Nombre actualizado.');
  };

  const activos = usuarios.filter((u) => u.activo).length;
  const visibles = usuarios.filter((u) => (pestana === 'activos' ? u.activo : pestana === 'inactivos' ? !u.activo : true));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight">Usuarios</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-3xl">
          Los administradores crean y administran usuarios. Marca a alguien como inactivo para quitarle el acceso sin
          borrarlo (su sesión se cierra en menos de un minuto). El alcance limita lo que ve un usuario a ciertos estados o
          municipios; sin alcance ve toda la plataforma.
        </p>
      </div>

      {aviso && (
        <div role="status" className="rounded-2xl border border-emerald-300 dark:border-emerald-700/60 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-2.5 text-sm text-emerald-800 dark:text-emerald-300">
          {aviso}
        </div>
      )}
      {error && (
        <div role="alert" className="flex items-start justify-between gap-3 rounded-2xl border border-rose-300 dark:border-rose-700/60 bg-rose-50 dark:bg-rose-950/40 px-4 py-2.5 text-sm text-rose-800 dark:text-rose-300">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Cerrar aviso" className="cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Crear usuario */}
      <section className={`${card} space-y-4`}>
        <h2 className="text-base font-bold">Crear usuario</h2>
        <form onSubmit={crear} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block">
              <span className={etiqueta}>Usuario (correo)</span>
              <input
                type="email"
                required
                autoComplete="off"
                value={nuevo.usuario}
                onChange={(e) => setNuevo({ ...nuevo, usuario: e.target.value })}
                placeholder="correo@dominio.com"
                className={inputClase}
              />
            </label>
            <label className="block">
              <span className={etiqueta}>Nombre</span>
              <input
                type="text"
                required
                value={nuevo.nombre}
                onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })}
                className={inputClase}
              />
            </label>
            <label className="block">
              <span className={etiqueta}>Contraseña (mín. 10, letras y números)</span>
              <input
                type="password"
                required
                autoComplete="new-password"
                minLength={10}
                maxLength={72}
                value={nuevo.password}
                onChange={(e) => setNuevo({ ...nuevo, password: e.target.value })}
                className={inputClase}
              />
            </label>
            <div className="grid grid-cols-[1fr_auto] items-end gap-3">
              <label className="block">
                <span className={etiqueta}>Rol</span>
                <select value={nuevo.rol} onChange={(e) => setNuevo({ ...nuevo, rol: e.target.value as UserRole })} className={inputClase}>
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ETIQUETAS_ROL[r]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-2 pb-2 text-sm font-semibold cursor-pointer">
                <input type="checkbox" checked={nuevo.activo} onChange={(e) => setNuevo({ ...nuevo, activo: e.target.checked })} className="h-4 w-4 accent-emerald-600" />
                Activo
              </label>
            </div>
          </div>

          <div>
            <p className="text-sm font-semibold mb-2">Alcance</p>
            <SelectorAlcance territorios={territorios} valor={nuevoAlcance} onChange={setNuevoAlcance} />
          </div>

          {errorCrear && <p className="text-sm text-rose-600 dark:text-rose-400">{errorCrear}</p>}
          <div className="flex justify-end">
            <button type="submit" disabled={creando} className={botonPrimario}>
              <Plus className="h-4 w-4" />
              {creando ? 'Creando…' : 'Crear usuario'}
            </button>
          </div>
        </form>
      </section>

      {/* Lista */}
      <section className={`${card} space-y-4`}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm font-semibold">
            {usuarios.length} usuarios · <span className="text-emerald-700 dark:text-emerald-400">{activos} activos</span> ·{' '}
            <span className="text-rose-700 dark:text-rose-400">{usuarios.length - activos} inactivos</span>
          </p>
          <div role="tablist" className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 p-0.5 text-sm">
            {(['todos', 'activos', 'inactivos'] as Pestana[]).map((p) => (
              <button
                key={p}
                type="button"
                role="tab"
                aria-selected={pestana === p}
                onClick={() => setPestana(p)}
                className={`rounded-lg px-3 py-1.5 font-semibold capitalize cursor-pointer ${
                  pestana === p ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {p === 'todos' ? 'Todos' : p === 'activos' ? 'Activos' : 'Inactivos'}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto -mx-4 sm:mx-0">
          <table className="min-w-[960px] w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="px-3 py-2 font-semibold">Usuario</th>
                <th className="px-3 py-2 font-semibold">Nombre</th>
                <th className="px-3 py-2 font-semibold">Rol</th>
                <th className="px-3 py-2 font-semibold">Activo</th>
                <th className="px-3 py-2 font-semibold">Alcance</th>
                <th className="px-3 py-2 font-semibold">Creado por</th>
                <th className="px-3 py-2 font-semibold">Último acceso</th>
                <th className="px-3 py-2 font-semibold text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {cargando ? (
                <tr>
                  <td colSpan={8} className="px-3 py-6 text-center text-slate-500">Cargando usuarios…</td>
                </tr>
              ) : visibles.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-3 py-6 text-center text-slate-500">Sin usuarios en esta pestaña.</td>
                </tr>
              ) : (
                visibles.map((u) => {
                  const esYo = u.usuario === yo;
                  return (
                    <tr key={u.id} className={u.activo ? '' : 'opacity-50'}>
                      <td className="px-3 py-2.5 font-medium whitespace-nowrap">
                        {u.usuario}
                        {esYo && <span className="ml-1 text-slate-500 dark:text-slate-400">(tú)</span>}
                      </td>
                      <td className="px-3 py-2.5">
                        {renombrando?.id === u.id ? (
                          <input
                            autoFocus
                            value={renombrando.nombre}
                            onChange={(e) => setRenombrando({ id: u.id, nombre: e.target.value })}
                            onBlur={guardarNombre}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') guardarNombre();
                              if (e.key === 'Escape') setRenombrando(null);
                            }}
                            className={`${inputClase} py-1`}
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() => setRenombrando({ id: u.id, nombre: u.nombre })}
                            title="Clic para renombrar"
                            className="text-left hover:underline cursor-pointer"
                          >
                            {u.nombre}
                          </button>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <select
                          value={u.rol}
                          disabled={esYo || guardando}
                          onChange={(e) => actualizar(u, { rol: e.target.value }, 'Rol actualizado.')}
                          className={`${inputClase} py-1 w-auto disabled:opacity-60`}
                        >
                          {ROLES.map((r) => (
                            <option key={r} value={r}>
                              {ETIQUETAS_ROL[r]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <label className={`inline-flex items-center gap-2 ${esYo ? '' : 'cursor-pointer'}`}>
                          <input
                            type="checkbox"
                            checked={u.activo}
                            disabled={esYo || guardando}
                            onChange={(e) =>
                              actualizar(u, { activo: e.target.checked }, e.target.checked ? `${u.usuario} activado.` : `${u.usuario} desactivado.`)
                            }
                            className="h-4 w-4 accent-emerald-600"
                          />
                          <span className={`font-semibold ${u.activo ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                            {u.activo ? 'Activo' : 'Inactivo'}
                          </span>
                        </label>
                      </td>
                      <td className="px-3 py-2.5 max-w-[16rem]">
                        <button
                          type="button"
                          onClick={() => setEditAlcance({ u, valor: { estados: u.estados, municipios: u.municipios } })}
                          title="Clic para editar el alcance"
                          className="inline-flex items-start gap-1 text-left hover:underline cursor-pointer"
                        >
                          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <span className={u.estados.length + u.municipios.length > 0 ? 'font-semibold text-teal-ink dark:text-teal-glow' : 'text-slate-600 dark:text-slate-400'}>
                            {textoAlcance(u)}
                          </span>
                        </button>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 dark:text-slate-400 whitespace-nowrap">{u.creado_por || '—'}</td>
                      <td className="px-3 py-2.5 text-slate-600 dark:text-slate-400 whitespace-nowrap">{formatoFecha(u.ultimo_acceso)}</td>
                      <td className="px-3 py-2.5">
                        <div className="flex justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setRestablecer({ u, password: '', error: null })}
                            title="Restablecer contraseña"
                            aria-label={`Restablecer contraseña de ${u.usuario}`}
                            className="grid h-8 w-8 place-items-center rounded-full text-slate-500 hover:bg-slate-900/5 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                          >
                            <KeyRound className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEliminar(u)}
                            disabled={esYo}
                            title={esYo ? 'No puedes eliminarte a ti mismo' : 'Eliminar'}
                            aria-label={`Eliminar ${u.usuario}`}
                            className="grid h-8 w-8 place-items-center rounded-full text-rose-600 hover:bg-rose-500/10 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <p className="text-xs text-slate-500 dark:text-slate-400 max-w-3xl">
        Contraseñas guardadas con bcrypt (costo 12); nadie, ni los administradores, puede verlas: solo restablecerlas. No
        puedes desactivarte, quitarte el rol ni eliminarte a ti mismo, y siempre debe quedar al menos un administrador
        activo. Los roles Analista y Lector por ahora ven lo mismo; sus restricciones se definirán después.
      </p>

      {/* Editar alcance */}
      {editAlcance && (
        <Dialogo titulo={`Alcance de ${editAlcance.u.usuario}`} onClose={() => setEditAlcance(null)} ancho="max-w-3xl">
          <div className="space-y-4">
            <SelectorAlcance territorios={territorios} valor={editAlcance.valor} onChange={(valor) => setEditAlcance({ ...editAlcance, valor })} />
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
              <button
                type="button"
                disabled={guardando}
                onClick={async () => {
                  const ok = await actualizar(editAlcance.u, { estados: [], municipios: [] }, 'Alcance eliminado: ve toda la plataforma.');
                  if (ok) setEditAlcance(null);
                }}
                className={botonSecundario}
              >
                Quitar límites (toda la plataforma)
              </button>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setEditAlcance(null)} className={botonSecundario}>
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={guardando}
                  onClick={async () => {
                    const { estados, municipios } = editAlcance.valor;
                    const ok = await actualizar(editAlcance.u, { estados, municipios }, 'Alcance actualizado.');
                    if (ok) setEditAlcance(null);
                  }}
                  className={botonPrimario}
                >
                  Guardar alcance
                </button>
              </div>
            </div>
          </div>
        </Dialogo>
      )}

      {/* Restablecer contraseña */}
      {restablecer && (
        <Dialogo titulo="Restablecer contraseña" onClose={() => setRestablecer(null)}>
          <div className="space-y-3">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Nueva contraseña para <strong>{restablecer.u.usuario}</strong>. Compártela por un canal seguro.
            </p>
            <input
              type="password"
              autoComplete="new-password"
              minLength={10}
              maxLength={72}
              value={restablecer.password}
              onChange={(e) => setRestablecer({ ...restablecer, password: e.target.value, error: null })}
              placeholder="Mínimo 10 caracteres, letras y números"
              className={inputClase}
            />
            {restablecer.error && <p className="text-sm text-rose-600 dark:text-rose-400">{restablecer.error}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRestablecer(null)} className={botonSecundario}>
                Cancelar
              </button>
              <button type="button" disabled={guardando} onClick={confirmarRestablecer} className={botonPrimario}>
                Restablecer
              </button>
            </div>
          </div>
        </Dialogo>
      )}

      {/* Eliminar */}
      {eliminar && (
        <Dialogo titulo="Eliminar usuario" onClose={() => setEliminar(null)}>
          <div className="space-y-4">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              ¿Eliminar a <strong>{eliminar.usuario}</strong>? Esta acción no se puede deshacer. Si solo quieres quitarle el
              acceso, mejor márcalo como inactivo: conserva su historial y puedes reactivarlo después.
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setEliminar(null)} className={botonSecundario}>
                Cancelar
              </button>
              {eliminar.activo && (
                <button
                  type="button"
                  disabled={guardando}
                  onClick={async () => {
                    const u = eliminar;
                    setEliminar(null);
                    await actualizar(u, { activo: false }, `${u.usuario} desactivado.`);
                  }}
                  className={botonSecundario}
                >
                  Desactivar en su lugar
                </button>
              )}
              <button
                type="button"
                disabled={guardando}
                onClick={confirmarEliminar}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" />
                Eliminar
              </button>
            </div>
          </div>
        </Dialogo>
      )}
    </div>
  );
};
