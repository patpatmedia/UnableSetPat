/**
 * Installs the bundled AbletonOSC Remote Script into Live's User Library, the
 * way AbleSet installs its own script: the user only has to pick
 * "AbletonOSC" once under Preferences → Link/Tempo/MIDI → Control Surface.
 *
 * Rules:
 * - Only when Live runs on this machine (OSC host is local).
 * - A folder without our marker was installed by the user — never touched.
 * - A folder with our marker is replaced when the bundled version differs.
 */

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REMOTE_SCRIPT_NAME = 'AbletonOSC';
/** Marker file inside the folder; holds the upstream commit we ship. */
export const REMOTE_SCRIPT_MARKER = 'UNABLESET_VERSION';

export type RemoteScriptStatus =
  | 'installed'
  | 'updated'
  | 'up-to-date'
  | 'user-installed'
  | 'skipped-remote-live'
  | 'unsupported-platform'
  | 'no-user-library'
  | 'bundle-missing'
  | 'offloaded'
  | 'error';

export interface RemoteScriptResult {
  status: RemoteScriptStatus;
  target?: string;
  message: string;
}

export interface EnsureRemoteScriptOptions {
  oscHost: string;
  platform?: NodeJS.Platform;
  home?: string;
  bundleDir?: string;
  /** Folder holding Live's per-version preference folders (tests). */
  prefsRoot?: string;
  /** Reads BSD file flags per path (tests); default: `/usr/bin/stat -f %f`. */
  readFileFlags?: FileFlagsReader;
}

/** Returns st_flags for each path (same order), or undefined when unknown. */
export type FileFlagsReader = (paths: string[]) => (number | undefined)[];

/**
 * macOS SF_DATALESS: the file is only a placeholder of a cloud provider
 * (OneDrive/iCloud "Files On-Demand"). Reading it makes the provider download
 * it first — when the provider app is not running, the read fails with
 * ETIMEDOUT, and Live cannot import AbletonOSC (then nothing listens on 11000).
 */
export const SF_DATALESS = 0x40000000;

const statFileFlags: FileFlagsReader = (paths) => {
  if (paths.length === 0) return [];
  // stat only reads metadata, it never triggers a download
  const result = spawnSync('/usr/bin/stat', ['-f', '%f', ...paths], {
    encoding: 'utf8',
    timeout: 5000,
  });
  if (result.status !== 0 || typeof result.stdout !== 'string') return paths.map(() => undefined);
  const lines = result.stdout.trim().split('\n');
  return paths.map((_, i) => {
    const value = Number(lines[i]);
    return Number.isFinite(value) ? value : undefined;
  });
};

/**
 * Files below `dir` (relative paths) that a cloud provider has offloaded.
 * macOS only; elsewhere and on errors an empty list.
 */
export function findOffloadedFiles(
  dir: string,
  platform: NodeJS.Platform = process.platform,
  readFileFlags: FileFlagsReader = statFileFlags,
): string[] {
  if (platform !== 'darwin' || !existsSync(dir)) return [];
  let files: string[];
  try {
    // Listing a folder never downloads the files in it
    files = readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name));
  } catch {
    return [];
  }
  const flags = readFileFlags(files);
  return files
    .filter((_, i) => ((flags[i] ?? 0) & SF_DATALESS) !== 0)
    .map((file) => file.slice(dir.length + 1));
}

/** Warning text for an AbletonOSC folder with offloaded files. */
export function offloadedMessage(target: string, count: number): string {
  return (
    `AbletonOSC liegt in einem Cloud-Ordner und ${count} Datei(en) sind nur ausgelagert ` +
    `(OneDrive/iCloud „Bei Bedarf“). Live kann AbletonOSC dann nicht laden (Timeout) – ` +
    `Cloud-App starten, im Finder auf „${dirname(target)}“ „Immer auf diesem Gerät behalten“ wählen, ` +
    `dann Live neu starten und AbletonOSC als Control Surface wählen.`
  );
}

/**
 * Warnings for every local User Library whose AbletonOSC is offloaded;
 * empty when all is fine (or Live runs on another machine).
 */
export function checkRemoteScriptOffloaded(options: EnsureRemoteScriptOptions): string[] {
  const platform = options.platform ?? process.platform;
  if (!isLocalHost(options.oscHost)) return [];
  const home = options.home ?? homedir();
  return userLibraryDirs(platform, home, options.prefsRoot).flatMap((library) => {
    const target = join(library, 'Remote Scripts', REMOTE_SCRIPT_NAME);
    const offloaded = findOffloadedFiles(target, platform, options.readFileFlags);
    return offloaded.length > 0 ? [offloadedMessage(target, offloaded.length)] : [];
  });
}

const here = dirname(fileURLToPath(import.meta.url));

export function findBundledRemoteScript(): string | undefined {
  const override = process.env.UNABLESET_REMOTE_SCRIPT_DIR;
  for (const candidate of [
    override,
    // dist/ and dist-bundle/ both sit next to remote-script/
    join(here, '..', 'remote-script', REMOTE_SCRIPT_NAME),
  ]) {
    if (candidate && existsSync(join(candidate, REMOTE_SCRIPT_MARKER))) return candidate;
  }
  return undefined;
}

/** Live's default User Library; undefined where Live does not run (Linux/Pi). */
export function defaultUserLibraryDir(platform: NodeJS.Platform, home: string): string | undefined {
  if (platform === 'darwin') return join(home, 'Music', 'Ableton', 'User Library');
  if (platform === 'win32') return join(home, 'Documents', 'Ableton', 'User Library');
  return undefined;
}

