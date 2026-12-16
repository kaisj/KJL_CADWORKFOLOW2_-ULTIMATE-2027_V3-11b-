export type BuildStrategy = 'Family' | 'PerYear';
export type SdkMode = 'Hybrid' | 'NuGet' | 'Local';
export type BuildConfiguration = 'Release' | 'Debug';
export type DeployScope = 'User' | 'AllUsers' | 'ProgramFiles' | 'Custom';
export type LockPolicy = 'block' | 'defer' | 'netload';
export type BridgeRunMode = 'simulation' | 'live';

export interface AcadRelease {
  year: number;
  series: string;
  seriesNum: number;
  family: 'R20' | 'R21' | 'R22' | 'R23' | 'R24' | 'R25' | 'R26';
  familyFolder: string;
  tfm: 'net45' | 'net46' | 'net47' | 'net48' | 'net8.0-windows' | 'net10.0-windows';
  runtimeLabel: string;
  clrAttribute: string;
  nugetVersion: string;
  arch: string;
  ide: string;
  dwgFormat: string;
  defines: string;
  binaryBreak: boolean;
  breakLabel?: string;
  defaultPath: string;
  defaultInstalled: boolean;
  badgeColor: string;
  notes: string;
}

export const ACAD_RELEASES: AcadRelease[] = [
  {
    year: 2015, series: 'R20.0', seriesNum: 20.0, family: 'R20', familyFolder: 'R20_net45',
    tfm: 'net45', runtimeLabel: '.NET 4.5', clrAttribute: '.NETFramework,Version=v4.5',
    nugetVersion: '20.0.0', arch: 'x64 (x86 legacy)', ide: 'VS 2012+ / RefAsm', dwgFormat: 'DWG 2013',
    defines: 'ACAD2015;ACAD_R20;NETFRAMEWORK;LEGACY_NET45', binaryBreak: true, breakLabel: 'Base R20',
    defaultPath: 'C:\\Program Files\\Autodesk\\AutoCAD 2015', defaultInstalled: false, badgeColor: '#fbbf24',
    notes: 'Pas de Task.CompletedTask, Array.Empty<T> ni RunContinuationsAsynchronously (apparus en .NET 4.6). Protégé par #if LEGACY_NET45. Microsoft.NETFramework.ReferenceAssemblies évite d’installer l’ancien Developer Pack.',
  },
  {
    year: 2016, series: 'R20.1', seriesNum: 20.1, family: 'R20', familyFolder: 'R20_net45',
    tfm: 'net45', runtimeLabel: '.NET 4.5', clrAttribute: '.NETFramework,Version=v4.5',
    nugetVersion: '20.1.0', arch: 'x64 (x86 legacy)', ide: 'VS 2012+ / RefAsm', dwgFormat: 'DWG 2013',
    defines: 'ACAD2016;ACAD_R20;NETFRAMEWORK;LEGACY_NET45', binaryBreak: false,
    defaultPath: 'C:\\Program Files\\Autodesk\\AutoCAD 2016', defaultInstalled: false, badgeColor: '#fbbf24',
    notes: 'Compatible binaire avec R20.0 (AutoCAD 2015). SECURELOAD actif : %APPDATA%\\Autodesk\\ApplicationPlugins est reconnu comme emplacement Autoloader.',
  },
  {
    year: 2017, series: 'R21.0', seriesNum: 21.0, family: 'R21', familyFolder: 'R21_net46',
    tfm: 'net46', runtimeLabel: '.NET 4.6', clrAttribute: '.NETFramework,Version=v4.6',
    nugetVersion: '21.0.2', arch: 'x64 (x86 legacy)', ide: 'VS 2015+ / RefAsm', dwgFormat: 'DWG 2013',
    defines: 'ACAD2017;ACAD_R21;NETFRAMEWORK', binaryBreak: true, breakLabel: 'Rupture R21',
    defaultPath: 'C:\\Program Files\\Autodesk\\AutoCAD 2017', defaultInstalled: false, badgeColor: '#fb923c',
    notes: 'Rupture binaire avec R20 et passage à .NET Framework 4.6. Recompilation dédiée requise contre acdbmgd/accoremgd/acmgd 21.0.',
  },
  {
    year: 2018, series: 'R22.0', seriesNum: 22.0, family: 'R22', familyFolder: 'R22_net46',
    tfm: 'net46', runtimeLabel: '.NET 4.6', clrAttribute: '.NETFramework,Version=v4.6',
    nugetVersion: '22.0.0', arch: 'x64 (x86 legacy)', ide: 'VS 2015+ / RefAsm', dwgFormat: 'DWG 2018',
    defines: 'ACAD2018;ACAD_R22;NETFRAMEWORK', binaryBreak: true, breakLabel: 'DWG 2018',
    defaultPath: 'C:\\Program Files\\Autodesk\\AutoCAD 2018', defaultInstalled: false, badgeColor: '#fb923c',
    notes: 'Rupture binaire R22 (nouveau format DWG 2018). Même TFM net46 que 2017 mais DLL AutoCAD 22.0 distincte.',
  },
  {
    year: 2019, series: 'R23.0', seriesNum: 23.0, family: 'R23', familyFolder: 'R23_net47',
    tfm: 'net47', runtimeLabel: '.NET 4.7', clrAttribute: '.NETFramework,Version=v4.7',
    nugetVersion: '23.0.0', arch: 'x64 (x86 legacy)', ide: 'VS 2017+ / RefAsm', dwgFormat: 'DWG 2018',
    defines: 'ACAD2019;ACAD_R23;NETFRAMEWORK', binaryBreak: true, breakLabel: 'Rupture R23',
    defaultPath: 'C:\\Program Files\\Autodesk\\AutoCAD 2019', defaultInstalled: false, badgeColor: '#38bdf8',
    notes: 'Rupture binaire R23, passage à .NET Framework 4.7. Dernière version proposant une édition 32 bits (le bundle cible Win64).',
  },
  {
    year: 2020, series: 'R23.1', seriesNum: 23.1, family: 'R23', familyFolder: 'R23_net47',
    tfm: 'net47', runtimeLabel: '.NET 4.7', clrAttribute: '.NETFramework,Version=v4.7',
    nugetVersion: '23.1.0', arch: 'x64 uniquement', ide: 'VS 2017+ / RefAsm', dwgFormat: 'DWG 2018',
    defines: 'ACAD2020;ACAD_R23;NETFRAMEWORK', binaryBreak: false,
    defaultPath: 'C:\\Program Files\\Autodesk\\AutoCAD 2020', defaultInstalled: false, badgeColor: '#38bdf8',
    notes: 'Compatible binaire avec R23.0 (2019). Première version AutoCAD exclusivement 64 bits (abandon définitif x86).',
  },
  {
    year: 2021, series: 'R24.0', seriesNum: 24.0, family: 'R24', familyFolder: 'R24_net48',
    tfm: 'net48', runtimeLabel: '.NET 4.8', clrAttribute: '.NETFramework,Version=v4.8',
    nugetVersion: '24.0.0', arch: 'x64 uniquement', ide: 'VS 2019 / 2022', dwgFormat: 'DWG 2018',
    defines: 'ACAD2021;ACAD_R24;NETFRAMEWORK', binaryBreak: true, breakLabel: 'Rupture R24',
    defaultPath: 'C:\\Program Files\\Autodesk\\AutoCAD 2021', defaultInstalled: false, badgeColor: '#22d3ee',
    notes: 'Ouvre la famille binaire R24 (2021–2024) sous .NET Framework 4.8. Une DLL compilée contre 24.0 tourne de 2021 à 2024.',
  },
  {
    year: 2022, series: 'R24.1', seriesNum: 24.1, family: 'R24', familyFolder: 'R24_net48',
    tfm: 'net48', runtimeLabel: '.NET 4.8', clrAttribute: '.NETFramework,Version=v4.8',
    nugetVersion: '24.1.51000', arch: 'x64 uniquement', ide: 'VS 2019 / 2022', dwgFormat: 'DWG 2018',
    defines: 'ACAD2022;ACAD_R24;NETFRAMEWORK', binaryBreak: false,
    defaultPath: 'C:\\Program Files\\Autodesk\\AutoCAD 2022', defaultInstalled: false, badgeColor: '#22d3ee',
    notes: 'Compatible binaire avec R24.0 (2021). Partage R24_net48 en stratégie Par famille.',
  },
  {
    year: 2023, series: 'R24.2', seriesNum: 24.2, family: 'R24', familyFolder: 'R24_net48',
    tfm: 'net48', runtimeLabel: '.NET 4.8', clrAttribute: '.NETFramework,Version=v4.8',
    nugetVersion: '24.2.0', arch: 'x64 uniquement', ide: 'VS 2022', dwgFormat: 'DWG 2018',
    defines: 'ACAD2023;ACAD_R24;NETFRAMEWORK', binaryBreak: false,
    defaultPath: 'C:\\Program Files\\Autodesk\\AutoCAD 2023', defaultInstalled: false, badgeColor: '#22d3ee',
    notes: 'Compatible binaire avec R24.0–R24.1. Attention aux conflits Newtonsoft.Json dans l’AppDomain — évités grâce à BridgeJson (zéro dépendance).',
  },
  {
    year: 2024, series: 'R24.3', seriesNum: 24.3, family: 'R24', familyFolder: 'R24_net48',
    tfm: 'net48', runtimeLabel: '.NET 4.8', clrAttribute: '.NETFramework,Version=v4.8',
    nugetVersion: '24.3.20', arch: 'x64 uniquement', ide: 'VS 2022', dwgFormat: 'DWG 2018',
    defines: 'ACAD2024;ACAD_R24;NETFRAMEWORK', binaryBreak: false,
    defaultPath: 'C:\\Program Files\\Autodesk\\AutoCAD 2024', defaultInstalled: true, badgeColor: '#22d3ee',
    notes: 'Dernière version AutoCAD sur .NET Framework 4.8. Incompatible avec les DLL .NET 8/10.',
  },
  {
    year: 2025, series: 'R25.0', seriesNum: 25.0, family: 'R25', familyFolder: 'R25_net8',
    tfm: 'net8.0-windows', runtimeLabel: '.NET 8.0', clrAttribute: '.NETCoreApp,Version=v8.0',
    nugetVersion: '25.0.1', arch: 'x64 uniquement', ide: 'VS 2022 17.8+ / .NET 8 SDK', dwgFormat: 'DWG 2018',
    defines: 'ACAD2025;ACAD_R25;NETCORE_ACAD', binaryBreak: true, breakLabel: 'Saut .NET 8',
    defaultPath: 'C:\\Program Files\\Autodesk\\AutoCAD 2025', defaultInstalled: true, badgeColor: '#a78bfa',
    notes: 'Migration majeure vers .NET 8.0 (net8.0-windows). Requiert UseWPF=true, UseWindowsForms=true, EnableDynamicLoading=true et ImplicitUsings=disable.',
  },
  {
    year: 2026, series: 'R25.1', seriesNum: 25.1, family: 'R25', familyFolder: 'R25_net8',
    tfm: 'net8.0-windows', runtimeLabel: '.NET 8.0', clrAttribute: '.NETCoreApp,Version=v8.0',
    nugetVersion: '25.1.0', arch: 'x64 uniquement', ide: 'VS 2022 17.12+ / .NET 8 SDK', dwgFormat: 'DWG 2018',
    defines: 'ACAD2026;ACAD_R25;NETCORE_ACAD', binaryBreak: false,
    defaultPath: 'C:\\Program Files\\Autodesk\\AutoCAD 2026', defaultInstalled: true, badgeColor: '#a78bfa',
    notes: 'Compatible binaire avec R25.0 (2025) sous .NET 8.0 (note : Update 1.2+ ajoute le support .NET 10). Cible prioritaire KJL.',
  },
  {
    year: 2027, series: 'R26.0', seriesNum: 26.0, family: 'R26', familyFolder: 'R26_net10',
    tfm: 'net10.0-windows', runtimeLabel: '.NET 10.0', clrAttribute: '.NETCoreApp,Version=v10.0',
    nugetVersion: '26.0.0', arch: 'x64 uniquement', ide: 'VS 2026 (v18) / .NET 10 SDK', dwgFormat: 'DWG 2018',
    defines: 'ACAD2027;ACAD_R26;NETCORE_ACAD;NET10_ACAD', binaryBreak: true, breakLabel: 'Saut .NET 10',
    defaultPath: 'C:\\Program Files\\Autodesk\\AutoCAD 2027', defaultInstalled: false, badgeColor: '#34d399',
    notes: 'Rupture binaire avec 2025/2026 ! Requiert .NET 10 (net10.0-windows) et VS 2026 / .NET 10 SDK. BinaryFormatter lève PlatformNotSupportedException ; CodePagesEncodingProvider requis pour CP1252.',
  },
];

