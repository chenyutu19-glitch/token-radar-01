// Token Launch Radar — build step.
//
// This program turns the sealed snapshot into everything the board needs:
// it scores the protocols through lib/model.ts and writes board.json,
// data.js, the dashboard files, the screenshots and dossier.json into
// one output directory.
//
//   node main.ts --input <snapshot.json, or a directory holding one>
//                --output <directory>
//
// Leave the flags out and it reads /input and writes /output.
// MAKEFUN_OUTPUT_DIR may name the output directory instead of --output.
// Node 22, standard library only: no installs, no network, no build.

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as model from './lib/model.ts';
import * as dossierLib from './vendor/makefun-board.ts';

// Where the snapshot and the outputs live when no flag names them.
const FALLBACK_INPUT = '/input';
const FALLBACK_OUTPUT = '/output';
// The file a snapshot directory holds.
const SNAPSHOT_FILENAME = 'snapshot.json';
// How few screenshots the gate tolerates.
const MIN_SHOTS = 3;
// A screenshot name the dossier accepts: a letter, digit or _ first,
// then letters, digits and . _ -, 1 to 128 characters, no directory.
const SHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
// The caps the dossier is built under: the text budget, at most four
// screenshots of half a megabyte each, at most 400 dashboard files
// totalling four megabytes.
const DOSSIER_LIMITS = {
  text_max_bytes: 65536,
  screenshots: { max: 4, max_bytes: 512 * 1024 },
  dashboard: { max_files: 400, max_bytes: 4 * 1024 * 1024 },
};

interface Flags {
  input: string;
  output: string;
}

/** Stop with a message: every failure in this program goes through here. */
function abort(message: string): never {
  throw new Error(message);
}

/**
 * The flags off the command line. --input and --output take their value
 * either after a space or after an =; anything else is refused.
 * MAKEFUN_OUTPUT_DIR names the output directory when --output does not.
 */
function readFlags(argv: string[]): Flags {
  let input: string | undefined;
  let output: string | undefined = process.env.MAKEFUN_OUTPUT_DIR;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    const [flag, inline] = arg.split('=', 2);
    const takeValue = (): string => {
      if (inline !== undefined) return inline;
      const next = argv[i + 1];
      if (next === undefined) abort(`${flag} needs a value`);
      i += 1;
      return next;
    };
    if (flag === '--input') input = takeValue();
    else if (flag === '--output') output = takeValue();
    else abort(`unknown argument: ${arg}`);
  }
  return { input: input ?? FALLBACK_INPUT, output: output ?? FALLBACK_OUTPUT };
}

/** The snapshot file behind --input: the file itself, or snapshot.json inside a directory. */
function snapshotPath(input: string): string {
  let info: fs.Stats;
  try {
    info = fs.statSync(input);
  } catch {
    abort(`cannot read input: ${input}`);
  }
  return info.isDirectory() ? path.join(input, SNAPSHOT_FILENAME) : input;
}

/** The snapshot behind a file: read, then let the model refuse a bad shape. */
function loadSnapshot(file: string): model.Snapshot {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    abort(`cannot read snapshot file: ${file}`);
  }
  return model.parseSnapshot(text);
}

/**
 * The screenshot gate: the directory must hold at least three files and
 * every name must be one a dossier accepts. The dossier library checks
 * the bytes itself; this is the count and the names, up front.
 */
function checkScreenshots(dir: string): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    abort(`cannot read screenshots directory: ${dir}`);
  }
  const shots = entries.filter((entry) => entry.isFile());
  if (shots.length < MIN_SHOTS) {
    abort(`screenshots/ holds ${shots.length} files, need at least ${MIN_SHOTS}`);
  }
  for (const shot of shots) {
    if (!SHOT_NAME.test(shot.name)) abort(`screenshot name not allowed: ${shot.name}`);
  }
}

/**
 * The whole build: score, write the two data files, copy the dashboard
 * and the screenshots, check the screenshots, then write the dossier.
 * Returns the number of rows on the board.
 */
function build(flags: Flags): number {
  const here = import.meta.dirname;
  const snapshot = loadSnapshot(snapshotPath(flags.input));
  const { board, radar } = model.buildRadar(snapshot);
  const refused = model.boardIssue(board, snapshot);
  if (refused !== null) abort(`board refused: ${refused}`);

  fs.mkdirSync(flags.output, { recursive: true });
  fs.writeFileSync(path.join(flags.output, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
  fs.writeFileSync(path.join(flags.output, 'data.js'), model.dataScript(radar));
  fs.cpSync(path.join(here, 'dashboard'), path.join(flags.output, 'dashboard'), { recursive: true });
  fs.cpSync(path.join(here, 'screenshots'), path.join(flags.output, 'screenshots'), { recursive: true });
  checkScreenshots(path.join(flags.output, 'screenshots'));
  const dossierBytes = dossierLib.buildDossier(flags.output, DOSSIER_LIMITS);
  fs.writeFileSync(path.join(flags.output, 'dossier.json'), dossierBytes);
  return board.length;
}

try {
  const scored = build(readFlags(process.argv.slice(2)));
  console.log(`${scored} rows scored`);
} catch (err) {
  console.error(`main.ts: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}
