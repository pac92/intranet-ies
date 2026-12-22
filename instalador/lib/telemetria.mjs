/**
 * Estadísticas anónimas del instalador → GA4 (flujo «Instalador») por Measurement Protocol.
 *
 * Sin dependencias: `node:crypto` y el `fetch` nativo. El navegador del asistente no carga nada de
 * Google; envía el servidor local. Nada se guarda en disco para medir: el `client_id` vive en
 * memoria durante la ejecución y la identidad del centro es un hash del scriptId.
 *
 * Nunca se envían: email, dominio, `ssId`, `deploymentId`, `webAppUrl`, título del proyecto ni el
 * `mensaje`/`detalle` de un error.
 *
 * @module telemetria
 *
 * @ai_context
 *   Responde a dos preguntas del proyecto: cuántos centros tienen la intranet instalada (usuarios =
 *   instancias, por el hash del scriptId) y dónde se atascan quienes intentan instalarla (pasos y
 *   errores de una misma ejecución). Es opcional (casilla del asistente, marcada por defecto) y, por
 *   diseño, jamás bloquea, retrasa ni hace fallar una instalación.
 */
import { createHash, randomUUID } from 'node:crypto';

/** Sal fija: cambiarla rompe la continuidad de las instancias en GA. */
export const SAL_INSTANCIA = 'intranet-ies:instancia:v1';
/** Endpoint de Measurement Protocol. */
export const URL_MP = 'https://www.google-analytics.com/mp/collect';
/** Límite de GA4 para nombres de evento y de parámetro. */
export const MAX_NOMBRE = 40;
/** Límite de GA4 para valores de parámetro de tipo texto. */
export const MAX_VALOR = 100;

/**
 * Identificador anónimo y estable de una instancia (un proyecto de Apps Script).
 *
 * @param {string} scriptId - Id del proyecto de Apps Script del centro.
 * @returns {string} `sha256(SAL_INSTANCIA + scriptId)` en hex, primeros 32 caracteres.
 *
 * @example
 * idInstancia('1AbC…'); // → '3f9a…' (32 caracteres hex)
 *
 * @ai_context
 *   Es el `user_id` de GA4: todas las ejecuciones del instalador sobre el mismo proyecto cuentan
 *   como un mismo «usuario», así que los usuarios activos del flujo equivalen a centros. El scriptId
 *   no sale nunca del ordenador.
 */
export function idInstancia(scriptId) {
  return createHash('sha256')
    .update(SAL_INSTANCIA + scriptId)
    .digest('hex')
    .slice(0, 32);
}

/**
 * Cuerpo JSON de una petición de Measurement Protocol (función pura).
 *
 * @param {{ clientId: string, userId: string | null, sesionId: string, nombre: string,
 *   params?: Record<string, string | number>, comunes: Record<string, string> }} e - Evento y contexto.
 * @returns {{ client_id: string, user_id?: string, non_personalized_ads: true,
 *   events: Array<{ name: string, params: Record<string, string | number> }> }} Cuerpo listo para `JSON.stringify`.
 *   `params = { ...comunes, ...params, session_id, engagement_time_msec: 1 }`, con cada valor de texto
 *   recortado a `MAX_VALOR` y cada nombre a `MAX_NOMBRE`.
 *
 * @example
 * cuerpoMp({ clientId: 'c', userId: null, sesionId: '1', nombre: 'paso_completado',
 *   params: { paso: 'cuenta' }, comunes: { version_bundle: '3.16.0', so: 'win32' } });
 *
 * @ai_context
 *   `session_id` y `engagement_time_msec` hacen que GA4 cuente la ejecución como una sesión con
 *   interacción (si no, no aparece en los informes de usuarios activos ni en los embudos).
 */