export const LEGACY_COLLIDED_GUIDS = new Set([
  '{7E4A9B12-6C3D-4F81-9A20-5B1D8E3C2026}',
  '{3C8F1A04-2D9E-4B70-8E11-9F4C6A2B2015}',
]);

export const RESERVED_PLUGIN_NAMES = new Set([
  'kjlcadbridge',
  'kjlprotoolsbridge',
  'kjlbridge',
]);

export const DEFAULT_APP_ID = 'kjl-automation-studio-bridge';
export const DEFAULT_BUNDLE_NAME = 'KJLAutomationStudioBridge';
export const DEFAULT_COMMAND_GROUP = 'KJLAUTOSTUDIO';
export const DEFAULT_COMMAND_PREFIX = 'KJLASTUDIO_';
export const DEFAULT_AUTH_HEADER = 'X-KJL-Studio-Token';
export const DEFAULT_PRODUCT_CODE = '{0BA4B1BA-2CCD-44DE-80E8-77161DAF637E}';
export const DEFAULT_UPGRADE_CODE = '{EDA3241E-EF22-4A2B-996F-1B42084C0171}';
export const DEFAULT_BRIDGE_PORT = 5280;

export const DEFAULT_COMMANDS = [
  'KJLASTUDIO_START',
  'KJLASTUDIO_STOP',
  'KJLASTUDIO_RESTART',
  'KJLASTUDIO_STATUS',
  'KJLASTUDIO_SELFTEST',
];

