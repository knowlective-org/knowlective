#!/usr/bin/env bash
# Installs knowlective (production Docker Compose). Asks for the settings,
# writes .env.production and, if wanted, starts it. Works with Docker (Compose
# v2) or Podman (`podman compose`, see docker/engine.sh).
#
#   ./install.sh
#   KNOWLECTIVE_ENGINE=podman ./install.sh    # Podman even if Docker is there
#
# Run again to remake it with the current .env.production values as defaults
# (the old file is kept as .env.production.bak.<timestamp>).
set -euo pipefail

cd "$(dirname "$0")"
ENV_FILE=".env.production"
COMPOSE_FILE_NAME="docker-compose.prod.yml"
# The bundled database's image (pg_tde); its psql also checks an external one.
# Fully qualified: Podman asks which registry a short name means.
PG_IMAGE="docker.io/percona/percona-distribution-postgresql:17.11"

# ---- Output and input --------------------------------------------------------

if [ -t 1 ]; then
  BOLD=$'\e[1m'; DIM=$'\e[2m'; RED=$'\e[31m'; YELLOW=$'\e[33m'; GREEN=$'\e[32m'; RESET=$'\e[0m'
else
  BOLD=""; DIM=""; RED=""; YELLOW=""; GREEN=""; RESET=""
fi

section() { printf '\n%s== %s ==%s\n' "$BOLD" "$1" "$RESET"; }
info()    { printf '%s\n' "$*"; }
note()    { printf '%s%s%s\n' "$DIM" "$*" "$RESET"; }
warn()    { printf '%sWarning: %s%s\n' "$YELLOW" "$*" "$RESET" >&2; }
die()     { printf '%sError: %s%s\n' "$RED" "$*" "$RESET" >&2; exit 1; }

# ask <variable> <question> [default]
ask() {
  local __var=$1 __prompt=$2 __default=${3-} __answer
  if [ -n "$__default" ]; then
    read -r -p "$__prompt [$__default]: " __answer || exit 1
    __answer=${__answer:-$__default}
  else
    read -r -p "$__prompt: " __answer || exit 1
  fi
  printf -v "$__var" '%s' "$__answer"
}

# ask_secret <variable> <question> (input hidden; can't be empty)
ask_secret() {
  local __var=$1 __prompt=$2 __answer
  while :; do
    read -r -s -p "$__prompt: " __answer || exit 1
    echo
    [ -n "$__answer" ] && break
    info "Please enter a value."
  done
  printf -v "$__var" '%s' "$__answer"
}

# ask_yes_no <question> <y|n> (default) → 0 for yes
ask_yes_no() {
  local __prompt=$1 __default=$2 __answer __hint
  [ "$__default" = y ] && __hint="Y/n" || __hint="y/N"
  while :; do
    read -r -p "$__prompt [$__hint]: " __answer || exit 1
    __answer=${__answer:-$__default}
    case "$__answer" in
      [yY]*) return 0 ;;
      [nN]*) return 1 ;;
    esac
  done
}

# ask_choice <variable> <default number> <choice 1> <choice 2> ... → number
ask_choice() {
  local __var=$1 __default=$2 __answer i
  shift 2
  for i in $(seq 1 $#); do
    info "  $i) ${!i}"
  done
  while :; do
    read -r -p "Choose a number [$__default]: " __answer || exit 1
    __answer=${__answer:-$__default}
    if [[ "$__answer" =~ ^[0-9]+$ ]] && [ "$__answer" -ge 1 ] && [ "$__answer" -le $# ]; then
      break
    fi
  done
  printf -v "$__var" '%s' "$__answer"
}

# ---- Generating and checking values ------------------------------------------

rand_hex() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex "$1"
  else
    head -c "$1" /dev/urandom | od -An -tx1 | tr -d ' \n'
  fi
}

rand_base64_32() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -base64 32
  else
    head -c 32 /dev/urandom | base64
  fi
}

# KNOWLECTIVE_SERVER_KEY's format (32 bytes in base64)
valid_server_key() {
  [[ "$1" =~ ^[A-Za-z0-9+/]+=*$ ]] || return 1
  [ "$(printf '%s' "$1" | base64 --decode 2>/dev/null | wc -c | tr -d ' ')" = 32 ]
}

valid_port() {
  [[ "$1" =~ ^[0-9]+$ ]] && [ "$1" -ge 1 ] && [ "$1" -le 65535 ]
}

# An IPv4 address, or an IPv6 one in brackets ([::], [fd00::5]).
valid_bind() {
  [[ "$1" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || [[ "$1" =~ ^\[[0-9A-Fa-f:.]+\]$ ]]
}

# Where this server reaches the app: the bind address, or loopback for "every address".
local_host() {
  case "$1" in
    0.0.0.0) echo 127.0.0.1 ;;
    "[::]") echo "[::1]" ;;
    *) echo "$1" ;;
  esac
}

