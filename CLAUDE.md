# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

Package manager is Bun (`bun.lock`), though scripts are plain npm-compatible.

- `npm run dev` — runs `tsx server.ts` (Express on port 3000 with Vite in middleware mode, serving both API and SPA)
- `npm run build` — `vite build` plus esbuild bundle of `server.ts` to `dist/server.cjs`
- `npm start` — runs `dist/server.cjs` (serves `dist/` statically)
- `npm run lint` — `tsc --noEmit` (the only static check; there is no test suite)

## Architecture

Spanish-language media-monitoring / reputation BI dashboard (Vite + React 19 + Tailwind 4 + Recharts frontend, Express backend, PostgreSQL data).

**One Express app, two entry points.** `src/serverApp.ts` defines all routes and exports the app. `server.ts` wraps it for local/container use (Vite middleware in dev, static `dist/` in prod; skips `listen` when a serverless env var is detected). `api/index.ts` re-exports it directly for Vercel (`vercel.json` rewrites `/api/*` to it and everything else to `index.html`). Add routes in `serverApp.ts` only. Server-side imports use `.js` extensions (e.g. `'../types/index.js'`); `src/services/postgres.ts` is server-only.

**Data sources.** The live source is read-only PostgreSQL (`src/services/postgres.ts`, ~1400 lines of SQL/query building: records, KPI stats, filters, perspectives, cumulative sentiment trends). The DB URL is read from one of many env var names (`DATABASE_URL`, `POSTGRES_URL`, …) with no hardcoded fallback. It is the only data source: the old Google Sheets "Phase 1" source and its fallbacks were removed, so a database error returns 500 (never another source). See `.env.example`.

**Frontend data layer.** `src/services/repository.ts` is a singleton repository (`IMediaRepository`) that the UI calls; it talks to `/api/postgres/*` endpoints (`records`, `stats`, `filters`, `perspectives`, `perspectives/deepdive`, `trends/cumulative`) through `fetchConSesion`. Auth state is `src/context/AuthContext.tsx` (asks `/api/auth/me` on load). Some routes are registered with and without the `/api` prefix.

**Users, session and territorial scope.** Users live in PostgreSQL table `app_usuario` (created on demand by `asegurarUsuarios()` in `src/services/usuarios.ts`; server-only). It is the only table written to: it goes through `executeUserTableQuery` (refuses SQL that doesn't reference `app_usuario`), while all data reads keep the SELECT-only `executeReadOnlyQuery` lock. Passwords: `bcryptjs` 3.0.2, cost 12, 10–72 chars, letters + digits. Session (`src/services/auth.ts`): HttpOnly cookie `argos_sesion` signed HMAC-SHA256 with **`AUTH_SECRET` (required; must be set in production env vars)**, 12 h, `SameSite=Lax`, `Secure` only over HTTPS. Every request re-checks the user against the DB (30 s cache per user, cleared on edit), so deactivating or changing scope takes effect in under a minute. No users, passwords or sessions come from the code or `localStorage`.
- `requiereSesion` protects every `/api/*` route except `/api/auth/login`, `/api/auth/logout`, `/api/health` and `/api/postgres/comparativo` (the public `/comparativo` page). That endpoint only answers with a valid `?t=` token (`src/services/enlaceComparativo.ts`: AES-256-GCM with `COMPARATIVO_SECRET` or, if unset, a key derived from `AUTH_SECRET`; holds actors, initial period and expiry; `?actores=` is ignored, `?periodo=7|30|90` lets the viewer switch period). Missing/tampered → 403, expired → 410. Tokens are issued by `POST /api/postgres/comparativo/enlace` (session required): admin 1–3650 days or `dias: 0` = no expiry; other roles 1–5 days. Changing `COMPARATIVO_SECRET` revokes all links. No session → 401 `{"error":"No autenticado"}`. The frontend (`src/services/sesionHttp.ts`) reloads the page on any 401 while logged in.
- `aplicarAlcance` rewrites `?estados=` / `?municipios=` on every request for users with a scope: the intersection of what was asked and what is allowed; nothing asked → all allowed; outside scope → `__FUERA_DE_ALCANCE__` (returns 0 rows, never "no filter"). Any new data endpoint must read `estados`/`municipios` from `req.query` and pass them to its SQL. `/api/postgres/filters` additionally trims the estados/municipios option lists to the scope.
- Endpoints: `/api/auth/{login,logout,me,password}`; admin-only `/api/usuarios` (GET/POST), `/api/usuarios/:id` (PATCH/DELETE), `/api/usuarios/territorios`. Rules: no one can deactivate, demote or delete themselves; at least one active admin must remain. UI: `src/components/UsuariosAdmin.tsx` (view `usuarios`, admin only), password change in `CambiarPasswordModal.tsx`.
- CLI: `npx tsx scripts/crear_usuarios.ts "correo;Nombre;rol[;contraseña]" ... [--restablecer]` (no password → prints a random 16-char temporary one once; `--restablecer` resets password/name/role and reactivates existing users without touching their scope). Never commit passwords.

**UI.** `src/App.tsx` is the large orchestrator: auth gate (`AuthContext`), `FilterState`, and a 3-way "perspective" reading model — Actores, Medios, Temas — plus the main monitor view (`PerspectiveViews`, `PerspectiveBannerFilters`, `ChartsSection`, `KPIGrid`, `DataTable`, modals). Default date range is 90 days. PDF export lives in `src/utils/generatePdfReport.ts` / `generatePerspectivePdf.ts` (jspdf + html2canvas).

**Domain conventions.**
- Types in `src/types/index.ts` (`Calificacion`: Positiva/Neutral/Negativa; roles admin/analista/lector). `src/types.ts` also exists — check which one a file imports.
- Topic categories come from `src/data/temasCatalogo.ts` (`CATEGORIAS_OFICIALES`, `matchesCategory`, …); use it rather than ad-hoc category strings.
- Names (Actor, Medio, Reportero, Tema) are stored in several spellings (trailing spaces, case, accents). Always group and filter them by `nombreNormSql(col)` in SQL and `normalizarNombre()` (`src/utils/normalizarNombre.ts`) in JS, and display them through `nombreCanonico()` with `getNombresCanonicos()` (most frequent spelling, cached). Never `"Actor" = $1` or `GROUP BY "Actor"`. The expression is mirrored by expression indexes on `monitoreo_digitales` / `monitoreo_tradicionales` (`npx tsx scripts/crear_indices.ts [--aplicar]`): changing its text means recreating them.
- Name lists travel in query strings as JSON arrays (`?actores=["A","B, C"]`, `listaParam` in `repository.ts`) because many reporteros/temas contain commas; `parseArrayParam` in `serverApp.ts` accepts JSON or a comma list.
- All date logic goes through `src/utils/dateUtils.ts` (`getOperationalTodayDate`, `getPresetDateRange`, …), which pins "today" to America/Mexico_City to avoid UTC rollover bugs. Don't use raw `new Date()` for filter ranges.
- `src/app/` (Next.js-style `page.tsx` files, `types/next.d.ts`) is vestigial; the real app is the Vite SPA via `src/main.tsx`/`App.tsx`.
