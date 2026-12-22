#!/bin/bash
# Instalador de la intranet — macOS (doble clic; la primera vez, clic derecho › Abrir).
#   [1/3] garantiza Node >= 20 (con Homebrew, tras preguntar; si no, abre nodejs.org);
#   [2/3] instala clasp en local (npm ci en esta carpeta, sin -g);
#   [3/3] arranca el asistente (node instalador/servidor.mjs), que abre el navegador.
set -u
cd "$(dirname "$0")" || exit 1

NODE_MINIMO=20
DESCARGA_NODE="https://nodejs.org/es/download"

fallar() {
  printf '\n\033[31m%s\033[0m\n' "$1"
  read -r -p "Pulsa Intro para cerrar…" _
  exit 1
}

version_mayor() {
  "$1" -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0
}

# Busca un node válido: el del PATH y, por si se acaba de instalar, el de Homebrew
# (node@22 es keg-only: no se enlaza al PATH, así que no se confía en él).
buscar_node() {
  local c
  for c in "$(command -v node 2>/dev/null)" \
           "$( (brew --prefix node@22) 2>/dev/null)/bin/node" \
           /opt/homebrew/bin/node /usr/local/bin/node; do
    if [ -n "$c" ] && [ -x "$c" ] && [ "$(version_mayor "$c")" -ge "$NODE_MINIMO" ]; then
      echo "$c"
      return 0
    fi
  done
  return 1
}

printf '\n\033[36m[1/3] Comprobando Node.js (hace falta la versión %s o superior)…\033[0m\n' "$NODE_MINIMO"
NODE="$(buscar_node)"
if [ -z "$NODE" ]; then
  echo "No hay Node.js $NODE_MINIMO o superior en este ordenador."
  if command -v brew >/dev/null 2>&1; then
    read -r -p "¿Lo instalo ahora con Homebrew? (S/n) " RESP
    case "$RESP" in
      ""|[sSyY]*) brew install node@22 ;;
    esac
    NODE="$(buscar_node)"
  fi
  if [ -z "$NODE" ]; then
    open "$DESCARGA_NODE"
    fallar "No he podido instalar Node.js automáticamente. Se ha abierto $DESCARGA_NODE: instala la versión LTS y vuelve a hacer doble clic en el instalador."
  fi
fi
echo "Node.js listo: $NODE"

printf '\n\033[36m[2/3] Preparando clasp (la herramienta de Google que publica la intranet)…\033[0m\n'
if "$NODE" -e "const f=require('fs');try{const q=JSON.parse(f.readFileSync('package.json','utf8')).dependencies['@google/clasp'];const i=JSON.parse(f.readFileSync('node_modules/@google/clasp/package.json','utf8')).version;process.exit(q===i?0:1)}catch(e){process.exit(1)}"; then
  echo "clasp ya estaba instalado."
else
  NPM="$(dirname "$NODE")/npm"
  [ -x "$NPM" ] || fallar "No encuentro npm junto a Node.js ($NPM)."
  PATH="$(dirname "$NODE"):$PATH" "$NPM" ci --omit=dev --no-audit --no-fund \
    || fallar "No se ha podido instalar clasp. Revisa la conexión a internet y vuelve a intentarlo."
fi

printf '\n\033[36m[3/3] Abriendo el asistente en tu navegador… (no cierres esta ventana mientras lo uses)\033[0m\n'
"$NODE" instalador/servidor.mjs || fallar "El asistente se ha cerrado con un error."