# Percent-encoding for a connection URL
urlencode() {
  local LC_ALL=C s=$1 out="" c i
  for ((i = 0; i < ${#s}; i++)); do
    c=${s:i:1}
    case "$c" in
      [A-Za-z0-9._~-]) out+=$c ;;
      *) out+=$(printf '%%%02X' "'$c") ;;
    esac
  done
  printf '%s' "$out"
}

# A value from .env.production (without its single quotes)
existing() {
  [ -f "$ENV_FILE" ] || return 0
  local line
  line=$(grep -E "^$1=" "$ENV_FILE" | tail -n 1) || return 0
  line=${line#*=}
  line=${line#\'}; line=${line%\'}
  line=${line#\"}; line=${line%\"}
  printf '%s' "$line"
}

# Only the start of a secret is shown
mask() { printf '%s… (%d characters)' "${1:0:4}" "${#1}"; }

# A connection URL without its password (user@host:port/db?...)
display_url() { printf '%s' "$1" | sed -E 's#^[a-z]+://##; s#^([^:@]*):[^@]*@#\1@#'; }

# ---- The CA of a database's certificate --------------------------------------
#
# Over SSL the app (node-postgres) verifies the database's certificate even
# with sslmode=require, unlike psql. A certificate from a CA Node.js doesn't
# know (Amazon RDS, an in-house CA) needs that CA: a PEM file in docker/ca,
# mounted at /knowlective/ca and named by NODE_EXTRA_CA_CERTS
# (docker-compose.prod.yml). The URL keeps sslmode=require: the migrations
# (Prisma's schema engine) don't read NODE_EXTRA_CA_CERTS.

CA_DIR="docker/ca"
CA_MOUNT="/knowlective/ca"
RDS_CA_URL="https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem"
# The CA files (names in docker/ca) the databases need; LAST_DB_CA is the one
# chosen last in this run, offered again for the next database.
DB_CA_FILES=()
LAST_DB_CA=""

is_pem() { [ -r "$1" ] && grep -q -- "-----BEGIN CERTIFICATE-----" "$1"; }

download() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL --max-time 30 -o "$2" "$1"
  elif command -v wget >/dev/null 2>&1; then
    wget -q -T 30 -O "$2" "$1"
  else
    warn "Neither curl nor wget is installed."
    return 1
  fi
}

add_db_ca() {
  local f
  for f in "${DB_CA_FILES[@]}"; do [ "$f" = "$1" ] && return 0; done
  DB_CA_FILES+=("$1")
}

# The CA in the current .env.production (a name in docker/ca), if any.
current_db_ca() {
  local v
  v=$(existing NODE_EXTRA_CA_CERTS)
  [ -n "$v" ] && printf '%s' "${v#"$CA_MOUNT"/}"
}

# Keeping a connection: keep its CA too.
keep_db_ca() {
  local f
  f=$(current_db_ca)
  [ -n "$f" ] || return 0
  [ -f "$CA_DIR/$f" ] || warn "NODE_EXTRA_CA_CERTS names $CA_DIR/$f, which isn't there: put the CA file there, or run this again and choose it."
  add_db_ca "$f"
}

# ask_db_ca <host>: who issued the database's certificate. Sets PG_CA to a
# file name in docker/ca, or empty for a public CA.
ask_db_ca() {
  local host=$1 choice default=1 current path name src dest
  local choices=(
    "A public CA (the certificates Node.js and the system trust)"
    "Amazon RDS / Aurora (downloads Amazon's CA bundle into $CA_DIR)"
    "Another CA, e.g. an in-house one (a PEM file on this server, copied into $CA_DIR)"
  )
  current=${LAST_DB_CA:-$(current_db_ca)}
  [[ "$host" =~ \.rds\.amazonaws\.com(\.cn)?$ ]] && default=2
  if [ -n "$current" ] && [ -f "$CA_DIR/$current" ]; then
    choices+=("The one set now ($CA_DIR/$current)")
    default=4
  fi
  info "Who issued the database's certificate? The app checks it (psql with sslmode=require doesn't)."
  while :; do
    ask_choice choice "$default" "${choices[@]}"
    case "$choice" in
      1) PG_CA=""; return 0 ;;
      2)
        name="rds-global-bundle.pem"
        info "Downloading $RDS_CA_URL…"
        mkdir -p "$CA_DIR"
        if download "$RDS_CA_URL" "$CA_DIR/$name.tmp" && is_pem "$CA_DIR/$name.tmp"; then
          mv "$CA_DIR/$name.tmp" "$CA_DIR/$name"
          chmod 644 "$CA_DIR/$name"
          info "${GREEN}Saved $CA_DIR/$name.${RESET}"
          PG_CA=$name; LAST_DB_CA=$name; return 0
        fi
        rm -f "$CA_DIR/$name.tmp"
        warn "Couldn't download it (behind a proxy? See the proxy question above). Download it yourself, then choose 3."
        default=3 ;;
      3)
        ask path "Path of the CA certificate (PEM)"
        path=${path/#\~/$HOME}
        if ! is_pem "$path"; then
          info "That isn't a readable PEM certificate (a file with -----BEGIN CERTIFICATE-----)."
          continue
        fi
        # A name that's safe in .env.production's quotes.
        name=$(basename "$path")
        [[ "$name" =~ ^[A-Za-z0-9._-]+$ ]] || name="db-ca.pem"
        mkdir -p "$CA_DIR"
        src=$(cd "$(dirname "$path")" && pwd)/$(basename "$path")
        dest=$(cd "$CA_DIR" && pwd)/$name
        [ "$src" = "$dest" ] || cp "$path" "$CA_DIR/$name"
        chmod 644 "$CA_DIR/$name"
        info "${GREEN}Using $CA_DIR/$name.${RESET}"
        PG_CA=$name; LAST_DB_CA=$name; return 0 ;;
      4) PG_CA=$current; LAST_DB_CA=$current; return 0 ;;
    esac
  done
}

# NODE_EXTRA_CA_CERTS for the CAs the databases need (one file; several are
# joined into one, as Node.js reads only one).
db_ca_setting() {
  local f combined="knowlective-db-ca.pem"
  case ${#DB_CA_FILES[@]} in
    0) return 0 ;;
    1) printf '%s/%s' "$CA_MOUNT" "${DB_CA_FILES[0]}" ;;
    *)
      for f in "${DB_CA_FILES[@]}"; do cat "$CA_DIR/$f"; echo; done > "$CA_DIR/$combined.tmp"
      mv "$CA_DIR/$combined.tmp" "$CA_DIR/$combined"
      chmod 644 "$CA_DIR/$combined"
      printf '%s/%s' "$CA_MOUNT" "$combined" ;;
  esac
}