export function buildDefaultCommands(prefix = DEFAULT_COMMAND_PREFIX): string[] {
  const clean = (prefix || DEFAULT_COMMAND_PREFIX).toUpperCase().replace(/[^A-Z0-9_]/g, '');
  const p = clean.endsWith('_') ? clean : `${clean}_`;
  return ['START', 'STOP', 'RESTART', 'STATUS', 'SELFTEST'].map(s => `${p}${s}`);
}

export interface BridgeSettings {
  bundleName: string;
  appId: string;
  commandGroup: string;
  commandPrefix: string;
  authHeader: string;
  appVersion: string;
  company: string;
  description: string;
  productCode: string;
  upgradeCode: string;
  port: number;
  flaskPort: number;
  autoStart: boolean;
  loadOnStartup: boolean;
  requireToken: boolean;
  authToken: string;
  allowedOrigins: string[];
  requestTimeoutMs: number;
  strategy: BuildStrategy;
  sdkMode: SdkMode;
  configuration: BuildConfiguration;
  scope: DeployScope;
  windowsUser: string;
  customPluginsDir: string;
  autoBackup: boolean;
  atomicSwap: boolean;
  unblockFiles: boolean;
  postDeployHashCheck: boolean;
  autoRollbackOnFail: boolean;
  autoDeployAfterVerify: boolean;
  lockPolicy: LockPolicy;
  certThumbprint: string;
  platformFilter: 'AutoCAD*' | 'AutoCAD';
  runMode: BridgeRunMode;
  viaFlask?: boolean;
  activeAcadYear: number;
}

