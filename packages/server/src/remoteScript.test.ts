import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  REMOTE_SCRIPT_MARKER,
  SF_DATALESS,
  checkRemoteScriptOffloaded,
  findOffloadedFiles,
  parseUserLibraryFromCfg,
  ensureRemoteScript,
  findBundledRemoteScript,
  isLocalHost,
} from './remoteScript.js';

describe('ensureRemoteScript', () => {
  let home: string;
  let bundle: string;
  let target: string;

  beforeEach(() => {
    const root = mkdtempSync(join(tmpdir(), 'unableset-rs-'));
    home = join(root, 'home');
    bundle = join(root, 'bundle', 'AbletonOSC');
    mkdirSync(join(bundle, 'abletonosc'), { recursive: true });
    writeFileSync(join(bundle, '__init__.py'), '# script');
    writeFileSync(join(bundle, 'abletonosc', 'song.py'), '# song');
    writeFileSync(join(bundle, REMOTE_SCRIPT_MARKER), 'v2\n');
    mkdirSync(join(home, 'Music', 'Ableton', 'User Library'), { recursive: true });
    target = join(home, 'Music', 'Ableton', 'User Library', 'Remote Scripts', 'AbletonOSC');
  });

  const runAll = (oscHost = '127.0.0.1', platform: NodeJS.Platform = 'darwin') =>
    ensureRemoteScript({ oscHost, platform, home, bundleDir: bundle });
  const run = (oscHost = '127.0.0.1', platform: NodeJS.Platform = 'darwin') =>
    runAll(oscHost, platform)[0]!;

  it('installs into Remote Scripts when missing', () => {
    expect(run().status).toBe('installed');
    expect(existsSync(join(target, 'abletonosc', 'song.py'))).toBe(true);
    expect(run().status).toBe('up-to-date');
  });

  it('never touches a folder the user installed', () => {
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, '__init__.py'), '# own');
    expect(run().status).toBe('user-installed');
    expect(readFileSync(join(target, '__init__.py'), 'utf8')).toBe('# own');
  });

  it('replaces our own older copy', () => {
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, REMOTE_SCRIPT_MARKER), 'v1');
    writeFileSync(join(target, 'stale.py'), '# old');
    expect(run().status).toBe('updated');
    expect(existsSync(join(target, 'stale.py'))).toBe(false);
    expect(readFileSync(join(target, REMOTE_SCRIPT_MARKER), 'utf8').trim()).toBe('v2');
  });

  it('skips when Live runs elsewhere or the platform has no Live', () => {
    expect(run('192.168.1.20').status).toBe('skipped-remote-live');
    expect(run('127.0.0.1', 'linux').status).toBe('unsupported-platform');
  });

  it('uses the Windows User Library', () => {
    mkdirSync(join(home, 'Documents', 'Ableton', 'User Library'), { recursive: true });
    const result = run('localhost', 'win32');
    expect(result.status).toBe('installed');
    expect(result.target).toContain(join('Documents', 'Ableton'));
  });

  it('does not create a User Library that is not there', () => {
    const [result] = ensureRemoteScript({
      oscHost: '127.0.0.1',
      platform: 'darwin',
      home: join(home, 'nobody'),
      bundleDir: bundle,
    });
    expect(result!.status).toBe('no-user-library');
  });

  it('follows a User Library moved elsewhere (Library.cfg), e.g. into OneDrive', () => {
    const moved = join(home, 'OneDrive', 'Musik', 'Ableton');
    mkdirSync(join(moved, 'User Library'), { recursive: true });
    const cfg = `<Ableton><ContentLibrary><UserLibrary><LibraryProject Id="1"><ProjectLocation />
      <ProjectName Value="User Library" /><ProjectPath Value="${moved}/" /></LibraryProject></UserLibrary></ContentLibrary></Ableton>`;
    for (const version of ['Live 12.4.16', 'Live 12.3']) {
      const dir = join(home, 'Library', 'Preferences', 'Ableton', version);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'Library.cfg'), cfg);
    }
    // Live 10 points somewhere else and is ignored (AbletonOSC needs 11+)
    const old = join(home, 'Library', 'Preferences', 'Ableton', 'Live 10.1');
    mkdirSync(old, { recursive: true });
    writeFileSync(join(old, 'Library.cfg'), cfg.replace(moved, join(home, 'old')));

    const results = runAll();
    expect(results).toHaveLength(1);
    expect(results[0]!.status).toBe('installed');
    expect(existsSync(join(moved, 'User Library', 'Remote Scripts', 'AbletonOSC', '__init__.py'))).toBe(
      true,
    );
  });
});