# ask_pg_url <default database> <default user> <test SQL>: asks for a
# PostgreSQL connection and offers to test it with the SQL (from a container
# of the bundled database's image). Sets PG_URL, and PG_TEST_OUT to the SQL's
# first line of output (empty if not tested or not connected).
ask_pg_url() {
  local default_db=$1 default_user=$2 sql=$3 host port name user password ssl out test_url
  local mount=()
  PG_TEST_OUT=""
  while :; do
    while :; do
      ask host "Host name or IP address"
      case "$host" in
        "") info "Please enter a value." ;;
        localhost|127.0.0.1|::1)
          warn "Inside a container, localhost is the container itself. For a PostgreSQL running on this server,"
          if [ "$ENGINE" = podman ]; then
            warn "use the server's IP address (or host.containers.internal)."
          else
            warn "use the server's IP address (host.docker.internal on Docker Desktop)."
          fi
          ask_yes_no "Keep $host" n && break ;;
        *) break ;;
      esac
    done
    while :; do
      ask port "Port" 5432
      valid_port "$port" && break
      info "Enter a number from 1 to 65535."
    done
    ask name "Database name" "$default_db"
    ask user "User name" "$default_user"
    ask_secret password "Password (input hidden)"
    info "Connect over SSL?"
    ask_choice ssl 1 "No (e.g. within the same network)" "Yes (sslmode=require)"
    PG_CA=""
    [ "$ssl" = 2 ] && ask_db_ca "$host"

    PG_URL="postgresql://$(urlencode "$user"):$(urlencode "$password")@${host}:${port}/$(urlencode "$name")"
    [ "$ssl" = 2 ] && PG_URL+="?sslmode=require"

    if ask_yes_no "Test the connection (from a $PG_IMAGE container)" y; then
      # Over SSL, checked as the app checks it: the certificate and the host name.
      test_url=$PG_URL
      mount=()
      if [ "$ssl" = 2 ] && [ -n "$PG_CA" ]; then
        test_url="${PG_URL%%\?*}?sslmode=verify-full&sslrootcert=$CA_MOUNT/$PG_CA"
        mount=(-v "$PWD/$CA_DIR:$CA_MOUNT:ro,z")
      elif [ "$ssl" = 2 ]; then
        test_url="${PG_URL%%\?*}?sslmode=verify-full&sslrootcert=system"
      fi
      info "Connecting…"
      if out=$("$ENGINE" run --rm -e PGCONNECT_TIMEOUT=10 "${mount[@]}" "$PG_IMAGE" \
          psql "$test_url" -tA -c "$sql" 2>&1); then
        PG_TEST_OUT=${out%%$'\n'*}
        [ -n "$PG_CA" ] && add_db_ca "$PG_CA"
        return 0
      fi
      warn "Couldn't connect:"
      printf '%s\n' "$out" | tail -n 3 >&2
      if [ "$ssl" = 2 ] && printf '%s' "$out" | grep -qiE "certificate|SSL"; then
        warn "The certificate couldn't be verified: choose the CA that issued it, and enter the host name the"
        warn "certificate is for (e.g. the RDS endpoint, not an IP address or another name)."
      fi
      ask_yes_no "Enter it again" y && continue
      ask_yes_no "Continue anyway" n || { info "Cancelled."; exit 1; }
    fi
    [ -n "$PG_CA" ] && add_db_ca "$PG_CA"
    return 0
  done
}

# ---- Checks first ------------------------------------------------------------

[ -f "$COMPOSE_FILE_NAME" ] || die "$COMPOSE_FILE_NAME not found. Run this in the knowlective directory."
# shellcheck source=docker/engine.sh
. docker/engine.sh
select_engine

info "${BOLD}Installing knowlective${RESET} (with $ENGINE)"
info "Answer the questions to create $ENV_FILE. Values in [ ] are defaults: press Enter to use them."

if [ -f "$ENV_FILE" ]; then
  section "Existing settings"
  info "$ENV_FILE already exists. It will be remade with its current values as defaults (the old file is kept)."
  ask_yes_no "Continue" y || { info "Cancelled."; exit 0; }
fi

# ---- Proxy -------------------------------------------------------------------

section "Proxy"
info "If this server reaches the internet only through an HTTP proxy, enter it once here. It's used to pull"
info "the images, for the downloads while building, and for the app's own connections (link previews, single"
info "sign-on, mail, notifications, S3; the admin console can set another one later)."
existing_proxy=$(existing HTTPS_PROXY); existing_proxy=${existing_proxy:-$(existing HTTP_PROXY)}
shell_proxy=${HTTPS_PROXY:-${https_proxy:-${HTTP_PROXY:-${http_proxy:-}}}}
default_proxy=${existing_proxy:-$shell_proxy}
PROXY_URL=""
NO_PROXY_VALUE=""
if ask_yes_no "Use a proxy" "$([ -n "$default_proxy" ] && echo y || echo n)"; then
  # No spaces or quotes (the values are written in quotes), no path.
  proxy_pattern='^https?://[^[:space:]'"'"'"/]+/?$'
  no_proxy_pattern='^[^[:space:]'"'"'"]*$'
  while :; do
    ask PROXY_URL "Proxy URL (http://host:port; http://user:password@host:port with a login)" "$default_proxy"
    [[ "$PROXY_URL" =~ $proxy_pattern ]] && break
    info "Enter it like http://proxy.example.co.jp:8080 (no path; percent-encode @ : / in the password)."
  done
  PROXY_URL=${PROXY_URL%/}
  # This machine and the bundled services (their compose names) always directly.
  default_no_proxy=$(existing NO_PROXY)
  default_no_proxy=${default_no_proxy:-${NO_PROXY:-${no_proxy:-}}}
  default_no_proxy=${default_no_proxy:-localhost,127.0.0.1,::1,postgres,vectordb,seaweedfs}
  info "Hosts reached without the proxy, comma-separated (e.g. your database, mail server or IdP inside the"
  info "network; .example.co.jp for a domain, 10.0.0.0/8 for a range)."
  while :; do
    ask NO_PROXY_VALUE "Without the proxy" "$default_no_proxy"
    [[ "$NO_PROXY_VALUE" =~ $no_proxy_pattern ]] && break
    info "Separate them with commas, without spaces or quotes."
  done
  # For this run: Podman pulls and builds with them (Docker's daemon has its own, below).
  export HTTP_PROXY=$PROXY_URL HTTPS_PROXY=$PROXY_URL NO_PROXY=$NO_PROXY_VALUE
  export http_proxy=$PROXY_URL https_proxy=$PROXY_URL no_proxy=$NO_PROXY_VALUE

  # Docker pulls images in its daemon, which doesn't see this shell's variables.
  if [ "$ENGINE" = docker ]; then
    daemon_proxy=$("$ENGINE" info --format '{{if .HTTPSProxy}}{{.HTTPSProxy}}{{else}}{{.HTTPProxy}}{{end}}' 2>/dev/null || true)
    if [ -n "$daemon_proxy" ]; then
      note "The Docker daemon already has a proxy ($daemon_proxy); it's left as it is."
    elif ! command -v systemctl >/dev/null 2>&1; then
      warn "The Docker daemon has no proxy, so pulling images will fail. Set it (Docker Desktop: Settings →"
      warn "Resources → Proxies; elsewhere \"proxies\" in /etc/docker/daemon.json) and run this again."
      ask_yes_no "Continue anyway" n || { info "Cancelled."; exit 1; }
    else
      if "$ENGINE" info --format '{{.SecurityOptions}}' 2>/dev/null | grep -q rootless; then
        dropin_dir="$HOME/.config/systemd/user/docker.service.d"; systemctl_cmd=(systemctl --user); sudo_cmd=()
      else
        dropin_dir="/etc/systemd/system/docker.service.d"; systemctl_cmd=(systemctl)
        if [ "$(id -u)" = 0 ]; then sudo_cmd=(); else sudo_cmd=(sudo); fi
      fi
      info "The Docker daemon has no proxy, so pulling images would fail. It can be set in"
      info "  $dropin_dir/http-proxy.conf"
      warn "That restarts Docker: other running containers stop unless they restart themselves (restart policy or live-restore)."
      if ask_yes_no "Set the proxy for Docker and restart it${sudo_cmd:+ (with sudo)}" y; then
        # systemd reads % as a specifier: %% for the percent-encoding.
        esc() { printf '%s' "${1//%/%%}"; }
        dropin="[Service]
