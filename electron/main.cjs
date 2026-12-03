const {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  shell,
  dialog,
  protocol,
} = require('electron');
let autoUpdater = null;
try {
  autoUpdater = require('electron-updater').autoUpdater;
} catch {
  // autoUpdater is only active in packaged desktop mode
}
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const nodeFs = require('node:fs');
const { Readable } = require('node:stream');
const path = require('node:path');

// Register custom protocol for high-performance hardware-accelerated local video playback
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'local-video',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: true,
    },
  },
]);

const {
  migrateV3ToV4,
  DEFAULT_SUPPORTED_SCHEMA_VERSION,
} = require('./migrations/v4.cjs');

let mainWindow;
let currentAnalyzerProcess = null;

const RELEASES_LATEST_URL =
  'https://github.com/gabrielphilipus/kring-vlr/releases/latest';
const RELEASES_LATEST_API_URL =
  'https://api.github.com/repos/gabrielphilipus/kring-vlr/releases/latest';

function isNewerVersion(remoteVersion, currentVersion) {
  const parse = (v) => {
    const clean = String(v || '')
      .trim()
      .replace(/^v/i, '')
      .split('-')[0];
    if (!/^\d+(\.\d+)*$/.test(clean)) return null;
    const parts = clean.split('.').map((n) => Number(n));
    while (parts.length < 3) parts.push(0);
    return parts.slice(0, 3);
  };
  const r = parse(remoteVersion);
  const c = parse(currentVersion);
  if (!r || !c) return false;
  for (let i = 0; i < 3; i += 1) {
    if (r[i] > c[i]) return true;
    if (r[i] < c[i]) return false;
  }
  return false;
}

