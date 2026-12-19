// What a run tests, read from the graph: the obligation, the Transform it targets, the test suite
// and the implementation it names, and the three hashes the evidence is bound to. Only the nodes a
// run touches are read, and each is checked as it is read; the whole graph is ahuav's to validate.

import { HashError, nodeHashes, type GraphRecord } from '../../ahuac/src/hash.ts';
import { isHash } from './blobs.ts';
import { invalid, notExecutable, RunnerError } from './error.ts';

type Fields = Record<string, unknown>;
const isRecord = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const LANGS = { typescript: 'ts', javascript: 'js' } as const;
export type Lang = keyof typeof LANGS;

export interface BlobRef {
  blob_hash: string;
  size: number;
}

/** An implementation the subject's implementation may import, as `./dep/<id>.<ts or js>`. */
export interface Dependency extends BlobRef {
  id: string;
  lang: Lang;
}

export interface Subject {
  obligation_id: string;
  target_id: string;
  contract_id: string;
  test_suite: BlobRef;
  implementation: BlobRef & { lang: Lang; entry: string };
  dependencies: Dependency[];
  hashes: {
    subject_semantic_hash: string;
    interface_closure_hash: string;
    contract_hash: string;
  };
}

const fileOf = (lang: Lang): string => LANGS[lang];

function blobRef(value: unknown, what: string, path: string): BlobRef {
  if (!isRecord(value) || !isRecord(value.blob)) throw invalid(`${what} has no blob reference`, path);
  const blob = value.blob;
  if ('external_url' in blob) throw notExecutable(`${what} is in an external store (${String(blob.external_url)}); the runner reads a local content-addressed store only`, `${path}/blob/external_url`);
  if (!isHash(blob.blob_hash)) throw invalid(`${what} names blob ${String(blob.blob_hash)}, which is not a SHA-256 digest`, `${path}/blob/blob_hash`);
  const size = blob.size;
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) throw invalid(`${what} gives size ${String(size)}, which is not a byte count`, `${path}/blob/size`);
  return { blob_hash: blob.blob_hash, size };
}

function implementationOf(node: Fields, index: number): BlobRef & { lang: Lang; entry: string } {
  const at = `/nodes/${index}`;
  const impl = node.impl;
  if (impl === null) throw notExecutable(`Transform ${String(node.id)} has no implementation: there is nothing to test`, `${at}/impl`);
  if (!isRecord(impl)) throw invalid(`Transform ${String(node.id)} has an impl that is neither null nor an object`, `${at}/impl`);
  const ref = blobRef(impl, `the implementation of ${String(node.id)}`, `${at}/impl`);
  const lang = impl.lang;
  if (lang !== 'typescript' && lang !== 'javascript') throw invalid(`the implementation of ${String(node.id)} is written in ${String(lang)}; the runner runs typescript and javascript`, `${at}/impl/lang`);
  if (typeof impl.entry !== 'string' || impl.entry.length === 0) throw invalid(`the implementation of ${String(node.id)} names no entry`, `${at}/impl/entry`);
  return { ...ref, lang, entry: impl.entry };
}

