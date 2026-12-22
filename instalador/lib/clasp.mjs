/**
 * Envoltorio de clasp (3.x) instalado en local en la carpeta del bundle.
 *
 * @module clasp
 *
 * @ai_context
 *   El instalador es la única pieza que habla con clasp, y siempre a través de aquí. Lanza el
 *   script `bin` de `node_modules/@google/clasp` con el propio Node (nunca un `.cmd` ni `shell:
 *   true`: Node ≥ 20 se niega a lanzar `.cmd` sin shell en Windows y la ruta del bundle puede
 *   llevar espacios) y antepone siempre `-A <carpetaConfig>`, para que las credenciales del centro
 *   vivan fuera del bundle y no pisen las que la persona tenga para otra cosa.
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { carpetaConfig } from './config.mjs';

/**
 * Raíz del bundle (la carpeta que contiene `instalador/`, `app/` y `node_modules/`).
 *
 * @ai_context
 *   Es el `rootDir` lógico de clasp: `.clasp.json` se escribe aquí con `rootDir: "app"`, y es lo
 *   que se pasa con `-P` a las órdenes que actúan sobre el proyecto (push, deploy, list-versions).
 */
export const RAIZ_BUNDLE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** @returns {string} Ruta absoluta del script ejecutable de clasp. */
function binClasp() {
  const dir = join(RAIZ_BUNDLE, 'node_modules', '@google', 'clasp');
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const bin =
    typeof pkg.bin === 'string' ? pkg.bin : (pkg.bin?.clasp ?? Object.values(pkg.bin ?? {})[0]);
  if (!bin) throw new Error('El paquete @google/clasp no declara un ejecutable.');
  return join(dir, bin);
}

/** Quita las secuencias de color ANSI de una línea. */
const ANSI_RE = /\u001b\[[0-9;]*[A-Za-z]/g;

/**
 * Busca el primer bloque JSON de la salida (clasp puede imprimir avisos antes).
 *
 * @param {string} salida - stdout de clasp.
 * @returns {unknown} El JSON, o `undefined` si no hay ninguno válido.
 */
function parsearJson(salida) {
  const t = salida.trim();
  try {
    return JSON.parse(t);
  } catch {
    // sigue: puede haber texto delante
  }
  for (const apertura of ['{', '[']) {
    const i = t.indexOf(apertura);
    if (i < 0) continue;
    try {
      return JSON.parse(t.slice(i));
    } catch {
      // probar con el otro delimitador
    }
  }
  return undefined;
}

/**
 * Ejecuta clasp con `-A <carpetaConfig>` antepuesto y recoge su salida.
 *
 * Las órdenes que actúan sobre el proyecto deben incluir ellas mismas `-P <RAIZ_BUNDLE>` en `args`.
 *
 * @param {string[]} args - Argumentos de clasp (p. ej. `['-P', RAIZ_BUNDLE, 'push', '-f']`).
 * @param {{ json?: boolean, onLinea?: (l: string) => void, cwd?: string }} [op] - `json`: añade
 *   `--json` y parsea stdout; `onLinea`: recibe cada línea (stdout y stderr) en vivo; `cwd`:
 *   carpeta de trabajo (por defecto, la raíz del bundle).
 * @returns {Promise<{ codigo: number, salida: string, json?: unknown }>} Código de salida, salida
 *   combinada (sin colores) y, con `json`, el JSON parseado de stdout.
 *
 * @example
 * const r = await ejecutarClasp(['show-authorized-user']);
 * if (r.codigo === 0) console.log(r.salida);
 *
 * @ai_context
 *   `onLinea` alimenta el canal SSE del asistente: el centro ve el progreso de la subida y del
 *   despliegue en vivo, y el enlace de inicio de sesión si el navegador no se abre solo.
 */
export function ejecutarClasp(args, op = {}) {
  return new Promise((resolver) => {
    const globales = ['-A', carpetaConfig(), ...(op.json ? ['--json'] : [])];
    /** @type {import('node:child_process').ChildProcess} */
    let hijo;
    try {
      hijo = spawn(process.execPath, [binClasp(), ...globales, ...args], {
        cwd: op.cwd ?? RAIZ_BUNDLE,
        windowsHide: true,
        env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
      });
    } catch (e) {
      resolver({ codigo: 1, salida: String(/** @type {Error} */ (e).message ?? e) });
      return;
    }
    let salida = '';
    let stdout = '';
    /** @type {Record<string, string>} */
    const pendiente = { out: '', err: '' };

    /**
     * @param {'out' | 'err'} canal
     * @param {Buffer} trozo
     */
    const recibir = (canal, trozo) => {
      const texto = trozo.toString('utf8').replace(ANSI_RE, '');
      salida += texto;
      if (canal === 'out') stdout += texto;
      const lineas = (pendiente[canal] + texto).split(/\r?\n/);
      pendiente[canal] = lineas.pop() ?? '';
      for (const l of lineas) if (l.trim()) op.onLinea?.(l);
    };
    hijo.stdout?.on('data', (t) => recibir('out', t));
    hijo.stderr?.on('data', (t) => recibir('err', t));
    hijo.on('error', (e) => {
      salida += `\n${e.message}`;
    });
    hijo.on('close', (codigo) => {
      for (const c of ['out', 'err']) if (pendiente[c].trim()) op.onLinea?.(pendiente[c]);
      /** @type {{ codigo: number, salida: string, json?: unknown }} */
      const r = { codigo: codigo ?? 1, salida };
      if (op.json) r.json = parsearJson(stdout);
      resolver(r);
    });
  });
}