async function fetchLatestGithubRelease() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(RELEASES_LATEST_API_URL, {
      headers: {
        'User-Agent': 'kring-vlr',
        Accept: 'application/vnd.github+json',
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    const version = String(data?.tag_name || '')
      .trim()
      .replace(/^v/i, '');
    if (!version) return null;
    return {
      version,
      releaseUrl: data?.html_url || RELEASES_LATEST_URL,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function stripUtf8Bom(str) {
  if (typeof str === 'string' && str.charCodeAt(0) === 0xfeff) {
    return str.slice(1);
  }
  return str;
}

function getDataDir() {
  if (!app.isPackaged && process.env.KRING_DATA_DIR) {
    return path.resolve(process.env.KRING_DATA_DIR);
  }
  return app.getPath('userData');
}

const dataFile = () => path.join(getDataDir(), 'kring-vlr-data.json');
const settingsFile = () => path.join(getDataDir(), 'settings.json');
const emptyData = () => ({
  vods: [],
  lineups: [],
  tactics: [],
  training: [],
  gameplans: [],
  schemaVersion: 4,
});
const seedFile = () =>
  path.join(
    app.getAppPath(),
    app.isPackaged ? 'dist' : 'public',
    'catalogs.json'
  );

let lastRotatingBackupTime = 0;
const ROTATING_BACKUP_INTERVAL_MS = 30 * 60 * 1000;
const MAX_ROTATING_BACKUPS = 7;

function getRotatingBackupName() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const MM = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const HH = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `kring-vlr-data.${yyyy}${MM}${dd}-${HH}${mm}.bak`;
}

async function rotateBackups() {
  const dir = getDataDir();
  try {
    const files = await fs.readdir(dir);
    const backupFiles = files
      .filter((f) => /^kring-vlr-data\.\d{8}-\d{4}\.bak$/.test(f))
      .map((f) => path.join(dir, f));

    if (backupFiles.length > MAX_ROTATING_BACKUPS) {
      const filesWithStats = await Promise.all(
        backupFiles.map(async (filePath) => {
          try {
            const stat = await fs.stat(filePath);
            return { filePath, mtime: stat.mtimeMs };
          } catch {
            return { filePath, mtime: 0 };
          }
        })
      );

      filesWithStats.sort((a, b) => b.mtime - a.mtime);
      const toDelete = filesWithStats.slice(MAX_ROTATING_BACKUPS);
      for (const item of toDelete) {
        try {
          await fs.unlink(item.filePath);
          console.info(
            '[rotateBackups] Backup antigo removido:',
            path.basename(item.filePath)
          );
        } catch (unlinkErr) {
          console.error(
            '[rotateBackups] Falha ao excluir backup antigo:',
            item.filePath,
            unlinkErr
          );
        }
      }
    }
  } catch (err) {
    console.error('[rotateBackups] Erro ao rotacionar backups:', err);
  }
}

async function createRotatingBackupIfNeeded(force = false) {
  const now = Date.now();
  if (!force && now - lastRotatingBackupTime < ROTATING_BACKUP_INTERVAL_MS) {
    return;
  }
  const file = dataFile();
  const dir = getDataDir();
  try {
    const content = await fs.readFile(file, 'utf8');
    const parsed = JSON.parse(stripUtf8Bom(content));
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.vods)) {
      const backupPath = path.join(dir, getRotatingBackupName());
      await fs.copyFile(file, backupPath);
      lastRotatingBackupTime = now;
      console.info(
        '[createRotatingBackup] Backup rotativo criado:',
        path.basename(backupPath)
      );
      await rotateBackups();
    }
  } catch (backupErr) {
    if (backupErr?.code !== 'ENOENT') {
      console.error(
        '[createRotatingBackup] Erro ao ler dados para backup rotativo:',
        backupErr
      );
    }
  }
}

async function findLatestValidBackup() {
  const dir = getDataDir();
  try {
    const files = await fs.readdir(dir);
    const candidates = files
      .filter(
        (f) =>
          f === 'kring-vlr-data.json.bak' ||
          /^kring-vlr-data\.\d{8}-\d{4}\.bak$/.test(f)
      )
      .map((f) => path.join(dir, f));

    if (!candidates.length) return null;

    const filesWithStats = await Promise.all(
      candidates.map(async (filePath) => {
        try {
          const stat = await fs.stat(filePath);
          return { filePath, mtime: stat.mtimeMs };
        } catch {
          return { filePath, mtime: 0 };
        }
      })
    );

    filesWithStats.sort((a, b) => b.mtime - a.mtime);

    for (const item of filesWithStats) {
      try {
        const content = await fs.readFile(item.filePath, 'utf8');
        if (content && content.trim().length > 0) {
          const parsed = JSON.parse(stripUtf8Bom(content));
          if (
            parsed &&
            typeof parsed === 'object' &&
            Array.isArray(parsed.vods)
          ) {
            return { filePath: item.filePath, parsed };
          }
        }
      } catch (readBackupErr) {
        console.error(
          '[findLatestValidBackup] Backup inválido ou ilegível:',
          item.filePath,
          readBackupErr
        );
      }
    }
  } catch (scanErr) {
    console.error(
      '[findLatestValidBackup] Erro ao listar diretório de backups:',
      scanErr
    );
  }
  return null;
}

async function loadCatalogSeed() {
  try {
    const rawSeed = await fs.readFile(seedFile(), 'utf8');
    const parsed = JSON.parse(stripUtf8Bom(rawSeed));
    return {
      maps: Array.isArray(parsed.maps) ? parsed.maps : [],
      agents: Array.isArray(parsed.agents) ? parsed.agents : [],
    };
  } catch {
    return { maps: [], agents: [] };
  }
}

async function createPreMigrationBackup(originalFilePath) {
  const dir = getDataDir();
  const baseName = 'kring-vlr-data.pre-migration-v4.bak';
  const targetPath = path.join(dir, baseName);

  try {
    const exists = await fs
      .access(targetPath)
      .then(() => true)
      .catch(() => false);

    if (exists) {
      // Se o backup base já existe, compara com o arquivo original atual
      const [origBuffer, backupBuffer] = await Promise.all([
        fs.readFile(originalFilePath),
        fs.readFile(targetPath),
      ]);

      if (origBuffer.equals(backupBuffer)) {
        // Cópia idêntica já preservada; não acumula backups repetidos
        console.info(
          '[migration] Backup pré-migração idêntico já existe. Não gerando duplicata.'
        );
        return targetPath;
      }

      // Se o arquivo original for diferente, salva com timestamp
      const timestampedPath = path.join(
        dir,
        `kring-vlr-data.pre-migration-v4.${Date.now()}.bak`
      );
      await fs.copyFile(originalFilePath, timestampedPath);
      console.info(
        `[migration] Backup pré-migração salvo em: ${path.basename(timestampedPath)}`
      );
      return timestampedPath;
    }

    await fs.copyFile(originalFilePath, targetPath);
    console.info(
      `[migration] Backup pré-migração salvo em: ${path.basename(targetPath)}`
    );
    return targetPath;
  } catch (err) {
    console.error('[migration] Falha ao criar backup pré-migração:', err);
    throw err;
  }
}

async function createPreImportBackup() {
  const file = dataFile();
  const dir = getDataDir();
  try {
    const exists = await fs
      .access(file)
      .then(() => true)
      .catch(() => false);
    if (!exists) return null;

    const now = new Date();
    const yyyy = now.getFullYear();
    const MM = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const HH = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const backupName = `kring-vlr-data.pre-import-${yyyy}${MM}${dd}-${HH}${mm}.bak`;
    let targetPath = path.join(dir, backupName);

    const alreadyExists = await fs
      .access(targetPath)
      .then(() => true)
      .catch(() => false);
    if (alreadyExists) {
      targetPath = path.join(
        dir,
        `kring-vlr-data.pre-import-${yyyy}${MM}${dd}-${HH}${mm}.${Date.now()}.bak`
      );
    }

    await fs.copyFile(file, targetPath);
    console.info(
      '[import] Backup pré-importação criado:',
      path.basename(targetPath)
    );
    return targetPath;
  } catch (err) {
    console.error('[import] Falha ao criar backup pré-importação:', err);
    return null;
  }
}

function formatDataPayload(parsed, seed = { maps: [], agents: [] }) {
  return {
    ...parsed,
    vods: Array.isArray(parsed?.vods) ? parsed.vods : [],
    lineups: Array.isArray(parsed?.lineups) ? parsed.lineups : [],
    tactics: Array.isArray(parsed?.tactics) ? parsed.tactics : [],
    training: Array.isArray(parsed?.training) ? parsed.training : [],
    gameplans: Array.isArray(parsed?.gameplans) ? parsed.gameplans : [],
    maps: Array.isArray(parsed?.maps) ? parsed.maps : seed.maps,
    agents: Array.isArray(parsed?.agents) ? parsed.agents : seed.agents,
    schemaVersion: 4,
  };
}

function migrateAndNormalize(rawData, seed) {
  const currentVersion = rawData?.schemaVersion;
  if (
    typeof currentVersion === 'number' &&
    currentVersion > DEFAULT_SUPPORTED_SCHEMA_VERSION
  ) {
    return {
      ok: false,
      reason: 'unsupported-version',
      currentVersion,
      error: `Versão de dados incompatível: o arquivo possui schemaVersion ${currentVersion}, mas este aplicativo suporta até a versão ${DEFAULT_SUPPORTED_SCHEMA_VERSION}.`,
    };
  }

  const needsMigration = !currentVersion || currentVersion < 4;
  const result = migrateV3ToV4(rawData, {
    catalogs: seed && seed.maps && seed.agents ? seed : undefined,
  });
  const migrated = result.migrated;
  const stats = needsMigration ? result.stats : null;

  const formatted = formatDataPayload(migrated, seed);
  return {
    ok: true,
    data: formatted,
    migratedV4: needsMigration,
    stats,
  };
}

let activeLoadDataPromise = null;

async function loadData() {
  if (activeLoadDataPromise) {
    return activeLoadDataPromise;
  }
  activeLoadDataPromise = (async () => {
    try {
      return await executeLoadData();
    } finally {
      activeLoadDataPromise = null;
    }
  })();
  return activeLoadDataPromise;
}

async function executeLoadData() {
  const file = dataFile();
  const seed = await loadCatalogSeed();

  let fileContent = null;
  let fileExists = true;

  try {
    fileContent = await fs.readFile(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') {
      fileExists = false;
    } else {
      console.error('[loadData] Erro ao acessar o arquivo de dados:', err);
    }
  }

  // 1. Arquivo principal não existe (ENOENT)
  if (!fileExists) {
    const backupCandidate = await findLatestValidBackup();
    if (backupCandidate) {
      console.warn(
        `[loadData] Arquivo principal ausente (ENOENT), mas backup válido encontrado: ${backupCandidate.filePath}`
      );
      const normalizedBackup = migrateAndNormalize(
        backupCandidate.parsed,
        seed
      );
      if (!normalizedBackup.ok) {
        return normalizedBackup;
      }

      // Se o backup recuperado precisou de migração ou estava sem o arquivo principal,
      // salvamos atomicamente o novo kring-vlr-data.json
      try {
        const temp = `${file}.tmp`;
        await fs.writeFile(
          temp,
          JSON.stringify(normalizedBackup.data, null, 2),
          'utf8'
        );
        await fs.rename(temp, file);
      } catch (saveRestoredErr) {
        console.error(
          '[loadData] Falha ao persistir dados recuperados do backup:',
          saveRestoredErr
        );
      }

      return {
        ok: true,
        recoveredFromBackup: true,
        backupSource: path.basename(backupCandidate.filePath),
        migratedV4: normalizedBackup.migratedV4,
        ...normalizedBackup.data,
      };
    }
    // Nenhum backup existe: primeira execução limpa do app (já nasce em v4)
    return { ok: true, isNew: true, ...emptyData(), ...seed };
  }

  // 2. Arquivo existe: tentar analisar o JSON
  let parsed = null;
  try {
    if (
      fileContent &&
      typeof fileContent === 'string' &&
      fileContent.trim().length > 0
    ) {
      parsed = JSON.parse(stripUtf8Bom(fileContent));
      if (typeof parsed !== 'object' || parsed === null) {
        throw new Error('Conteúdo não é um objeto JSON válido.');
      }
    } else {
      throw new Error('Arquivo de dados está vazio.');
    }
  } catch (parseErr) {
    console.error(
      '[loadData] Arquivo de dados principal ilegível/corrompido:',
      parseErr.message
    );
  }

  // Se o JSON principal for válido:
  if (parsed) {
    const normalized = migrateAndNormalize(parsed, seed);
    if (!normalized.ok) {
      console.warn(
        `[loadData] Versão de schema incompatível: ${parsed.schemaVersion}`
      );
      return normalized;
    }

    if (normalized.migratedV4) {
      console.info(
        '[loadData] Arquivo legado detectado. Executando migração v4 com backup de segurança...'
      );
      try {
        // Backup pré-migração antes de qualquer alteração no disco
        await createPreMigrationBackup(file);

        // Escrita atômica do arquivo migrado
        const temp = `${file}.tmp`;
        await fs.writeFile(
          temp,
          JSON.stringify(normalized.data, null, 2),
          'utf8'
        );
        await fs.rename(temp, file);
        console.info('[loadData] Migração v4 persistida com sucesso.');
      } catch (migWriteErr) {
        console.error(
          '[loadData] Falha ao gravar arquivo migrado para v4:',
          migWriteErr
        );
        return {
          ok: false,
          reason: 'migration-failed',
          error: migWriteErr.message,
        };
      }
    }

    try {
      await createRotatingBackupIfNeeded(true);
    } catch {
      // Backup rotativo em caso de falha não interrompe o carregamento
    }
    return {
      ok: true,
      migratedV4: normalized.migratedV4,
      migrationStats: normalized.stats,
      ...normalized.data,
    };
  }

  // 3. O arquivo principal falhou! Tentar carregar do backup válido mais recente
  console.warn('[loadData] Tentando recuperação via backups disponíveis...');
  const latestBackup = await findLatestValidBackup();

  if (latestBackup) {
    console.info(
      `[loadData] Dados recuperados com sucesso a partir de ${latestBackup.filePath}`
    );
    const timestamp = Date.now();
    const corruptedPreserved = path.join(
      getDataDir(),
      `kring-vlr-data.corrupted-${timestamp}.json`
    );
    try {
      await fs.copyFile(file, corruptedPreserved);
    } catch (copyErr) {
      console.error(
        '[loadData] Falha ao copiar arquivo corrompido para preservação:',
        copyErr
      );
    }

    const normalizedBackup = migrateAndNormalize(latestBackup.parsed, seed);
    if (!normalizedBackup.ok) {
      return normalizedBackup;
    }

    return {
      ok: true,
      recoveredFromBackup: true,
      corruptedPreservedAs: path.basename(corruptedPreserved),
      backupSource: path.basename(latestBackup.filePath),
      migratedV4: normalizedBackup.migratedV4,
      ...normalizedBackup.data,
    };
  }

  // 4. O backup também falhou ou não existe! Preservar o arquivo corrompido e NÃO sobrescrever com emptyData
  const timestamp = Date.now();
  const corruptedFile = path.join(
    getDataDir(),
    `kring-vlr-data.corrupted-${timestamp}.json`
  );
  try {
    await fs.rename(file, corruptedFile);
    console.warn(
      `[loadData] Arquivo corrompido preservado em: ${corruptedFile}`
    );
  } catch (renameErr) {
    console.error(
      '[loadData] Não foi possível renomear arquivo corrompido:',
      renameErr
    );
  }

  return {
    ok: false,
    reason: 'corrupted',
    preservedAs: path.basename(corruptedFile),
  };
}

async function handleDataImport(rawData) {
  let payload = rawData;
  if (typeof rawData === 'string') {
    try {
      payload = JSON.parse(stripUtf8Bom(rawData));
    } catch {
      return { ok: false, error: 'JSON inválido para importação.' };
    }
  }

  if (
    !payload ||
    typeof payload !== 'object' ||
    !Array.isArray(payload.vods) ||
    !Array.isArray(payload.lineups)
  ) {
    return { ok: false, error: 'Formato de dados inválido para importação.' };
  }

  const seed = await loadCatalogSeed();
  const normalized = migrateAndNormalize(payload, seed);
  if (!normalized.ok) {
    return normalized;
  }

  // Guarda uma cópia de segurança dos dados atuais antes de aplicar a importação
  await createPreImportBackup();

  return {
    ok: true,
    data: normalized.data,
    migratedV4: normalized.migratedV4,
  };
}

function validateAllyRoster(roster) {
  if (!roster) return null;
  const list = Array.isArray(roster)
    ? roster
    : typeof roster === 'string'
      ? roster.split(',').map((s) => s.trim())
      : null;
  if (!list || list.length !== 5) return null;
  const cleaned = list.map((s) => String(s || '').trim()).filter(Boolean);
  if (cleaned.length !== 5) return null;
  const normalize = (s) =>
    s
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_]/g, '')
      .toLowerCase();
  const norms = cleaned.map(normalize);
  if (norms.some((n) => !n)) return null;
  if (new Set(norms).size !== 5) return null;
  return cleaned.join(',');
}