describe('offloaded AbletonOSC (OneDrive/iCloud on demand)', () => {
  let dir: string;
  beforeEach(() => {
    dir = join(mkdtempSync(join(tmpdir(), 'unableset-off-')), 'AbletonOSC');
    mkdirSync(join(dir, 'abletonosc'), { recursive: true });
    writeFileSync(join(dir, '__init__.py'), '# script');
    writeFileSync(join(dir, 'abletonosc', 'song.py'), '# song');
    writeFileSync(join(dir, REMOTE_SCRIPT_MARKER), 'v2\n');
  });
  // song.py is a cloud placeholder, the rest is local (0x40 = UF_TRACKED)
  const flags = (paths: string[]) =>
    paths.map((p) => (p.endsWith('song.py') ? SF_DATALESS | 0x20 : 0x40));

  it('lists dataless files relative to the folder', () => {
    expect(findOffloadedFiles(dir, 'darwin', flags)).toEqual([join('abletonosc', 'song.py')]);
    expect(findOffloadedFiles(dir, 'darwin', (paths) => paths.map(() => 0x40))).toEqual([]);
  });

  it('only checks on macOS and tolerates missing folders or unknown flags', () => {
    expect(findOffloadedFiles(dir, 'win32', flags)).toEqual([]);
    expect(findOffloadedFiles(join(dir, 'nope'), 'darwin', flags)).toEqual([]);
    expect(findOffloadedFiles(dir, 'darwin', (paths) => paths.map(() => undefined))).toEqual([]);
  });

  it('reads real flags of local files as not offloaded', () => {
    if (process.platform !== 'darwin') return;
    expect(findOffloadedFiles(dir, 'darwin')).toEqual([]);
  });

  it('install reports the folder as offloaded without reading or replacing it', () => {
    const home = join(dir, '..', 'home');
    const library = join(home, 'Music', 'Ableton', 'User Library');
    const target = join(library, 'Remote Scripts', 'AbletonOSC');
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, REMOTE_SCRIPT_MARKER), 'v1');
    writeFileSync(join(target, 'manager.py'), '# offloaded');
    const readFileFlags = (paths: string[]) => paths.map(() => SF_DATALESS);
    const options = { oscHost: '127.0.0.1', platform: 'darwin' as const, home, readFileFlags };

    const [result] = ensureRemoteScript({ ...options, bundleDir: dir });
    expect(result!.status).toBe('offloaded');
    expect(result!.message).toContain('Immer auf diesem Gerät behalten');
    // our older copy was not replaced
    expect(readFileSync(join(target, REMOTE_SCRIPT_MARKER), 'utf8')).toBe('v1');

    const warnings = checkRemoteScriptOffloaded(options);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('2 Datei(en)');
    expect(checkRemoteScriptOffloaded({ ...options, oscHost: '192.168.1.20' })).toEqual([]);
    expect(
      checkRemoteScriptOffloaded({ ...options, readFileFlags: (paths) => paths.map(() => 0) }),
    ).toEqual([]);
  });
});

describe('bundled script', () => {
  it('ships AbletonOSC with a version marker', () => {
    const dir = findBundledRemoteScript();
    expect(dir).toBeDefined();
    expect(existsSync(join(dir!, 'abletonosc', 'song.py'))).toBe(true);
  });

  it('reads the User Library from Library.cfg', () => {
    const xml =
      '<UserLibrary><LibraryProject Id="1"><ProjectLocation /><ProjectName Value="User Library" />' +
      '<ProjectPath Value="/Users/x/OneDrive/Musik/Ableton" /></LibraryProject></UserLibrary>';
    expect(parseUserLibraryFromCfg(xml)).toBe(join('/Users/x/OneDrive/Musik/Ableton', 'User Library'));
    expect(parseUserLibraryFromCfg('<Ableton />')).toBeUndefined();
  });

  it('recognises local hosts', () => {
    expect(isLocalHost('127.0.0.1')).toBe(true);
    expect(isLocalHost('localhost')).toBe(true);
    expect(isLocalHost('10.0.0.2')).toBe(false);
  });
});