export const DEFAULT_BRIDGE_SETTINGS: BridgeSettings = {
  bundleName: DEFAULT_BUNDLE_NAME,
  appId: DEFAULT_APP_ID,
  commandGroup: DEFAULT_COMMAND_GROUP,
  commandPrefix: DEFAULT_COMMAND_PREFIX,
  authHeader: DEFAULT_AUTH_HEADER,
  appVersion: '3.0.0',
  company: 'KJL Engineering',
  description: 'KJL AutoCAD Automation Studio — Bridge HTTP loopback dédié (AutoCAD 2015 à 2027)',
  productCode: DEFAULT_PRODUCT_CODE,
  upgradeCode: DEFAULT_UPGRADE_CODE,
  port: DEFAULT_BRIDGE_PORT,
  flaskPort: 5000,
  autoStart: true,
  loadOnStartup: true,
  requireToken: true,
  authToken: generateToken(),
  allowedOrigins: ['http://localhost:5173', 'http://127.0.0.1:5173'],
  requestTimeoutMs: 15000,
  strategy: 'Family',
  sdkMode: 'Hybrid',
  configuration: 'Release',
  scope: 'User',
  windowsUser: 'KJL',
  customPluginsDir: 'C:\\Users\\KJL\\AppData\\Roaming\\Autodesk\\ApplicationPlugins',
  autoBackup: true,
  atomicSwap: true,
  unblockFiles: true,
  postDeployHashCheck: true,
  autoRollbackOnFail: true,
  autoDeployAfterVerify: true,
  lockPolicy: 'block',
  certThumbprint: '',
  platformFilter: 'AutoCAD*',
  runMode: 'simulation',
  viaFlask: false,
  activeAcadYear: 2026,
};