async function loadSettings() {
  const file = settingsFile();
  try {
    const content = await fs.readFile(file, 'utf8');
    const parsed = JSON.parse(stripUtf8Bom(content));
    if (parsed && typeof parsed === 'object') {
      return parsed;
    }
  } catch (err) {
    if (err?.code !== 'ENOENT') {
      console.error('[loadSettings] Erro ao carregar configurações:', err);
    }
  }
  return {
    allyRosterEnabled: false,
    defaultAllyRoster: [],
  };
}

async function saveSettings(settings) {
  if (!settings || typeof settings !== 'object') {
    throw new Error('Formato de configurações inválido.');
  }
  const file = settingsFile();
  const temp = `${file}.tmp`;
  await fs.writeFile(temp, JSON.stringify(settings, null, 2), 'utf8');
  await fs.rename(temp, file);
  return { ok: true, data: settings };
}

ipcMain.handle('settings:load', async () => loadSettings());
ipcMain.handle('settings:save', async (_event, data) => saveSettings(data));
ipcMain.handle('data:load', async () => loadData());
ipcMain.handle('data:import', async (_event, rawData) =>
  handleDataImport(rawData)
);
let saveQueue = Promise.resolve();

function queueSaveData(saveFn) {
  const next = saveQueue.then(saveFn, saveFn);
  saveQueue = next.catch(() => {});
  return next;
}