Environment=\"HTTP_PROXY=$(esc "$PROXY_URL")\"
Environment=\"HTTPS_PROXY=$(esc "$PROXY_URL")\"
Environment=\"NO_PROXY=$(esc "$NO_PROXY_VALUE")\""
        "${sudo_cmd[@]}" mkdir -p "$dropin_dir"
        printf '%s\n' "$dropin" | "${sudo_cmd[@]}" tee "$dropin_dir/http-proxy.conf" >/dev/null
        "${sudo_cmd[@]}" chmod 600 "$dropin_dir/http-proxy.conf"
        "${sudo_cmd[@]}" "${systemctl_cmd[@]}" daemon-reload
        "${sudo_cmd[@]}" "${systemctl_cmd[@]}" restart docker
        info "${GREEN}Set the proxy for Docker and restarted it.${RESET}"
      else
        warn "Pulling images will fail until the Docker daemon has the proxy."
      fi
    fi
  fi
fi

# ---- Database ----------------------------------------------------------------

section "Database (PostgreSQL)"
info "Which PostgreSQL should be used?"
default_db=1
[ -n "$(existing DATABASE_URL)" ] && default_db=2
ask_choice DB_CHOICE "$default_db" \
  "The bundled PostgreSQL (runs in a container on this server)" \
  "A PostgreSQL of your own (16 or later recommended)"

DATABASE_URL=""
POSTGRES_PASSWORD=""
COMPOSE_PROFILES=""

if [ "$DB_CHOICE" = 1 ]; then
  COMPOSE_PROFILES="bundled-db"
  POSTGRES_PASSWORD=$(existing POSTGRES_PASSWORD)
  if [ -n "$POSTGRES_PASSWORD" ]; then
    note "Keeping the current password (changing it has no effect on a database already initialized)."
  else
    POSTGRES_PASSWORD=$(rand_hex 32)
    note "Generated a password."
    if "$ENGINE" volume inspect knowlective-prod_postgres_tde_data >/dev/null 2>&1; then
      warn "Data of the bundled PostgreSQL already exists (volume knowlective-prod_postgres_tde_data)."
      warn "The new password won't connect to it. Restore your previous $ENV_FILE, or delete the volume if it's not needed."
      ask_yes_no "Continue anyway" n || { info "Cancelled."; exit 1; }
    fi
  fi
  # Data from before the bundled database was encrypted (pg_tde).
  if "$ENGINE" volume inspect knowlective-prod_postgres_data >/dev/null 2>&1 &&
    ! "$ENGINE" volume inspect knowlective-prod_postgres_tde_data >/dev/null 2>&1; then
    warn "There is data of the bundled PostgreSQL from before encryption (volume knowlective-prod_postgres_data)."
    warn "It has to be moved into the encrypted database. After $ENV_FILE is written, don't start the app; run"
    warn "  bash docker/postgres/move-to-tde.sh prod"
    warn "instead (it moves the data, then starts the app). Starting without moving it begins with an empty database."
    ask_yes_no "Continue anyway" y || { info "Cancelled."; exit 1; }
  fi
elif [ -n "$(existing DATABASE_URL)" ] &&
  ask_yes_no "Keep the current connection ($(display_url "$(existing DATABASE_URL)"))" y; then
  DATABASE_URL=$(existing DATABASE_URL)
  keep_db_ca
else
  info "Enter the connection. Create the database and user beforehand, and let the user create tables."
  info "(Migrations create the tables at startup.)"
  ask_pg_url knowlective knowlective "SHOW server_version"
  DATABASE_URL=$PG_URL
  [ -n "$PG_TEST_OUT" ] && info "${GREEN}Connected (PostgreSQL ${PG_TEST_OUT}).${RESET}"
fi

# ---- Semantic search ---------------------------------------------------------

section "Semantic search"
info "Finds pages close in meaning, even without the same words. Queries and page text are processed on this server and never sent out."
info "Uses a ~130MB model in the image (a few hundred MB more memory) and a vector database: PostgreSQL with pgvector."
default_vector=1
if [ -n "$(existing VECTOR_DATABASE_URL)" ]; then
  default_vector=2
elif [ -f "$ENV_FILE" ] && [ -z "$(existing VECTORDB_PASSWORD)" ]; then
  default_vector=3
fi
ask_choice VECTOR_CHOICE "$default_vector" \
  "On, with the bundled vector database (runs in a container on this server)" \
  "On, with a PostgreSQL of your own with pgvector (e.g. Amazon RDS)" \
  "Off (search by words only)"
