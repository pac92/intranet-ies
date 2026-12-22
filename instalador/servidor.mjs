/**
 * Servidor local del instalador: sirve el asistente web y expone una API JSON que orquesta clasp.
 *
 * Lo arrancan los lanzadores (`node instalador/servidor.mjs`) desde la raíz del bundle. Sin
 * dependencias (`node:http`). Solo escucha en `127.0.0.1`.
 *
 * Seguridad:
 * - Token aleatorio en la URL que abre (`/?t=<token>`); toda petición `/api/*` exige la cabecera
 *   `X-Instalador-Token` igual (el SSE de `/api/eventos`, que `EventSource` no deja cabecear, lo
 *   acepta en `?t=`). Así otra web abierta en el navegador no puede disparar un despliegue.
 * - Rechaza cualquier `Host` distinto de `127.0.0.1:<puerto>` / `localhost:<puerto>` (DNS rebinding).
 * - Nunca lee ni devuelve las credenciales de clasp; no registra el token.
 * - Una operación con clasp a la vez (mutex en memoria ⇒ `409`).
 * - Se apaga solo tras 2 h sin peticiones o con `POST /api/salir`.
 *
 * Variables de entorno: `INSTALADOR_SIN_NAVEGADOR=1` no abre el navegador (solo imprime la URL).
 * Solo desde el fuente: `ANALITICA_EN_DEV=1` + `GA_INSTALADOR_*` (o en `code/.env.sitios`) activan
 * las estadísticas, que en un bundle configura `version.json`.
 *
 * Estadísticas (`lib/telemetria.mjs`): con la casilla marcada y el bundle configurado, el despachador
 * emite los eventos del flujo «Instalador» de GA4 a partir de la primera acción `POST` del usuario.
 *
 * @module servidor
 *
 * @ai_context
 *   Es el cerebro del instalador: el navegador nunca ejecuta nada, solo pide. Garantiza la regla de
 *   oro del despliegue — la dirección de la intranet no cambia jamás —: la instalación crea un
 *   deployment una única vez y toda actualización es `clasp deploy -i <deploymentId>`; nunca
 *   reintenta un despliegue fallido (crearía otra URL y gastaría versiones) y se niega a cambiar de
 *   proyecto sobre una instalación publicada sin confirmación explícita.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { RAIZ_BUNDLE, ejecutarClasp } from './lib/clasp.mjs';
import { carpetaConfig, guardarInstalacion, leerInstalacion } from './lib/config.mjs';
import { traducirErrorClasp } from './lib/errores-clasp.mjs';
import { crearTelemetria } from './lib/telemetria.mjs';
import { dominioDeEmail, extraerIdHoja, extraerIdScript, urlWebApp } from './lib/google-ids.mjs';

const DIR_INSTALADOR = dirname(fileURLToPath(import.meta.url));
const DIR_WEB = join(DIR_INSTALADOR, 'web');
const PUERTO_INICIAL = 4747;
const INTENTOS_PUERTO = 20;
const INACTIVIDAD_MS = 2 * 60 * 60 * 1000;
const MAX_CUERPO = 64 * 1024;
const LINEAS_DETALLE = 40;
const DOMINIOS_PERSONALES = new Set(['gmail.com', 'googlemail.com']);

/** Pasos del asistente que se pueden marcar como hechos con `POST /api/paso`. */
const PASOS = new Set([
  'bienvenida',
  'cuenta',
  'api',
  'login',
  'hoja',
  'admin',
  'proyecto',
  'publicar',
  'abrir',
  'listo',
]);

/** Tipos MIME de los estáticos del asistente. */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
};

// ---------------------------------------------------------------------------------------------
// Estado del proceso

const TOKEN = randomBytes(24).toString('hex');

/**
 * `version.json` del bundle (lo genera `construir.mjs`). Ejecutado desde el fuente no existe: se
 * usa una versión de desarrollo y el tope de versiones queda desconocido (`null`), nunca inventado.
 * `analitica` es la config del flujo «Instalador» de GA4, o `null` si el bundle se construyó sin
 * `GA_INSTALADOR_*`.
 *
 * @type {{ version: string, fecha?: string, commit?: string, versionesPorScript: number | null, producto: string,
 *   analitica?: { id: string, secreto: string } | null }}
 */
