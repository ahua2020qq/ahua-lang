// ahuac: canonical form and the three hashes of an Ahua IR graph.
//
//   node tools/ahuac/cli.ts <command> [options]
//
// Results go to stdout as JSON with an LF at the end. Rejections go to stderr as one
// diagnostic document in the shape of schema/ahuadiag.schema.json.
// Exit codes: 0 accepted, 1 rejected (diagnostics on stderr), 2 usage error.
// Rules are normative in spec/canonicalization.md; usage in tools/ahuac/README.md.

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseStrictJson, decodeUtf8Strict, StrictJsonError } from './src/strict-json.ts';
import { canonicalize, CanonicalizeError } from './src/jcs.ts';
import { graphBase, nodeHashes, blobHash, rehashPatch, orderGraph, canonicalBytes, HashError, type GraphRecord, type NodeRecord } from './src/hash.ts';
import { mintUlid } from './src/ids.ts';
import { diagnostic, diagnosticDocument, NO_BASE, type Diagnostic } from './src/diag.ts';

const USAGE = `ahuac ${diagnosticDocument([]).tool.version}: canonical form and hashes of an Ahua IR graph

usage: node tools/ahuac/cli.ts <command> [options]

  canonicalize --in <file.json> [--sort-graph] [--out <file>]
                                                   write the canonical bytes (JCS) of any JSON document;
                                                   --sort-graph orders a graph's top-level nodes and edges first
  hashes --graph <file.json>                       base and, per node, semantic_hash and interface_closure_hash
  blob-hash --in <file>                            blob_hash and size of the raw bytes of any file
  rehash-patch --graph <file.json> --patch <file.json> [--out <file>]
                                                   fill in base and the expect hashes a patch already carries
  mint-id [--count <n>]                            mint n ULIDs (default 1)

exit codes: 0 accepted, 1 rejected, 2 usage error
`;

interface Args {
  positional: string[];
  options: Map<string, string>;
}

/** Options that stand alone: they take no value, so the word after them is not theirs. */
const FLAGS = new Set(['sort-graph']);

function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  const options = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 0) {
        options.set(arg.slice(2, eq), arg.slice(eq + 1));
      } else if (FLAGS.has(arg.slice(2))) {
        options.set(arg.slice(2), 'true');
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

function readJson(path: string): unknown {
  return parseStrictJson(decodeUtf8Strict(readFileSync(path)));
}

/** The diagnostics for an error the tools raise, or null when it is not one of ours. */
function toolDiagnostics(error: unknown): Diagnostic[] | null {
  if (error instanceof StrictJsonError) {
    // The schema lets `actual` be a string or null, so the offset is written out in decimal.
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

function emit(value: unknown): void {
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
}

function need(args: Args, name: string): string {
  const value = args.options.get(name);
  if (value === undefined || value === '') throw new UsageError(`--${name} is required`);
  return value;
}

function run(args: Args): void {
  const command = args.positional[0];
  switch (command) {
    case 'canonicalize': {
      const value = readJson(need(args, 'in'));
      const bytes = args.options.get('sort-graph') === 'true' ? canonicalBytes(orderGraph(value as GraphRecord)) : new TextEncoder().encode(canonicalize(value));
      const out = args.options.get('out');
      if (out) writeFileSync(out, bytes);
      else process.stdout.write(bytes);
      return;
    }
    case 'hashes': {
      const graph = readJson(need(args, 'graph')) as GraphRecord;
      const base = graphBase(graph);
      const hashes = nodeHashes(graph);
      const nodes: { [id: string]: { semantic_hash: string; interface_closure_hash: string } } = {};
      for (const id of [...hashes.keys()].sort()) nodes[id] = hashes.get(id)!;
      emit({ base, nodes });
      return;
    }
    case 'blob-hash': {
      emit(blobHash(readFileSync(need(args, 'in'))));
      return;
    }
    case 'rehash-patch': {
      const graph = readJson(need(args, 'graph')) as GraphRecord;
      const patch = readJson(need(args, 'patch'));
      if (!isRecord(patch)) {
        throw new Rejection([diagnostic('E_PATCH_MALFORMED', 'patch must be a JSON object')]);
      }
      rehashPatch(graph, patch);
      const text = JSON.stringify(patch, null, 2) + '\n';
      const out = args.options.get('out');
      if (out) writeFileSync(out, text);
      else process.stdout.write(text);
      return;
    }
    case 'mint-id': {
      const count = Number(args.options.get('count') ?? '1');
      if (!Number.isInteger(count) || count < 1 || count > 100000) {
        throw new UsageError('--count must be an integer from 1 to 100000');
      }
      emit({ ids: Array.from({ length: count }, () => mintUlid()) });
      return;
    }
    default:
      throw new UsageError(command === undefined ? 'a command is required' : `unknown command "${command}"`);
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
      process.stderr.write(`ahuac: ${error.message}\n\n${USAGE}`);
      process.exitCode = 2;
      return;
    }
    const diagnostics = error instanceof Rejection ? error.diagnostics : toolDiagnostics(error);
    if (diagnostics === null) throw error;
    process.stderr.write(JSON.stringify(diagnosticDocument(diagnostics), null, 2) + '\n');
    process.exitCode = 1;
  }
}

// Exported for tests and for tools that link ahuac as a module instead of spawning it.
export { graphBase, nodeHashes, blobHash, canonicalize, orderGraph, rehashPatch, mintUlid, type NodeRecord };
export const usage = USAGE;

// Run only when started as a program, not when imported.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