export function sanitizeAllowedOrigins(raw: unknown): string[] {
  const values = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
  const valid = values.filter((value): value is string => typeof value === 'string').map(value => value.trim()).filter(value => {
    try {
      const url = new URL(value);
      return (url.protocol === 'http:' || url.protocol === 'https:')
        && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
        && !url.username && !url.password && !url.search && !url.hash
        && url.origin === value;
    } catch {
      return false;
    }
  });
  return [...new Set(valid)];
}

/** Migre automatiquement une config locale héritée (KJLCadBridge / port 5180 / anciens GUIDs) vers l'identité unique. */
export function migrateLegacyBridgeSettings(raw: Partial<BridgeSettings>): BridgeSettings {
  const merged: BridgeSettings = { ...DEFAULT_BRIDGE_SETTINGS, ...raw };
  const injectedToken = import.meta.env?.VITE_KJL_API_TOKEN?.trim();
  if (injectedToken) merged.authToken = injectedToken;
  else if (!merged.authToken || merged.authToken === 'kjl_autostudio_4d7a9c2e8f1b' || merged.authToken.length < 32) merged.authToken = generateToken();
  merged.requireToken = true;
  const injectedOrigins = import.meta.env?.VITE_KJL_ALLOWED_ORIGINS;
  merged.allowedOrigins = sanitizeAllowedOrigins(injectedOrigins || merged.allowedOrigins);
  if (!merged.allowedOrigins.length) merged.allowedOrigins = [...DEFAULT_BRIDGE_SETTINGS.allowedOrigins];
  if (!raw.bundleName || raw.bundleName === 'KJLCadBridge') merged.bundleName = DEFAULT_BUNDLE_NAME;
  if (!raw.appId) merged.appId = DEFAULT_APP_ID;
  if (!raw.commandGroup || raw.commandGroup === 'KJL') merged.commandGroup = DEFAULT_COMMAND_GROUP;
  if (!raw.commandPrefix || raw.commandPrefix === 'KJLBRIDGE_') merged.commandPrefix = DEFAULT_COMMAND_PREFIX;
  if (!raw.authHeader || raw.authHeader === 'X-KJL-Token') merged.authHeader = DEFAULT_AUTH_HEADER;
  if (!raw.productCode || LEGACY_COLLIDED_GUIDS.has(raw.productCode.toUpperCase())) merged.productCode = DEFAULT_PRODUCT_CODE;
  if (!raw.upgradeCode || LEGACY_COLLIDED_GUIDS.has(raw.upgradeCode.toUpperCase())) merged.upgradeCode = DEFAULT_UPGRADE_CODE;
  if (!raw.port || raw.port === 5180) merged.port = DEFAULT_BRIDGE_PORT;
  if (!raw.appVersion || raw.appVersion === '2.5.0' || raw.appVersion === '2.6.0' || raw.appVersion === '2.7.0') {
    merged.appVersion = DEFAULT_BRIDGE_SETTINGS.appVersion;
  }
  return merged;
}

export function isPortInForeignRange(port: number, flaskPort = 5000): string | null {
  if (port === flaskPort) return `Conflit avec le port Flask (${flaskPort}).`;
  if (port >= 5055 && port <= 5070) return `Plage 5055–5070 réservée à KJLProToolsBridge.`;
  if (port === 5180) return `Port 5180 utilisé par l'ancien KJLCadBridge générique.`;
  return null;
}

export function pickDedicatedPort(currentPort: number, flaskPort = 5000): number {
  const candidates = [5280, 5285, 5290, 5295, 5310, 5320, 5340, 5360, 5380, 5410];
  const next = candidates.find(p => p !== currentPort && p !== flaskPort);
  return next ?? 5280 + ((Math.floor(Math.random() * 190) + 1) % 200);
}

export interface BuildUnit {
  id: string;
  buildYear: number;
  family: AcadRelease['family'];
  folder: string;
  seriesMin: string;
  seriesMax: string;
  seriesMinNum: number;
  seriesMaxNum: number;
  tfm: AcadRelease['tfm'];
  runtimeLabel: string;
  clrAttribute: string;
  nugetVersion: string;
  years: number[];
  modulePath: string;
  badgeColor: string;
}

export interface UnitBuildArtifact {
  unitId: string;
  status: 'idle' | 'building' | 'success' | 'error';
  sdkUsed: 'Local' | 'NuGet';
  dllSizeKb: number;
  sha256: string;
  durationMs: number;
  warnings: number;
  error?: string;
  builtAt?: string;
}

