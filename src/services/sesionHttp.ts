/**
 * Fetch del navegador con manejo de sesión.
 * La sesión vive en una cookie HttpOnly; aquí solo se sabe si hay una sesión activa en pantalla.
 * Si una petición devuelve 401 con sesión activa, se recarga la página para volver al login
 * sin dejar en memoria datos del usuario anterior.
 */

let sesionActiva = false;

export function marcarSesionActiva(activa: boolean): void {
  sesionActiva = activa;
}

export async function fetchConSesion(url: string, init?: RequestInit): Promise<Response> {
  const resp = await fetch(url, { credentials: 'same-origin', ...init });
  if (resp.status === 401 && sesionActiva) {
    sesionActiva = false;
    window.location.reload();
  }
  return resp;
}

/** JSON con mensaje de error en español si la respuesta no es 2xx. */
export async function pedirJson<T = any>(url: string, init?: RequestInit): Promise<T> {
  const headers = init?.body ? { 'Content-Type': 'application/json', ...(init?.headers || {}) } : init?.headers;
  const resp = await fetchConSesion(url, { ...init, headers });
  let json: any = null;
  try {
    json = await resp.json();
  } catch {
    // respuesta sin cuerpo JSON
  }
  if (!resp.ok) {
    throw new Error(json?.error || `Error ${resp.status}`);
  }
  return json as T;
}