const VERSION = (() => {
  const f = join(RAIZ_BUNDLE, 'version.json');
  if (existsSync(f)) return JSON.parse(readFileSync(f, 'utf8'));
  return {
    version: '0.0.0-dev',
    versionesPorScript: null,
    producto: 'Intranet',
    analitica: analiticaDeDesarrollo(),
  };
})();

/**
 * Config de GA4 del instalador ejecutado **desde el fuente** (sin `version.json`): mismo toggle
 * `ANALITICA_EN_DEV=1` que las webs, con `GA_INSTALADOR_ID`/`GA_INSTALADOR_SECRETO` de
 * `code/.env.sitios` (una variable ya exportada en el shell manda sobre el fichero). Sin toggle o
 * sin las dos variables ⇒ `null` (no se mide). En un bundle nunca se llama: allí manda `version.json`.
 *
 * @returns {{ id: string, secreto: string } | null}
 */
function analiticaDeDesarrollo() {
  try {
    const fichero = join(DIR_INSTALADOR, '..', '..', '..', '.env.sitios');
    const delFichero = existsSync(fichero) ? parseEnv(readFileSync(fichero, 'utf8')) : {};
    /** @param {string} k */
    const leer = (k) => (process.env[k] ?? delFichero[k])?.trim() || null;
    if (leer('ANALITICA_EN_DEV') !== '1') return null;
    const id = leer('GA_INSTALADOR_ID');
    const secreto = leer('GA_INSTALADOR_SECRETO');
    if (!id || !secreto || !/^G-[A-Z0-9]+$/.test(id)) return null;
    return { id, secreto };
  } catch {
    // Un .env.sitios ilegible solo apaga la medición en desarrollo; nunca impide arrancar.
    return null;
  }
}

/** Rutas `POST` que no cuentan como «primera acción» (no despiertan la telemetría). */
const SIN_DESPERTAR = new Set(['/api/telemetria', '/api/salir']);

const telemetria = crearTelemetria({
  config: VERSION.analitica ?? null,
  comunes: { version_bundle: VERSION.version, so: process.platform },
  activa: async () => (await leerInstalacion())?.telemetria !== false,
});
// Una actualización cuenta para la instancia ya instalada desde el primer evento.
leerInstalacion()
  .then((inst) => {
    if (inst?.scriptId) telemetria.fijarInstancia(inst.scriptId);
  })
  .catch(() => {
    // Instalación ilegible: los manejadores lo reportarán; la telemetría sigue sin user_id.
  });

let ocupado = false;
let puerto = 0;
/** @type {Set<import('node:http').ServerResponse>} */
const clientesSse = new Set();
/** @type {NodeJS.Timeout | undefined} */
let temporizador;

// ---------------------------------------------------------------------------------------------
// Utilidades HTTP

/** Error controlado de la API: se responde con su `status` y su cuerpo `{ codigo, mensaje, … }`. */
class ErrorApi extends Error {
  /**
   * @param {number} status - Código HTTP.
   * @param {{ codigo: string, mensaje: string, volverAPaso?: string, detalle?: string }} cuerpo - Error para el asistente.
   */
  constructor(status, cuerpo) {
    super(cuerpo.mensaje);
    this.status = status;
    this.cuerpo = cuerpo;
  }
}

/**
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {unknown} cuerpo
 */
function json(res, status, cuerpo) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(cuerpo));
}

/**
 * Lee y parsea el cuerpo JSON de una petición (vacío ⇒ `{}`).
 *
 * @param {import('node:http').IncomingMessage} req
 * @returns {Promise<Record<string, unknown>>}
 */
async function leerCuerpo(req) {
  let total = 0;
  /** @type {Buffer[]} */
  const trozos = [];
  for await (const t of req) {
    total += t.length;
    if (total > MAX_CUERPO)
      throw new ErrorApi(413, { codigo: 'cuerpo-grande', mensaje: 'Petición demasiado grande.' });
    trozos.push(t);
  }
  const texto = Buffer.concat(trozos).toString('utf8').trim();
  if (!texto) return {};
  try {
    const v = JSON.parse(texto);
    return v && typeof v === 'object' ? v : {};
  } catch {
    throw new ErrorApi(400, { codigo: 'json-invalido', mensaje: 'La petición no es JSON válido.' });
  }
}

/**
 * @param {string | undefined} recibido
 * @returns {boolean}
 */
