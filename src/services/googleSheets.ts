/**
 * Media Monitoring & Reputation BI - Google Sheets Integration Service
 * Arquitectura desacoplada: Fase 1 (Google Sheets API) -> Fase 2 (PostgreSQL)
 */

import { MediaRecord, Calificacion } from '../types/index.js';

const SHEET_ID = process.env.GOOGLE_SHEET_ID || '18GrnU-Q1Ci44zuiMj2fxjW169mHnKlrIRlfB-8PcPI0';
const CLIENT_EMAIL = process.env.GOOGLE_CLIENT_EMAIL || '';
const PRIVATE_KEY = (process.env.GOOGLE_PRIVATE_KEY || '').replace(/\\n/g, '\n');

// In-memory cache para mitigar límites de cuota (Rate Limiting de Google)
let cachedRecords: { data: MediaRecord[]; timestamp: number } | null = null;
const CACHE_TTL_MS = 60 * 1000; // 60 segundos de caché en memoria

/**
 * Genera un Access Token OAuth2 para Google APIs mediante Service Account JWT (Node.js runtime)
 */
async function getGoogleAuthToken(): Promise<string | null> {
  if (!CLIENT_EMAIL || !PRIVATE_KEY) {
    return null;
  }

  try {
    const { createSign } = await import('node:crypto');
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: 'RS256', typ: 'JWT' };
    const claim = {
      iss: CLIENT_EMAIL,
      scope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
      aud: 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now,
    };

    const base64Url = (obj: object) =>
      Buffer.from(JSON.stringify(obj)).toString('base64url');

    const unsignedToken = `${base64Url(header)}.${base64Url(claim)}`;
    const sign = createSign('RSA-SHA256');
    sign.update(unsignedToken);
    sign.end();
    const signature = sign.sign(PRIVATE_KEY, 'base64url');
    const jwt = `${unsignedToken}.${signature}`;

    const resp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: jwt,
      }),
    });

    if (!resp.ok) {
      console.warn('OAuth2 Service Account token error, using resilient fallback:', await resp.text());
      return null;
    }

    const data = await resp.json();
    return data.access_token || null;
  } catch (err) {
    console.warn('Failed to sign service account JWT, falling back to public GVIZ endpoint:', err);
    return null;
  }
}

/**
 * Parser de líneas CSV compatible con comillas dobles y comas internas
 */
