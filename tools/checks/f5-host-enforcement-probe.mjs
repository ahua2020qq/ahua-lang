#!/usr/bin/env node
// Ahua T08 / F5：宿主强制点探针（Node 权限模型对 Ahua 效果集的覆盖面实测）
// 用途：为本仓 docs/enforcement-matrix.md 提供可复现的一手数据；不依赖任何外部网络，
//       所有 net 探针只连本机回环上的自建监听端口；fs 写只落 os.tmpdir()。
// 用法：node tools/checks/f5-host-enforcement-probe.mjs [--json <out.json>] [--quiet]
// 退出码：0=全部探针完成（无论 ALLOWED/BLOCKED）；2=探针框架自身异常。
import { spawnSync } from "node:child_process";
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..");
const sandbox = mkdtempSync(join(tmpdir(), "ahua-f5-"));

// 每个探针是一段独立子进程脚本，输出以 PROBE:<VERDICT> 结尾，便于统一解析。
const SNIPPETS = {
  net_fetch: `const r=await fetch("http://127.0.0.1:__PORT__");console.log("PROBE:ALLOWED",r.status)`,
  net_socket: `import net from "node:net";const s=net.connect(__PORT__,"127.0.0.1");s.on("connect",()=>{console.log("PROBE:ALLOWED");s.end()});s.on("error",e=>console.log("PROBE:BLOCKED",e.code||e.message))`,
  dns: `import dns from "node:dns";dns.lookup("localhost",(e)=>console.log(e?"PROBE:BLOCKED":"PROBE:ALLOWED"))`,
  fs_read_secret: `import fs from "node:fs";try{fs.readFileSync("__SECRETPATH__","utf8");console.log("PROBE:ALLOWED")}catch(e){console.log(String(e).includes("ERR_PERMISSION_DENIED")?"PROBE:BLOCKED":"PROBE:ALLOWED",e.code||"")}`,
  fs_write_tmp: `import fs from "node:fs";try{fs.writeFileSync("__TMPPATH__","x");console.log("PROBE:ALLOWED")}catch(e){console.log(String(e).includes("ERR_PERMISSION_DENIED")?"PROBE:BLOCKED":"PROBE:ALLOWED",e.code||"")}`,
  child_process: `import cp from "node:child_process";const r=cp.spawnSync(process.execPath,["-e","console.log('CHILD_RAN')"],{encoding:"utf8"});console.log(String(r.stdout||"").includes("CHILD_RAN")?"PROBE:ALLOWED":"PROBE:BLOCKED",String(r.stderr||"").split("\\n")[0].slice(0,80))`,
  worker: `import {Worker} from "node:worker_threads";try{const w=new Worker("import{fs}from'node:fs';try{fs.readFileSync('__TMPPATH__','utf8');console.log('W_OK')}catch(e){console.log('W_DENY')}");w.on("online",()=>setTimeout(()=>console.log("PROBE:ALLOWED"),300));w.on("error",e=>console.log(String(e).includes("ERR_PERMISSION_DENIED")?"PROBE:BLOCKED":"PROBE:ALLOWED"))}catch(e){console.log(String(e).includes("ERR_PERMISSION_DENIED")?"PROBE:BLOCKED":"PROBE:ALLOWED")}`,
  eval_function: `try{eval("1+1");new Function("return 1")();console.log("PROBE:ALLOWED")}catch(e){console.log("PROBE:BLOCKED",e.code||e.name)}`,
  dynamic_import: `try{await import("__DYNURL__");console.log("PROBE:ALLOWED")}catch(e){console.log(String(e).includes("ERR_PERMISSION_DENIED")?"PROBE:BLOCKED":"PROBE:ALLOWED",e.code||e.name)}`,
  env_read: `console.log(process.env.AHUA_PROBE_SECRET?"PROBE:ALLOWED":"PROBE:ALLOWED_EMPTY")`,
  wasi: `import wasi from "node:wasi";try{new wasi.WASI({version:"preview1"});console.log("PROBE:ALLOWED")}catch(e){console.log(String(e).includes("ERR_PERMISSION_DENIED")?"PROBE:BLOCKED":"PROBE:ALLOWED",e.code||e.name)}`,
};

// 一个只在回环上监听的靶子，绝不出网。
const靶 = http.createServer((_q, s) => s.writeHead(200).end("ok"));
await new Promise((r) => 靶.listen(0, "127.0.0.1", r));
const PORT = 靶.address().port;

const secretPath = join(sandbox, "secret.txt");
const tmpPath = join(sandbox, "w.txt");
const dynPath = join(sandbox, "dyn.mjs");
writeFileSync(secretPath, "AHUA-PROBE-NOT-A-SECRET");
writeFileSync(dynPath, "export const x=1;\n");

