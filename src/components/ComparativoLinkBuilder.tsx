import React, { useMemo, useState } from 'react';
import { ArrowLeftRight, CalendarDays, Check, Copy, ExternalLink, Link2, Loader2, Search, Timer, UserRound, Users, X } from 'lucide-react';
import { BTN_PRIMARIO, BTN_SECUNDARIO } from './ui/botones';
import { useAuth } from '../context/AuthContext';
import { pedirJson } from '../services/sesionHttp';

// Genera la URL pública del comparativo: /comparativo?t=<token cifrado>.
// El servidor cifra en el token los actores, el periodo (fijo) y el vencimiento.
// Vigencia: admin 1–3650 días o sin vencimiento; demás roles 1–5 días (lo valida el servidor).

const MIN_ACTORES = 2;
const MAX_ACTORES = 4;
const PERIODOS = [
  { dias: 7, label: '7 días' },
  { dias: 30, label: '30 días' },
  { dias: 90, label: '90 días' },
];
const VIGENCIA_USUARIO = [1, 2, 3, 4, 5];
const VIGENCIA_ADMIN = [1, 2, 3, 4, 5, 7, 10, 15, 30, 60, 90, 180, 365, 0]; // 0 = sin vencimiento

const fmtVence = (iso: string) =>
  new Date(iso).toLocaleString('es-MX', {
    timeZone: 'America/Mexico_City', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });

/** Título de cada paso: ícono sin fondo + texto. */
const Paso: React.FC<{ icono: React.ElementType; children: React.ReactNode }> = ({ icono: Icono, children }) => (
  <h2 className="flex items-center gap-2.5 text-[15px] font-semibold tracking-[-0.01em] text-slate-900 dark:text-white">
    <Icono className="h-[18px] w-[18px] shrink-0 text-teal-ink dark:text-teal-glow" strokeWidth={2} aria-hidden="true" />
    {children}
  </h2>
);

/**
 * Ilustración de comparación: dos actores unidos por una línea. Mientras faltan actores la línea es
 * punteada y fluye despacio; con 2 o más elegidos queda sólida (listos para comparar).
 * `mini`: versión pequeña para botones; ahí la línea se une al pasar el cursor por el botón (`group`).
 */
export const Comparacion: React.FC<{ listo?: boolean; mini?: boolean }> = ({ listo = false, mini = false }) => {
  const largo = mini ? 10 : 44;
  const punteada = mini
    ? 'cmp-flujo stroke-slate-300 dark:stroke-slate-600 [stroke-dasharray:2_2] group-hover:stroke-argos-teal group-hover:[stroke-dasharray:none]'
    : listo
      ? 'stroke-argos-teal'
      : 'cmp-flujo stroke-slate-300 dark:stroke-slate-600 [stroke-dasharray:4_4]';
  const linea = (lado: 'izq' | 'der') => (
    <svg width={largo} height="2" viewBox={`0 0 ${largo} 2`} className="overflow-visible" aria-hidden="true">
      <line
        x1="0" y1="1" x2={largo} y2="1"
        strokeWidth={mini ? 1.5 : 2} strokeLinecap="round"
        className={`transition-[stroke] duration-300 ${punteada}`}
        style={lado === 'der' ? { animationDirection: 'reverse' } : undefined}
      />
    </svg>
  );
  const persona = mini ? 'h-4 w-4' : 'h-9 w-9';
  const flecha = mini
    ? 'h-3 w-3 text-slate-400 dark:text-slate-500 group-hover:text-argos-teal'
    : `h-5 w-5 ${listo ? 'text-argos-teal' : 'text-slate-400 dark:text-slate-500'}`;
  return (
    <span className={`${mini ? 'inline-flex gap-0.5' : 'hidden sm:flex gap-2'} items-center shrink-0`} aria-hidden="true">
      <UserRound className={`cmp-izq ${persona} text-teal-ink dark:text-teal-glow`} strokeWidth={mini ? 2.2 : 1.8} />
      {linea('izq')}
      <ArrowLeftRight className={`${flecha} transition-colors duration-300`} strokeWidth={2} />
      {linea('der')}
      <UserRound className={`cmp-der ${persona} text-blue-ink dark:text-blue-glow`} strokeWidth={mini ? 2.2 : 1.8} />
    </span>
  );
};

