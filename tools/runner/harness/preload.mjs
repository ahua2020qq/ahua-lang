// The piece of the runner that runs inside the suite's process, loaded with --import before the
// suite. It gives the suite its two words on globalThis.ahua, records what the suite and the
// implementation try to do, and reports on the third handle when the process ends.
//
// This is a tripwire, not a boundary: it runs in the same process as the code it watches
// (docs/threat-model.md section 3). What is enforced is enforced by Node's permission model and by
// the runner. The network stubs below only catch what goes through the public API, and they say so.

import { writeSync } from 'node:fs';
import net from 'node:net';
import tls from 'node:tls';
import dgram from 'node:dgram';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import http2 from 'node:http2';
import { pathToFileURL } from 'node:url';

const config = JSON.parse(process.env.AHUA_RUN_CONFIG ?? '{}');
const MAX_TEXT = 500;
const MAX_VIOLATIONS = 50;
const RSS_EVERY_MS = 50;
const EXIT_RSS = 137;

const tests = [];
/** The tests that have not settled yet, so the process waits for them. */
const pending = new Set();
const violations = [];
let planned = null;
let stopped = null;
let rssPeak = 0;
let entry = null;
let checked = false;
/** True once the suite ran to the end and the harness looked at everything it looks at. process.exit leaves it false. */
let finished = false;

const describe = (error) => (error instanceof Error ? `${error.name}: ${String(error.message).slice(0, MAX_TEXT)}${error.code ? ` [${error.code}]` : ''}` : String(error).slice(0, MAX_TEXT));

function violate(kind, api) {
  if (violations.length < MAX_VIOLATIONS) violations.push({ kind, api });
}

/** A function that stands where a network API was: it records the attempt and throws. */
function closed(api) {
  return function networkIsClosed() {
    violate('net', api);
    const error = new Error(`the network is closed in this run (${api})`);
    error.code = 'EAHUA_NONET';
    throw error;
  };
}

// Every lower-case function of an object is stubbed; classes and constants are left, and the two Resolver classes are stubbed by hand.
function stubFunctions(object, label) {
  for (const name of Object.getOwnPropertyNames(object)) {
    if (/^[A-Z]/.test(name) || typeof object[name] !== 'function') continue;
    object[name] = closed(`${label}.${name}`);
  }
}

net.Socket.prototype.connect = closed('net.Socket#connect');
net.Server.prototype.listen = closed('net.Server#listen');
net.connect = closed('net.connect');
net.createConnection = closed('net.createConnection');
tls.connect = closed('tls.connect');
dgram.createSocket = closed('dgram.createSocket');
stubFunctions(dns, 'dns');
stubFunctions(dns.promises, 'dns.promises');
dns.Resolver = closed('dns.Resolver');
dns.promises.Resolver = closed('dns.promises.Resolver');
http.request = closed('http.request');
http.get = closed('http.get');
https.request = closed('https.request');
https.get = closed('https.get');
http2.connect = closed('http2.connect');
globalThis.fetch = closed('fetch');
globalThis.WebSocket = closed('WebSocket');

// Resident memory is watched, not limited from outside. The watch samples on a timer, which a busy
// loop keeps from running, so it samples at the end of every test and at exit as well; past the cap
// the process ends itself.
const rssCap = typeof config.rss_mb === 'number' ? config.rss_mb * 1048576 : null;
function sample() {
  const rss = process.memoryUsage.rss();
  if (rss > rssPeak) rssPeak = rss;
  if (rssCap !== null && rss > rssCap && stopped === null) {
    stopped = 'rss';
    return true;
  }
  return false;
}
const watchdog = setInterval(sample, RSS_EVERY_MS);
watchdog.unref();
/** Records how long a test took; ends the process when its memory is past the cap. */
function settled(row, started) {
  row.duration_ms = Math.round(performance.now() - started);
  if (sample()) process.exit(EXIT_RSS);
}

/** One test. `body` may return a promise; a throw or a rejection is the test failing. Returns a promise for the row. */
function test(name, body) {
  const row = { name: String(name).slice(0, MAX_TEXT), ok: false, error: null, duration_ms: 0 };
  const started = performance.now();
  tests.push(row);
  let outcome;
  try {
    outcome = typeof body === 'function' ? body() : undefined;
  } catch (error) {
    row.error = describe(error);
    settled(row, started);
    return Promise.resolve(row);
  }
  if (typeof outcome?.then !== 'function') {
    row.ok = true;
    settled(row, started);
    return Promise.resolve(row);
  }
  return new Promise((resolve) => {
    const tracked = Promise.resolve(outcome).then(
      () => {
        row.ok = true;
      },
      (error) => {
        row.error = describe(error);
      },
    ).then(() => {
      settled(row, started);
      pending.delete(tracked);
      resolve(row);
    });
    pending.add(tracked);
  });
}

/** How many tests the suite means to run. A run that ends with fewer is not evidence. */
function plan(count) {
  planned = typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : null;
}

globalThis.ahua = Object.freeze({ test, plan, scratch: process.env.TEMP ?? null });

process.on('beforeExit', async () => {
  while (pending.size > 0) {
    const waiting = [...pending];
    pending.clear();
    await Promise.all(waiting);
  }
  if (checked) return;
  checked = true;
  // The graph says the implementation exports `entry`; it is looked at once here, after the tests.
  if (typeof config.file === 'string' && typeof config.entry === 'string') {
    try {
      const namespace = await import(pathToFileURL(`${process.cwd()}/${config.file}`).href);
      entry = { name: config.entry, exported: config.entry in namespace, callable: typeof namespace[config.entry] === 'function' };
    } catch (error) {
      entry = { name: config.entry, exported: false, callable: false, error: describe(error) };
    }
  }
  finished = true;
});

process.on('exit', () => {
  clearInterval(watchdog);
  sample();
  // A test that neither passed nor failed did not settle: the process ended under it.
  for (const row of tests) {
    if (!row.ok && row.error === null) row.error = 'the process ended before this test settled';
  }
  const summary = {
    ahua_harness: '0.1',
    tests,
    passed: tests.filter((row) => row.ok).length,
    failed: tests.filter((row) => !row.ok).length,
    planned,
    violations,
    stopped,
    finished,
    rss_peak_bytes: rssPeak,
    entry,
  };
  try {
    writeSync(3, `${JSON.stringify(summary)}\n`);
  } catch {
    // The handle is the runner's to read; when it is not there, the run is reported as not reported.
  }
});