/** The subject of a run of `obligationId` in `document`: what is tested, with what, and the hashes to bind the evidence to. */
export function subjectOf(document: unknown, obligationId: string): Subject {
  if (!ULID.test(obligationId)) throw invalid(`"${obligationId}" is not a ULID`);
  if (!isRecord(document) || !Array.isArray(document.nodes)) throw invalid('the graph has no nodes array', '/nodes');
  const nodes: unknown[] = document.nodes;
  const where = new Map<string, number>();
  nodes.forEach((node, index) => {
    if (!isRecord(node)) throw invalid(`node ${index} is not an object`, `/nodes/${index}`);
    if (typeof node.id !== 'string' || !ULID.test(node.id)) throw invalid(`node ${index} has id ${String(node.id)}, which is not a ULID`, `/nodes/${index}/id`);
    if (where.has(node.id)) throw invalid(`two nodes have id ${node.id}: nodes ${where.get(node.id)} and ${index}`, `/nodes/${index}/id`);
    where.set(node.id, index);
  });
  const nodeAt = (id: unknown, by: string, field: string): { node: Fields; index: number } => {
    if (typeof id !== 'string' || !where.has(id)) throw invalid(`${by} names ${field} ${String(id)}, which is not a node of this graph`);
    const index = where.get(id) as number;
    return { node: nodes[index] as Fields, index };
  };

  const found = nodeAt(obligationId, 'the request', 'obligation');
  const obligation = found.node;
  const at = `/nodes/${found.index}`;
  if (obligation.kind !== 'Obligation') throw invalid(`node ${obligationId} is a ${String(obligation.kind)}, not an Obligation`, `${at}/kind`);
  if (obligation.level !== 'E1') throw notExecutable(`obligation ${obligationId} asks for ${String(obligation.level)} evidence; the runner executes E1 only`, `${at}/level`);
  if (!isRecord(obligation.test_suite)) throw invalid(`obligation ${obligationId} is E1 and names no test suite`, `${at}/test_suite`);
  const suite = obligation.test_suite;
  if (suite.oracle !== true) throw notExecutable(`the test suite of obligation ${obligationId} is not an oracle suite: it asks for a mutation score of at least ${String(suite.mutation_score_min)}, and the runner does not measure mutation scores`, `${at}/test_suite/oracle`);
  const test_suite = blobRef(suite, 'the test suite', `${at}/test_suite`);

  const target = nodeAt(obligation.target, `obligation ${obligationId}`, 'target');
  const targetAt = `/nodes/${target.index}`;
  if (target.node.kind !== 'Transform') throw notExecutable(`obligation ${obligationId} targets ${String(obligation.target)}, a ${String(target.node.kind)}; the runner tests a Transform`, `${at}/target`);
  const implementation = implementationOf(target.node, target.index);
  const contract = nodeAt(target.node.contract, `Transform ${String(target.node.id)}`, 'a contract');
  if (contract.node.kind !== 'Contract') throw invalid(`Transform ${String(target.node.id)} claims contract ${String(target.node.contract)}, a ${String(contract.node.kind)}`, `${targetAt}/contract`);

  let hashes;
  try {
    hashes = nodeHashes(document as GraphRecord);
  } catch (error) {
    if (!(error instanceof HashError)) throw error;
    throw invalid(`the graph cannot be hashed: ${error.code} at ${error.path}: ${error.message}`, error.path === '/nodes' ? null : error.path);
  }
  const bound = (id: string): { semantic_hash: string; interface_closure_hash: string } => {
    const nodeHash = hashes.get(id);
    if (nodeHash === undefined) throw invalid(`node ${id} was not hashed`, '/nodes');
    return nodeHash;
  };
  const targetHashes = bound(obligation.target as string);
  const contractHashes = bound(target.node.contract as string);

  // Everything the implementation can reach through declared depends, breadth first, that has a body to run.
  const dependencies: Dependency[] = [];
  const seen = new Set<string>([String(target.node.id)]);
  const queue = [target.node];
  while (queue.length > 0) {
    const node = queue.shift() as Fields;
    const depends = node.depends;
    if (!Array.isArray(depends)) continue;
    for (const id of depends) {
      const reached = nodeAt(id, `Transform ${String(node.id)}`, 'a dependency');
      if (seen.has(String(id)) || reached.node.kind !== 'Transform') continue;
      seen.add(String(id));
      queue.push(reached.node);
      if (isRecord(reached.node.impl)) dependencies.push({ id: String(id), ...blobRef(reached.node.impl, `the implementation of dependency ${String(id)}`, `/nodes/${reached.index}/impl`), lang: implementationOf(reached.node, reached.index).lang });
    }
  }

  return {
    obligation_id: obligationId,
    target_id: String(target.node.id),
    contract_id: String(contract.node.id),
    test_suite,
    implementation,
    dependencies,
    hashes: {
      subject_semantic_hash: targetHashes?.semantic_hash ?? '',
      interface_closure_hash: targetHashes?.interface_closure_hash ?? '',
      contract_hash: contractHashes?.semantic_hash ?? '',
    },
  };
}

/** The file an implementation is materialized as in the work directory. */
export const fileOfLang = (lang: Lang, name: string): string => `${name}.${fileOf(lang)}`;
