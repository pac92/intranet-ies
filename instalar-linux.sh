#!/bin/bash
# Instalador de la intranet — Linux (`bash instalar-linux.sh`).
#   [1/3] comprueba Node >= 20. NO usa sudo por su cuenta: si falta, imprime el comando de tu
#         distribución y el enlace a nodejs.org, y sale;
#   [2/3] instala clasp en local (npm ci en esta carpeta, sin -g);
#   [3/3] arranca el asistente (node instalador/servidor.mjs), que abre el navegador.
set -u
cd "$(dirname "$0")" || exit 1

NODE_MINIMO=20
DESCARGA_NODE="https://nodejs.org/es/download"

fallar() {
  printf '\n\033[31m%s\033[0m\n' "$1"
  exit 1
}

version_mayor() {
  "$1" -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0
}

comando_distro() {
  local id="" like=""
  if [ -r /etc/os-release ]; then
    id="$(. /etc/os-release; echo "${ID:-}")"
    like="$(. /etc/os-release; echo "${ID_LIKE:-}")"
  fi
  case " $id $like " in
    *" debian "*|*" ubuntu "*) echo "sudo apt install nodejs npm" ;;
    *" fedora "*|*" rhel "*|*" centos "*) echo "sudo dnf install nodejs npm" ;;
    *" arch "*) echo "sudo pacman -S nodejs npm" ;;
    *) echo "" ;;
  esac
}

printf '\n\033[36m[1/3] Comprobando Node.js (hace falta la versión %s o superior)…\033[0m\n' "$NODE_MINIMO"
NODE="$(command -v node 2>/dev/null || true)"
if [ -z "$NODE" ] || [ "$(version_mayor "$NODE")" -lt "$NODE_MINIMO" ]; then
  echo "No hay Node.js $NODE_MINIMO o superior en este ordenador."
  CMD="$(comando_distro)"
  if [ -n "$CMD" ]; then
    echo "Instálalo con:"
    echo "    $CMD"
    echo "(si tu distribución trae una versión antigua, usa la LTS de $DESCARGA_NODE)"
  else
    echo "Instala la versión LTS desde $DESCARGA_NODE"
  fi
  fallar "Después, vuelve a ejecutar: bash instalar-linux.sh"
fi
echo "Node.js listo: $NODE"

printf '\n\033[36m[2/3] Preparando clasp (la herramienta de Google que publica la intranet)…\033[0m\n'
if "$NODE" -e "const f=require('fs');try{const q=JSON.parse(f.readFileSync('package.json','utf8')).dependencies['@google/clasp'];const i=JSON.parse(f.readFileSync('node_modules/@google/clasp/package.json','utf8')).version;process.exit(q===i?0:1)}catch(e){process.exit(1)}"; then
  echo "clasp ya estaba instalado."
else
  NPM="$(dirname "$NODE")/npm"
  [ -x "$NPM" ] || NPM="$(command -v npm 2>/dev/null || true)"
  [ -n "$NPM" ] || fallar "No encuentro npm. Instálalo junto a Node.js y vuelve a intentarlo."
  "$NPM" ci --omit=dev --no-audit --no-fund \
    || fallar "No se ha podido instalar clasp. Revisa la conexión a internet y vuelve a intentarlo."
fi

printf '\n\033[36m[3/3] Abriendo el asistente en tu navegador… (no cierres esta ventana mientras lo uses)\033[0m\n'
exec "$NODE" instalador/servidor.mjs