async function handleDataSave(data) {
  if (
    !data ||
    typeof data !== 'object' ||
    !Array.isArray(data.vods) ||
    !Array.isArray(data.lineups)
  ) {
    throw new Error('Formato de dados inválido.');
  }

  return queueSaveData(async () => {
    const file = dataFile();
    const temp = `${file}.tmp`;

    // Backup rotativo executado no máximo a cada 30 minutos sem re-ler o arquivo em todo salvamento
    await createRotatingBackupIfNeeded(false);

    const payload = {
      ...data,
      tactics: Array.isArray(data.tactics) ? data.tactics : [],
      training: Array.isArray(data.training) ? data.training : [],
      gameplans: Array.isArray(data.gameplans) ? data.gameplans : [],
      maps: Array.isArray(data.maps) ? data.maps : [],
      agents: Array.isArray(data.agents) ? data.agents : [],
      schemaVersion: 4,
    };

    await fs.writeFile(temp, JSON.stringify(payload, null, 2), 'utf8');
    await fs.rename(temp, file);
    return { ok: true };
  });
}

ipcMain.handle('data:save', async (_event, data) => handleDataSave(data));

ipcMain.handle('userData:open-folder', async () => {
  try {
    const userDir = getDataDir();
    await shell.openPath(userDir);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message };
  }
});

ipcMain.handle('external:open', async (_event, url) => {
  if (typeof url !== 'string') return { ok: false };
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return { ok: false };
    await shell.openExternal(parsed.toString());
    return { ok: true };
  } catch {
    return { ok: false };
  }
});

// Select local video file via native dialog
ipcMain.handle('video:select', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Selecionar gravação da Scrim / Treino',
    filters: [
      {
        name: 'Vídeos de Valorant (*.mp4, *.mkv, *.webm, *.mov)',
        extensions: ['mp4', 'mkv', 'webm', 'mov', 'avi'],
      },
      { name: 'Todos os arquivos', extensions: ['*'] },
    ],
    properties: ['openFile'],
  });
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
});

function resolvePython() {
  const fsSync = require('node:fs');
  const candidates = [
    path.join(
      process.env.LOCALAPPDATA || '',
      'Programs',
      'Python',
      'Python312',
      'python.exe'
    ),
    path.join(
      process.env.LOCALAPPDATA || '',
      'Programs',
      'Python',
      'Python311',
      'python.exe'
    ),
    path.join(
      process.env.LOCALAPPDATA || '',
      'Programs',
      'Python',
      'Python310',
      'python.exe'
    ),
    'C:\\Python312\\python.exe',
    'C:\\Python311\\python.exe',
    'C:\\Python310\\python.exe',
    path.join(process.env.PROGRAMFILES || '', 'Python312', 'python.exe'),
    path.join(process.env.PROGRAMFILES || '', 'Python311', 'python.exe'),
  ];
  for (const c of candidates) {
    try {
      if (fsSync.existsSync(c)) return c;
    } catch {
      // Caminho de fallback inacessível ou sem permissão; continua a busca
    }
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

function getAnalyzerDir() {
  const fsSync = require('node:fs');
  if (app.isPackaged) {
    const resPath = path.join(process.resourcesPath, 'analyzer');
    if (fsSync.existsSync(resPath)) return resPath;
  }
  const appPath = path.join(app.getAppPath(), 'analyzer');
  if (fsSync.existsSync(appPath)) return appPath;
  return process.resourcesPath || app.getPath('userData');
}

const ALLOWED_VIDEO_EXTS = new Set(['.mp4', '.mkv', '.webm', '.mov', '.avi']);
const RIOT_CLI_TIMEOUT_MS = 15000;
const RIOT_MATCH_ID_RE = /^[a-zA-Z0-9_-]{8,80}$/;

function resolveAnalyzerCommand(extraArgs = []) {
  const analyzerDir = getAnalyzerDir();
  let standaloneExe = null;
  if (app.isPackaged) {
    const possibleBinaries = [
      path.join(analyzerDir, 'analyzer.exe'),
      path.join(analyzerDir, 'dist', 'analyzer.exe'),
      path.join(process.resourcesPath || '', 'analyzer.exe'),
      path.join(process.resourcesPath || '', 'analyzer', 'analyzer.exe'),
      path.join(app.getAppPath(), 'analyzer', 'analyzer.exe'),
    ];
    for (const bin of possibleBinaries) {
      try {
        if (nodeFs.existsSync(bin)) {
          standaloneExe = bin;
          break;
        }
      } catch {
        // ignore
      }
    }
  }

  let cwdDir = analyzerDir;
  try {
    if (!nodeFs.existsSync(cwdDir)) {
      cwdDir = app.getPath('userData');
    }
  } catch {
    cwdDir = app.getPath('userData');
  }

  if (standaloneExe) {
    return {
      command: standaloneExe,
      args: [...extraArgs],
      cwd: cwdDir,
      isStandalone: true,
    };
  }

  return {
    command: resolvePython(),
    args: [path.join(analyzerDir, 'analyzer.py'), ...extraArgs],
    cwd: cwdDir,
    isStandalone: false,
  };
}

function validateRiotMatchId(matchId) {
  const clean = String(matchId || '').trim();
  return RIOT_MATCH_ID_RE.test(clean) ? clean : null;
}

function sanitizeRiotError(text) {
  return String(text || '')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/Basic\s+[A-Za-z0-9+/=]+/gi, 'Basic [REDACTED]')
    .replace(
      /\beyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\b/g,
      '[JWT_REDACTED]'
    )
    .trim();
}

function normalizeRiotAllyRoster(roster) {
  if (!roster) return null;
  const list = Array.isArray(roster)
    ? roster
    : typeof roster === 'string'
      ? roster.split(',').map((s) => s.trim())
      : null;
  if (!list || list.length === 0) return null;
  const cleaned = list
    .map((s) => String(s || '').trim())
    .filter(Boolean)
    .slice(0, 5);
  return cleaned.length > 0 ? cleaned.join(',') : null;
}

function terminateProcessTree(proc) {
  if (!proc || !proc.pid) return;
  const pid = proc.pid;
  if (proc._timeoutTimer) {
    clearTimeout(proc._timeoutTimer);
    proc._timeoutTimer = null;
  }
  try {
    if (process.platform === 'win32') {
      const { execSync } = require('node:child_process');
      try {
        execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'pipe' });
      } catch (err) {
        const msg = (err?.stderr ? err.stderr.toString() : err?.message) || '';
        // Não lançar exceção. Só registrar se não for processo já finalizado
        if (
          !msg.toLowerCase().includes('not found') &&
          !msg.toLowerCase().includes('não encontrado')
        ) {
          console.warn(
            `[terminateProcessTree] Aviso ao encerrar PID ${pid}:`,
            msg.trim()
          );
        }
      }
    } else {
      proc.kill('SIGTERM');
      setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch {
          // Seguro ignorar caso o processo já tenha encerrado após SIGTERM
        }
      }, 800);
    }
  } catch (killErr) {
    console.error('[terminateProcessTree] Erro ao encerrar processo:', killErr);
  }
}