export interface DeploySnapshot {
  id: string;
  backupName: string;
  version: string;
  timestamp: string;
  targetPath: string;
  strategy: BuildStrategy;
  years: number[];
  unitCount: number;
  manifestHash: string;
  status: 'active' | 'backup' | 'rolled-back' | 'uninstalled';
  mode: BridgeRunMode;
  note: string;
}

export function resolvePluginsRoot(s: BridgeSettings): string {
  const user = (s.windowsUser || 'Utilisateur').trim();
  switch (s.scope) {
    case 'User': return `C:\\Users\\${user}\\AppData\\Roaming\\Autodesk\\ApplicationPlugins`;
    case 'AllUsers': return 'C:\\ProgramData\\Autodesk\\ApplicationPlugins';
    case 'ProgramFiles': return 'C:\\Program Files\\Autodesk\\ApplicationPlugins';
    case 'Custom': return (s.customPluginsDir || `C:\\Users\\${user}\\AppData\\Roaming\\Autodesk\\ApplicationPlugins`).replace(/\\+$/, '');
  }
}

export function resolveEnvPluginsRoot(s: BridgeSettings): string {
  switch (s.scope) {
    case 'User': return '%APPDATA%\\Autodesk\\ApplicationPlugins';
    case 'AllUsers': return '%PROGRAMDATA%\\Autodesk\\ApplicationPlugins';
    case 'ProgramFiles': return '%PROGRAMFILES%\\Autodesk\\ApplicationPlugins';
    case 'Custom': return resolvePluginsRoot(s);
  }
}

export function resolveBundlePath(s: BridgeSettings): string {
  return `${resolvePluginsRoot(s)}\\${s.bundleName}.bundle`;
}

export function resolveBuildUnits(selectedYears: number[], strategy: BuildStrategy, bundleName: string): BuildUnit[] {
  const chosen = ACAD_RELEASES.filter(r => selectedYears.includes(r.year)).sort((a, b) => a.year - b.year);
  if (!chosen.length) return [];

  if (strategy === 'PerYear') {
    return chosen.map(r => {
      const folder = `${r.year}_${r.tfm.replace('-windows', '')}`;
      return {
        id: `ACAD${r.year}`,
        buildYear: r.year,
        family: r.family,
        folder,
        seriesMin: r.series,
        seriesMax: r.series,
        seriesMinNum: r.seriesNum,
        seriesMaxNum: r.seriesNum,
        tfm: r.tfm,
        runtimeLabel: r.runtimeLabel,
        clrAttribute: r.clrAttribute,
        nugetVersion: r.nugetVersion,
        years: [r.year],
        modulePath: `./Contents/Win64/${folder}/${bundleName}.dll`,
        badgeColor: r.badgeColor,
      };
    });
  }

  const byFamily = new Map<AcadRelease['family'], AcadRelease[]>();
  for (const r of chosen) {
    const arr = byFamily.get(r.family) || [];
    arr.push(r);
    byFamily.set(r.family, arr);
  }

  const units: BuildUnit[] = [];
  for (const [, items] of byFamily) {
    const first = items[0];
    const last = items[items.length - 1];
    units.push({
      id: first.familyFolder,
      buildYear: first.year,
      family: first.family,
      folder: first.familyFolder,
      seriesMin: first.series,
      seriesMax: last.series,
      seriesMinNum: first.seriesNum,
      seriesMaxNum: last.seriesNum,
      tfm: first.tfm,
      runtimeLabel: first.runtimeLabel,
      clrAttribute: first.clrAttribute,
      nugetVersion: first.nugetVersion,
      years: items.map(i => i.year),
      modulePath: `./Contents/Win64/${first.familyFolder}/${bundleName}.dll`,
      badgeColor: first.badgeColor,
    });
  }
  return units;
}