VECTORDB_PASSWORD=""
VECTOR_DATABASE_URL=""
if [ "$VECTOR_CHOICE" = 1 ]; then
  VECTORDB_PASSWORD=$(existing VECTORDB_PASSWORD)
  [ -n "$VECTORDB_PASSWORD" ] || VECTORDB_PASSWORD=$(rand_hex 32)
  COMPOSE_PROFILES="${COMPOSE_PROFILES:+$COMPOSE_PROFILES,}bundled-vectordb"
elif [ "$VECTOR_CHOICE" = 2 ]; then
  if [ -n "$(existing VECTOR_DATABASE_URL)" ] &&
    ask_yes_no "Keep the current connection ($(display_url "$(existing VECTOR_DATABASE_URL)"))" y; then
    VECTOR_DATABASE_URL=$(existing VECTOR_DATABASE_URL)
    keep_db_ca
  else
    info "Enter the connection. Use a database apart from the content one (it holds only page ids and vectors),"
    info "and let the user create tables. The app enables pgvector (CREATE EXTENSION vector) if the user may;"
    info "if not, run that in the database as an administrator beforehand."
    # The extension's version if enabled, "available" if installed only, else "missing".
    ask_pg_url knowlective_vectors knowlective "SELECT COALESCE((SELECT 'enabled ' || extversion FROM pg_extension WHERE extname = 'vector'), (SELECT 'available' FROM pg_available_extensions WHERE name = 'vector'), 'missing')"
    VECTOR_DATABASE_URL=$PG_URL
    case "$PG_TEST_OUT" in
      "") ;;
      enabled*) info "${GREEN}Connected (pgvector ${PG_TEST_OUT#enabled } is enabled).${RESET}" ;;
      available) info "${GREEN}Connected.${RESET} pgvector is installed; the app enables it (or run CREATE EXTENSION vector beforehand)." ;;
      *)
        warn "Connected, but pgvector isn't installed on that server: semantic search won't start."
        ask_yes_no "Continue anyway" n || { info "Cancelled."; exit 1; } ;;
    esac
  fi
fi

# ---- Server key --------------------------------------------------------------

section "Server key (KNOWLECTIVE_SERVER_KEY)"
info "The key that unlocks the data encryption key. If both this and the master password are lost, the data can't be recovered."
KNOWLECTIVE_SERVER_KEY=$(existing KNOWLECTIVE_SERVER_KEY)
if [ -n "$KNOWLECTIVE_SERVER_KEY" ] && valid_server_key "$KNOWLECTIVE_SERVER_KEY"; then
  note "Keeping the current key (changing it would make the data unreadable; rotate it with pnpm rotate-server-key)."
else
  ask_choice KEY_CHOICE 1 "Generate a new one (new installation)" "Enter an existing key (moving or restoring)"
  if [ "$KEY_CHOICE" = 1 ]; then
    KNOWLECTIVE_SERVER_KEY=$(rand_base64_32)
    note "Generated a key."
  else
    while :; do
      ask_secret KNOWLECTIVE_SERVER_KEY "Server key (input hidden)"
      valid_server_key "$KNOWLECTIVE_SERVER_KEY" && break
      info "Wrong format (32 bytes in base64, e.g. the output of openssl rand -base64 32)."
    done
  fi
fi

# ---- File storage ------------------------------------------------------------

section "File storage (attachments)"
info "Where attached files are kept (encrypted by the app either way)."
# The bundled one unless the current settings are without it. Settings from
# before this question (keys, but no bundled-storage profile) used it too.
default_storage=1
if [ "$(existing KNOWLECTIVE_INSTALL_STORAGE)" = aws-instance-profile ]; then
  default_storage=3
elif [ -f "$ENV_FILE" ] && [ -z "$(existing SEAWEEDFS_ACCESS_KEY)" ]; then
  default_storage=2
fi
ask_choice STORAGE_CHOICE "$default_storage" \
  "The bundled SeaweedFS (runs in a container on this server)" \
  "An S3-compatible storage of your own with an access key (AWS S3, Cloudflare R2, MinIO, …; set in the admin console)" \
  "AWS S3 with this EC2 instance's IAM role (instance profile; no key stored, AWS's recommendation)"
SEAWEEDFS_ACCESS_KEY=""
SEAWEEDFS_SECRET_KEY=""
# What the instance metadata says (choice 3): the region, the instance and its role.
EC2_REGION=""
EC2_INSTANCE_ID=""
if [ "$STORAGE_CHOICE" = 3 ]; then
  # IMDSv2 from this server (not through a proxy: the address is link-local).
  imds() {
    local token
    command -v curl >/dev/null 2>&1 || return 1
    token=$(curl -fsS --noproxy '*' --max-time 2 -X PUT http://169.254.169.254/latest/api/token \
      -H "X-aws-ec2-metadata-token-ttl-seconds: 60" 2>/dev/null) || return 1
    curl -fsS --noproxy '*' --max-time 2 -H "X-aws-ec2-metadata-token: $token" "http://169.254.169.254/latest/$1" 2>/dev/null
  }
  if EC2_INSTANCE_ID=$(imds meta-data/instance-id); then
    EC2_REGION=$(imds meta-data/placement/region || true)
    if role=$(imds meta-data/iam/security-credentials/) && [ -n "$role" ]; then
      info "${GREEN}EC2 instance $EC2_INSTANCE_ID (${EC2_REGION:-region unknown}), IAM role: ${role%%$'\n'*}.${RESET}"
      note "Let the role read, write and delete objects in the bucket (s3:GetObject, s3:PutObject, s3:DeleteObject"
      note "on arn:aws:s3:::<bucket>/*, and s3:ListBucket on the bucket)."
    else
      warn "This EC2 instance has no IAM role. Attach one (an instance profile) that can use the bucket."
    fi
  else
    EC2_INSTANCE_ID=""
    if command -v curl >/dev/null 2>&1; then
      warn "The EC2 instance metadata didn't answer: this doesn't look like an EC2 instance (or IMDS is off)."
    else
      warn "curl isn't installed, so whether this is an EC2 instance with a role couldn't be checked."
    fi
    ask_yes_no "Continue" n || { info "Cancelled."; exit 1; }
  fi
  note "The app runs in a container, which is one more hop from the instance metadata: its PUT response hop"
  note "limit has to be 2 or more (the default for many instances is 1). It's checked once the app is running."
  # Behind a proxy, reach AWS directly (S3 through the VPC's gateway endpoint), not through the proxy.
  if [ -n "$PROXY_URL" ]; then
    case ",$NO_PROXY_VALUE," in
      *,.amazonaws.com,* | *,amazonaws.com,* | *,\*.amazonaws.com,*) ;;
      *)
        NO_PROXY_VALUE="${NO_PROXY_VALUE:+$NO_PROXY_VALUE,}.amazonaws.com"
        note "Added .amazonaws.com to the hosts reached without the proxy (S3 is reached directly)."
        ;;
    esac
  fi