// Start native computer vision analyzer process
ipcMain.handle(
  'vod:start-analysis',
  async (event, { videoPath, maxSeconds, userNick, userAgent, timeoutMs, rosterFile, allyRoster, customRoster, rosterData }) => {
    if (currentAnalyzerProcess) {
      terminateProcessTree(currentAnalyzerProcess);
      currentAnalyzerProcess = null;
    }

    // 1. Validar que videoPath é string, existe, é absoluto e não é caminho UNC
    if (typeof videoPath !== 'string' || !videoPath.trim()) {
      return {
        ok: false,
        error: 'Caminho do arquivo de vídeo inválido ou não fornecido.',
      };
    }
    const normVideoPath = path.normalize(videoPath.trim());
    if (normVideoPath.startsWith('\\\\') || normVideoPath.startsWith('//')) {
      return {
        ok: false,
        error: 'Caminhos de rede UNC não são permitidos por segurança.',
      };
    }
    if (!path.isAbsolute(normVideoPath)) {
      return {
        ok: false,
        error: 'O caminho do vídeo deve ser um caminho absoluto.',
      };
    }
    const ext = path.extname(normVideoPath).toLowerCase();
    if (!ALLOWED_VIDEO_EXTS.has(ext)) {
      return {
        ok: false,
        error: `Extensão de vídeo não permitida (${ext || 'sem extensão'}). Formatos aceitos: .mp4, .mkv, .webm, .mov, .avi`,
      };
    }
    try {
      const stat = await fs.stat(normVideoPath);
      if (!stat.isFile()) {
        return {
          ok: false,
          error: 'O caminho informado não é um arquivo válido.',
        };
      }
    } catch {
      return {
        ok: false,
        error: `Arquivo de vídeo não encontrado no caminho: ${normVideoPath}`,
      };
    }

    let effectiveAllyRoster = null;
    if (allyRoster !== undefined && allyRoster !== null && allyRoster !== false) {
      effectiveAllyRoster = validateAllyRoster(allyRoster);
    } else if (allyRoster === undefined) {
      const settings = await loadSettings();
      if (settings?.allyRosterEnabled) {
        effectiveAllyRoster = validateAllyRoster(settings.defaultAllyRoster);
      }
    }

    return new Promise((resolve) => {
      const fsSync = require('node:fs');
      const osModule = require('node:os');

      let tempRosterPath = null;
      const suppliedRoster = customRoster || rosterData;
      if (suppliedRoster && typeof suppliedRoster === 'object') {
        try {
          const tmpDir = osModule.tmpdir();
          tempRosterPath = path.join(
            tmpDir,
            `kring-roster-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`
          );
          fsSync.writeFileSync(tempRosterPath, JSON.stringify(suppliedRoster, null, 2), 'utf8');
        } catch (tmpErr) {
          console.warn('[vod:start-analysis] Falha ao gravar arquivo temporário de elenco:', tmpErr);
        }
      }

      const effectiveRosterFile = tempRosterPath || rosterFile || null;
      const analyzerArgs = ['--video', normVideoPath];
      if (maxSeconds) analyzerArgs.push('--max-seconds', String(maxSeconds));
      if (userNick) analyzerArgs.push('--user-nick', String(userNick));
      if (userAgent) analyzerArgs.push('--user-agent', String(userAgent));
      if (effectiveRosterFile) {
        analyzerArgs.push('--roster-file', String(effectiveRosterFile));
      }
      if (effectiveAllyRoster) {
        analyzerArgs.push('--ally-roster', effectiveAllyRoster);
      }

      const { command, args, cwd: cwdDir } = resolveAnalyzerCommand(analyzerArgs);

      const pythonProcess = spawn(command, args, {
        cwd: cwdDir,
        env: { ...process.env, PYTHONUNBUFFERED: '1' },
      });

      currentAnalyzerProcess = pythonProcess;

      // 2. Timeout configurável associado ao processo específico
      const DEFAULT_TIMEOUT_MS = 45 * 60 * 1000;
      const timeoutDuration =
        Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
          ? Number(timeoutMs)
          : DEFAULT_TIMEOUT_MS;

      pythonProcess._timeoutTimer = setTimeout(() => {
        if (currentAnalyzerProcess === pythonProcess && !pythonProcess.killed) {
          const timeoutMsg = `Tempo limite de análise excedido (${Math.round(timeoutDuration / 60000)} minutos). O processo foi encerrado para evitar travamento.`;
          console.warn(`[vod:start-analysis] ${timeoutMsg}`);
          mainWindow?.webContents.send('vod:error', timeoutMsg);
          terminateProcessTree(pythonProcess);
          currentAnalyzerProcess = null;
          resolve({ ok: false, error: timeoutMsg });
        }
      }, timeoutDuration);

      const cleanupAnalysis = () => {
        if (pythonProcess._timeoutTimer) {
          clearTimeout(pythonProcess._timeoutTimer);
          pythonProcess._timeoutTimer = null;
        }
        if (currentAnalyzerProcess === pythonProcess) {
          currentAnalyzerProcess = null;
        }
        if (tempRosterPath) {
          try {
            fsSync.unlinkSync(tempRosterPath);
            tempRosterPath = null;
          } catch {
            // ignore
          }
        }
      };

      let finalResult = null;
      let reportedError = null;
      let stdoutBuffer = '';
      let stderrBuffer = '';

      pythonProcess.stdout.on('data', (chunk) => {
        stdoutBuffer += chunk.toString('utf8');
        const lines = stdoutBuffer.split('\n');
        stdoutBuffer = lines.pop(); // preserve incomplete line chunk

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const parsed = JSON.parse(trimmed);
            if (parsed.type === 'progress') {
              mainWindow?.webContents.send('vod:progress', parsed);
            } else if (parsed.type === 'kill_event') {
              mainWindow?.webContents.send('vod:kill-event', parsed.event);
            } else if (parsed.type === 'error') {
              reportedError = parsed.message;
              mainWindow?.webContents.send('vod:error', parsed.message);
            } else if (parsed.type === 'complete') {
              finalResult = parsed.data;
            }
          } catch {
            // Linha de stdout não é JSON (ex.: log do OpenCV/DirectML/RapidOCR); ignorar com segurança
          }
        }
      });

      // 3. Captura contínua de stderr do Python
      pythonProcess.stderr.on('data', (chunk) => {
        const text = chunk.toString('utf8');
        stderrBuffer += text;
        console.warn('[Analyzer STDERR]', text);
      });

      pythonProcess.on('close', (code) => {
        cleanupAnalysis();
        if (reportedError) {
          resolve({ ok: false, error: reportedError });
        } else if (code === 0 && finalResult) {
          resolve({ ok: true, data: finalResult });
        } else if (code === 0) {
          try {
            const parsed = JSON.parse(stdoutBuffer.trim());
            if (parsed.type === 'complete')
              resolve({ ok: true, data: parsed.data });
            else if (parsed.type === 'error')
              resolve({ ok: false, error: parsed.message });
            else resolve({ ok: true, data: parsed });
          } catch {
            resolve({
              ok: false,
              error:
                'A análise foi concluída, mas o JSON final não pôde ser lido.',
            });
          }
        } else {
          const detail = stderrBuffer.trim()
            ? `: ${stderrBuffer.trim().slice(-300)}`
            : '';
          const errMsg = `Processo do analisador encerrou com erro (código ${code})${detail}`;
          mainWindow?.webContents.send('vod:error', errMsg);
          resolve({ ok: false, error: errMsg });
        }
      });

      pythonProcess.on('error', (err) => {
        cleanupAnalysis();
        let msg = err.message;
        if (err.code === 'ENOENT') {
          msg =
            'Python não foi encontrado no sistema. Para analisar vídeos sem Python instalado, compile o executável analyzer.exe ou instale o Python marcando "Add Python to PATH".';
        }
        mainWindow?.webContents.send('vod:error', msg);
        resolve({ ok: false, error: msg });
      });
    });
  }
);