const escXml = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function generatePackageContentsXml(
  settings: BridgeSettings,
  units: BuildUnit[],
  commands: string[],
): string {
  const loadStartup = settings.loadOnStartup ? 'True' : 'False';
  const cmdLines = commands
    .map(c => `        <Command Global="${escXml(c)}" Local="${escXml(c)}" />`)
    .join('\n');

  const compBlocks = units.map(u => {
    const span = u.years.length > 1 ? `${u.years[0]}-${u.years[u.years.length - 1]}` : `${u.years[0]}`;
    const group = settings.commandGroup || DEFAULT_COMMAND_GROUP;
    return [
      `  <!-- AutoCAD ${span} (${u.seriesMin}${u.seriesMin !== u.seriesMax ? ' - ' + u.seriesMax : ''}) : ${u.runtimeLabel} -->`,
      `  <Components Description="${escXml(settings.bundleName)} ${u.id} (AutoCAD ${span}, ${u.tfm})">`,
      `    <RuntimeRequirements OS="Win64" Platform="${settings.platformFilter}" SeriesMin="${u.seriesMin}" SeriesMax="${u.seriesMax}" />`,
      `    <ComponentEntry AppName="${escXml(settings.bundleName)}" Version="${escXml(settings.appVersion)}" ModuleName="${escXml(u.modulePath)}" AppDescription="KJL Automation Studio Bridge ${u.id}" LoadOnAutoCADStartup="${loadStartup}" LoadOnCommandInvocation="True">`,
      `      <Commands GroupName="${escXml(group)}">`,
      cmdLines,
      `      </Commands>`,
      `    </ComponentEntry>`,
      `  </Components>`,
    ].join('\n');
  }).join('\n\n');

  return [
    `<?xml version="1.0" encoding="utf-8"?>`,
    `<ApplicationPackage`,
    `  SchemaVersion="1.0"`,
    `  AutodeskProduct="AutoCAD"`,
    `  ProductType="Application"`,
    `  Name="${escXml(settings.bundleName)}"`,
    `  AppVersion="${escXml(settings.appVersion)}"`,
    `  Description="${escXml(settings.description)}"`,
    `  Author="${escXml(settings.company)}"`,
    `  AppNameSpace="kjl.automation.studio.bridge"`,
    `  ProductCode="${escXml(settings.productCode)}"`,
    `  UpgradeCode="${escXml(settings.upgradeCode)}"`,
    `  SupportedLocales="Enu|Fra"`,
    `  FriendlyVersion="${escXml(settings.appVersion)}">`,
    ``,
    `  <CompanyDetails Name="${escXml(settings.company)}" Url="https://github.com/kaisj" Email="support@kjl-autostudio.local" />`,
    ``,
    compBlocks,
    `</ApplicationPackage>`,
    ``,
  ].join('\n');
}

export function generateBridgeConfigJson(settings: BridgeSettings): string {
  return JSON.stringify({
    host: '127.0.0.1',
    port: settings.port,
    appId: settings.appId,
    bundleName: settings.bundleName,
    productCode: settings.productCode,
    commandPrefix: settings.commandPrefix,
    authHeader: settings.authHeader,
    autoStart: settings.autoStart,
    requireToken: true,
    authToken: settings.authToken,
    allowedOrigins: sanitizeAllowedOrigins(settings.allowedOrigins),
    requestTimeoutMs: settings.requestTimeoutMs,
    maxPayloadBytes: 10485760,
    version: settings.appVersion,
  }, null, 2);
}

export function generatePowerShellCommand(settings: BridgeSettings, selectedYears: number[], verifyOnly = false): string {
  const years = [...selectedYears].sort((a, b) => a - b).join(',');
  const parts = [
    '.\\scripts\\Build-Verify-Deploy-Bridge.ps1',
    `-Targets "${years || '2026'}"`,
    `-Strategy ${settings.strategy}`,
    `-SdkMode ${settings.sdkMode}`,
    `-Configuration ${settings.configuration}`,
    `-Scope ${settings.scope}`,
    `-BundleName "${settings.bundleName}"`,
    `-AppId "${settings.appId}"`,
    `-CommandGroup "${settings.commandGroup}"`,
    `-CommandPrefix "${settings.commandPrefix}"`,
    `-AuthHeader "${settings.authHeader}"`,
    `-ProductCode "${settings.productCode}"`,
    `-UpgradeCode "${settings.upgradeCode}"`,
    `-AppVersion "${settings.appVersion}"`,
    `-Port ${settings.port}`,
    `-AllowedOrigins "${sanitizeAllowedOrigins(settings.allowedOrigins).join(',')}"`,
  ];
  if (settings.scope === 'Custom') parts.push(`-CustomPluginsDir "${settings.customPluginsDir}"`);
  if (settings.authToken) parts.push(`-RequireToken -AuthToken "${settings.authToken}"`);
  if (settings.certThumbprint.trim()) parts.push(`-CertThumbprint "${settings.certThumbprint.trim()}"`);
  if (verifyOnly) parts.push('-VerifyOnly');
  return parts.join(' ');
}

export function generateGuid(): string {
  const hex = () => Math.floor((1 + Math.random()) * 0x10000).toString(16).substring(1).toUpperCase();
  return `{${hex()}${hex()}-${hex()}-4${hex().slice(1)}-A${hex().slice(1)}-${hex()}${hex()}${hex()}}`;
}

