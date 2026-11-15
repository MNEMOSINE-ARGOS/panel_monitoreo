import React, { useState } from 'react';
import { KeyRound, X } from 'lucide-react';
import { pedirJson } from '../services/sesionHttp';

interface Props {
  isOpen: boolean;
  onClose: () => void;
}

export const inputClase =
  'w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/50 focus:border-cyan-500';

export const botonPrimario =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 dark:bg-white px-4 py-2 text-sm font-semibold text-white dark:text-slate-900 hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

export const botonSecundario =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-4 py-2 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors cursor-pointer disabled:opacity-50';

/** Contenedor de diálogo simple y accesible, con los estilos del panel. */
export const Dialogo: React.FC<{
  titulo: string;
  onClose: () => void;
  children: React.ReactNode;
  ancho?: string;
}> = ({ titulo, onClose, children, ancho = 'max-w-md' }) => (
  <div
    className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
    onMouseDown={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
    onKeyDown={(e) => {
      if (e.key === 'Escape') onClose();
    }}
  >
    <div
      role="dialog"
      aria-modal="true"
      aria-label={titulo}
      className={`w-full ${ancho} max-h-[90vh] overflow-y-auto rounded-3xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-2xl text-slate-900 dark:text-slate-100`}
    >
      <div className="flex items-center justify-between gap-3 mb-4">
        <h2 className="text-base font-bold">{titulo}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar"
          className="grid h-8 w-8 place-items-center rounded-full text-slate-500 hover:bg-slate-900/5 dark:hover:bg-white/10 cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {children}
    </div>
  </div>
);

export const CambiarPasswordModal: React.FC<Props> = ({ isOpen, onClose }) => {
  const [actual, setActual] = useState('');
  const [nueva, setNueva] = useState('');
  const [repetir, setRepetir] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [enviando, setEnviando] = useState(false);

  if (!isOpen) return null;

  const cerrar = () => {
    setActual('');
    setNueva('');
    setRepetir('');
    setError(null);
    setOk(false);
    onClose();
  };

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (nueva !== repetir) {
      setError('Las contraseñas nuevas no coinciden.');
      return;
    }
    setEnviando(true);
    try {
      await pedirJson('/api/auth/password', { method: 'POST', body: JSON.stringify({ actual, nueva }) });
      setOk(true);
      setActual('');
      setNueva('');
      setRepetir('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cambiar la contraseña.');
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Dialogo titulo="Cambiar mi contraseña" onClose={cerrar}>
      {ok ? (
        <div className="space-y-4">
          <p className="text-sm text-emerald-700 dark:text-emerald-400">Tu contraseña se cambió correctamente.</p>
          <div className="flex justify-end">
            <button type="button" onClick={cerrar} className={botonPrimario}>
              Listo
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={enviar} className="space-y-3">
          <label className="block">
            <span className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Contraseña actual</span>
            <input type="password" autoComplete="current-password" required value={actual} onChange={(e) => setActual(e.target.value)} className={inputClase} />
          </label>
          <label className="block">
            <span className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Nueva contraseña</span>
            <input type="password" autoComplete="new-password" required minLength={10} maxLength={72} value={nueva} onChange={(e) => setNueva(e.target.value)} className={inputClase} />
          </label>
          <label className="block">
            <span className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Repetir nueva contraseña</span>
            <input type="password" autoComplete="new-password" required minLength={10} maxLength={72} value={repetir} onChange={(e) => setRepetir(e.target.value)} className={inputClase} />
          </label>
          <p className="text-xs text-slate-500 dark:text-slate-400">Mínimo 10 caracteres; debe combinar letras y números.</p>
          {error && <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={cerrar} className={botonSecundario}>
              Cancelar
            </button>
            <button type="submit" disabled={enviando} className={botonPrimario}>
              <KeyRound className="h-4 w-4" />
              {enviando ? 'Guardando…' : 'Cambiar contraseña'}
            </button>
          </div>
        </form>
      )}
    </Dialogo>
  );
};