ipcMain.handle('vod:detect-roster', async (_event, { videoPath, rosterFile, allyRoster } = {}) => {
  if (typeof videoPath !== 'string' || !videoPath.trim()) {
    return { ok: false, error: 'Caminho do arquivo de vídeo inválido ou não fornecido.' };
  }
  const normVideoPath = path.normalize(videoPath.trim());
  if (!path.isAbsolute(normVideoPath) || normVideoPath.startsWith('\\\\') || normVideoPath.startsWith('//')) {
    return { ok: false, error: 'Caminho de vídeo inválido.' };
  }

  let effectiveAllyRoster = null;
  if (allyRoster !== undefined && allyRoster !== null && allyRoster !== false) {
    effectiveAllyRoster = validateAllyRoster(allyRoster);
  } else if (allyRoster === undefined) {
    const settings = await loadSettings();
    if (settings?.allyRosterEnabled) {
      effectiveAllyRoster = validateAllyRoster(settings.defaultAllyRoster);
    }
  }

  return new Promise((resolve) => {
    const effectiveRosterFile = rosterFile || null;
    const detectArgs = ['--video', normVideoPath, '--detect-roster-only'];
    if (effectiveRosterFile) {
      detectArgs.push('--roster-file', String(effectiveRosterFile));
    }
    if (effectiveAllyRoster) {
      detectArgs.push('--ally-roster', effectiveAllyRoster);
    }

    const { command, args, cwd: cwdDir } = resolveAnalyzerCommand(detectArgs);

    let stdoutBuffer = '';
    let stderrBuffer = '';

    const proc = spawn(command, args, {
      cwd: cwdDir,
      env: { ...process.env, PYTHONUNBUFFERED: '1' },
    });

    proc.stdout.on('data', (chunk) => {
      stdoutBuffer += chunk.toString('utf8');
    });

    proc.stderr.on('data', (chunk) => {
      stderrBuffer += chunk.toString('utf8');
    });

    proc.on('close', (code) => {
      for (const line of stdoutBuffer.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed);
          if (parsed.type === 'roster_detected' && parsed.data) {
            return resolve({ ok: true, data: parsed.data });
          }
        } catch {
          // ignore non-json log lines
        }
      }
      if (code !== 0) {
        return resolve({ ok: false, error: stderrBuffer || 'Falha ao detectar elenco.' });
      }
      return resolve({ ok: false, error: 'Nenhum elenco detectado no pré-jogo.' });
    });

    proc.on('error', (err) => {
      resolve({ ok: false, error: err.message });
    });
  });
});

ipcMain.handle('vod:cancel-analysis', async () => {
  if (currentAnalyzerProcess) {
    terminateProcessTree(currentAnalyzerProcess);
    currentAnalyzerProcess = null;
    return { ok: true };
  }
  return { ok: false };
});

function runRiotCliCommand(
  riotArgs = [],
  { timeoutMs = RIOT_CLI_TIMEOUT_MS, spawnFn = spawn } = {}
) {
  const safeTimeout =
    Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
      ? Number(timeoutMs)
      : RIOT_CLI_TIMEOUT_MS;

  return new Promise((resolve) => {
    const { command, args, cwd } = resolveAnalyzerCommand([
      '--riot-api',
      ...riotArgs,
    ]);
    let settled = false;
    let stdoutBuffer = '';
    let stderrBuffer = '';

    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    let proc;
    try {
      proc = spawnFn(command, args, {
        cwd,
        env: { ...process.env, PYTHONUNBUFFERED: '1' },
      });
    } catch (spawnErr) {
      finish({
        ok: false,
        code: 'SPAWN_ERROR',
        error: sanitizeRiotError(
          spawnErr?.message || 'Falha ao iniciar coletor Riot.'
        ),
      });
      return;
    }

    proc._timeoutTimer = setTimeout(() => {
      if (!settled) {
        terminateProcessTree(proc);
        finish({
          ok: false,
          code: 'TIMEOUT',
          error:
            'Tempo limite excedido ao consultar o Riot Client / API do Valorant.',
        });
      }
    }, safeTimeout);

    const clearTimer = () => {
      if (proc._timeoutTimer) {
        clearTimeout(proc._timeoutTimer);
        proc._timeoutTimer = null;
      }
    };

    proc.stdout.on('data', (chunk) => {
      stdoutBuffer += chunk.toString('utf8');
    });

    proc.stderr.on('data', (chunk) => {
      stderrBuffer += chunk.toString('utf8');
    });

    proc.on('close', (code) => {
      clearTimer();
      if (settled) return;

      const lines = stdoutBuffer
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);

      for (let i = lines.length - 1; i >= 0; i -= 1) {
        try {
          const parsed = JSON.parse(lines[i]);
          if (parsed && typeof parsed === 'object') {
            if (parsed.ok) {
              return finish({ ok: true, data: parsed.data });
            }
            return finish({
              ok: false,
              code: parsed.code || 'RIOT_API_ERROR',
              error: sanitizeRiotError(
                parsed.error || 'Falha ao consultar API local do Riot Client.'
              ),
            });
          }
        } catch {
          // ignore non-JSON log lines
        }
      }

      const detail = sanitizeRiotError(stderrBuffer).slice(-300);
      return finish({
        ok: false,
        code: code === 0 ? 'INVALID_RESPONSE' : 'CLI_ERROR',
        error: detail
          ? `Falha no coletor Riot (código ${code}): ${detail}`
          : 'Resposta inválida do coletor Riot.',
      });
    });

    proc.on('error', (err) => {
      clearTimer();
      const msg =
        err?.code === 'ENOENT'
          ? 'Python não foi encontrado no sistema para executar o coletor Riot.'
          : sanitizeRiotError(err?.message || 'Erro ao executar coletor Riot.');
      finish({ ok: false, code: 'SPAWN_ERROR', error: msg });
    });
  });
}

async function handleRiotStatus(options = {}) {
  const args = ['status'];
  if (!app.isPackaged && options && typeof options === 'object') {
    if (
      typeof options.lockfilePath === 'string' &&
      options.lockfilePath.trim()
    ) {
      args.push('--lockfile', options.lockfilePath.trim());
    }
    if (
      typeof options.shooterLogPath === 'string' &&
      options.shooterLogPath.trim()
    ) {
      args.push('--shooter-log', options.shooterLogPath.trim());
    }
  }
  return runRiotCliCommand(args, { timeoutMs: RIOT_CLI_TIMEOUT_MS });
}

