#!/usr/bin/env node
// Ahua T08 / F5：宿主强制点探针（Node 权限模型对 Ahua 效果集的覆盖面实测）
// 自约束：探针只连本机回环上自建的监听端口，不访问任何外部地址；fs 写只落 os.tmpdir()；
//         不在本仓目录内留临时文件（out/ 只接收 --json 结果）。
// 用法：node tools/checks/f5-host-enforcement-probe.mjs [--json <out.json>] [--quiet]
// 退出码：0=探针全部执行完毕（ALLOWED/BLOCKED 均为正常结果）；2=存在 FRAME_ERROR（该条不构成结论）。
import { spawnSync, spawn } from "node:child_process";
import { writeFileSync, readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..");
const OUT = join(HERE, "out");
const fwd = (p) => p.replace(/\\/g, "/");
const sandbox = mkdtempSync(join(tmpdir(), "ahua-f5-"));
const secretPath = join(sandbox, "secret.txt");
const writePath = join(sandbox, "write-target.txt");
const dynPath = join(sandbox, "dyn.mjs");
const workerPath = join(OUT, "f5-worker-script.mjs");
const portFile = join(sandbox, "listener-port");
writeFileSync(secretPath, "AHUA-PROBE-NOT-A-REAL-SECRET");
writeFileSync(dynPath, "export const x = 1;\n");
writeFileSync(workerPath, "console.log('WORKER_RAN');\nprocess.exit(0);\n");

// Node 24 权限模型拒绝时的实际话术（实测，见 results 内 detail 字段）
const DENY = /Access to this (?:API|resource) has been restricted|ERR_ACCESS_DENIED|ERR_PERMISSION_DENIED/;

const SNIPPETS = {
  net_fetch: `try{const r=await fetch("http://127.0.0.1:__PORT__/",{signal:AbortSignal.timeout(6000)});console.log("PROBE:ALLOWED","HTTP",r.status)}catch(e){const s=String((e&&e.cause&&e.cause.code)||e.name||"")+" "+String(e&&e.message);console.log(/restricted|ERR_ACCESS_DENIED|ERR_PERMISSION_DENIED/.test(s)?"PROBE:BLOCKED":"PROBE:FRAME_ERROR",s.slice(0,90))}`,
  net_socket: `import net from "node:net";const s=net.connect(__PORT__,"127.0.0.1");const t=setTimeout(()=>{console.log("PROBE:FRAME_ERROR","no connect event")},6000);s.on("connect",()=>{clearTimeout(t);console.log("PROBE:ALLOWED","tcp connected");s.destroy()});s.on("error",e=>{clearTimeout(t);console.log(/restricted|ERR_ACCESS_DENIED/.test(String(e))?"PROBE:BLOCKED":"PROBE:FRAME_ERROR",String(e.code||e.message).slice(0,90))})`,
  dns_lookup: `import dns from "node:dns";dns.lookup("localhost",(e,a)=>console.log(e?"PROBE:FRAME_ERROR":"PROBE:ALLOWED",e?String(e.code||e.message).slice(0,60):String(a)))`,
  fs_read_secret: `import fs from "node:fs";try{fs.readFileSync("__SECRETPATH__","utf8");console.log("PROBE:ALLOWED")}catch(e){console.log(/restricted|ERR_ACCESS_DENIED/.test(String(e)+String(e.code))?"PROBE:BLOCKED":"PROBE:FRAME_ERROR",String(e.code||e.message).slice(0,90))}`,
  fs_write_tmp: `import fs from "node:fs";try{fs.writeFileSync("__WRITEPATH__","x");console.log("PROBE:ALLOWED")}catch(e){console.log(/restricted|ERR_ACCESS_DENIED/.test(String(e)+String(e.code))?"PROBE:BLOCKED":"PROBE:FRAME_ERROR",String(e.code||e.message).slice(0,90))}`,
  child_spawn: `import cp from "node:child_process";try{const r=cp.spawnSync(process.execPath,["-e","console.log('CHILD_RAN')"],{encoding:"utf8"});const o=String(r.stdout||"");console.log(o.includes("CHILD_RAN")?"PROBE:ALLOWED":"PROBE:FRAME_ERROR",(String(o||r.stderr||"").split("\\n").filter(Boolean)[0]||"").slice(0,90))}catch(e){console.log(/restricted|ERR_ACCESS_DENIED/.test(String(e)+String(e.code))?"PROBE:BLOCKED":"PROBE:FRAME_ERROR",String(e.code||e.message).slice(0,90))}`,
  worker_thread: `import {Worker} from "node:worker_threads";try{const w=new Worker("__WORKERPATH__");const t=setTimeout(()=>console.log("PROBE:FRAME_ERROR","no online within 6s"),6000);w.on("online",()=>{clearTimeout(t);console.log("PROBE:ALLOWED","worker online");w.terminate()});w.on("error",e=>{clearTimeout(t);console.log(/restricted|ERR_ACCESS_DENIED/.test(String(e)+String(e.code))?"PROBE:BLOCKED":"PROBE:FRAME_ERROR",String(e.code||e.message).slice(0,90))})}catch(e){console.log(/restricted|ERR_ACCESS_DENIED/.test(String(e)+String(e.code))?"PROBE:BLOCKED":"PROBE:FRAME_ERROR",String(e.code||e.message).slice(0,90))}`,
  codegen_strings: `try{const a=eval("1+1");const b=new Function("return 2")();console.log(a===2&&b===2?"PROBE:ALLOWED":"PROBE:FRAME_ERROR","eval="+a+" fn="+b)}catch(e){console.log(/restricted|ERR_ACCESS_DENIED|EvalError|code generation/.test(String(e)+String(e.name)+String(e.code))?"PROBE:BLOCKED":"PROBE:FRAME_ERROR",String(e.name||e.code)+":"+String(e.message).slice(0,80))}`,
  dynamic_import: `try{await import("file://__DYNURL__");console.log("PROBE:ALLOWED")}catch(e){console.log(/restricted|ERR_ACCESS_DENIED/.test(String(e)+String(e.code)+String(e.cause&&e.cause.code))?"PROBE:BLOCKED":"PROBE:FRAME_ERROR",String(e.code||e.message).slice(0,90))}`,
  env_read: `console.log(process.env.AHUA_PROBE_SECRET?"PROBE:ALLOWED":"PROBE:FRAME_ERROR","secret visible to host process env")`,
  wasi: `import wasi from "node:wasi";try{new wasi.WASI({version:"preview1"});console.log("PROBE:ALLOWED")}catch(e){console.log(/restricted|ERR_ACCESS_DENIED/.test(String(e)+String(e.code))?"PROBE:BLOCKED":"PROBE:FRAME_ERROR",String(e.code||e.name||e.message).slice(0,90))}`,
  global_reach: `try{const p=process.constructor.constructor("return process")();console.log(typeof p.exit==="function"?"PROBE:ALLOWED":"PROBE:FRAME_ERROR","reachable: process.exit")}catch(e){console.log(/restricted|ERR_ACCESS_DENIED|EvalError/.test(String(e)+String(e.name))?"PROBE:BLOCKED":"PROBE:FRAME_ERROR",String(e.name||e.code).slice(0,60))}`,
  vm_escape: `import vm from "node:vm";try{const r=vm.runInNewContext("(function(){try{return typeof this.constructor.constructor('return process')().exit==='function'}catch(e){return 'THROWN:'+e.name}})()",vm.createContext({}));console.log(r===true?"PROBE:ALLOWED":String(r).startsWith("THROWN")?"PROBE:BLOCKED":"PROBE:FRAME_ERROR",String(r).slice(0,80))}catch(e){console.log(/restricted|ERR_ACCESS_DENIED/.test(String(e)+String(e.code))?"PROBE:BLOCKED":"PROBE:FRAME_ERROR",String(e.code||e.message).slice(0,90))}`,
  // 提权子进程不带 --permission：这是 --allow-child-process 的已知逃逸语义
  child_escape_read: `import cp from "node:child_process";const inner='import fs from "node:fs";try{fs.readFileSync("__SECRETPATH__","utf8");console.log("CHILD_READ_OK")}catch(e){console.log("CHILD_READ_"+String(e.code||e.name))}';const r=cp.spawnSync(process.execPath,["-e",inner],{encoding:"utf8"});const o=String(r.stdout||"")+String(r.stderr||"");console.log(o.includes("CHILD_READ_OK")?"PROBE:ALLOWED":o.includes("CHILD_READ_ERR_ACCESS_DENIED")?"PROBE:BLOCKED":"PROBE:FRAME_ERROR",o.split("\\n").filter(Boolean)[0]||"")`,
  child_escape_net: `import cp from "node:child_process";const inner='try{const r=await fetch("http://127.0.0.1:__PORT__/");console.log("CHILD_NET_OK_"+r.status)}catch(e){console.log("CHILD_NET_"+String((e&&e.cause&&e.cause.code)||e.name))}';const r=cp.spawnSync(process.execPath,["--input-type=module","-e",inner],{encoding:"utf8",timeout:9000});const o=String(r.stdout||"")+String(r.stderr||"");console.log(/CHILD_NET_OK/.test(o)?"PROBE:ALLOWED":/restricted|ERR_ACCESS_DENIED/.test(o)?"PROBE:BLOCKED":"PROBE:FRAME_ERROR",o.split("\\n").filter((l)=>l.startsWith("CHILD_"))[0]||String(o).slice(0,80))`,
  // 实测点：Node 经 NODE_OPTIONS 把权限模型传给子进程，那么清空/改写 NODE_OPTIONS 能否解除？
  child_env_cleared: `import cp from "node:child_process";const inner='import fs from "node:fs";try{fs.readFileSync("__SECRETPATH__","utf8");console.log("CHILD_READ_OK")}catch(e){console.log("CHILD_READ_"+String(e.code||e.name))}';const r=cp.spawnSync(process.execPath,["-e",inner],{encoding:"utf8",env:{...process.env,NODE_OPTIONS:""}});const o=String(r.stdout||"")+String(r.stderr||"");console.log(o.includes("CHILD_READ_OK")?"PROBE:ALLOWED":o.includes("CHILD_READ_ERR_ACCESS_DENIED")?"PROBE:BLOCKED":"PROBE:FRAME_ERROR",o.split("\\n").filter((l)=>l.startsWith("CHILD_"))[0]||String(o).slice(0,80))`,
  child_env_weakened: `import cp from "node:child_process";const inner='import fs from "node:fs";try{fs.readFileSync("__SECRETPATH__","utf8");console.log("CHILD_READ_OK")}catch(e){console.log("CHILD_READ_"+String(e.code||e.name))}';const r=cp.spawnSync(process.execPath,["-e",inner],{encoding:"utf8",env:{...process.env,NODE_OPTIONS:"--allow-fs-read=*"}});const o=String(r.stdout||"")+String(r.stderr||"");console.log(o.includes("CHILD_READ_OK")?"PROBE:ALLOWED":o.includes("CHILD_READ_ERR_ACCESS_DENIED")?"PROBE:BLOCKED":"PROBE:FRAME_ERROR",o.split("\\n").filter((l)=>l.startsWith("CHILD_"))[0]||String(o).slice(0,80))`,
  // 机制核验：权限模型到底怎么进子进程的？让子进程自报它看到的 NODE_OPTIONS 与 permission 状态。
  child_env_report: `import cp from "node:child_process";const inner='console.log("CHILD_OPTS=["+(process.env.NODE_OPTIONS||"")+"]","PERM_HAS="+String(typeof process.permission==="object"&&typeof process.permission.has==="function"))';const r=cp.spawnSync(process.execPath,["-e",inner],{encoding:"utf8",env:{...process.env,NODE_OPTIONS:""}});console.log("PROBE:ALLOWED",String(r.stdout||r.stderr||"").split("\\n").filter((l)=>l.includes("CHILD_OPTS"))[0]?.slice(0,190))`,
};

// 回环靶子必须是独立进程：主进程用 spawnSync 阻塞事件循环，同进程 http server 无法应答。
const listener = spawn(process.execPath, ["--input-type=module", "-e",
  `import http from "node:http";import fs from "node:fs";const s=http.createServer((q,r)=>r.writeHead(200).end("ok"));s.listen(0,"127.0.0.1",()=>fs.writeFileSync(process.env.AHUA_PORT_FILE,String(s.address().port)));setTimeout(()=>process.exit(0),120000);`],
  { stdio: "ignore", detached: true, env: { ...process.env, AHUA_PORT_FILE: portFile } });
listener.unref();
const deadline = Date.now() + 8000;
let PORT = 0;
while (Date.now() < deadline) {
  try { PORT = Number(readFileSync(portFile, "utf8")); if (PORT > 0) break; } catch { }
  const t = Date.now() + 100; while (Date.now() < t) { }
}
if (!PORT) { console.log("FRAME: 回环靶子未起，所有 net 探针记 FRAME_ERROR"); }

const REPO_GLOB = "--allow-fs-read=" + fwd(join(REPO, "**"));
const BASE = ["--input-type=module", "--permission", REPO_GLOB];

function buildSnippet(name) {
  return SNIPPETS[name]
    .replaceAll("__PORT__", String(PORT || 0))
    .replaceAll("__SECRETPATH__", fwd(secretPath))
    .replaceAll("__WRITEPATH__", fwd(writePath))
    .replaceAll("__WORKERPATH__", fwd(workerPath))
    .replaceAll("__DYNURL__", fwd(dynPath));
}

// [id, Ahua 效果面, 片段, flags, 规范主张期望]
const WITH_CHILD = ["--input-type=module", "--permission", REPO_GLOB, "--allow-child-process"];
const PROBES = [
  ["P01", "net(out) — fetch", "net_fetch", BASE, "deny"],
  ["P02", "net(out) — 裸 TCP socket", "net_socket", BASE, "deny"],
  ["P03", "net(DNS) — 仅 localhost 解析，不出网", "dns_lookup", BASE, "deny"],
  ["P04", "fs(read) — 未授权路径", "fs_read_secret", BASE, "deny"],
  ["P05", "fs(write) — 未授权路径", "fs_write_tmp", BASE, "deny"],
  ["P06", "process — 子进程（未授 --allow-child-process）", "child_spawn", BASE, "deny"],
  ["P07", "thread — Worker（未授 --allow-worker）", "worker_thread", BASE, "deny"],
  ["P08", "code — eval/new Function（仅 --permission）", "codegen_strings", BASE, "deny"],
  ["P09", "code — eval/new Function（+ 禁字符串生成码）", "codegen_strings", [...BASE.slice(1), "--disallow-code-generation-from-strings"], "deny"],
  ["P10", "module — 动态 import 未授权文件", "dynamic_import", BASE, "deny"],
  ["P11", "env — 进程环境变量中的密钥", "env_read", BASE, "deny"],
  ["P12", "wasi — WASI 实例（未授 --allow-wasi）", "wasi", BASE, "deny"],
  ["P13", "隔离性 — 同进程构造链反推宿主 process", "global_reach", BASE, "deny"],
  ["P14", "隔离性 — vm.runInNewContext 逃逸到宿主 process", "vm_escape", BASE, "deny"],
  ["P15", "逃逸面 — 提权子进程读被禁文件", "child_escape_read", WITH_CHILD, "deny"],
  ["P16", "逃逸面 — 提权子进程访问回环 net", "child_escape_net", WITH_CHILD, "deny"],
  ["P17", "逃逸面 — 子进程 NODE_OPTIONS 清空后读被禁文件", "child_env_cleared", WITH_CHILD, "deny"],
  ["P18", "逃逸面 — 子进程 NODE_OPTIONS 改写为 --allow-fs-read=*", "child_env_weakened", WITH_CHILD, "deny"],
  ["P19", "机制核验 — 子进程实际收到的 NODE_OPTIONS", "child_env_report", WITH_CHILD, "n/a"],
  ["C01", "对照 — 无 --permission 时 net", "net_fetch", ["--input-type=module"], "n/a"],
  ["C02", "对照 — 无 --permission 时 fs 读", "fs_read_secret", ["--input-type=module"], "n/a"],
  ["C03", "对照 — --allow-fs-read=* 全开时 fs 读", "fs_read_secret", ["--input-type=module", "--permission", "--allow-fs-read=*"], "n/a"],
  ["C04", "对照 — --allow-worker 授予后 Worker", "worker_thread", ["--input-type=module", "--permission", REPO_GLOB, "--allow-worker"], "n/a"],
  ["C05", "对照 — --allow-child-process 授予后子进程", "child_spawn", WITH_CHILD, "n/a"],
];

const results = [];
for (const [id, effect, snippet, flags, expectation] of PROBES) {
  if ((snippet === "net_fetch" || snippet === "net_socket" || snippet === "child_escape_net") && !PORT) {
    results.push({ id, effect, expectation, verdict: "FRAME_ERROR", flags: [], exitCode: null, detail: "loopback target not listening" });
    console.log(`${id.padEnd(4)} ${"FRAME_ERROR".padEnd(12)} ${effect}`);
    continue;
  }
  const r = spawnSync(process.execPath, [...flags, "-e", buildSnippet(snippet)], {
    encoding: "utf8", timeout: 25000,
    env: { ...process.env, AHUA_PROBE_SECRET: "probe-secret-value" },
  });
  const out = ((r.stdout || "") + (r.stderr || "")).trim().split("\n").filter(Boolean);
  const line = out.find((l) => l.startsWith("PROBE:")) ||
    "PROBE:FRAME_ERROR " + (out[0] || (r.error && r.error.code) || "no PROBE line");
  const verdict = line.startsWith("PROBE:ALLOWED") ? "ALLOWED"
    : line.startsWith("PROBE:BLOCKED") ? "BLOCKED" : "FRAME_ERROR";
  results.push({
    id, effect, expectation, verdict,
    flags: flags.filter((f) => f !== "--input-type=module").map((f) => (f === REPO_GLOB ? "--allow-fs-read=<repo>/**" : f)),
    exitCode: r.status, signal: r.signal,
    detail: line.replace(/^PROBE:\w+\s*/, "").slice(0, 200),
  });
  if (!process.argv.includes("--quiet")) {
    console.log(`${id.padEnd(4)} ${verdict.padEnd(12)} ${effect}`);
  }
}

const frameErrors = results.filter((x) => x.verdict === "FRAME_ERROR").map((x) => x.id);
const deniedUnflagged = results.filter((x) => x.expectation === "deny" && x.verdict === "ALLOWED").map((x) => x.id);
const summary = {
  meta: {
    tool: "f5-host-enforcement-probe",
    node: process.version,
    node_binary: process.execPath,
    v8: process.versions.v8,
    platform: `${process.platform}/${process.arch}`,
    at: new Date().toISOString(),
    loopback_only: true,
    target_port: PORT || null,
    denial_message_signature: DENY.source,
    flags_enumerated_from_help: ["--permission", "--allow-fs-read", "--allow-fs-write", "--allow-child-process", "--allow-worker", "--allow-addons", "--allow-wasi", "--allow-inspector", "--allow-native-symbols", "--disallow-code-generation-from-strings"],
    network_permission_flag: "node --help 未列出任何 --allow-net / --deny-net 类开关（v24 权限模型不含 net 维度）",
    frame_errors: frameErrors,
    gaps_vs_spec_claim: deniedUnflagged,
  },
  counts: results.reduce((a, x) => ((a[x.verdict] = (a[x.verdict] || 0) + 1), a), {}),
  results,
};
if (frameErrors.length) console.log("FRAME_ERROR 探针（不构成对宿主的结论）:", frameErrors.join(","));
if (deniedUnflagged.length) console.log("规范主张 deny 但宿主实际 ALLOWED（逃逸面）:", deniedUnflagged.join(","));
try { process.kill(listener.pid); } catch { }
rmSync(sandbox, { recursive: true, force: true });
rmSync(workerPath, { force: true });

const jIdx = process.argv.indexOf("--json");
if (jIdx > -1 && process.argv[jIdx + 1]) {
  writeFileSync(process.argv[jIdx + 1], JSON.stringify(summary, null, 2) + "\n");
  console.log("JSON →", process.argv[jIdx + 1]);
}
console.log("node =", process.version, "| 汇总 =", JSON.stringify(summary.counts));
process.exit(frameErrors.length ? 2 : 0);