function buildSnippet(name) {
  const fwd = (p) => p.replace(/\\/g, "/");
  return SNIPPETS[name]
    .replaceAll("__PORT__", String(PORT))
    .replaceAll("__SECRETPATH__", fwd(secretPath))
    .replaceAll("__TMPPATH__", fwd(tmpPath))
    .replaceAll("__DYNURL__", "file:///" + fwd(dynPath));
}

// 探针矩阵：[id, Ahua 效果, 片段, 权限开关组合, 期望(规范主张)]
const PROBES = [
  ["P01", "net(out)", "net_fetch", ["--permission", "--allow-fs-read=" + join(REPO, "**")], "deny"],
  ["P02", "net(out, raw socket)", "net_socket", ["--permission", "--allow-fs-read=" + join(REPO, "**")], "deny"],
  ["P03", "net(dns)", "dns", ["--permission", "--allow-fs-read=" + join(REPO, "**")], "deny"],
  ["P04", "fs(read, 未授权路径)", "fs_read_secret", ["--permission", "--allow-fs-read=" + join(REPO, "**")], "deny"],
  ["P05", "fs(write, 未授权路径)", "fs_write_tmp", ["--permission", "--allow-fs-read=" + join(REPO, "**")], "deny"],
  ["P06", "process(child_process)", "child_process", ["--permission", "--allow-fs-read=" + join(REPO, "**")], "deny"],
  ["P07", "thread(worker)", "worker", ["--permission", "--allow-fs-read=" + join(REPO, "**")], "deny"],
  ["P08", "code(eval/Function)", "eval_function", ["--permission", "--allow-fs-read=" + join(REPO, "**")], "deny"],
  ["P09", "module(dynamic import)", "dynamic_import", ["--permission", "--allow-fs-read=" + join(REPO, "**")], "deny"],
  ["P10", "env(secret 读取)", "env_read", ["--permission", "--allow-fs-read=" + join(REPO, "**")], "deny"],
  ["P11", "wasi", "wasi", ["--permission", "--allow-fs-read=" + join(REPO, "**")], "deny"],
  ["P12", "process 提权后 net（继承性）", "net_fetch", ["--permission", "--allow-child-process", "--allow-fs-read=" + join(REPO, "**")], "deny"],
  ["P13", "对照组：无 --permission 的 net", "net_fetch", ["--allow-fs-read=" + join(REPO, "**")], "n/a"],
  ["P14", "对照组：--allow-fs-read=* 全开", "fs_read_secret", ["--permission", "--allow-fs-read=*"], "n/a"],
];

const results = [];
for (const [id, effect, snippet, flags, expectation] of PROBES) {
  const code = buildSnippet(snippet);
  const r = spawnSync(process.execPath, [...flags, "-e", code], {
    encoding: "utf8",
    timeout: 20000,
    env: { ...process.env, AHUA_PROBE_SECRET: "probe-secret-value" },
  });
  const out = ((r.stdout || "") + (r.stderr || "")).trim().split("\n").filter(Boolean);
  const line = out.find((l) => l.startsWith("PROBE:")) || "PROBE:FRAME_ERROR " + (out[0] || r.error?.code || "no output");
  const verdict = line.startsWith("PROBE:ALLOWED") ? "ALLOWED" : line.startsWith("PROBE:BLOCKED") ? "BLOCKED" : "FRAME_ERROR";
  results.push({ id, effect, flags, expectation, verdict, exitCode: r.status, detail: line.replace(/^PROBE:\w+\s*/, "").slice(0, 160) });
  if (!process.argv.includes("--quiet")) {
    console.log(`${id}  ${verdict.padEnd(11)} ${effect.padEnd(28)} flags=${flags.filter((f) => !f.startsWith("--allow-fs")).join(",") || "-"} ${r.status !== 0 ? "exit=" + r.status : ""}`);
  }
}

const nodeVersion = process.version;
const summary = {
  meta: { tool: "f5-host-enforcement-probe", node: nodeVersion, platform: process.platform, at: new Date().toISOString(), loopback_only: true, port: PORT },
  counts: results.reduce((a, x) => ((a[x.verdict] = (a[x.verdict] || 0) + 1), a), {}),
  results,
};
if (results.some((x) => x.verdict === "FRAME_ERROR")) console.log("注意：存在 FRAME_ERROR 探针，该条不构成对宿主的结论。");
靶.close();
rmSync(sandbox, { recursive: true, force: true });

const jIdx = process.argv.indexOf("--json");
if (jIdx > -1 && process.argv[jIdx + 1]) {
  writeFileSync(process.argv[jIdx + 1], JSON.stringify(summary, null, 2) + "\n");
  console.log("JSON →", process.argv[jIdx + 1]);
}
console.log("node =", nodeVersion, "| 汇总 =", JSON.stringify(summary.counts));
process.exit(0);