async function handleRiotListCustomMatches(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const rawStart = Number(opts.startIndex);
  const startIndex = Number.isFinite(rawStart)
    ? Math.max(0, Math.min(200, Math.floor(rawStart)))
    : 0;
  const rawEnd = Number(opts.endIndex);
  const endIndex = Number.isFinite(rawEnd)
    ? Math.max(startIndex + 1, Math.min(200, Math.floor(rawEnd)))
    : Math.max(startIndex + 20, 20);
  const rawLimit = Number(opts.limit);
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(25, Math.floor(rawLimit)))
    : 10;

  const args = [
    'list-customs',
    '--start-index',
    String(startIndex),
    '--end-index',
    String(endIndex),
    '--limit',
    String(limit),
  ];
  if (opts.enrichSummary === false) {
    args.push('--no-enrich');
  }
  if (!app.isPackaged) {
    if (typeof opts.lockfilePath === 'string' && opts.lockfilePath.trim()) {
      args.push('--lockfile', opts.lockfilePath.trim());
    }
    if (
      typeof opts.shooterLogPath === 'string' &&
      opts.shooterLogPath.trim()
    ) {
      args.push('--shooter-log', opts.shooterLogPath.trim());
    }
  }
  return runRiotCliCommand(args, { timeoutMs: RIOT_CLI_TIMEOUT_MS });
}

async function handleRiotFetchMatchDetails(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const matchId = validateRiotMatchId(opts.matchId);
  if (!matchId) {
    return {
      ok: false,
      code: 'INVALID_MATCH_ID',
      error: 'Identificador de partida inválido.',
    };
  }

  const args = ['fetch-match', '--match-id', matchId];
  if (typeof opts.friendlyTeam === 'string') {
    const cleanTeam = opts.friendlyTeam.trim().toLowerCase();
    if (cleanTeam === 'blue') args.push('--friendly-team', 'Blue');
    else if (cleanTeam === 'red') args.push('--friendly-team', 'Red');
  }

  let effectiveAllyRoster = null;
  if (
    opts.allyRoster !== undefined &&
    opts.allyRoster !== null &&
    opts.allyRoster !== false
  ) {
    effectiveAllyRoster = normalizeRiotAllyRoster(opts.allyRoster);
  } else if (opts.allyRoster === undefined) {
    const settings = await loadSettings();
    if (settings?.defaultAllyRoster?.length) {
      effectiveAllyRoster = normalizeRiotAllyRoster(settings.defaultAllyRoster);
    }
  }
  if (effectiveAllyRoster) {
    args.push('--ally-roster', effectiveAllyRoster);
  }

  if (!app.isPackaged) {
    if (typeof opts.lockfilePath === 'string' && opts.lockfilePath.trim()) {
      args.push('--lockfile', opts.lockfilePath.trim());
    }
    if (
      typeof opts.shooterLogPath === 'string' &&
      opts.shooterLogPath.trim()
    ) {
      args.push('--shooter-log', opts.shooterLogPath.trim());
    }
  }

  return runRiotCliCommand(args, { timeoutMs: RIOT_CLI_TIMEOUT_MS });
}

ipcMain.handle('riot:status', async (_event, options) =>
  handleRiotStatus(options)
);
ipcMain.handle('riot:list-custom-matches', async (_event, options) =>
  handleRiotListCustomMatches(options)
);
ipcMain.handle('riot:fetch-match-details', async (_event, options) =>
  handleRiotFetchMatchDetails(options)
);

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 720,
    backgroundColor: '#080d18',
    title: 'Kring VLR',
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      if (new URL(url).protocol === 'https:') shell.openExternal(url);
    } catch {
      // URL malformada ou inválida; ação negada por segurança
    }
    return { action: 'deny' };
  });

  if (app.isPackaged) {
    Menu.setApplicationMenu(null);
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  } else {
    mainWindow.loadURL('http://127.0.0.1:5173');
  }
}