export function cuerpoMp(e) {
  /** @type {Record<string, string | number>} */
  const params = {};
  const todos = {
    ...e.comunes,
    ...(e.params ?? {}),
    session_id: e.sesionId,
    engagement_time_msec: 1,
  };
  for (const [k, v] of Object.entries(todos)) {
    params[k.slice(0, MAX_NOMBRE)] = typeof v === 'string' ? v.slice(0, MAX_VALOR) : v;
  }
  /** @type {ReturnType<typeof cuerpoMp>} */
  const cuerpo = {
    client_id: e.clientId,
    non_personalized_ads: true,
    events: [{ name: e.nombre.slice(0, MAX_NOMBRE), params }],
  };
  if (e.userId) cuerpo.user_id = e.userId;
  return cuerpo;
}

/** @param {number} ms */
function espera(ms) {
  return new Promise((resolver) => {
    setTimeout(resolver, ms).unref?.();
  });
}

/**
 * Cliente de telemetría de una ejecución del instalador.
 *
 * @param {{ config: { id: string, secreto: string } | null, comunes: Record<string, string>,
 *   activa: () => Promise<boolean>, fetchImpl?: typeof fetch }} op - `config` es `null` si el bundle
 *   no trae `GA_INSTALADOR_*` (todo no-op). `comunes` = `{ version_bundle, so }`. `activa` lee la
 *   casilla guardada en la instalación.
 * @returns {{ despertar(modo: 'instalar' | 'actualizar'): void, fijarInstancia(scriptId: string): void,
 *   evento(nombre: string, params?: Record<string, string | number>): void,
 *   vaciar(msMax?: number): Promise<void> }} Métodos fire-and-forget (salvo `vaciar`).
 *
 * @example
 * const t = crearTelemetria({ config: { id: 'G-X', secreto: 's' }, comunes: { version_bundle: '3.16.0', so: 'linux' },
 *   activa: async () => true });
 * t.despertar('instalar');
 * t.evento('paso_completado', { paso: 'cuenta' });
 * await t.vaciar();
 *
 * @ai_context
 *   Hasta `despertar` (la primera acción del usuario con la casilla a la vista) no sale nada: así
 *   quien desmarca la casilla antes de empezar no envía ni un evento. `activa()` se consulta en cada
 *   evento para que desmarcar surta efecto al instante.
 */
export function crearTelemetria(op) {
  const fetchImpl = op.fetchImpl ?? fetch;
  const clientId = randomUUID();
  const sesionId = String(Date.now());
  /** @type {string | null} */
  let userId = null;
  let despierta = false;
  /** @type {Set<Promise<void>>} */
  const pendientes = new Set();

  /**
   * @param {string} nombre
   * @param {Record<string, string | number>} [params]
   */
  function enviar(nombre, params) {
    const config = op.config;
    if (!config) return;
    const p = (async () => {
      try {
        if (!(await op.activa())) return;
        const url = `${URL_MP}?measurement_id=${encodeURIComponent(config.id)}&api_secret=${encodeURIComponent(config.secreto)}`;
        const cuerpo = cuerpoMp({
          clientId,
          userId,
          sesionId,
          nombre,
          params,
          comunes: op.comunes,
        });
        await fetchImpl(url, {
          method: 'POST',
          body: JSON.stringify(cuerpo),
          signal: AbortSignal.timeout(3000),
        });
      } catch {
        // Se traga a propósito: sin red, con GA caído o con la instalación ilegible, la telemetría
        // no puede afectar a la instalación ni ensuciar la consola de quien instala.
      }
    })();
    pendientes.add(p);
    p.finally(() => pendientes.delete(p));
  }

  return {
    despertar(modo) {
      if (!op.config || despierta) return;
      despierta = true;
      enviar('instalador_abierto', { modo });
    },
    fijarInstancia(scriptId) {
      if (scriptId) userId = idInstancia(scriptId);
    },
    evento(nombre, params) {
      if (!despierta) return;
      enviar(nombre, params);
    },
    async vaciar(msMax = 2000) {
      await Promise.race([Promise.allSettled([...pendientes]), espera(msMax)]);
    },
  };
}