function tokenValido(recibido) {
  if (typeof recibido !== 'string' || recibido.length !== TOKEN.length) return false;
  return timingSafeEqual(Buffer.from(recibido), Buffer.from(TOKEN));
}

/**
 * Envía un evento a todos los asistentes conectados por SSE.
 *
 * @param {'linea' | 'fase' | 'enlace'} evento
 * @param {Record<string, unknown>} datos
 */
function emitir(evento, datos) {
  const msg = `event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`;
  for (const c of clientesSse) c.write(msg);
}

/** @param {string} linea */
function emitirLinea(linea) {
  emitir('linea', { texto: linea });
  const enlace = /https:\/\/accounts\.google\.com\/\S+/.exec(linea);
  if (enlace) emitir('enlace', { url: enlace[0] });
}

/**
 * Ejecuta `fn` en exclusiva (una operación con clasp a la vez).
 *
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
async function enExclusiva(fn) {
  if (ocupado) {
    throw new ErrorApi(409, {
      codigo: 'ocupado',
      mensaje: 'Ya hay una operación en curso. Espera a que termine.',
    });
  }
  ocupado = true;
  try {
    return await fn();
  } finally {
    ocupado = false;
  }
}

/**
 * Ejecuta clasp con el log en vivo por SSE; si falla, lanza el error traducido.
 *
 * @param {string[]} args
 * @param {{ json?: boolean, cwd?: string }} [op]
 * @returns {Promise<{ codigo: number, salida: string, json?: unknown }>}
 */
async function clasp(args, op = {}) {
  const r = await ejecutarClasp(args, { ...op, onLinea: emitirLinea });
  if (r.codigo !== 0) {
    const t = traducirErrorClasp(r.salida);
    if (t.codigo === 'sin-versiones' && VERSION.versionesPorScript) {
      t.mensaje += ` (el tope es de ${VERSION.versionesPorScript} versiones por proyecto).`;
    }
    throw new ErrorApi(502, { ...t, detalle: ultimasLineas(r.salida) });
  }
  return r;
}

/** @param {string} texto */
function ultimasLineas(texto) {
  return texto.trimEnd().split(/\r?\n/).slice(-LINEAS_DETALLE).join('\n');
}

// ---------------------------------------------------------------------------------------------
// Proyecto de clasp

/**
 * Escribe `.clasp.json` en la raíz del bundle desde la instalación (fuente de verdad).
 *
 * @param {string} scriptId
 */
async function escribirClaspJson(scriptId) {
  const contenido = `${JSON.stringify({ scriptId, rootDir: 'app' }, null, 2)}\n`;
  await writeFile(join(RAIZ_BUNDLE, '.clasp.json'), contenido, 'utf8');
}

/** Argumentos globales para las órdenes que actúan sobre el proyecto del bundle. */
const P = ['-P', RAIZ_BUNDLE];

/**
 * Busca un `deploymentId` en el JSON de `clasp deploy --json` (forma no garantizada entre
 * versiones de clasp: se recorre entero).
 *
 * @param {unknown} v
 * @returns {string | null}
 */
function buscarDeploymentId(v) {
  if (!v || typeof v !== 'object') return null;
  for (const [k, x] of Object.entries(v)) {
    if (k === 'deploymentId' && typeof x === 'string' && x) return x;
    const dentro = buscarDeploymentId(x);
    if (dentro) return dentro;
  }
  return null;
}