/** Where Live keeps its "Live x.y.z" preference folders. */
export function livePrefsRoot(platform: NodeJS.Platform, home: string): string | undefined {
  if (platform === 'darwin') return join(home, 'Library', 'Preferences', 'Ableton');
  if (platform === 'win32') return join(home, 'AppData', 'Roaming', 'Ableton');
  return undefined;
}

/** User Library path from a Library.cfg (the user may have moved it, e.g. into OneDrive). */
export function parseUserLibraryFromCfg(xml: string): string | undefined {
  const block = /<UserLibrary>([\s\S]*?)<\/UserLibrary>/.exec(xml)?.[1];
  if (!block) return undefined;
  const path = /<ProjectPath\s+Value="([^"]+)"/.exec(block)?.[1];
  if (!path) return undefined;
  const name = /<ProjectName\s+Value="([^"]+)"/.exec(block)?.[1] ?? 'User Library';
  return join(path.replace(/[\\/]+$/, ''), name);
}

/**
 * Every User Library that Live 11+ on this machine points at, deduplicated.
 * Falls back to the default location when no Library.cfg names one.
 */
export function userLibraryDirs(
  platform: NodeJS.Platform,
  home: string,
  prefsRoot = livePrefsRoot(platform, home),
): string[] {
  const fallback = defaultUserLibraryDir(platform, home);
  if (!fallback) return [];
  const found = new Set<string>();
  if (prefsRoot && existsSync(prefsRoot)) {
    for (const entry of readdirSync(prefsRoot)) {
      const major = /^Live (\d+)/.exec(entry)?.[1];
      if (!major || Number(major) < 11) continue; // AbletonOSC needs Live 11+
      for (const cfg of [
        join(prefsRoot, entry, 'Library.cfg'),
        join(prefsRoot, entry, 'Preferences', 'Library.cfg'), // Windows layout
      ]) {
        try {
          const dir = parseUserLibraryFromCfg(readFileSync(cfg, 'utf8'));
          if (dir) found.add(dir);
        } catch {
          // no cfg in this layout
        }
      }
    }
  }
  return found.size > 0 ? [...found] : [fallback];
}

export function isLocalHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  return h === 'localhost' || h === '::1' || h.startsWith('127.');
}

function readMarker(dir: string): string | undefined {
  try {
    return readFileSync(join(dir, REMOTE_SCRIPT_MARKER), 'utf8').trim();
  } catch {
    return undefined;
  }
}

const PICK_HINT =
  'Live neu starten und unter Einstellungen → Link/Tempo/MIDI → Control Surface „AbletonOSC“ wählen (einmalig).';

export function ensureRemoteScript(options: EnsureRemoteScriptOptions): RemoteScriptResult[] {
  const platform = options.platform ?? process.platform;
  const home = options.home ?? homedir();

  if (!isLocalHost(options.oscHost)) {
    return [
      {
        status: 'skipped-remote-live',
        message: `Live läuft auf ${options.oscHost} — AbletonOSC dort selbst installieren.`,
      },
    ];
  }
  const libraries = userLibraryDirs(platform, home, options.prefsRoot);
  if (libraries.length === 0) {
    return [{ status: 'unsupported-platform', message: 'Live läuft nicht auf diesem System.' }];
  }
  const bundle = options.bundleDir ?? findBundledRemoteScript();
  if (!bundle) {
    return [{ status: 'bundle-missing', message: 'Mitgeliefertes AbletonOSC nicht gefunden.' }];
  }
  return libraries.map((library) =>
    installInto(library, bundle, platform, options.readFileFlags),
  );
}

function installInto(
  library: string,
  bundle: string,
  platform: NodeJS.Platform,
  readFileFlags?: FileFlagsReader,
): RemoteScriptResult {
  if (!existsSync(library)) {
    return {
      status: 'no-user-library',
      message: `Lives User Library nicht gefunden (${library}). AbletonOSC bitte selbst nach „Remote Scripts“ kopieren.`,
    };
  }
  const target = join(library, 'Remote Scripts', REMOTE_SCRIPT_NAME);
  const bundled = readMarker(bundle);
  try {
    if (!existsSync(target)) {
      mkdirSync(dirname(target), { recursive: true });
      cpSync(bundle, target, { recursive: true });
      return { status: 'installed', target, message: `AbletonOSC installiert (${target}). ${PICK_HINT}` };
    }
    // Before reading anything: an offloaded marker would block until timeout
    const offloaded = findOffloadedFiles(target, platform, readFileFlags);
    if (offloaded.length > 0) {
      return { status: 'offloaded', target, message: offloadedMessage(target, offloaded.length) };
    }
    const installed = readMarker(target);
    if (installed === undefined) {
      return {
        status: 'user-installed',
        target,
        message: 'AbletonOSC ist vorhanden (selbst installiert, wird nicht verändert).',
      };
    }
    if (installed === bundled) {
      return { status: 'up-to-date', target, message: 'AbletonOSC ist installiert und aktuell.' };
    }
    rmSync(target, { recursive: true, force: true });
    cpSync(bundle, target, { recursive: true });
    return {
      status: 'updated',
      target,
      message: 'AbletonOSC aktualisiert — wirksam nach dem nächsten Neustart von Live.',
    };
  } catch (error) {
    return {
      status: 'error',
      target,
      message: `AbletonOSC konnte nicht installiert werden: ${(error as Error).message}`,
    };
  }
}
