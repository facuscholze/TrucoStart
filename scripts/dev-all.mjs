import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/**
 * `pnpm dev:all -- --dry-run` llega acá con el separador `--` como primer argumento.
 * Sin este filtro, `--` queda en el set y nada se rompe, pero si alguien escribe
 * `pnpm dev:all -- --skip-docker` desde una shell que reordena argumentos el flag
 * puede quedar después del separador. Se ignoran los separadores y se aceptan
 * también las formas `--flag=valor` que no usamos, sin dejar de ser tolerante.
 */
const args = new Set(process.argv.slice(2).filter((arg) => arg !== '--'));
const skipDocker = args.has('--skip-docker');
const skipSeed = args.has('--skip-seed');
const dryRun = args.has('--dry-run');

/**
 * Resuelve cómo invocar pnpm desde los subprocesos de este orquestador.
 *
 * El problema en Windows: `pnpm` es un shim `pnpm.cmd`, y `spawnSync('pnpm', ...)` sin
 * `shell: true` **no** resuelve `.cmd`, así que falla con `ENOENT` aunque pnpm funcione
 * perfecto en la terminal. (Reproducido también en Linux sacando pnpm del PATH.)
 *
 * Se prueban, en orden:
 *   1. `npm_execpath`, que pnpm inyecta al correr un script de `package.json` y que
 *      apunta al `.cjs`/`.js` real del CLI. Se ejecuta con el Node actual
 *      (`node pnpm.cjs ...`), sin depender del PATH ni del escapado de rutas con
 *      espacios (`C:\Users\Nombre Apellido\...`).
 *   2. Los shims de corepack/npm globales conocidos, también vía el Node actual.
 *   3. El comando `pnpm` pelado, último recurso (Linux/macOS, o Windows con pnpm en PATH).
 *
 * En Windows, además, se usa `shell: true` **solo** como último recurso para `.cmd`,
 * porque es la única forma en que Node ejecuta un batch.
 */
function resolvePnpmInvocation() {
  const candidates = [];

  const execPath = process.env['npm_execpath'];
  if (execPath && /\.(c?js|mjs)$/i.test(execPath) && existsSync(execPath)) {
    candidates.push({ cmd: process.execPath, baseArgs: [execPath], requiresShell: false });
  }

  // corepack y las instalaciones globales de npm dejan el CLI en ubicaciones estables.
  const nodeDir = path.dirname(process.execPath);
  const knownClis = [
    path.join(nodeDir, 'node_modules', 'corepack', 'dist', 'pnpm.js'),
    path.join(nodeDir, '..', 'lib', 'node_modules', 'corepack', 'dist', 'pnpm.js'),
  ];
  for (const cli of knownClis) {
    if (candidates.length === 0 && existsSync(cli)) {
      candidates.push({ cmd: process.execPath, baseArgs: [cli], requiresShell: false });
    }
  }

  const isWindows = process.platform === 'win32';
  candidates.push({
    cmd: isWindows ? 'pnpm.cmd' : 'pnpm',
    baseArgs: [],
    requiresShell: isWindows,
  });

  return { candidates, isWindows };
}

const pnpmResolution = resolvePnpmInvocation();

/**
 * Elige, la primera vez que se usa, el primer candidato que responde `--version`.
 * Se cachea: no tiene sentido sondear pnpm tres veces por corrida.
 */
let pnpmCommand = null;
function getPnpmCommand() {
  if (pnpmCommand) return pnpmCommand;
  for (const candidate of pnpmResolution.candidates) {
    const probe = spawnSync(candidate.cmd, [...candidate.baseArgs, '--version'], {
      cwd: rootDir,
      stdio: 'ignore',
      shell: candidate.requiresShell,
      timeout: 30_000,
    });
    if (!probe.error && probe.status === 0) {
      pnpmCommand = candidate;
      return pnpmCommand;
    }
  }
  pnpmCommand = pnpmResolution.candidates[0];
  return pnpmCommand;
}

function pnpmArgs(cmdArgs) {
  return [...getPnpmCommand().baseArgs, ...cmdArgs];
}

function parseDotEnvFile(filePath) {
  const vars = {};
  if (!existsSync(filePath)) return vars;
  const content = readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    vars[key] = val;
  }
  return vars;
}

function waitForTcpPort(host, port, timeoutMs = 45_000) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = net.createConnection({ host, port });
      socket.once('connect', () => {
        socket.destroy();
        resolve();
      });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() - startedAt >= timeoutMs) {
          reject(new Error(`Timeout esperando puerto TCP ${host}:${port}`));
          return;
        }
        setTimeout(attempt, 500);
      });
    };
    attempt();
  });
}