/** @returns {Promise<string>} Email de la cuenta autorizada en clasp, o `''` si no hay sesión. */
async function cuentaAutorizada() {
  const r = await ejecutarClasp(['show-authorized-user'], { onLinea: emitirLinea });
  const email = /[^\s@'"<>()]+@[^\s@'"<>()]+\.[A-Za-z]{2,}/.exec(r.salida)?.[0] ?? '';
  if (r.codigo !== 0 && !email) {
    const t = traducirErrorClasp(r.salida);
    if (t.codigo === 'sin-sesion') return '';
    throw new ErrorApi(502, { ...t, detalle: ultimasLineas(r.salida) });
  }
  return email.replace(/\.$/, '');
}

/**
 * Persiste la cuenta de clasp y devuelve la respuesta de `/api/cuenta`.
 *
 * @param {string} cuenta
 */
async function responderCuenta(cuenta) {
  const dominio = cuenta ? (dominioDeEmail(cuenta) ?? '') : '';
  await guardarInstalacion({ cuentaClasp: cuenta, dominio });
  return {
    cuenta: cuenta || null,
    dominio: dominio || null,
    aviso:
      dominio && DOMINIOS_PERSONALES.has(dominio)
        ? 'Es una cuenta personal de Gmail. La intranet se publica solo para el dominio del centro, así que hace falta una cuenta de Google Workspace del centro.'
        : null,
  };
}

// ---------------------------------------------------------------------------------------------
// Rutas de la API

/** @type {Record<string, (cuerpo: Record<string, unknown>) => Promise<unknown>>} */
const API = {
  'GET /api/estado': async () => {
    const instalacion = await leerInstalacion();
    return {
      version: VERSION,
      instalacion,
      modo: instalacion?.deploymentId ? 'actualizar' : 'instalar',
      carpetaConfig: carpetaConfig(),
      ocupado,
      telemetria: {
        disponible: Boolean(VERSION.analitica),
        activa: instalacion?.telemetria !== false,
      },
    };
  },

  // Guarda la casilla de estadísticas. No despierta la telemetría: desmarcar no envía nada.
  'POST /api/telemetria': async (c) => {
    const nueva = await guardarInstalacion({ telemetria: c.activa === true });
    return { telemetria: nueva.telemetria };
  },

  'POST /api/validar': async (c) => {
    /** @type {Record<string, unknown>} */
    const out = {};
    /** @type {Record<string, string>} */
    const guardar = {};
    const inst = await leerInstalacion();
    if (typeof c.hoja === 'string') {
      const id = extraerIdHoja(c.hoja);
      out.hoja = id;
      if (id) guardar.ssId = id;
    }
    if (typeof c.script === 'string') out.script = extraerIdScript(c.script);
    if (typeof c.email === 'string') {
      const email = c.email.trim();
      const dominio = dominioDeEmail(email);
      out.email = {
        valido: Boolean(dominio),
        dominio,
        avisoDominio: Boolean(dominio && inst?.dominio && dominio !== inst.dominio),
      };
      if (dominio) guardar.adminEmail = email;
    }
    if (Object.keys(guardar).length) await guardarInstalacion(guardar);
    return out;
  },

  'POST /api/paso': async (c) => {
    const paso = typeof c.paso === 'string' ? c.paso : '';
    if (!PASOS.has(paso)) {
      throw new ErrorApi(400, { codigo: 'paso-desconocido', mensaje: `Paso desconocido: ${paso}` });
    }
    const inst = await leerInstalacion();
    const pasos = new Set(inst?.pasos ?? []);
    pasos.add(paso);
    const nueva = await guardarInstalacion({ pasos: [...pasos] });
    return { pasos: nueva.pasos };
  },

  'POST /api/login': () =>
    enExclusiva(async () => {
      emitir('fase', { texto: 'Esperando a que inicies sesión con Google en el navegador…' });
      await clasp(['login']);
      return responderCuenta(await cuentaAutorizada());
    }),

  'GET /api/cuenta': () => enExclusiva(async () => responderCuenta(await cuentaAutorizada())),

  'POST /api/logout': () =>
    enExclusiva(async () => {
      await clasp(['logout']);
      return responderCuenta('');
    }),

  'POST /api/proyecto': (c) =>
    enExclusiva(async () => {
      const inst = await leerInstalacion();
      const publicada = Boolean(inst?.deploymentId);
      const confirmarNueva = c.confirmarNueva === true;
      /** @param {string} scriptId */
      const exigirConfirmacion = (scriptId) => {
        if (publicada && scriptId !== inst?.scriptId && !confirmarNueva) {
          throw new ErrorApi(409, {
            codigo: 'instalacion-existente',
            mensaje:
              'Este ordenador ya tiene una intranet publicada. Cambiar de proyecto crearía otra dirección: confírmalo de forma explícita.',
          });
        }
      };

      let scriptId;
      let titulo = inst?.titulo ?? '';
      if (c.modo === 'crear') {
        titulo = typeof c.titulo === 'string' ? c.titulo.trim().slice(0, 100) : '';
        if (!titulo)
          throw new ErrorApi(400, {
            codigo: 'sin-titulo',
            mensaje: 'Indica un nombre para el proyecto.',
          });
        exigirConfirmacion('');
        emitir('fase', { texto: 'Creando el proyecto de Apps Script…' });
        // En carpeta temporal: create-script trae el manifiesto remoto a su rootDir y pisaría app/appsscript.json.
        const tmp = await mkdtemp(join(tmpdir(), 'intranet-ies-'));
        try {
          await clasp(['create-script', '--type', 'standalone', '--title', titulo], { cwd: tmp });
          const creado = JSON.parse(await readFile(join(tmp, '.clasp.json'), 'utf8'));
          scriptId = typeof creado.scriptId === 'string' ? creado.scriptId : '';
        } finally {
          await rm(tmp, { recursive: true, force: true });
        }
        if (!scriptId) {
          throw new ErrorApi(502, {
            codigo: 'script-ilegible',
            mensaje: 'Se creó el proyecto, pero no he podido leer su identificador.',
          });
        }
      } else if (c.modo === 'existente') {
        scriptId = extraerIdScript(typeof c.script === 'string' ? c.script : '');
        if (!scriptId) {
          throw new ErrorApi(400, {
            codigo: 'script-invalido',
            mensaje: 'Eso no parece la dirección de un proyecto de Apps Script.',
          });
        }
        exigirConfirmacion(scriptId);
      } else {
        throw new ErrorApi(400, {
          codigo: 'modo-invalido',
          mensaje: 'Modo de proyecto desconocido.',
        });
      }

      await escribirClaspJson(scriptId);
      /** @type {Partial<import('./lib/config.mjs').Instalacion>} */
      const cambios = { scriptId, titulo };
      if (publicada && scriptId !== inst?.scriptId) {
        Object.assign(cambios, { deploymentId: '', webAppUrl: '', instaladoEn: '' });
      }
      const nueva = await guardarInstalacion(cambios);
      return { scriptId: nueva.scriptId, titulo: nueva.titulo };
    }),

  'POST /api/publicar': () =>
    enExclusiva(async () => {
      const inst = await leerInstalacion();
      if (!inst?.scriptId) {
        throw new ErrorApi(409, {
          codigo: 'sin-proyecto',
          mensaje: 'Falta elegir el proyecto de Apps Script.',
          volverAPaso: 'proyecto',
        });
      }
      if (inst.deploymentId) {
        throw new ErrorApi(409, {
          codigo: 'ya-publicada',
          mensaje: 'La intranet ya está publicada: usa Actualizar para no cambiar su dirección.',
        });
      }
      const dominio = dominioDeEmail(inst.cuentaClasp);
      if (!dominio) {
        throw new ErrorApi(409, {
          codigo: 'sin-sesion',
          mensaje: 'Conecta antes este ordenador con la cuenta del centro.',
          volverAPaso: 'login',
        });
      }
      await escribirClaspJson(inst.scriptId);
      emitir('fase', { texto: 'Subiendo la aplicación…' });
      await clasp([...P, 'push', '-f']);
      emitir('fase', { texto: 'Publicando la versión…' });
      const r = await clasp([...P, 'deploy', '-d', `v${VERSION.version} — instalación`], {
        json: true,
      });
      const deploymentId = buscarDeploymentId(r.json);
      if (!deploymentId) {
        // Sin reintento: repetir crearía otro deployment (otra URL) y gastaría otra versión.
        throw new ErrorApi(502, {
          codigo: 'deployment-ilegible',
          mensaje:
            'Se ha publicado, pero no he podido leer la dirección resultante. No vuelvas a pulsar Publicar: copia el detalle técnico y pide ayuda.',
          detalle: ultimasLineas(r.salida),
        });
      }
      const webAppUrl = urlWebApp(dominio, deploymentId);
      const nueva = await guardarInstalacion({
        deploymentId,
        webAppUrl,
        dominio,
        version: VERSION.version,
      });
      return { deploymentId, webAppUrl: nueva.webAppUrl };
    }),

  'POST /api/actualizar': () =>
    enExclusiva(async () => {
      const inst = await leerInstalacion();
      if (!inst?.deploymentId || !inst.scriptId) {
        // Nunca `deploy` sin `-i`: crearía otra URL.
        throw new ErrorApi(409, {
          codigo: 'sin-deployment',
          mensaje: 'No hay ninguna intranet publicada desde este ordenador que actualizar.',
        });
      }
      await escribirClaspJson(inst.scriptId);
      emitir('fase', { texto: 'Subiendo la aplicación…' });
      await clasp([...P, 'push', '-f']);
      emitir('fase', { texto: 'Publicando la versión nueva en la misma dirección…' });
      await clasp(
        [...P, 'deploy', '-i', inst.deploymentId, '-d', `v${VERSION.version} — actualización`],
        { json: true },
      );
      const nueva = await guardarInstalacion({ version: VERSION.version });
      return { webAppUrl: nueva.webAppUrl, version: nueva.version };
    }),

  'GET /api/versiones': () =>
    enExclusiva(async () => {
      const inst = await leerInstalacion();
      if (!inst?.scriptId) {
        throw new ErrorApi(409, {
          codigo: 'sin-proyecto',
          mensaje: 'Aún no hay proyecto de Apps Script.',
          volverAPaso: 'proyecto',
        });
      }
      await escribirClaspJson(inst.scriptId);
      const r = await clasp([...P, 'list-versions'], { json: true });
      /** @type {unknown} */
      const j = r.json;
      let usadas = null;
      if (Array.isArray(j)) usadas = j.length;
      else if (j && typeof j === 'object') {
        const lista = Object.values(j).find(Array.isArray);
        if (lista) usadas = lista.length;
      }
      return { usadas, tope: VERSION.versionesPorScript };
    }),

  'POST /api/salir': async () => {
    setTimeout(() => apagar('salir'), 100);
    return { adios: true };
  },
};

// ---------------------------------------------------------------------------------------------
// Servidor

/** Reinicia el temporizador de apagado por inactividad. */
function actividad() {
  if (temporizador) clearTimeout(temporizador);
  temporizador = setTimeout(() => {
    console.log('\nDos horas sin actividad: cierro el instalador.');
    apagar('inactividad');
  }, INACTIVIDAD_MS);
}

/**
 * Emite `instalador_cerrado`, espera como mucho 2 s a que salgan las estadísticas pendientes, cierra
 * conexiones y termina el proceso.
 *
 * @param {'salir' | 'inactividad'} motivo
 */
async function apagar(motivo) {
  try {
    const inst = await leerInstalacion().catch(() => null);
    telemetria.evento('instalador_cerrado', {
      ultimo_paso: inst?.pasos.at(-1) ?? 'ninguno',
      motivo,
    });
    await telemetria.vaciar();
  } catch {
    // La telemetría nunca impide cerrar.
  }
  for (const c of clientesSse) c.end();
  servidor.close();
  console.log('\nInstalador cerrado. Puedes cerrar esta ventana.');
  process.exit(0);
}

/**
 * Sirve un estático del asistente (solo nombres planos dentro de `web/`, más `lib/google-ids.mjs`).
 *
 * @param {string} ruta
 * @param {import('node:http').ServerResponse} res
 */
async function servirEstatico(ruta, res) {
  let fichero = null;
  if (ruta === '/' || ruta === '/index.html') fichero = join(DIR_WEB, 'index.html');
  else if (ruta === '/lib/google-ids.mjs') fichero = join(DIR_INSTALADOR, 'lib', 'google-ids.mjs');
  else if (/^\/[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(ruta)) fichero = join(DIR_WEB, ruta.slice(1));
  if (!fichero) {
    res.writeHead(404).end('No encontrado');
    return;
  }
  try {
    const contenido = await readFile(fichero);
    res.writeHead(200, {
      'Content-Type':
        MIME[/** @type {keyof typeof MIME} */ (extname(fichero))] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(contenido);
  } catch {
    res.writeHead(404).end('No encontrado');
  }
}

const servidor = createServer(async (req, res) => {
  actividad();
  const host = req.headers.host ?? '';
  if (host !== `127.0.0.1:${puerto}` && host !== `localhost:${puerto}`) {
    res.writeHead(403).end('Host no permitido');
    return;
  }
  const url = new URL(req.url ?? '/', `http://${host}`);
  const ruta = url.pathname;

  if (!ruta.startsWith('/api/')) {
    if (req.method !== 'GET') {
      res.writeHead(405).end();
      return;
    }
    await servirEstatico(ruta, res);
    return;
  }

  if (ruta === '/api/eventos' && req.method === 'GET') {
    if (!tokenValido(url.searchParams.get('t') ?? undefined)) {
      json(res, 401, {
        ok: false,
        error: { codigo: 'sin-token', mensaje: 'Acceso no autorizado.' },
      });
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });
    res.write(': conectado\n\n');
    clientesSse.add(res);
    const latido = setInterval(() => res.write(': latido\n\n'), 25_000);
    req.on('close', () => {
      clearInterval(latido);
      clientesSse.delete(res);
    });
    return;
  }

  const cabecera = req.headers['x-instalador-token'];
  if (!tokenValido(Array.isArray(cabecera) ? cabecera[0] : cabecera)) {
    json(res, 401, { ok: false, error: { codigo: 'sin-token', mensaje: 'Acceso no autorizado.' } });
    return;
  }
  const manejador = API[`${req.method} ${ruta}`];
  if (!manejador) {
    json(res, 404, {
      ok: false,
      error: { codigo: 'ruta-desconocida', mensaje: 'Ruta desconocida.' },
    });
    return;
  }
  const operacion = `${req.method} ${ruta}`;
  try {
    const cuerpo = req.method === 'POST' ? await leerCuerpo(req) : {};
    let versionAnterior = '';
    if (req.method === 'POST' && !SIN_DESPERTAR.has(ruta)) {
      // Primera acción del usuario (con la casilla ya a la vista): a partir de aquí se mide.
      const inst = await leerInstalacion().catch(() => null);
      telemetria.despertar(inst?.deploymentId ? 'actualizar' : 'instalar');
      versionAnterior = inst?.version ?? '';
    }
    const resultado = /** @type {Record<string, unknown>} */ (await manejador(cuerpo));
    json(res, 200, { ok: true, ...resultado });
    switch (operacion) {
      case 'POST /api/paso':
        telemetria.evento('paso_completado', { paso: String(cuerpo.paso) });
        break;
      case 'POST /api/proyecto':
        telemetria.fijarInstancia(String(resultado.scriptId ?? ''));
        telemetria.evento('proyecto_elegido', { origen: String(cuerpo.modo) });
        break;
      case 'POST /api/publicar':
        telemetria.evento('instalacion_completada');
        break;
      case 'POST /api/actualizar':
        telemetria.evento('actualizacion_completada', { version_anterior: versionAnterior });
        break;
    }
  } catch (e) {
    telemetria.evento('error_instalador', {
      operacion: ruta.slice('/api/'.length),
      codigo: e instanceof ErrorApi ? e.cuerpo.codigo : 'interno',
    });
    if (e instanceof ErrorApi) {
      json(res, e.status, { ok: false, error: e.cuerpo });
    } else {
      const err = /** @type {Error} */ (e);
      console.error(err);
      json(res, 500, {
        ok: false,
        error: {
          codigo: 'interno',
          mensaje: 'Error inesperado del instalador.',
          detalle: String(err?.stack ?? err),
        },
      });
    }
  }
});

/**
 * Escucha en el primer puerto libre desde `PUERTO_INICIAL`.
 *
 * @returns {Promise<number>}
 */
async function escuchar() {
  for (let p = PUERTO_INICIAL; p < PUERTO_INICIAL + INTENTOS_PUERTO; p++) {
    const ok = await new Promise((resolver) => {
      const alError = () => resolver(false);
      servidor.once('error', alError);
      servidor.listen(p, '127.0.0.1', () => {
        servidor.off('error', alError);
        resolver(true);
      });
    });
    if (ok) return p;
  }
  throw new Error(
    `No hay ningún puerto libre entre ${PUERTO_INICIAL} y ${PUERTO_INICIAL + INTENTOS_PUERTO - 1}.`,
  );
}

/** @param {string} url */
function abrirNavegador(url) {
  const [cmd, args] =
    process.platform === 'win32'
      ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  try {
    spawn(cmd, args, { detached: true, stdio: 'ignore' })
      .on('error', () => {})
      .unref();
  } catch {
    // Sin navegador: la URL ya está impresa en la consola.
  }
}

// Arranque
const inicial = await leerInstalacion();
if (inicial?.scriptId) await escribirClaspJson(inicial.scriptId);
puerto = await escuchar();
actividad();
const urlAsistente = `http://127.0.0.1:${puerto}/?t=${TOKEN}`;
console.log(`\nAsistente de instalación (${VERSION.producto} v${VERSION.version}) en marcha.`);
console.log('Si el navegador no se abre solo, copia esta dirección en él:');
console.log(`  ${urlAsistente}\n`);
if (process.env.INSTALADOR_SIN_NAVEGADOR !== '1') abrirNavegador(urlAsistente);
