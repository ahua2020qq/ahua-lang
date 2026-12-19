#!/usr/bin/env node
// Ahua T10：M1–M3 实验执行件（臂×任务×模型×重复 扫描 + 原始输出留存 + 事件台账）。
//
// 职责边界（写死，防止"跑数脚本顺手编数"）：
//   本件只**记录**驱动件（--driver）返回的事实，不判定任何指标；判定在 aggregate-metrics.mjs。
//   计划件缺任一固定项（seed/temperature/token 预算/n_repeats/n_models/任务 oracle 哈希）即拒绝运行（exit 2），
//   不允许用默认值补齐——预注册口径是 docs/preregistration.md §1 第 8 行、§64 行"记录：…温度/seed/联网/可见性"。
// 事件台账：runs/<runId>/events.jsonl，一行一事件，追加写、只增不改；
//   正常完成的 attempt 落一条 **canonical run_record**（字段与约束完全按 benchmarks/schemas/run.schema.json，
//   PM 裁决 m-85aae81b4b60 方案甲：这是唯一原始记录格式，A2/A3/A4/M5/token 台账一律由它算）；
//   驱动异常/超时只落 attempt_end(status≠ok) —— 没有一手事实就不编一条"看起来合法"的记录，
//   由聚合件计入失败并报告"记录缺口"。
//   重跑同一 runId 时已有终局事件（run_record 或 driver_error）的 attempt 跳过（幂等）。
// 原始输出：runs/<runId>/raw/<arm>-<task>-<model>-r<repeat>.txt，逐件 sha256 写入记录的 raw_output；
//   扫描结束后调用 tools/checks/hash-ledger-audit.mjs --gen 生成 runs/<runId>/HASHES.md 台账。
// 用法：node benchmarks/scripts/run-measure.mjs --plan <plan.json> --driver <driver.mjs> [--out <runDir>] [--dry-run] [--limit N] [--quiet]
// 退出码：0 = 计划内 attempt 全部有 canonical 记录；1 = 存在 driver_error 或记录被拒的 attempt；2 = 计划件/用法错误。
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { ulid, validateRunRecord, ARMS, TASK_RE, OPP_RE, FAMILIES, SHA_RE } from "./canonical-record.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(n); return i > -1 ? argv[i + 1] : d; };
const has = (n) => argv.includes(n);

const PLAN_PATH = flag("--plan", null);
const DRIVER = flag("--driver", null);
const DRY = has("--dry-run");
const LIMIT = Number(flag("--limit", 0));
if (!PLAN_PATH) { console.error("缺 --plan；见文件头用法"); process.exit(2); }

function sha(s) { return crypto.createHash("sha256").update(typeof s === "string" ? s : JSON.stringify(s)).digest("hex"); }
function die(msg) { console.error("计划件不合格：", msg); process.exit(2); }

const planAbs = path.resolve(PLAN_PATH);
if (!fs.existsSync(planAbs)) die(`计划件不存在 ${PLAN_PATH}`);
const plan = JSON.parse(fs.readFileSync(planAbs, "utf8"));