function runStepSync(label, cmd, cmdArgs, env, useShell = false) {
  process.stdout.write(`\n\x1b[36m▶ ${label}\x1b[0m (${cmd} ${cmdArgs.join(' ')})\n`);
  if (dryRun) return;
  const res = spawnSync(cmd, cmdArgs, {
    cwd: rootDir,
    env,
    stdio: 'inherit',
    shell: useShell,
  });
  if (res.error) {
    // Un ENOENT significa que ni siquiera se pudo lanzar el proceso: el mensaje por
    // defecto de Node (`spawnSync pnpm ENOENT`) no dice qué hacer al respecto.
    process.stderr.write(
      `\x1b[31m✖ No se pudo ejecutar "${cmd}" para el paso "${label}": ${res.error.message}\x1b[0m\n` +
        '\x1b[33m  Solución: instalá pnpm (npm install -g pnpm@9.15.9) y volvé a intentar; si lo tenés\n' +
        '  instalado, ejecutá este comando desde la terminal de pnpm, no desde otra shell.\x1b[0m\n',
    );
    process.exit(1);
  }
  if (res.status !== 0) {
    process.stderr.write(`\x1b[31m✖ Falló el paso "${label}" (código ${res.status ?? 1})\x1b[0m\n`);
    process.exit(res.status ?? 1);
  }
}

function spawnPrefixedService(name, colorCode, cmd, cmdArgs, env, useShell = false) {
  const child = spawn(cmd, cmdArgs, {
    cwd: rootDir,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: useShell,
  });

  const prefix = `\x1b[${colorCode}m[${name}]\x1b[0m `;
  const pipeLines = (stream, target) => {
    let buffer = '';
    stream.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        target.write(`${prefix}${line}\n`);
      }
    });
    stream.on('end', () => {
      if (buffer.length > 0) target.write(`${prefix}${buffer}\n`);
    });
  };

  pipeLines(child.stdout, process.stdout);
  pipeLines(child.stderr, process.stderr);
  return child;
}

/**
 * Comprueba que las dependencias estén instaladas antes de levantar nada.
 *
 * Cuando `node_modules` falta, el primer paso que falla es el build de los paquetes
 * compartidos y el único indicio es un `WARN Local package.json exists, but node_modules
 * missing` de pnpm, que aparece *después* de varios minutos de descargar imágenes Docker
 * y no dice qué hacer. Fallar acá, antes de Docker, ahorra ese recorrido.
 */
function assertDependenciesInstalled() {
  // Se comprueba un binario que el arranque realmente necesita (tsup compila los
  // paquetes compartidos) en vez de la mera existencia de la carpeta: un
  // `node_modules` creado a medias por una instalación interrumpida también deja
  // el arranque roto, y ese caso merece el mismo mensaje.
  const requiredBinaries = [
    path.join(rootDir, 'node_modules', '.bin', 'tsup'),
    path.join(rootDir, 'node_modules', '.bin', 'turbo'),
  ];
  const hasRootModules = existsSync(path.join(rootDir, 'node_modules'));
  if (hasRootModules && requiredBinaries.some((bin) => existsSync(bin))) return;

  process.stderr.write(
    '\x1b[31m✖ Faltan las dependencias del monorepo (node_modules).\x1b[0m\n' +
      '\x1b[33m  Ejecutá primero:\n' +
      '    pnpm install\n' +
      '  y volvé a correr `pnpm dev:all`.\x1b[0m\n',
  );
  process.exit(1);
}