function parseCsvRow(rowStr: string): string[] {
  const result: string[] = [];
  let insideQuotes = false;
  let current = '';

  for (let i = 0; i < rowStr.length; i++) {
    const char = rowStr[i];
    if (char === '"') {
      if (insideQuotes && rowStr[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        insideQuotes = !insideQuotes;
      }
    } else if (char === ',' && !insideQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  result.push(current.trim());
  return result;
}

/**
 * Normaliza la calificación reputacional
 */
function parseCalificacion(raw: string | undefined): Calificacion {
  if (!raw) return 'Neutral';
  const val = raw.toUpperCase().trim();
  if (val.includes('POS') || val === '1' || val === '+1' || val.includes('BUEN')) return 'Positiva';
  if (val.includes('NEG') || val === '-1' || val.includes('MAL')) return 'Negativa';
  return 'Neutral';
}

/**
 * 3. Extrae las filas de la pestaña 'DATA'
 * RANGO ABIERTO: 'DATA!A2:U' sin numeración final ni límites cortos.
 * Mapeo completo de columnas desde Col A (id_) hasta Col U (updatedAt)
 * Col C: 'Usuario' corresponde al Id único del usuario que capturó la nota (FK hacia Col L de USERS)
 */
export async function getMediaRecordsFromSheets(forceRefresh = false): Promise<MediaRecord[]> {
  const now = Date.now();
  if (!forceRefresh && cachedRecords && now - cachedRecords.timestamp < CACHE_TTL_MS) {
    return cachedRecords.data;
  }

  const token = await getGoogleAuthToken();

  // Intento 1: Google Sheets REST API v4 oficial con Rango Abierto 'DATA!A2:U'
  if (token) {
    try {
      // Rango abierto sin numeración final para consultar desde la fila 2 hasta la última fila de la hoja
      const url = `https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}/values/DATA!A2:U`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (res.ok) {
        const json = await res.json();
        const rows: string[][] = json.values || [];

        // Mapeo dinámico completo sin .slice() restrictivo
        const records: MediaRecord[] = rows
          .map((row, idx) => {
            const id_ = (row[0] || `rec-${idx + 1}`).trim();
            const calificacion = parseCalificacion(row[6]);

            return {
              id: id_,
              id_: id_,
              fecha: (row[1] || '').trim() || new Date().toISOString().split('T')[0],
              usuarioId: (row[2] || '').trim(), // Columna C: Usuario (FK a Col L de USERS)
              titulo: (row[3] || 'Sin título').trim(),
              dependencia: row[4]?.trim() || undefined,
              region: row[5]?.trim() || undefined,
              calificacion,
              medio: (row[7] || 'Medio General').trim(),
              reportero: (row[8] || 'Redacción').trim(),
              fuente: row[9]?.trim() || undefined,
              actor: (row[10] || 'Entidad no especificada').trim(),
              tema: row[11]?.trim() || undefined,
              tipo: row[12]?.trim() || undefined,
              link: (row[13] || '#').trim(),
              resumen: (row[14] || row[3] || 'Sin resumen').trim(),
              contexto: row[15]?.trim() || undefined,
              fragmento: row[16]?.trim() || undefined,
              personajes: row[17]?.trim() || undefined,
              instituciones: row[18]?.trim() || undefined,
              municipio: row[19]?.trim() || undefined,
              estado: row[20]?.trim() || undefined,
            };
          })
          .filter((r) => r.actor || r.resumen || r.titulo);

        cachedRecords = { data: records, timestamp: now };
        return records;
      }
    } catch (apiErr) {
      console.warn('Google Sheets API v4 fetch failed for DATA, using resilient open-range fallback:', apiErr);
    }
  }

  // Intento 2: Export CSV con soporte de cuotas sin límite de registros (Rango Abierto)
  try {
    // Se remueve cualquier parámetro de límite (&tq=limit) para traer la totalidad de las filas
    const csvUrl = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&sheet=DATA`;
    const res = await fetch(csvUrl);
    if (!res.ok) {
      throw new Error(`Google Sheets DATA responded with HTTP status ${res.status}`);
    }

    const text = await res.text();
    const lines = text.split('\n').filter((l) => l.trim().length > 0);
    if (lines.length <= 1) return [];

    const records: MediaRecord[] = [];
    for (let i = 1; i < lines.length; i++) {
      const row = parseCsvRow(lines[i]);
      if (!row || row.length === 0 || !row.some((cell) => cell.length > 0)) continue;

      const id_ = (row[0] || `rec-${i}`).trim();
      const calificacion = parseCalificacion(row[6]);

      records.push({
        id: id_,
        id_: id_,
        fecha: (row[1] || '').trim() || new Date().toISOString().split('T')[0],
        usuarioId: (row[2] || '').trim(), // Columna C: Usuario (Id de USERS Col L)
        titulo: (row[3] || 'Sin título').trim(),
        dependencia: row[4]?.trim() || undefined,
        region: row[5]?.trim() || undefined,
        calificacion,
        medio: (row[7] || 'Medio General').trim(),
        reportero: (row[8] || 'Redacción').trim(),
        fuente: row[9]?.trim() || undefined,
        actor: (row[10] || 'Entidad no especificada').trim(),
        tema: row[11]?.trim() || undefined,
        tipo: row[12]?.trim() || undefined,
        link: (row[13] || '#').trim(),
        resumen: (row[14] || row[3] || 'Sin resumen').trim(),
        contexto: row[15]?.trim() || undefined,
        fragmento: row[16]?.trim() || undefined,
        personajes: row[17]?.trim() || undefined,
        instituciones: row[18]?.trim() || undefined,
        municipio: row[19]?.trim() || undefined,
        estado: row[20]?.trim() || undefined,
      });
    }

    cachedRecords = { data: records, timestamp: now };
    return records;
  } catch (error) {
    console.error('Error fetching DATA records from Google Sheets:', error);
    if (cachedRecords?.data) return cachedRecords.data;
    throw error;
  }
}

/**
 * 4. Interfaz desacoplada (Repository Pattern)
 * Para migrar a PostgreSQL en Fase 2 sin alterar ninguna vista o controlador
 */
export interface IMediaService {
  getRecords(): Promise<MediaRecord[]>;
}

export const googleSheetsMediaService: IMediaService = {
  getRecords: getMediaRecordsFromSheets,
};