export function generateToken(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return `kjl_${Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')}`;
}

/** Génère un profil d'identité complet et unique (utile pour éviter toute collision avec d'autres plugins). */
export function generateUniqueProfile(suffix?: string): Pick<BridgeSettings, 'appId' | 'bundleName' | 'commandGroup' | 'commandPrefix' | 'authHeader' | 'productCode' | 'upgradeCode' | 'authToken' | 'port'> {
  const raw = (suffix || '').trim().replace(/[^A-Za-z0-9]/g, '');
  const slug = raw ? `-${raw.toLowerCase()}` : '';
  const pascal = raw ? raw[0].toUpperCase() + raw.slice(1) : '';
  const upper = raw ? raw.toUpperCase() : '';
  return {
    appId: `${DEFAULT_APP_ID}${slug}`,
    bundleName: `${DEFAULT_BUNDLE_NAME}${pascal}`,
    commandGroup: upper ? `KJLAUTOSTUDIO${upper}` : DEFAULT_COMMAND_GROUP,
    commandPrefix: upper ? `KJLAUTOST_${upper}_` : DEFAULT_COMMAND_PREFIX,
    authHeader: upper ? `X-KJL-Studio-${pascal}-Token` : DEFAULT_AUTH_HEADER,
    productCode: generateGuid(),
    upgradeCode: generateGuid(),
    authToken: generateToken(),
    port: pickDedicatedPort(DEFAULT_BRIDGE_PORT),
  };
}

export function generateReadmeMd(settings: BridgeSettings, selectedYears: number[]): string {
  const cmd = generatePowerShellCommand(settings, selectedYears, false);
  const cmdVerify = generatePowerShellCommand(settings, selectedYears, true);
  return `# ${settings.bundleName} v${settings.appVersion} — Kit AutoCAD 2015 à 2027

Plugin C# AutoCAD .NET (Autoloader \`.bundle\`) généré par **KJL AutoCAD Automation Studio**.

## Prérequis Windows
- Windows 10 / 11 (64 bits)
- **.NET SDK 8.0** (pour AutoCAD 2025–2026 et compilation SDK-style des cibles \`net45\`–\`net48\` via \`Microsoft.NETFramework.ReferenceAssemblies\`)
- **.NET SDK 10.0** (requis pour **AutoCAD 2027 / R26.0** \`net10.0-windows\`)
- Accès NuGet (\`AutoCAD.NET\`) OU AutoCAD / ObjectARX SDK installé localement (\`-SdkMode Hybrid|NuGet|Local\`)

## 1. Compiler & vérifier sans déployer (10 Gates bloquantes)
\`\`\`powershell
${cmdVerify}
\`\`\`

## 2. Compiler, vérifier et déployer automatiquement
Destination : \`${resolveEnvPluginsRoot(settings)}\\${settings.bundleName}.bundle\`

\`\`\`powershell
${cmd}
\`\`\`
Ou double-cliquez sur \`scripts\\deploy-bridge.bat\`.

## 3. Rollback / Désinstallation
\`\`\`powershell
.\\scripts\\Build-Verify-Deploy-Bridge.ps1 -Rollback
.\\scripts\\Build-Verify-Deploy-Bridge.ps1 -Uninstall
\`\`\`

## 4. Pilotage direct depuis l'interface KJL Studio (Flask)
\`\`\`powershell
pip install flask
python backend\\bridge_deployer.py
\`\`\`
Puis basculez le **Bridge C# Studio** en mode **Live Localhost** (\`http://127.0.0.1:${settings.flaskPort}\`).

## Identité unique (anti-conflit)
- **App ID** : \`${settings.appId}\`
- **Bundle / DLL** : \`${settings.bundleName}.bundle\` / \`${settings.bundleName}.dll\`
- **ProductCode** : \`${settings.productCode}\`
- **UpgradeCode** : \`${settings.upgradeCode}\`
- **En-tête Auth** : \`${settings.authHeader}\`

## 5. Commandes dans AutoCAD (groupe \`${settings.commandGroup}\`)
- \`${settings.commandPrefix}STATUS\` — état, version, ID unique, TFM, port (\`127.0.0.1:${settings.port}\`)
- \`${settings.commandPrefix}SELFTEST\` — auto-test \`LockDocument\` + \`Transaction\` + \`Handle\` + JSON
- \`${settings.commandPrefix}START\` / \`${settings.commandPrefix}STOP\` / \`${settings.commandPrefix}RESTART\`
`;
}