// —— 计划件校验（fail-closed，不用默认值补齐） ——
const need = ["runId", "seed", "temperature", "budget", "n_repeats", "n_models", "max_rounds", "arms", "models", "tasks"];
for (const k of need) if (plan[k] === undefined || plan[k] === null) die(`缺字段 ${k}`);
for (const k of ["max_output_tokens", "max_context_tokens"]) if (typeof plan.budget[k] !== "number") die(`budget.${k} 必须是显式数值`);
for (const a of plan.arms) if (!a.id || !a.prompt) die(`arm ${a.id} 缺 id/prompt`);
for (const a of plan.arms) if (!ARMS.includes(a.schema_arm)) die(`arm ${a.id}.schema_arm=${JSON.stringify(a.schema_arm)} 必须是 run.schema.json 的 canonical 臂名（${ARMS.join("/")}）`);
if (new Set(plan.arms.map((a) => a.schema_arm)).size !== plan.arms.length) die("两个臂的 schema_arm 不得相同（记录要可归因）");
const armIds = plan.arms.map((a) => a.id);
if (!armIds.includes("ahua") || !armIds.includes("baseline")) die("arms 必须同时含 ahua 与 baseline（§1 第 27 行配对差值口径）");
for (const m of plan.models) {
  if (!m.id || !m.version) die(`model ${m.id} 缺 version（§1 第 8 行要求记录真实模型/版本取得方式）`);
  if (typeof m.name !== "string" || !m.name) die(`model ${m.id} 缺 name（canonical model.name）`);
  if (!FAMILIES.includes(m.family_attainment)) die(`model ${m.id}.family_attainment=${JSON.stringify(m.family_attainment)} ∉ ${FAMILIES.join("|")}（K4：unknown 不计入模型族多样性）`);
  if (typeof m.seat !== "string" || !m.seat) die(`model ${m.id} 缺 seat（哪个席位跑的）`);
}
if (!plan.tool || typeof plan.tool.name !== "string" || typeof plan.tool.version !== "string" || !plan.tool.name || !plan.tool.version) die("缺 tool{name,version}（canonical 必填）");
if (plan.models.length !== plan.n_models) die(`models 数 ${plan.models.length} ≠ n_models ${plan.n_models}`);
if (plan.seed !== 20261219) die(`seed 必须为预注册固定值 20261219（实测 ${JSON.stringify(plan.seed)}）——${DRY ? "dry-run 也不例外" : ""}`);
if (typeof plan.temperature !== "number") die("temperature 必须是显式数值");
if (plan.driver_args !== undefined && (!Array.isArray(plan.driver_args) || plan.driver_args.some((x) => typeof x !== "string"))) die("driver_args 必须是字符串数组");
const CLUSTERS = new Set(["pure", "io", "refactor"]);
const taskIds = new Set();
for (const t of plan.tasks) {
  if (!t.id || !CLUSTERS.has(t.cluster) || !t.oracle_sha256) die(`task ${t.id} 缺 id/cluster(∈pure|io|refactor)/oracle_sha256`);
  if (!TASK_RE.test(String(t.task_id))) die(`task ${t.id}.task_id=${JSON.stringify(t.task_id)} 不匹配 run.schema 的 ^t[0-9]{2}[a-z0-9_]*$`);
  if (!Array.isArray(t.opportunity_ids) || !t.opportunity_ids.length || t.opportunity_ids.some((o) => !OPP_RE.test(String(o)))) die(`task ${t.id}.opportunity_ids 必须是 ≥1 条 ^o[0-9]{2}$`);
  if (taskIds.has(t.id)) die(`task ${t.id} 重复`);
  taskIds.add(t.id);
}
const promptHashes = Object.fromEntries(plan.arms.map((a) => [a.id, sha(a.prompt)]));
// 驱动件必须在建立 run 目录、写第一条事件之前校验：漏一次参数就会留下只有 plan.json 与孤零
// attempt_start 的半成品 run 目录，下游 aggregate 会把它当成一次真实 run 读。
if (!DRIVER && !DRY) die("非 --dry-run 模式必须给 --driver");

const OUT = path.resolve(flag("--out", path.join(ROOT, "benchmarks", "runs", plan.runId)));
fs.mkdirSync(path.join(OUT, "raw"), { recursive: true });
const EVENTS = path.join(OUT, "events.jsonl");
fs.writeFileSync(path.join(OUT, "plan.json"), JSON.stringify({ ...plan, prompt_sha256: promptHashes }, null, 2) + "\n");

// —— 幂等续跑：已有终局事件（canonical run_record，或记为 driver_error 的 attempt_end）不再重跑；
//    DRY_RUN 不算终局（干跑没有事实）；末行截断的行忽略 ——
const done = new Set();
if (fs.existsSync(EVENTS)) {
  for (const line of fs.readFileSync(EVENTS, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      const key = [e.arm, e.task, e.model, e.repeat].join("|");
      if (e.kind === "run_record" || (e.kind === "attempt_end" && e.status === "driver_error")) done.add(key);
    } catch { /* ignore */ }
  }
}

const cells = [];
for (const arm of plan.arms) for (const task of plan.tasks) for (const model of plan.models) for (let r = 1; r <= plan.n_repeats; r++) cells.push({ arm, task, model, repeat: r });

let errors = 0, ran = 0, recorded = 0;
const stream = fs.openSync(EVENTS, "a");
const log = (obj) => fs.writeSync(stream, JSON.stringify(obj) + "\n");