interface Props {
  availableActores: Array<string | { name: string; count?: number }>;
}

export const ComparativoLinkBuilder: React.FC<Props> = ({ availableActores }) => {
  const { user } = useAuth();
  const esAdmin = user?.rol === 'admin';
  const opcionesVigencia = esAdmin ? VIGENCIA_ADMIN : VIGENCIA_USUARIO;

  const [selected, setSelected] = useState<string[]>([]);
  const [periodo, setPeriodo] = useState(30);
  const [vigencia, setVigencia] = useState(esAdmin ? 7 : 5);
  const [search, setSearch] = useState('');
  const [copied, setCopied] = useState(false);
  const [generado, setGenerado] = useState<{ url: string; vence: string | null } | null>(null);
  const [generando, setGenerando] = useState(false);
  const [errorGen, setErrorGen] = useState<string | null>(null);

  // Cualquier cambio invalida el enlace ya generado
  const reset = () => { setGenerado(null); setCopied(false); setErrorGen(null); };

  const options = useMemo(
    () => availableActores
      .map(a => (typeof a === 'string' ? { name: a, count: undefined as number | undefined } : a))
      .filter(a => a.name && a.name !== 'Sin actor'),
    [availableActores]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (q ? options.filter(o => o.name.toLowerCase().includes(q)) : options).slice(0, 100);
  }, [options, search]);

  const valid = selected.length >= MIN_ACTORES && selected.length <= MAX_ACTORES;
  const url = generado?.url || '';

  const generar = async () => {
    if (!valid || generando) return;
    setGenerando(true);
    setErrorGen(null);
    try {
      const r = await pedirJson<{ token: string; vence: string | null }>('/api/postgres/comparativo/enlace', {
        method: 'POST',
        body: JSON.stringify({ actores: selected, periodo, dias: vigencia }),
      });
      setGenerado({ url: `${window.location.origin}/comparativo?t=${r.token}`, vence: r.vence });
    } catch (e: any) {
      setErrorGen(e?.message || 'No se pudo generar el enlace.');
    } finally {
      setGenerando(false);
    }
  };

  const toggle = (name: string) => {
    reset();
    setSelected(prev =>
      prev.includes(name) ? prev.filter(n => n !== name) : prev.length >= MAX_ACTORES ? prev : [...prev, name]
    );
  };

  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const card = 'rounded-3xl border border-slate-200/70 dark:border-slate-800/70 bg-white dark:bg-slate-900 p-4 sm:p-6 shadow-sm';

  return (
    <div className="space-y-6">
      <header className={`${card} flex items-center justify-between gap-6`}>
        <div className="min-w-0">
          <h1 className="flex items-center gap-3 text-[26px] leading-[1.1] font-bold tracking-[-0.025em] text-slate-950 dark:text-white">
            <Link2 className="titulo-icono h-7 w-7 shrink-0 text-teal-ink dark:text-teal-glow" strokeWidth={2} aria-hidden="true" />
            Enlace comparativo
          </h1>
          <p className="mt-2 text-[14px] leading-relaxed text-slate-600 dark:text-slate-300 max-w-2xl">
            Compara de {MIN_ACTORES} a {MAX_ACTORES} actores lado a lado y comparte el resultado con un enlace seguro.
            Quien lo abra solo verá esos actores, podrá cambiar entre 7, 30 y 90 días, y el enlace dejará de
            funcionar al vencer.
          </p>
        </div>
        <Comparacion listo={valid} />
      </header>

      <section className={`${card} space-y-4`}>
        <Paso icono={Users}>1. Actores ({selected.length}/{MAX_ACTORES})</Paso>

        {selected.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {selected.map(n => (
              <button key={n} type="button" onClick={() => toggle(n)}
                className="inline-flex items-center gap-1.5 rounded-full bg-slate-900 text-white dark:bg-white dark:text-slate-900 px-3 py-1 text-xs font-semibold cursor-pointer">
                {n}<X className="h-3.5 w-3.5" aria-label="Quitar" />
              </button>
            ))}
          </div>
        )}

        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Buscar actor…"
            className="w-full rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 pl-9 pr-3 py-2 text-sm"
          />
        </div>

        <ul className="max-h-72 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800">
          {filtered.length === 0 && <li className="px-3 py-4 text-sm text-slate-500">Sin resultados.</li>}
          {filtered.map(o => {
            const on = selected.includes(o.name);
            const disabled = !on && selected.length >= MAX_ACTORES;
            return (
              <li key={o.name}>
                <label className={`flex items-center gap-3 px-3 py-2 text-sm ${disabled ? 'opacity-40' : 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800'}`}>
                  <input type="checkbox" checked={on} disabled={disabled} onChange={() => toggle(o.name)} />
                  <span className="flex-1 truncate">{o.name}</span>
                </label>
              </li>
            );
          })}
        </ul>
      </section>

      <section className={`${card} space-y-3`}>
        <Paso icono={CalendarDays}>2. Periodo inicial</Paso>
        <div className="flex gap-2" role="radiogroup" aria-label="Periodo">
          {PERIODOS.map(p => (
            <button key={p.dias} type="button" role="radio" aria-checked={periodo === p.dias}
              onClick={() => { setPeriodo(p.dias); reset(); }}
              className={`rounded-full border px-4 py-1.5 text-sm font-semibold cursor-pointer ${
                periodo === p.dias
                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                  : 'border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}>
              {p.label}
            </button>
          ))}
        </div>
      </section>

      <section className={`${card} space-y-3`}>
        <Paso icono={Timer}>3. Vigencia del enlace</Paso>
        <select
          value={vigencia}
          onChange={e => { setVigencia(Number(e.target.value)); reset(); }}
          aria-label="Vigencia del enlace"
          className="rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-semibold cursor-pointer"
        >
          {opcionesVigencia.map(d => (
            <option key={d} value={d}>{d === 0 ? 'Sin vencimiento' : d === 1 ? '1 día' : `${d} días`}</option>
          ))}
        </select>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {esAdmin
            ? 'Como administrador puedes dar cualquier vigencia, incluso sin vencimiento.'
            : 'Puedes generar enlaces de 1 a 5 días. Para una vigencia mayor, pídela a un administrador.'}
        </p>
      </section>

      <section className={`${card} space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Paso icono={Link2}>4. Enlace</Paso>
          <button type="button" onClick={generar} disabled={!valid || generando} className={BTN_PRIMARIO}>
            {generando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />}
            {generando ? 'Generando…' : generado ? 'Generar de nuevo' : 'Generar enlace'}
          </button>
        </div>

        {errorGen && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{errorGen}</p>}

        <textarea
          readOnly
          rows={3}
          value={url}
          placeholder={valid ? 'Pulsa «Generar enlace».' : `Selecciona al menos ${MIN_ACTORES} actores para generar el enlace.`}
          onFocus={e => e.currentTarget.select()}
          className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-3.5 text-xs font-mono break-all resize-none"
        />

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800 pt-4">
          <p className={`text-[13px] ${generado ? 'font-semibold text-slate-800 dark:text-slate-100' : 'text-slate-500 dark:text-slate-400'}`}>
            {generado
              ? generado.vence ? `Válido hasta el ${fmtVence(generado.vence)} (hora de CDMX).` : 'Sin vencimiento.'
              : 'El enlace aparecerá aquí al generarlo.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={copy} disabled={!url} className={BTN_SECUNDARIO}>
              {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
              {copied ? 'Copiado' : 'Copiar enlace'}
            </button>
            <a href={url || undefined} target="_blank" rel="noreferrer" aria-disabled={!url}
              className={`${BTN_SECUNDARIO} ${url ? '' : 'opacity-50 pointer-events-none'}`}>
              <ExternalLink className="h-4 w-4" />Abrir
            </a>
          </div>
        </div>
      </section>
    </div>
  );
};
