import React, { createContext, useContext, useEffect, useState } from 'react';
import { SesionUsuario } from '../types';
import { marcarSesionActiva, pedirJson } from '../services/sesionHttp';

interface AuthContextType {
  user: SesionUsuario | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
  login: (usuario: string, password: string) => Promise<boolean>;
  logout: () => void;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Sesión antigua guardada en el navegador (ya no se usa: la sesión es una cookie HttpOnly)
const SESION_ANTIGUA = 'mm_auth_session';

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<SesionUsuario | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.removeItem(SESION_ANTIGUA);
    } catch {
      // almacenamiento no disponible
    }

    let cancelado = false;
    fetch('/api/auth/me', { credentials: 'same-origin' })
      .then(async (resp) => (resp.ok ? ((await resp.json()) as SesionUsuario) : null))
      .catch(() => null)
      .then((sesion) => {
        if (cancelado) return;
        marcarSesionActiva(Boolean(sesion));
        setUser(sesion);
        setIsLoading(false);
      });
    return () => {
      cancelado = true;
    };
  }, []);

  const login = async (usuario: string, password: string): Promise<boolean> => {
    setError(null);
    try {
      const json = await pedirJson<{ user: SesionUsuario }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ usuario, password }),
      });
      marcarSesionActiva(true);
      setUser(json.user);
      return true;
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error en la autenticación');
      return false;
    }
  };

  const logout = () => {
    marcarSesionActiva(false);
    fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' })
      .catch(() => {})
      .finally(() => window.location.reload());
  };

  const clearError = () => setError(null);

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: !!user,
        isLoading,
        error,
        login,
        logout,
        clearError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