async function main() {
  const envExamplePath = path.join(rootDir, '.env.example');
  const envPath = path.join(rootDir, '.env');

  if (!dryRun) assertDependenciesInstalled();

  if (!existsSync(envPath) && existsSync(envExamplePath)) {
    process.stdout.write('\x1b[33mℹ No se encontró .env; copiando .env.example -> .env\x1b[0m\n');
    if (!dryRun) {
      copyFileSync(envExamplePath, envPath);
    }
  }

  const fileVars = parseDotEnvFile(existsSync(envPath) ? envPath : envExamplePath);
  const childEnv = {
    ...fileVars,
    ...process.env,
  };

  if (!skipDocker) {
    runStepSync(
      'Levantando PostgreSQL 16 y Redis 7 con Docker Compose',
      'docker',
      ['compose', 'up', '-d'],
      childEnv,
    );
  }

  const pgPort = Number(childEnv.POSTGRES_PORT ?? 5432);
  const redisPort = Number(childEnv.REDIS_PORT ?? 6379);

  if (!dryRun) {
    process.stdout.write(
      `\x1b[36m▶ Verificando disponibilidad TCP de PostgreSQL (:${pgPort}) y Redis (:${redisPort})...\x1b[0m\n`,
    );
    try {
      await Promise.all([
        waitForTcpPort('127.0.0.1', pgPort),
        waitForTcpPort('127.0.0.1', redisPort),
      ]);
    } catch {
      // Un stack trace crudo de Node acá no dice nada útil: lo que el usuario necesita
      // saber es qué puerto quedó cerrado y cuál es la causa más probable.
      const hints = skipDocker
        ? 'Estás usando --skip-docker: verificá que PostgreSQL y Redis estén corriendo y escuchando\n' +
          `  en los puertos ${pgPort} y ${redisPort} (o quitá --skip-docker para levantarlos con Docker).`
        : 'Docker Compose arrancó los contenedores pero los puertos no responden todavía.\n' +
          '  Revisá `docker compose ps` y los logs con `docker compose logs postgres redis`.\n' +
          '  Si el puerto está ocupado por otro PostgreSQL/Redis local, cambiá POSTGRES_PORT o\n' +
          '  REDIS_PORT en .env.';
      process.stderr.write(
        `\x1b[31m✖ No se pudo conectar a PostgreSQL (:${pgPort}) y Redis (:${redisPort}).\x1b[0m\n` +
          `\x1b[33m  ${hints}\x1b[0m\n`,
      );
      process.exit(1);
    }
  }

  runStepSync(
    'Compilando paquetes compartidos (@truco/engine, @truco/shared, @truco/ui)',
    getPnpmCommand().cmd,
    pnpmArgs([
      '--filter',
      '@truco/engine',
      '--filter',
      '@truco/shared',
      '--filter',
      '@truco/ui',
      'run',
      'build',
    ]),
    childEnv,
    getPnpmCommand().requiresShell,
  );

  runStepSync(
    'Ejecutando migraciones SQL en PostgreSQL',
    getPnpmCommand().cmd,
    pnpmArgs(['--filter', '@truco/api', 'run', 'db:migrate']),
    childEnv,
    getPnpmCommand().requiresShell,
  );

  if (!skipSeed) {
    runStepSync(
      'Cargando usuarios de prueba para desarrollo local (db:seed:dev)',
      getPnpmCommand().cmd,
      pnpmArgs(['--filter', '@truco/api', 'run', 'db:seed:dev']),
      childEnv,
      getPnpmCommand().requiresShell,
    );
  }

  process.stdout.write(
    '\n\x1b[32m✔ Entorno listo. Iniciando API (:3001), Game Server (:3002) y Web PWA (:5173)...\x1b[0m\n',
  );

  if (dryRun) {
    process.stdout.write('\x1b[32m✔ Modo --dry-run verificado correctamente.\x1b[0m\n');
    return;
  }

  const children = [
    spawnPrefixedService(
      'api',
      '35',
      getPnpmCommand().cmd,
      pnpmArgs(['--filter', '@truco/api', 'run', 'dev']),
      childEnv,
      getPnpmCommand().requiresShell,
    ),
    spawnPrefixedService(
      'game-server',
      '33',
      getPnpmCommand().cmd,
      pnpmArgs(['--filter', '@truco/game-server', 'run', 'dev']),
      childEnv,
      getPnpmCommand().requiresShell,
    ),
    spawnPrefixedService(
      'web',
      '32',
      getPnpmCommand().cmd,
      pnpmArgs(['--filter', '@truco/web', 'run', 'dev']),
      childEnv,
      getPnpmCommand().requiresShell,
    ),
  ];

  let shuttingDown = false;
  const shutdownAll = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    process.stdout.write(`\n\x1b[33m⏹ Deteniendo servicios (${signal})...\x1b[0m\n`);
    for (const c of children) {
      if (!c.killed) c.kill('SIGTERM');
    }
    setTimeout(() => process.exit(0), 800).unref();
  };

  process.once('SIGINT', () => shutdownAll('SIGINT'));
  process.once('SIGTERM', () => shutdownAll('SIGTERM'));

  for (const c of children) {
    c.on('exit', (code) => {
      if (!shuttingDown && code && code !== 0) {
        process.stderr.write(
          `\x1b[31m✖ Un servicio terminó inesperadamente (código ${code}). Cerrando...\x1b[0m\n`,
        );
        shutdownAll('CHILD_EXIT');
        process.exitCode = code;
      }
    });
  }
}

void main();