fi
if [ "$STORAGE_CHOICE" = 1 ]; then
  COMPOSE_PROFILES="${COMPOSE_PROFILES:+$COMPOSE_PROFILES,}bundled-storage"
  # Its credentials: nobody needs to choose them, so they're generated.
  SEAWEEDFS_ACCESS_KEY=$(existing SEAWEEDFS_ACCESS_KEY)
  SEAWEEDFS_SECRET_KEY=$(existing SEAWEEDFS_SECRET_KEY)
  [ -n "$SEAWEEDFS_ACCESS_KEY" ] || SEAWEEDFS_ACCESS_KEY=$(rand_hex 16)
  [ -n "$SEAWEEDFS_SECRET_KEY" ] || SEAWEEDFS_SECRET_KEY=$(rand_hex 32)
else
  note "After the first-time setup, set it under Files → File storage in the admin console. Until then, files can't be attached."
  if [ -n "$(existing SEAWEEDFS_ACCESS_KEY)" ]; then
    warn "The bundled storage won't run any more. Files kept in it are unreachable unless the admin console"
    warn "already points to your own storage with those files copied over (README: moving file storage)."
    ask_yes_no "Continue" n || { info "Cancelled."; exit 1; }
  fi
fi

# ---- Serving -----------------------------------------------------------------

section "Network"
info "Serve the app to others through a reverse proxy (Caddy, nginx, etc.)."
info "Keep 127.0.0.1 when the proxy runs on this server. If it's on another machine, enter this server's address"
info "the proxy connects to (e.g. 10.0.0.5; 0.0.0.0 = every address; IPv6 in brackets, e.g. [::])."
default_bind=$(existing KNOWLECTIVE_BIND); default_bind=${default_bind:-127.0.0.1}
while :; do
  ask KNOWLECTIVE_BIND "Address to listen on" "$default_bind"
  if ! valid_bind "$KNOWLECTIVE_BIND"; then
    info "Enter an IPv4 address (e.g. 127.0.0.1), or an IPv6 one in brackets (e.g. [::1])."
    continue
  fi
  [ "$KNOWLECTIVE_BIND" = 127.0.0.1 ] && break
  warn "Let only the reverse proxy reach this port (a firewall). Whoever reaches the app directly can fake"
  warn "X-Forwarded-For, which the login rate limits and the IP restrictions rely on."
  ask_yes_no "Listen on $KNOWLECTIVE_BIND" y && break
done
default_port=$(existing KNOWLECTIVE_PORT); default_port=${default_port:-3000}
while :; do
  ask KNOWLECTIVE_PORT "Port to listen on" "$default_port"
  valid_port "$KNOWLECTIVE_PORT" && break
  info "Enter a number from 1 to 65535."
done
default_hops=$(existing KNOWLECTIVE_TRUSTED_PROXY_HOPS); default_hops=${default_hops:-1}
while :; do
  ask KNOWLECTIVE_TRUSTED_PROXY_HOPS "Number of reverse proxies in front of the app (2 for CDN → nginx)" "$default_hops"
  [[ "$KNOWLECTIVE_TRUSTED_PROXY_HOPS" =~ ^[1-9][0-9]*$ ]] && break
  info "Enter a number of 1 or more."
done
# Sub-path (may be empty). The previous value is the default; - removes it.
default_base=$(existing KNOWLECTIVE_BASE_PATH)
info "If the reverse proxy serves the app under a sub-path, like https://example.com/knowlective/, enter that path (e.g. /knowlective)."
info "If it's served at the root (https://knowlective.example.com/), just press Enter."
while :; do
  if [ -n "$default_base" ]; then
    ask KNOWLECTIVE_BASE_PATH "Sub-path (- for none)" "$default_base"
    [ "$KNOWLECTIVE_BASE_PATH" = "-" ] && KNOWLECTIVE_BASE_PATH=""
  else
    ask KNOWLECTIVE_BASE_PATH "Sub-path (empty for none)"
  fi
  KNOWLECTIVE_BASE_PATH=${KNOWLECTIVE_BASE_PATH%/}
  [ -z "$KNOWLECTIVE_BASE_PATH" ] && break
  [[ "$KNOWLECTIVE_BASE_PATH" =~ ^(/[A-Za-z0-9._~-]+)+$ ]] && break
  info "Enter an alphanumeric path starting with / (e.g. /knowlective, /tools/knowlective)."
done

section "Other"
default_tz=$(existing TZ); default_tz=${default_tz:-Asia/Tokyo}
while :; do
  ask TZ_VALUE "Time zone (for dates in the admin console)" "$default_tz"
  [[ "$TZ_VALUE" =~ ^[A-Za-z0-9_+/-]+$ ]] && break
  info "Enter it like Asia/Tokyo."
done
info "If you serve a modified knowlective, enter the URL of the modified source code (AGPL-3.0)."
url_pattern='^https?://[^[:space:]'"'"'"]+$'
while :; do
  ask KNOWLECTIVE_SOURCE_URL "Source code URL (empty for the official repository)" "$(existing KNOWLECTIVE_SOURCE_URL)"
  if [ -z "$KNOWLECTIVE_SOURCE_URL" ] || [[ "$KNOWLECTIVE_SOURCE_URL" =~ $url_pattern ]]; then break; fi
  info "Enter a URL starting with http:// or https://."
done

# ---- Review and write --------------------------------------------------------