app.whenReady().then(() => {
  app.setAppUserModelId('com.kring.vlrstats');

  protocol.handle('local-video', async (request) => {
    try {
      const url = new URL(request.url);
      let targetPath = url.searchParams.get('path');
      if (!targetPath) {
        let raw = decodeURIComponent(
          request.url.replace(/^local-video:\/\//, '')
        );
        if (process.platform === 'win32' && /^[a-zA-Z]\//.test(raw)) {
          raw = raw[0].toUpperCase() + ':/' + raw.slice(2);
        } else if (
          process.platform === 'win32' &&
          raw.startsWith('/') &&
          raw.length > 2 &&
          raw[2] === ':'
        ) {
          raw = raw.slice(1);
        }
        targetPath = raw;
      }

      // 1. Rejeitar caminhos não absolutos e caminhos de rede UNC
      if (
        !targetPath ||
        !path.isAbsolute(targetPath) ||
        targetPath.startsWith('\\\\') ||
        targetPath.startsWith('//')
      ) {
        return new Response(
          'Caminho de vídeo inválido, não absoluto ou caminho UNC de rede não permitido.',
          { status: 400 }
        );
      }
      targetPath = path.normalize(targetPath);

      // 2. Rejeitar extensões não permitidas
      const ext = path.extname(targetPath).toLowerCase();
      if (!ALLOWED_VIDEO_EXTS.has(ext)) {
        return new Response(
          'Extensão de arquivo não permitida para reprodução.',
          { status: 403 }
        );
      }

      const stat = await fs.stat(targetPath);
      if (!stat.isFile()) {
        return new Response('O caminho informado não é um arquivo.', {
          status: 400,
        });
      }

      const fileSize = stat.size;
      const rangeHeader = request.headers.get('range');

      const mimeTypes = {
        '.mp4': 'video/mp4',
        '.mkv': 'video/x-matroska',
        '.webm': 'video/webm',
        '.mov': 'video/quicktime',
        '.avi': 'video/x-msvideo',
      };
      const contentType = mimeTypes[ext] || 'video/mp4';

      // 3. Suporte correto a Range requests incluindo sufixos (bytes=-N)
      if (rangeHeader) {
        const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
        if (match) {
          let start;
          let end;

          if (!match[1] && match[2]) {
            // Suffix range: bytes=-500 (solicita os últimos 500 bytes)
            const suffixLen = parseInt(match[2], 10);
            start = Math.max(0, fileSize - suffixLen);
            end = fileSize - 1;
          } else {
            start = parseInt(match[1], 10) || 0;
            end = match[2] ? parseInt(match[2], 10) : fileSize - 1;
          }

          if (start >= fileSize || end < start) {
            return new Response(null, {
              status: 416,
              headers: { 'Content-Range': `bytes */${fileSize}` },
            });
          }

          end = Math.min(end, fileSize - 1);
          const chunkSize = end - start + 1;
          const nodeStream = nodeFs.createReadStream(targetPath, {
            start,
            end,
          });
          const webStream = Readable.toWeb(nodeStream);

          return new Response(webStream, {
            status: 206,
            headers: {
              'Content-Range': `bytes ${start}-${end}/${fileSize}`,
              'Accept-Ranges': 'bytes',
              'Content-Length': String(chunkSize),
              'Content-Type': contentType,
            },
          });
        }
      }

      const nodeStream = nodeFs.createReadStream(targetPath);
      const webStream = Readable.toWeb(nodeStream);
      return new Response(webStream, {
        status: 200,
        headers: {
          'Content-Length': String(fileSize),
          'Content-Type': contentType,
          'Accept-Ranges': 'bytes',
        },
      });
    } catch (err) {
      console.error('[local-video] Erro ao servir vídeo local:', err);
      return new Response('Vídeo não encontrado: ' + (err?.message || err), {
        status: 404,
      });
    }
  });

  createWindow();

  let isCheckingUpdates = false;
  let downloadedUpdateInfo = null;

  if (app.isPackaged && autoUpdater) {
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;

    autoUpdater.on('checking-for-update', () => {
      mainWindow?.webContents.send('updater:status', {
        status: 'checking',
        message: 'Verificando atualizações...',
      });
    });

    autoUpdater.on('update-available', (info) => {
      mainWindow?.webContents.send('updater:status', {
        status: 'available',
        version: info?.version,
        releaseUrl: RELEASES_LATEST_URL,
        message: `Nova versão v${info?.version || ''} encontrada! Baixando...`,
      });
    });

    autoUpdater.on('download-progress', (progressObj) => {
      mainWindow?.webContents.send('updater:status', {
        status: 'downloading',
        percent: Math.round(progressObj.percent),
        releaseUrl: RELEASES_LATEST_URL,
        message: `Baixando atualização: ${Math.round(progressObj.percent)}%`,
      });
    });

    autoUpdater.on('update-downloaded', (info) => {
      downloadedUpdateInfo = info || { version: '' };
      mainWindow?.webContents.send('updater:status', {
        status: 'downloaded',
        version: info?.version,
        releaseUrl: RELEASES_LATEST_URL,
        message: `Versão v${info?.version || ''} pronta para instalar!`,
      });
    });

    autoUpdater.on('update-not-available', (info) => {
      mainWindow?.webContents.send('updater:status', {
        status: 'not-available',
        version: info?.version,
        message: `Você já está utilizando a versão mais recente (v${info?.version || app.getVersion()}).`,
      });
    });

    function formatUpdaterError(err) {
      const msg = err?.message || String(err);
      if (msg.includes('latest.yml') || msg.includes('404')) {
        return 'Uma nova versão está sendo compilada nos servidores do GitHub. Aguarde 1 a 2 minutos e tente novamente.';
      }
      if (
        msg.includes('net::ERR_INTERNET_DISCONNECTED') ||
        msg.includes('ENOTFOUND')
      ) {
        return 'Sem conexão com a internet para verificar atualizações.';
      }
      return `Erro ao verificar atualizações: ${msg}`;
    }

    autoUpdater.on('error', (err) => {
      mainWindow?.webContents.send('updater:status', {
        status: 'error',
        message: formatUpdaterError(err),
      });
    });
  }

  ipcMain.handle('updater:check', async () => {
    const currentVersion = app.getVersion();
    if (downloadedUpdateInfo) {
      mainWindow?.webContents.send('updater:status', {
        status: 'downloaded',
        version: downloadedUpdateInfo.version,
        releaseUrl: RELEASES_LATEST_URL,
        message: `Versão v${downloadedUpdateInfo.version || ''} pronta para instalar!`,
      });
      return {
        ok: true,
        updateAvailable: true,
        alreadyDownloaded: true,
        updateInfo: downloadedUpdateInfo,
        currentVersion,
      };
    }

    if (isCheckingUpdates) {
      return { ok: true, checking: true, currentVersion };
    }

    isCheckingUpdates = true;
    try {
      if (app.isPackaged && autoUpdater) {
        try {
          const res = await autoUpdater.checkForUpdates();
          const isAvailable = isNewerVersion(
            res?.updateInfo?.version,
            currentVersion
          );
          return {
            ok: true,
            updateAvailable: isAvailable,
            updateInfo: res?.updateInfo,
            currentVersion,
          };
        } catch (err) {
          const msg = err?.message || String(err);
          if (msg.includes('latest.yml') || msg.includes('404')) {
            const latest = await fetchLatestGithubRelease();
            if (latest && isNewerVersion(latest.version, currentVersion)) {
              mainWindow?.webContents.send('updater:status', {
                status: 'manual-available',
                version: latest.version,
                releaseUrl: latest.releaseUrl,
                message: `Nova versão v${latest.version} disponível no GitHub!`,
              });
              return {
                ok: true,
                updateAvailable: true,
                manualDownloadOnly: true,
                updateInfo: latest,
                currentVersion,
              };
            }
          }
          const friendly =
            msg.includes('latest.yml') || msg.includes('404')
              ? 'Uma nova versão está sendo compilada nos servidores do GitHub. Aguarde 1 a 2 minutos e tente novamente.'
              : msg.includes('net::ERR_INTERNET_DISCONNECTED') ||
                  msg.includes('ENOTFOUND')
                ? 'Sem conexão com a internet.'
                : `Erro: ${msg}`;
          return { ok: false, error: friendly };
        }
      }

      const latest = await fetchLatestGithubRelease();
      if (latest && isNewerVersion(latest.version, currentVersion)) {
        mainWindow?.webContents.send('updater:status', {
          status: 'manual-available',
          version: latest.version,
          releaseUrl: latest.releaseUrl,
          message: `Nova versão v${latest.version} disponível no GitHub!`,
        });
        return {
          ok: true,
          updateAvailable: true,
          manualDownloadOnly: true,
          updateInfo: latest,
          currentVersion,
        };
      }
      return {
        ok: true,
        updateAvailable: false,
        currentVersion,
      };
    } finally {
      isCheckingUpdates = false;
    }
  });

  ipcMain.handle('updater:quit-and-install', () => {
    if (autoUpdater) autoUpdater.quitAndInstall(false, true);
  });

  ipcMain.handle('app:version', () => app.getVersion());

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (currentAnalyzerProcess) {
    terminateProcessTree(currentAnalyzerProcess);
    currentAnalyzerProcess = null;
  }
});

app.on('will-quit', () => {
  if (currentAnalyzerProcess) {
    terminateProcessTree(currentAnalyzerProcess);
    currentAnalyzerProcess = null;
  }
});

module.exports = {
  stripUtf8Bom,
  getDataDir,
  createPreMigrationBackup,
  createPreImportBackup,
  migrateAndNormalize,
  formatDataPayload,
  loadData,
  handleDataImport,
  handleDataSave,
  queueSaveData,
  isNewerVersion,
  resolveAnalyzerCommand,
  validateRiotMatchId,
  sanitizeRiotError,
  normalizeRiotAllyRoster,
  runRiotCliCommand,
  handleRiotStatus,
  handleRiotListCustomMatches,
  handleRiotFetchMatchDetails,
  RIOT_CLI_TIMEOUT_MS,
};
