// ahuac text: the 0.1 text of an Ahua file, read into an IR graph and written back.
//
//   node tools/ahuac/text/cli.ts <command> [options]
//
//   parse --in <file.ahua> [--binding <file.json>] [--out <file>]
//         read the text; writes ahua_text, text_sha256, base, graph, binding and unresolved
//   project --graph <file.json> [--binding <file.json>] [--out <file>]
//         write a graph as text, under the names of the binding when one is given
//
// A JSON result goes to stdout as UTF-8 with an LF at the end; the text has LF line ends and one LF
// at the end of the file. Rejections go to stderr as one diagnostic document in the shape of
// schema/ahuadiag.schema.json.
// Exit codes: 0 accepted, 1 rejected (diagnostics on stderr), 2 usage error.
// Rules are normative in spec/0.1-core.md; usage in tools/ahuac/README.md.

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { decodeUtf8Strict, parseStrictJson, StrictJsonError } from '../src/strict-json.ts';
import { CanonicalizeError } from '../src/jcs.ts';
import { graphBase, sha256Hex, HashError, type GraphRecord } from '../src/hash.ts';
import { diagnostic, diagnosticDocument, NO_BASE, type Diagnostic } from '../src/diag.ts';
import { TEXT_VERSION, parseText, TextError, type Binding } from './parse.ts';
import { projectText } from './project.ts';

const USAGE = `ahuac ${diagnosticDocument([]).tool.version} text: 0.1 text of an Ahua file, read into an IR graph and written back

usage: node tools/ahuac/text/cli.ts <command> [options]

  parse --in <file.ahua> [--binding <file.json>] [--out <file>]
                               read the text; writes ahua_text, text_sha256, base, graph, binding, unresolved
  project --graph <file.json> [--binding <file.json>] [--out <file>]
                               write a graph as text, under the names of the binding when one is given

exit codes: 0 accepted, 1 rejected, 2 usage error
`;

interface Args {
  positional: string[];
  options: Map<string, string>;
}

function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  const options = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 0) {
        options.set(arg.slice(2, eq), arg.slice(eq + 1));
      } else {
        options.set(arg.slice(2), argv[++i] ?? '');
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, options };
}

/** The command line was wrong. The usage text is the answer. */
class UsageError extends Error {}

/** The input was rejected. The diagnostics are the answer. */
class Rejection extends Error {
  readonly diagnostics: Diagnostic[];
  constructor(diagnostics: Diagnostic[]) {
    super('rejected');
    this.diagnostics = diagnostics;
  }
}

function isRecord(value: unknown): value is { [key: string]: unknown } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The bytes of a file as strict UTF-8, with the digest of those bytes. The BOM, if any, is kept for the grammar to reject. */
function readText(path: string): { text: string; sha256: string } {
  const bytes = readFileSync(path);
  return { text: decodeUtf8Strict(bytes), sha256: sha256Hex(bytes) };
}

function readJson(path: string): unknown {
  return parseStrictJson(decodeUtf8Strict(readFileSync(path)));
}

/** The binding a `parse` wrote. Its ULIDs are checked where they are used. */
function readBinding(path: string): Binding {
  const value = readJson(path);
  if (!isRecord(value) || !isRecord(value.names)) {
    throw new Rejection([diagnostic('E_TEXT_BINDING_MALFORMED', `the binding is not a binding: it is an object with a \`graph\` ULID and a \`names\` object of names to ULIDs`, { actual: path })]);
  }
  return { graph: value.graph as string, names: value.names as Record<string, string> };
}

/** The diagnostics for an error the tools raise, or null when it is not one of ours. */
function toolDiagnostics(error: unknown): Diagnostic[] | null {
  if (error instanceof TextError) {
    // A graph pointer when there is one, else the offset as the schema wants it: a pointer, and the number as a string.
    const path = error.path ?? (error.offset === null ? null : `/offset/${error.offset}`);
    return [diagnostic(error.code, error.message, { path, ...(error.offset === null ? {} : { actual: String(error.offset) }) })];
  }
  if (error instanceof StrictJsonError) {
    return [diagnostic(error.code, error.message, { path: `/offset/${error.offset}`, actual: String(error.offset) })];
  }
  if (error instanceof CanonicalizeError || error instanceof HashError) {
    return [diagnostic(error.code, error.message, { path: error.path })];
  }
  if (isRecord(error) && error.code === 'ENOENT') {
    return [diagnostic('E_INPUT_UNREADABLE', `cannot read input: ${String(error.path ?? '')}`, { actual: String(error.path ?? '') })];
  }
  return null;
}

function emit(value: unknown, out: string | undefined): void {
  const json = JSON.stringify(value, null, 2) + '\n';
  if (out) writeFileSync(out, json);
  else process.stdout.write(json);
}

function need(args: Args, name: string): string {
  const value = args.options.get(name);
  if (value === undefined || value === '') throw new UsageError(`--${name} is required`);
  return value;
}

/** The graph hash when one was in hand before a rejection; the diagnostic document quotes it. */
let base = NO_BASE;

function run(args: Args): void {
  switch (args.positional[0]) {
    case 'parse': {
      const binding = args.options.has('binding') ? readBinding(need(args, 'binding')) : undefined;
      const { text, sha256 } = readText(need(args, 'in'));
      const parsed = parseText(text, { bind: binding });
      // The hash is also the check that the graph has a canonical form at all.
      base = graphBase(parsed.graph);
      emit({ ahua_text: TEXT_VERSION, text_sha256: sha256, base, graph: parsed.graph, binding: parsed.binding, unresolved: parsed.unresolved }, args.options.get('out'));
      return;
    }
    case 'project': {
      const graph = readJson(need(args, 'graph')) as GraphRecord;
      base = graphBase(graph);
      const binding = args.options.has('binding') ? readBinding(need(args, 'binding')) : undefined;
      const projected = projectText(graph, binding);
      const out = args.options.get('out');
      if (out) writeFileSync(out, projected.text, 'utf8');
      else process.stdout.write(projected.text);
      return;
    }
    default:
      throw new UsageError(args.positional[0] === undefined ? 'a command is required' : `unknown command "${args.positional[0]}"`);
  }
}

/**
 * The exit code is set and never forced. On Windows a pipe takes its time, and process.exit()
 * would cut the diagnostic document off before it reached the reader.
 */
function main(): void {
  try {
    run(parseArgs(process.argv.slice(2)));
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`ahuac text: ${error.message}\n\n${USAGE}`);
      process.exitCode = 2;
      return;
    }
    const diagnostics = error instanceof Rejection ? error.diagnostics : toolDiagnostics(error);
    if (diagnostics === null) throw error;
    process.stderr.write(JSON.stringify(diagnosticDocument(diagnostics, base), null, 2) + '\n');
    process.exitCode = 1;
  }
}

export const usage = USAGE;

// Run only when started as a program, not when imported.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