for (const c of cells) {
  if (LIMIT && ran >= LIMIT) break;
  const key = [c.arm.id, c.task.id, c.model.id, c.repeat].join("|");
  if (done.has(key)) { if (!has("--quiet")) console.log("skip ", key); continue; }
  ran++;
  const base = {
    runId: plan.runId, arm: c.arm.id, task: c.task.id, cluster: c.task.cluster, model: c.model.id, repeat: c.repeat,
    seed: plan.seed, temperature: plan.temperature, budget: plan.budget,
    task_oracle_sha256: c.task.oracle_sha256, prompt_sha256: promptHashes[c.arm.id], synthetic: !!plan.synthetic,
  };
  log({ ...base, kind: "attempt_start", at: new Date().toISOString() });
  if (DRY) { log({ ...base, kind: "attempt_end", status: "DRY_RUN" }); continue; }
  const rawPath = path.join(OUT, "raw", key.replace(/\|/g, "__") + ".txt");
  const t0 = process.hrtime.bigint();
  const r = spawnSync(process.execPath, [path.resolve(DRIVER),
    "--arm", c.arm.id, "--task", c.task.id, "--cluster", c.task.cluster, "--model", c.model.id,
    "--repeat", String(c.repeat), "--max-rounds", String(plan.max_rounds), "--seed", String(plan.seed),
    "--temperature", String(plan.temperature), "--max-output-tokens", String(plan.budget.max_output_tokens),
    "--raw-out", rawPath, "--plan", planAbs, ...(plan.driver_args || [])], { cwd: ROOT, encoding: "utf8", timeout: (plan.budget.wall_clock_timeout_s || 600) * 1000 });
  const wall_ms = Number((process.hrtime.bigint() - t0) / 1000000n);
  let res = null, why = "";
  try { res = JSON.parse((r.stdout || "").trim().split("\n").pop()); } catch { why = "driver 未输出单行 JSON 结果"; }
  if (!res || res.status !== "ok") {
    errors++;
    log({ ...base, kind: "attempt_end", status: "driver_error", wall_ms, exit_code: r.status, detail: String(res?.error || why || r.stderr || "").slice(0, 400) });
    if (!has("--quiet")) console.log("ERROR", key, String(res?.error || why || "").slice(0, 80));
    continue;
  }
  const rawAbs = path.resolve(ROOT, res.raw_output || rawPath);
  const raw = fs.existsSync(rawAbs) ? fs.readFileSync(rawAbs) : null;
  const f = res.facts || {};
  const tk = f.tokens || {};
  const rec = {
    run_id: ulid(),
    arm: c.arm.schema_arm,
    task_id: c.task.task_id,
    opportunity_ids: c.task.opportunity_ids,
    model: { name: c.model.name, version: c.model.version, family_attainment: c.model.family_attainment, seat: c.model.seat },
    seed: plan.seed,
    temperature: plan.temperature,
    prompt_hash: promptHashes[c.arm.id],
    tokens: { prompt: tk.prompt, context: tk.context, output: tk.output, retry: tk.retry, total: tk.total },
    wall_ms,
    outcome: {
      first_pass_semantically_valid: f.first_pass_semantically_valid,
      repair_rounds: f.repair_rounds,
      repaired: f.repaired,
      final_valid: f.final_valid,
      gate: f.gate || {},
      merge: f.merge || {},
      timed_out: f.timed_out,
      failed: f.failed,
      excluded: f.excluded,
      exclusion_reason: f.exclusion_reason,
    },
    tool: { name: plan.tool.name, version: plan.tool.version },
    ts: new Date().toISOString(),
  };
  if (raw) rec.raw_output = { blob_hash: crypto.createHash("sha256").update(raw).digest("hex"), size: raw.length };
  if (f.context_slice_digest !== undefined) rec.context_slice_digest = f.context_slice_digest;
  // tokens.total 由本件按四项求和补齐（驱动件漏填时不猜数：留空即被 canonical 校验拒掉）
  if (rec.tokens.total === undefined && ["prompt", "context", "output", "retry"].every((k) => Number.isInteger(tk[k]))) {
    rec.tokens.total = tk.prompt + tk.context + tk.output + tk.retry;
  }
  const rerrs = validateRunRecord(rec);
  if (rerrs.length) {
    errors++;
    log({ ...base, kind: "attempt_end", status: "record_rejected", wall_ms, detail: rerrs.join("；").slice(0, 400) });
    if (!has("--quiet")) console.log("REJECT", key, rerrs.join("；").slice(0, 120));
    continue;
  }
  recorded++;
  log({ ...base, kind: "run_record", exit_code: r.status, driver_version: res.driver_version ?? path.basename(path.resolve(DRIVER)), notes: String(res.notes || "").slice(0, 300), record: rec });
  if (!has("--quiet")) console.log("done ", key, rec.outcome.first_pass_semantically_valid ? "valid@1" : `rounds=${rec.outcome.repair_rounds} final=${rec.outcome.final_valid}`, `${wall_ms}ms`);
}
fs.closeSync(stream);

const gen = spawnSync(process.execPath, [path.join(ROOT, "tools", "checks", "hash-ledger-audit.mjs"), OUT, "--gen", path.join(OUT, "HASHES.md"), "--root", ROOT, "--title", `runs/${plan.runId} 原始数据台账（run-measure.mjs 生成）`], { cwd: ROOT, encoding: "utf8" });
console.log(((gen.stdout || "") + (gen.stderr || "")).trim());
console.log(`计划单元 ${cells.length} / 本次发起 ${ran} / 跳过已完成 ${done.size} / canonical 记录 ${recorded} / 驱动异常或记录被拒 ${errors}`);
if (recorded + done.size < cells.length && !errors) console.log(`记录缺口 ${cells.length - recorded - done.size} 条：这些 attempt 没有一手记录，聚合件会按缺失计并在报告里单列，不会当作通过。`);
if (plan.synthetic) console.log("注意：plan.synthetic=true，本次数据为脚本自测夹具，不得用于任何指标结论。");
process.exit(errors ? 1 : 0);