section "Review"
if [ "$DB_CHOICE" = 1 ]; then
  info "Database        : bundled PostgreSQL (password $(mask "$POSTGRES_PASSWORD"))"
else
  info "Database        : $(display_url "$DATABASE_URL")"
fi
case "$VECTOR_CHOICE" in
  1) info "Semantic search : on (bundled vector database)" ;;
  2) info "Semantic search : on ($(display_url "$VECTOR_DATABASE_URL"))" ;;
  *) info "Semantic search : off" ;;
esac
NODE_EXTRA_CA_CERTS_VALUE=$(db_ca_setting)
if [ -n "$NODE_EXTRA_CA_CERTS_VALUE" ]; then
  info "Database CA     : $CA_DIR/${NODE_EXTRA_CA_CERTS_VALUE#"$CA_MOUNT"/}"
fi
info "Proxy           : $([ -n "$PROXY_URL" ] && printf '%s (not for %s)' "$(display_url "$PROXY_URL")" "$NO_PROXY_VALUE" || echo "none")"
info "Server key      : $(mask "$KNOWLECTIVE_SERVER_KEY")"
case "$STORAGE_CHOICE" in
  1) info "File storage    : bundled SeaweedFS (credentials generated)" ;;
  2) info "File storage    : your own S3 with an access key (set in the admin console after setup)" ;;
  3) info "File storage    : AWS S3 with the EC2 instance profile (set in the admin console after setup)" ;;
esac
info "Listens on      : ${KNOWLECTIVE_BIND}:${KNOWLECTIVE_PORT}"
info "Proxy hops      : ${KNOWLECTIVE_TRUSTED_PROXY_HOPS}"
info "Sub-path        : ${KNOWLECTIVE_BASE_PATH:-(none; served at the root)}"
info "Time zone       : ${TZ_VALUE}"
info "Source code URL : ${KNOWLECTIVE_SOURCE_URL:-(the official repository)}"
echo
ask_yes_no "Write $ENV_FILE with these values" y || { info "Cancelled (nothing written)."; exit 0; }

if [ -f "$ENV_FILE" ]; then
  backup="$ENV_FILE.bak.$(date +%Y%m%d%H%M%S)"
  cp -p "$ENV_FILE" "$backup"
  chmod 600 "$backup" 2>/dev/null || true
  note "Kept the old file as $backup."
fi

(
  umask 077
  {
    echo "# knowlective production settings (written by install.sh: $(date '+%Y-%m-%d %H:%M:%S'))"
    profile_note=""
    IFS=',' read -r -a profile_list <<< "$COMPOSE_PROFILES"
    for p in "${profile_list[@]}"; do [ -n "$p" ] && profile_note+=" --profile $p"; done
    echo "# $ENGINE compose -f $COMPOSE_FILE_NAME --env-file $ENV_FILE$profile_note up -d --build"
    echo "# Contains secrets. Don't share or commit it; back it up somewhere safe."
    echo
    if [ -n "$COMPOSE_PROFILES" ]; then
      echo "# Bundled services to run (bundled-db: PostgreSQL, bundled-vectordb: the semantic search database, bundled-storage: SeaweedFS for files)"
      echo "COMPOSE_PROFILES='$COMPOSE_PROFILES'"
    fi
    if [ "$DB_CHOICE" = 1 ]; then
      echo "# The bundled PostgreSQL"
      echo "POSTGRES_PASSWORD='$POSTGRES_PASSWORD'"
    else
      echo "# A PostgreSQL of your own"
      echo "DATABASE_URL='$DATABASE_URL'"
    fi
    if [ -n "$VECTORDB_PASSWORD" ]; then
      echo "# Semantic search (the bundled vector database)"
      echo "VECTORDB_PASSWORD='$VECTORDB_PASSWORD'"
    elif [ -n "$VECTOR_DATABASE_URL" ]; then
      echo "# Semantic search (a PostgreSQL of your own with pgvector)"
      echo "VECTOR_DATABASE_URL='$VECTOR_DATABASE_URL'"
    fi
    if [ -n "$NODE_EXTRA_CA_CERTS_VALUE" ]; then
      echo "# The CA of the database's certificate (in $CA_DIR; the app verifies it over SSL)"
      echo "NODE_EXTRA_CA_CERTS='$NODE_EXTRA_CA_CERTS_VALUE'"
    fi
    echo
    echo "KNOWLECTIVE_SERVER_KEY='$KNOWLECTIVE_SERVER_KEY'"
    if [ "$STORAGE_CHOICE" = 1 ]; then
      echo "# The bundled file storage (SeaweedFS)"
      echo "SEAWEEDFS_ACCESS_KEY='$SEAWEEDFS_ACCESS_KEY'"
      echo "SEAWEEDFS_SECRET_KEY='$SEAWEEDFS_SECRET_KEY'"
    fi
    echo
    if [ "$KNOWLECTIVE_BIND" != 127.0.0.1 ]; then
      echo "# Not only this server: let only the reverse proxy reach this port"
      echo "KNOWLECTIVE_BIND='$KNOWLECTIVE_BIND'"
    fi
    echo "KNOWLECTIVE_PORT='$KNOWLECTIVE_PORT'"
    echo "KNOWLECTIVE_TRUSTED_PROXY_HOPS='$KNOWLECTIVE_TRUSTED_PROXY_HOPS'"
    if [ -n "$KNOWLECTIVE_BASE_PATH" ]; then
      echo "KNOWLECTIVE_BASE_PATH='$KNOWLECTIVE_BASE_PATH'"
    fi
    echo "TZ='$TZ_VALUE'"
    if [ -n "$PROXY_URL" ]; then
      echo "# The proxy to the outside: for the image build and the app (the Docker daemon has its own)"
      echo "HTTP_PROXY='$PROXY_URL'"
      echo "HTTPS_PROXY='$PROXY_URL'"
      echo "NO_PROXY='$NO_PROXY_VALUE'"
    fi
    if [ -n "$KNOWLECTIVE_SOURCE_URL" ]; then
      echo "KNOWLECTIVE_SOURCE_URL='$KNOWLECTIVE_SOURCE_URL'"
    fi
    if [ "$STORAGE_CHOICE" = 3 ]; then
      echo "# Only for install.sh (the default when run again): S3 with the EC2 instance profile"
      echo "KNOWLECTIVE_INSTALL_STORAGE='aws-instance-profile'"
    fi
  } > "$ENV_FILE"
)
chmod 600 "$ENV_FILE" 2>/dev/null || true
info "${GREEN}Wrote $ENV_FILE.${RESET}"
warn "Back up $ENV_FILE (KNOWLECTIVE_SERVER_KEY above all) somewhere safe."

# ---- Start -------------------------------------------------------------------

# The profiles as arguments too: podman-compose doesn't read COMPOSE_PROFILES
# from the env file (Docker does; both take --profile).
PROFILE_ARGS=()
IFS=',' read -r -a profile_list <<< "$COMPOSE_PROFILES"
for p in "${profile_list[@]}"; do
  [ -n "$p" ] && PROFILE_ARGS+=(--profile "$p")
done
COMPOSE=("${ENGINE_COMPOSE[@]}" -f "$COMPOSE_FILE_NAME" --env-file "$ENV_FILE" "${PROFILE_ARGS[@]}")

section "Start"
if ! ask_yes_no "Build the image and start (takes a few minutes the first time)" y; then
  info "Start it later with:"
  info "  ${COMPOSE[*]} up -d --build"
  exit 0
fi

"${COMPOSE[@]}" up -d --build

info "Waiting for it to start (including database migrations)…"
# The app's own health check over HTTP when curl is there (the same for both
# engines: Podman only runs container health checks where systemd timers
# can), else the container's health status.
health_url="http://$(local_host "$KNOWLECTIVE_BIND"):${KNOWLECTIVE_PORT}${KNOWLECTIVE_BASE_PATH}/api/health"
# (podman-compose's ps takes no service name: found by its labels then.)
app_id=$("${COMPOSE[@]}" ps -q app 2>/dev/null) || app_id=""
[ -n "$app_id" ] || app_id=$("$ENGINE" ps -aq --filter label=com.docker.compose.project=knowlective-prod \
  --filter label=com.docker.compose.service=app 2>/dev/null | head -n 1)
status=""
for _ in $(seq 1 60); do
  if command -v curl >/dev/null 2>&1; then
    # Never through the proxy: the address is this server's (the bound address
    # may not be in NO_PROXY).
    if curl -fsS --noproxy '*' -o /dev/null --max-time 5 "$health_url" 2>/dev/null; then
      status=healthy
    else
      status=$("$ENGINE" inspect -f '{{.State.Status}}' "$app_id" 2>/dev/null || echo unknown)
    fi
  else
    status=$("$ENGINE" inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$app_id" 2>/dev/null || echo unknown)
  fi
  case "$status" in
    healthy) break ;;
    exited|dead) break ;;
  esac
  sleep 5
done

if [ "$status" != healthy ]; then
  warn "Couldn't confirm it started (status: $status). Check the logs:"
  "${COMPOSE[@]}" logs --tail 40 app >&2 || true
  exit 1
fi

# The instance profile from inside the app's container: one more hop than
# from this server, so the metadata's PUT response hop limit must be 2 or more.
# (Node's fetch ignores HTTP(S)_PROXY: the link-local address is reached directly.)
IMDS_FROM_APP=""
if [ "$STORAGE_CHOICE" = 3 ]; then
  info "Checking that the app's container reaches the instance metadata…"
  if "${COMPOSE[@]}" exec -T app node -e "fetch('http://169.254.169.254/latest/api/token', { method: 'PUT', headers: { 'X-aws-ec2-metadata-token-ttl-seconds': '60' }, signal: AbortSignal.timeout(3000) }).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" >/dev/null 2>&1; then
    IMDS_FROM_APP=ok
    info "${GREEN}It does: the instance profile can be used.${RESET}"
  else
    IMDS_FROM_APP=no
    warn "The app's container can't reach the instance metadata, so the instance profile can't be used yet."
    warn "Raise the PUT response hop limit to 2 (from a machine with the AWS CLI and permission to do it):"
    warn "  aws ec2 modify-instance-metadata-options --instance-id ${EC2_INSTANCE_ID:-<instance id>}${EC2_REGION:+ --region $EC2_REGION} --http-put-response-hop-limit 2 --http-endpoint enabled"
    warn "(no restart needed), then use \"Test the connection\" under Files → File storage in the admin console."
  fi
fi

section "Done"
info "${GREEN}knowlective is running (${KNOWLECTIVE_BIND}:${KNOWLECTIVE_PORT}).${RESET}"
info "Next steps:"
info "  1. Have the reverse proxy forward your public domain to $(local_host "$KNOWLECTIVE_BIND"):${KNOWLECTIVE_PORT}"
info "     (pass the /collab WebSocket too, and send X-Forwarded-For and X-Forwarded-Proto)"
info "  2. Open https://<your domain>/ and do the first-time setup (set the master password)"
if [ "$STORAGE_CHOICE" = 2 ]; then
  info "  3. In the admin console (/admin), set your S3 storage under Files → File storage"
elif [ "$STORAGE_CHOICE" = 3 ]; then
  info "  3. In the admin console (/admin), under Files → File storage: choose \"EC2 instance profile\" as the"
  info "     authentication, with the endpoint https://s3.${EC2_REGION:-<region>}.amazonaws.com and your bucket"
  [ "$IMDS_FROM_APP" = no ] && info "     (after raising the hop limit, above)"
else
  info "  3. Back up the file storage (volume knowlective-prod_seaweedfs_data) with the database"
fi
info "  4. Back up $ENV_FILE"
if [ "$DB_CHOICE" = 1 ]; then
  info "  5. Back up the database encryption keys (volume knowlective-prod_postgres_tde_keys) separately from the data"
  info "     (without them the database can't be read)"
fi
if [ "$ENGINE" = podman ]; then
  info "Podman: to start it again after the server restarts, enable the restart service"
  info "  (rootless: systemctl --user enable --now podman-restart.service; loginctl enable-linger \"$USER\")"
fi
info "Logs: ${COMPOSE[*]} logs -f app"
