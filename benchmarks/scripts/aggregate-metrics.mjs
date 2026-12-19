#!/usr/bin/env node
// Ahua T10：M1 / M2(=A2) / M3(=A3) 判定件——从 runs/<runId>/events.jsonl 算指标、配阈值、出 CI。
//
// 口径来源（逐条对齐 docs/preregistration.md v0.5，改口径要先改预注册）：
//   §1 L18  主指标聚合＝模型×任务宏平均（先按任务对模型取均，再对任务取均）；每模型最差值另报；
//           95% CI＝任务簇 bootstrap，B=10000，固定 seed 20261219；
//   §1 L22  失败/超时计入失败（driver_error 记为该 attempt 不合法，不剔分母）；
//   §1 L20  发布门槛按点估计与唯一阈值比较，不做显著性检验；
//   §1 L27  配对差值 Ahua − baseline，单侧检验，p=(count+1)/(B+1)；
//   §1 L25  Holm–Bonferroni 只用于统计主要宣称族（本件覆盖其中的 A2/A3 两项）；
//   §1 L11-15 试点 σ_t（n−1 分母、下限 0.05）→ n_needed=ceil((1.96σ_t/0.10)^2) → 网格 {20,24,28,32} 取第一个 ≥max(20,n_needed)；
//   §2 L45  M1＝示例可解析率 100% + 规范内部引用完整率 100%（确定性硬门槛）。
// 事件台账里的 measurement 单位一律来自 canonical run_record.record（PM 裁决 m-85aae81b4b60 方案甲：
//   benchmarks/schemas/run.schema.json 是唯一原始记录格式）。attempt_end 只在驱动异常/记录被拒时出现，
//   按 §1 L22 计 0 分并入异常；缺终局事件的 attempt 计入"记录缺口"，缺口不等于通过。
// A3 口径（docs/preregistration.md §2 L41 + PM 裁定 m-d42c09fb761e 第 1 条，逐字照此实现）：
//   主终点"≤3 轮修复成功率" = outcome.final_valid 且 outcome.repair_rounds ≤ 3（轮次预算不足 3 轮不可判定）；
//   次要报告"1 轮修复率 ≥60%"：分母 = 初始一次校验未通过的 attempts（首答即合法属 A2，**不混入分子分母**），
//   分子 = 经恰好 1 轮结构化诊断修复（应用 fix 后重新校验）通过的 attempts = repair_rounds==1 且 final_valid；
//   该次要率为池化比值（非模型×任务宏平均），只随报，不进发布门槛、不进 Holm 族。
// 不可评 ≠ 通过：任一分量缺输入即输出 NOT_MEASURED，并在结论行显式写"不得宣称达标"。
// 用法：node aggregate-metrics.mjs --run <runs/runId> [--json out.json] [--md out.md] [--B 10000]
//        [--ref-report tools/checks/out/ref-docs.json] [--parse-report <json>] [--selftest]
// 退出码：0 = M1/M2/M3 全部 PASS；1 = 有门槛 FAIL 或 NOT_MEASURED（不可评不当作通过）；2 = 用法/输入错误。
import fs from "node:fs";
import path from "node:path";
import { validateRunRecord } from "./canonical-record.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(n); return i > -1 ? argv[i + 1] : d; };
const has = (n) => argv.includes(n);
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const r4 = (x) => (x === null || x === undefined ? null : Math.round(x * 1e4) / 1e4);
const STATE = { PASS: "PASS", FAIL: "FAIL", NA: "NOT_MEASURED" };

// ---------- 内核：纯函数 ----------
function mulberry32(seed) {
  let t = seed >>> 0;
  return () => { t = (t + 0x6d2b79f5) >>> 0; let x = Math.imul(t ^ (t >>> 15), 1 | t); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ t; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}
function percentile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
// canonical 臂名 → 配对角色（§1 L27 的 Ahua − baseline 配对只预先指定了 A/B 两臂；R_*/ABL_* 各自成组，不参与配对）。
const ARM_ROLE = { A_ir_ahuav: "ahua", B_host_tests: "baseline" };
// 台账 wrapper（run-measure 写入的 plan 局部 id）→ canonical 标识，用于给"没有记录"的异常 attempt 归位。
function idMaps(plan) {
  const arms = new Map(), tasks = new Map(), models = new Map(), cluster = new Map();
  for (const a of plan.arms || []) arms.set(a.id, ARM_ROLE[a.schema_arm] ?? a.schema_arm ?? a.id);
  for (const t of plan.tasks || []) { tasks.set(t.id, t.task_id ?? t.id); cluster.set(t.task_id ?? t.id, t.cluster ?? null); }
  for (const m of plan.models || []) models.set(m.id, m.name ?? m.id);
  return { arms, tasks, models, cluster };
}
// 事件 → 逐 attempt 归位 → (arm,model,task) 单元格。
// cap＝§2 A3 的"≤3 轮修复"上限；driver_error/record_rejected/非法 canonical 记录一律记 0 分（§1 L22）；
// outcome.excluded=true 的行不进任何分母，但单列进 excluded_records（剔除仅限预注册机械理由且全程记录）。
function toCells(events, cap = 3, plan = {}) {
  const ids = idMaps(plan);
  const attempts = new Map();
  const anomalies = [];
  const excluded = [];
  let duplicates = 0;
  for (const e of events) {
    const isRec = e.kind === "run_record";
    if (!isRec && !(e.kind === "attempt_end" && e.status !== "DRY_RUN")) continue;
    const key = [e.arm, e.task, e.model, e.repeat].join("|");
    const fb = {
      arm: ids.arms.get(e.arm) ?? ARM_ROLE[e.arm] ?? e.arm,
      task: ids.tasks.get(e.task) ?? e.task,
      model: ids.models.get(e.model) ?? e.model,
      repeat: e.repeat, cluster: null,
    };
    fb.cluster = ids.cluster.get(fb.task) ?? e.cluster ?? null;
    if (!isRec) {
      anomalies.push({ ...fb, status: e.status, detail: String(e.detail || "").slice(0, 120) });
      if (!attempts.has(key)) attempts.set(key, { ...fb, rec: null });
      continue;
    }
    const rec = e.record;
    if (!rec || typeof rec !== "object") {
      anomalies.push({ ...fb, status: "record_missing", detail: "run_record 事件缺 record 字段" });
      if (!attempts.has(key)) attempts.set(key, { ...fb, rec: null });
      continue;
    }
    const cell = {
      arm: ARM_ROLE[rec.arm] ?? rec.arm,
      task: rec.task_id,
      model: (rec.model && rec.model.name) || null,
      repeat: e.repeat, cluster: ids.cluster.get(rec.task_id) ?? e.cluster ?? null, rec,
    };
    const verr = validateRunRecord(rec);
    if (verr.length) { anomalies.push({ ...cell, status: "record_invalid", detail: verr.join("；").slice(0, 120) }); cell.rec = null; }
    else if (cell.arm !== fb.arm || cell.task !== fb.task || cell.model !== fb.model) {
      anomalies.push({ ...cell, status: "record_id_mismatch", detail: `台账 ${fb.arm}/${fb.task}/${fb.model} ↔ 记录 ${cell.arm}/${cell.task}/${cell.model}` });
    }
    if (attempts.has(key)) { duplicates++; anomalies.push({ ...cell, status: "duplicate_record", detail: `同一 attempt 键 ${key} 出现第二条记录，只取首条` }); continue; }
    attempts.set(key, cell);
    if (rec.outcome && rec.outcome.excluded === true) excluded.push({ ...cell, reason: rec.outcome.exclusion_reason ?? null, run_id: rec.run_id ?? null });
  }
  const cells = new Map();
  const dropped = new Set(excluded.map((x) => `${x.arm}|${x.task}|${x.model}|${x.repeat}`));
  let unusable = 0;
  for (const a of attempts.values()) {
    if (dropped.has(`${a.arm}|${a.task}|${a.model}|${a.repeat}`)) continue;
    if (!a.rec) unusable++;               // 驱动异常/记录被拒/记录非法：记 0 分入分母，异常已在事件循环里各记一次
    const k = `${a.arm}|${a.model}|${a.task}`;
    if (!cells.has(k)) cells.set(k, { arm: a.arm, model: a.model, task: a.task, cluster: a.cluster, first: [], byRound: [], repairElig: [], repairHit: [], tokens: [], rounds: [] });
    const c = cells.get(k);
    const o = a.rec && a.rec.outcome ? a.rec.outcome : null;
    const alive = !!o && o.failed !== true && o.timed_out !== true;
    const rr = o && Number.isInteger(o.repair_rounds) ? o.repair_rounds : null;
    c.first.push(alive && o.first_pass_semantically_valid === true ? 1 : 0);
    c.byRound.push(alive && o.final_valid === true && rr !== null && rr <= cap ? 1 : 0);
    const needsRepair = !!o && alive && o.first_pass_semantically_valid !== true;
    c.repairElig.push(needsRepair ? 1 : 0);
    c.repairHit.push(needsRepair && o.final_valid === true && rr === 1 ? 1 : 0);
    c.rounds.push(rr);
    const tk = (a.rec && a.rec.tokens) || {};
    c.tokens.push(["prompt", "context", "output", "retry", "total"].reduce((x, y) => ((x[y] = Number.isInteger(tk[y]) ? tk[y] : null), x), {}));
  }
  return { cells, anomalies, excluded, duplicates, unusable };
}
// 次要报告：1 轮修复率（池化，口径见文件头 A3 段）。分母 0 → 不可评（null），不当 0 也不当通过。
function oneRepair(cells) {
  const sum = (f) => [...cells.values()].reduce((a, c) => a + c[f].reduce((x, y) => x + y, 0), 0);
  const eligible = sum("repairElig"), hit = sum("repairHit");
  return { eligible_attempts: eligible, one_round_repaired: hit, rate: eligible ? r4(hit / eligible) : null, threshold: 0.60, state: eligible ? (hit / eligible >= 0.60 ? "达标" : "未达标") : STATE.NA, caliber: "分母=初始一次校验未通过的 attempts（首答合法属 A2，不混入）；分子=恰好 1 轮修复后重校验通过" };
}
// 模型×任务宏平均：先每任务对模型取均，再对任务取均；另给每任务对重复取均后的模型均值。
function aggregate(cells, field) {
  const byTask = new Map(), byModel = new Map();
  for (const c of cells.values()) {
    const v = mean(c[field]);
    if (!byTask.has(c.task)) byTask.set(c.task, { cluster: c.cluster, vals: [] });
    byTask.get(c.task).vals.push(v);
    if (!byModel.has(c.model)) byModel.set(c.model, []);
    byModel.get(c.model).push(v);
  }
  const taskRate = {};
  for (const [t, o] of byTask) taskRate[t] = mean(o.vals);
  const modelRate = {};
  for (const [m, a] of byModel) modelRate[m] = mean(a);
  const macro = mean(Object.values(taskRate));
  return { taskRate, modelRate, macro, taskCluster: Object.fromEntries([...byTask].map(([t, o]) => [t, o.cluster])) };
}
// 任务簇 bootstrap：重抽样任务（同一次抽样同时用于 ahua/baseline，保证配对，§1 L27）。
function bootPair(ahua, base, B, seed) {
  const tasks = Object.keys(ahua.taskRate).filter((t) => base.taskRate[t] !== undefined);
  const rnd = mulberry32(seed);
  const diffs = [], aMacros = [], bMacros = [];
  for (let b = 0; b < B; b++) {
    let sa = 0, sb = 0;
    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[Math.floor(rnd() * tasks.length)];
      sa += ahua.taskRate[t]; sb += base.taskRate[t];
    }
    const ma = sa / tasks.length, mb = sb / tasks.length;
    aMacros.push(ma); bMacros.push(mb); diffs.push(ma - mb);
  }
  const s = (arr) => { const x = [...arr].sort((p, q) => p - q); return { lo: percentile(x, 0.025), hi: percentile(x, 0.975), point: mean(arr) }; };
  const sd = [...diffs].sort((p, q) => p - q);
  const le0 = diffs.filter((d) => d <= 0).length;              // 上侧检验：H0 diff ≤ 0
  const le15 = diffs.filter((d) => d <= 0.15).length;
  return { n_tasks: tasks.length, ci_diff: { lo: percentile(sd, 0.025), hi: percentile(sd, 0.975) }, ci_ahua: s(aMacros), ci_base: s(bMacros), p_gt0: (le0 + 1) / (B + 1), p_gt15: (le15 + 1) / (B + 1) };
}
function bootModel(modelAgg, B, seed) {
  const tasks = Object.keys(modelAgg.taskRate);
  if (!tasks.length) return null;
  const rnd = mulberry32(seed);
  const out = [];
  for (let b = 0; b < B; b++) { let s = 0; for (let i = 0; i < tasks.length; i++) s += modelAgg.taskRate[tasks[Math.floor(rnd() * tasks.length)]]; out.push(s / tasks.length); }
  const x = [...out].sort((p, q) => p - q);
  return { lo: percentile(x, 0.025), hi: percentile(x, 0.975) };
}
// Holm–Bonferroni（族内升序，α/(m−i)；本件族＝{A2 配对差值, A3 配对增益}）
function holm(items, alpha = 0.05) {
  const sorted = items.map((x, i) => ({ ...x, i })).sort((a, b) => a.p - b.p);
  const m = sorted.length;
  let rejectAll = true;
  const rows = sorted.map((x, k) => { const thr = alpha / (m - k); const rej = rejectAll && x.p < thr; if (!rej) rejectAll = false; return { id: x.id, p_raw: x.p, p: r4(x.p), threshold: r4(thr), reject_H0: rej }; });
  return { alpha, rows, all_reject: rows.every((r) => r.reject_H0) };
}
function sampleSizeFromPilot(taskRates) {
  const vals = Object.values(taskRates).filter((v) => typeof v === "number");
  if (vals.length < 2) return { sigma_t: null, note: "试点任务数 <2，σ_t 不可估" };
  const m = mean(vals);
  const sd = Math.sqrt(vals.reduce((a, v) => a + (v - m) ** 2, 0) / (vals.length - 1));
  const sigma = Math.max(sd, 0.05);
  const nNeeded = Math.ceil((1.96 * sigma / 0.10) ** 2);
  const grid = [20, 24, 28, 32];
  const target = Math.max(20, nNeeded);
  const chosen = grid.find((g) => g >= target) ?? null;
  const base = chosen === null ? null : Math.floor(chosen / 3), rr = chosen === null ? null : chosen - 3 * base;
  return {
    sigma_t_raw: r4(sd), sigma_t_floor_applied: sd < 0.05, sigma_t: r4(sigma), n_needed: nNeeded, grid,
    n_tasks: chosen, at_cap_and_still_wide: chosen === null,
    strata: chosen === null ? null : { pure: base + (rr >= 1 ? 1 : 0), io: base + (rr >= 2 ? 1 : 0), refactor: base },
  };
}

// ---------- 判定 ----------
function judge(events, plan, opts) {
  const cap = 3;
  const capFeasible = Number(plan.max_rounds ?? 0) >= cap;
  const { cells, anomalies, excluded, duplicates, unusable } = toCells(events, cap, plan);
  const arms = {};
  for (const a of new Set([...cells.values()].map((c) => c.arm))) {
    const sub = new Map([...cells].filter(([, c]) => c.arm === a));
    arms[a] = { A2: aggregate(sub, "first"), A3: aggregate(sub, "byRound"), one_repair: oneRepair(sub), cells: [...sub.values()].map((c) => ({ model: c.model, task: c.task, cluster: c.cluster, attempts: c.first.length, first_rate: r4(mean(c.first)), repair3_rate: r4(mean(c.byRound)), repair_rounds: c.rounds, one_repair_eligible: c.repairElig.reduce((x, y) => x + y, 0), one_repair_hit: c.repairHit.reduce((x, y) => x + y, 0) })) };
  }
  const hasPair = arms.ahua && arms.baseline;
  const B = opts.B, seed = plan.seed;
  const a2b = hasPair ? bootPair(arms.ahua.A2, arms.baseline.A2, B, seed) : null;
  const a3b = hasPair ? bootPair(arms.ahua.A3, arms.baseline.A3, B, seed) : null;
  const perModel = hasPair ? Object.fromEntries(Object.entries(arms.ahua.A2.modelRate).map(([m, v]) => {
    const sub = new Map([...cells].filter(([, c]) => c.arm === "ahua" && c.model === m));
    const agg = aggregate(sub, "first");
    return [m, { rate: r4(v), cluster: bootModel(agg, B, seed) }];
  })) : null;
  const gate = (id, label, value, state, note) => ({ id, label, value, state, note });
  const req = (x) => (x === null || x === undefined ? STATE.NA : x);

  const recCount = events.filter((e) => e.kind === "run_record").length;
  const expectedUnits = plan.arms && plan.tasks && plan.models && plan.n_repeats ? plan.arms.length * plan.tasks.length * plan.models.length * plan.n_repeats : null;
  const attempted = new Set(events.filter((e) => e.kind === "run_record" || (e.kind === "attempt_end" && e.status !== "DRY_RUN")).map((e) => [e.arm, e.task, e.model, e.repeat].join("|"))).size;
  const coverage = expectedUnits === null ? { state: STATE.NA, note: "计划件缺 arms/tasks/models/n_repeats，无法核对扫描网格" } : {
    expected_units: expectedUnits, attempts_with_terminal_event: attempted, canonical_records: recCount,
    records_missing: Math.max(0, expectedUnits - attempted), extra_attempts: Math.max(0, attempted - expectedUnits),
    note: "records_missing>0＝这些 attempt 没有一手记录，按缺口报告，绝不当作通过（不可评≠通过）。",
  };
  const out = { runId: plan.runId, at: new Date().toISOString(), node: process.version, caliber: "preregistration v0.5 §1/§2 + run.schema.json(urn:ahua:schema:bench-run:v0)", B, seed, synthetic: !!plan.synthetic, anomalies: anomalies.slice(0, 20), anomalies_total: anomalies.length };
  out.canonical = {
    run_records: recCount, attempts_with_terminal_event: attempted, excluded_records: excluded.length,
    excluded_detail: excluded.slice(0, 10), duplicate_records: duplicates,
    attempts_without_usable_record: unusable,
    record_rejected_in_ledger: anomalies.filter((a) => a.status === "record_rejected" || a.status === "driver_error").length,
    invalid_or_unusable_records: anomalies.filter((a) => a.status === "record_invalid" || a.status === "record_missing").length,
    id_mismatch: anomalies.filter((a) => a.status === "record_id_mismatch").length,
    note: "A2/A3/次要 1 轮修复率全部只读 record.outcome / record.tokens；非法记录计 0 分并入异常，不静默丢弃。",
  };
  out.coverage = coverage;
  out.cell_detail = Object.fromEntries(Object.entries(arms).map(([k, v]) => [k, v.cells]));

  // M1：示例可解析率 100% + 规范内部引用完整率 100%
  const refRep = opts.refReport && fs.existsSync(path.resolve(opts.refReport)) ? JSON.parse(fs.readFileSync(path.resolve(opts.refReport), "utf8")) : null;
  const parseRep = opts.parseReport && fs.existsSync(path.resolve(opts.parseReport)) ? JSON.parse(fs.readFileSync(path.resolve(opts.parseReport), "utf8")) : null;
  // spec-ref-completeness 现输出机器可读完整率（symbol_refs / grammar_nonterminals 两个分量），
  // M1 取两者较小者；旧版报告无该字段时退回"FAIL=0 即 100%"的粗口径。
  const comp = refRep && refRep.completeness ? refRep.completeness : null;
  const refRate = comp ? r4(Math.min(comp.symbol_refs.ratio, comp.grammar_nonterminals.ratio, (refRep.counts && refRep.counts.FAIL > 0) ? 0 : 1)) : (refRep ? (refRep.counts?.FAIL === 0 ? 1 : 0) : null);
  const parseRate = parseRep && parseRep.examples_total ? parseRep.examples_parsed / parseRep.examples_total : null;
  out.M1 = {
    name: "规范自洽（确定性硬门槛）",
    example_parse_rate: req(parseRate === null ? null : r4(parseRate)),
    reference_completeness: req(refRate),
    reference_detail: comp ? { symbol_refs: comp.symbol_refs, grammar_nonterminals: comp.grammar_nonterminals, structural_fails: comp.structural_fails } : (refRep ? { caliber: "旧版报告，仅有 counts.FAIL 粗口径" } : null),
    state: parseRate === null || refRate === null ? STATE.NA : (parseRate === 1 && refRate === 1 ? STATE.PASS : STATE.FAIL),
    missing_inputs: [!parseRep && "示例可解析率报告（--parse-report，待 ahuai/验证器落地）", !refRep && "引用完整率报告（--ref-report）"].filter(Boolean),
    note: "M1 两个分量都必须为 100%；任一分量无一手报告即 NOT_MEASURED，不得宣称达标。",
  };

  // M2 = A2 一次语义合法率
  const a = arms.ahua?.A2, b = arms.baseline?.A2;
  out.M2_A2 = a ? {
    name: "一次语义合法率（宏平均）", macro: r4(a.macro), baseline_macro: b ? r4(b.macro) : null,
    per_task: Object.fromEntries(Object.entries(a.taskRate).map(([k, v]) => [k, r4(v)])),
    per_model: perModel, ci_macro: a2b?.ci_ahua && { lo: r4(a2b.ci_ahua.lo), hi: r4(a2b.ci_ahua.hi) },
    paired_diff_ci: a2b && { lo: r4(a2b.ci_diff.lo), hi: r4(a2b.ci_diff.hi) }, p_superior: a2b && r4(a2b.p_gt0), p_superior_raw: a2b && a2b.p_gt0,
    gates: {
      macro_ge_75: gate("G1", "宏平均 ≥75%", r4(a.macro), a.macro >= 0.75 ? STATE.PASS : STATE.FAIL),
      each_model_ge_60: gate("G2", "每个模型 ≥60%", perModel && Object.fromEntries(Object.entries(perModel).map(([m, v]) => [m, v.rate])),
        perModel ? (Object.values(perModel).every((v) => v.rate >= 0.60) ? STATE.PASS : STATE.FAIL) : STATE.NA,
        Object.entries(perModel || {}).filter(([, v]) => v.rate < 0.60).map(([m]) => `${m}<60%`).join(", ") || "全部模型 ≥60%"),
      ge_0_8_baseline: gate("G3", "≥ 基线宏平均 ×0.8", b ? r4(a.macro / b.macro) : null, b ? (a.macro >= 0.8 * b.macro ? STATE.PASS : STATE.FAIL) : STATE.NA),
    },
  } : { name: "一次语义合法率", state: STATE.NA, missing_inputs: ["无 ahua 臂 canonical 记录"] };
  if (out.M2_A2.gates) out.M2_A2.state = Object.values(out.M2_A2.gates).some((g) => g.state === STATE.FAIL) ? STATE.FAIL
  : Object.values(out.M2_A2.gates).some((g) => g.state === STATE.NA) ? STATE.NA : STATE.PASS;

  // M3 = A3 结构化诊断修复（≤3 轮修复成功率 ≥80% 且较基线 ≥+15pp）
  // 单位取自 canonical record：A3 成功＝outcome.final_valid==true 且 outcome.repair_rounds ≤ 3（§2 A3"≤3 轮修复"）。
  // capFeasible：plan.max_rounds＝修复轮预算，不足 3 轮时该终点在本轮次预算下不可判定（不得当作通过）。
  const a3 = arms.ahua?.A3, b3 = arms.baseline?.A3;
  out.M3_A3 = a3 && capFeasible ? {
    name: "≤3 轮诊断修复成功率", macro: r4(a3.macro), baseline_macro: b3 ? r4(b3.macro) : null,
    gain_pp: b3 ? r4((a3.macro - b3.macro) * 100) : null,
    per_task: Object.fromEntries(Object.entries(a3.taskRate).map(([k, v]) => [k, r4(v)])),
    ci_macro: a3b && { lo: r4(a3b.ci_ahua.lo), hi: r4(a3b.ci_ahua.hi) },
    paired_diff_ci: a3b && { lo: r4(a3b.ci_diff.lo), hi: r4(a3b.ci_diff.hi) },
    p_gain_ge_15pp: a3b && r4(a3b.p_gt15), p_gain_ge_15pp_raw: a3b && a3b.p_gt15,
    // 次要报告（§2 A3 说明行 + PM m-d42c09fb761e 第 1 条）：只随报，不并入下方门槛、不进 Holm 族。
    secondary_one_repair: { ahua: arms.ahua?.one_repair ?? null, baseline: arms.baseline?.one_repair ?? null },
    gates: {
      abs_ge_80: gate("G1", "绝对 ≥80%", r4(a3.macro), a3.macro >= 0.80 ? STATE.PASS : STATE.FAIL),
      gain_ge_15pp: gate("G2", "较基线 ≥+15pp", b3 ? r4(a3.macro - b3.macro) : null, b3 ? (a3.macro - b3.macro >= 0.15 ? STATE.PASS : STATE.FAIL) : STATE.NA),
    },
  } : { name: "≤3 轮诊断修复成功率", state: STATE.NA, missing_inputs: !a3 ? ["无 ahua 臂 canonical 记录"] : [`plan.max_rounds=${plan.max_rounds} < §2 A3 的 3 轮修复上限，本轮次预算下不可判定`] };
  if (out.M3_A3.gates) out.M3_A3.state = Object.values(out.M3_A3.gates).some((g) => g.state === STATE.FAIL) ? STATE.FAIL
  : Object.values(out.M3_A3.gates).some((g) => g.state === STATE.NA) ? STATE.NA : STATE.PASS;

  // 统计主要宣称（Holm 族内本件覆盖的两项）；发布门槛与统计宣称分离（§1 L21）
  out.holm = a2b && a3b ? { ...holm([{ id: "A2 优于基线（配对差值>0）", p: a2b.p_gt0 }, { id: "A3 增益 ≥+15pp", p: a3b.p_gt15 }]), note: "族集合以 §1 L25 为准；A4/M5 不在本件范围。" } : { state: STATE.NA, note: "缺基线臂配对数据" };

  // 试点定样
  out.sample_size = plan.phase === "pilot" && a ? { ...sampleSizeFromPilot(a.taskRate), note: "仅用于锁定 n_tasks，不计入主分析（§1 L9-17）" } : { state: STATE.NA, note: "plan.phase≠pilot" };

  // token 记录完整性（A1/M7 的成本口径要求"原始输出与重试 token"入账）
  const tokMissing = hasPair ? (arms.ahua.cells.length ? countMissingTokens(events) : 0) : 0;
  out.token_ledger = { attempts: out.canonical.attempts_with_terminal_event, canonical_records: recCount, attempts_with_incomplete_tokens: tokMissing, note: "canonical 的 tokens 五项是必填非负整数；缺分项的记录不会成为 canonical 记录，由 run-measure 拒成 record_rejected 计入失败" };
  const nt = a2b?.n_tasks ?? 0;
  if (nt && nt < 5) out.small_sample_warning = `任务数 ${nt} < 5：任务簇 bootstrap 分布退化（可能出现 CI 零宽），此处仅证明管线可算，不构成功效结论（§1 L13-17 的定样在 5 任务试点后另定）`;
  out.verdict = { M1: out.M1.state, "M2/A2": out.M2_A2.state, "M3/A3": out.M3_A3.state };
  return out;
}
// canonical 必填项已覆盖 5 个 token 分项，因此本计数在合规记录上恒为 0；
// 真正的防线是 run-measure 的 validateRunRecord（缺分项的记录直接拒成 record_rejected，不落 canonical 记录）。
function countMissingTokens(events) {
  let n = 0;
  for (const e of events) {
    if (e.kind !== "run_record" || !e.record) continue;
    const tk = e.record.tokens || {};
    if (["prompt", "context", "output", "retry", "total"].some((k) => !Number.isInteger(tk[k]))) n++;
  }
  return n;
}

// ---------- 自测（手算可核验的 2 任务×2 模型×2 重复，事件全部为 canonical run_record） ----------
function selftest() {
  const rows = [
    ["ahua", "T1", "m1", 1, 1], ["ahua", "T1", "m1", 2, 1], ["ahua", "T1", "m2", 1, 1], ["ahua", "T1", "m2", 2, 1],
    ["ahua", "T2", "m1", 1, null], ["ahua", "T2", "m1", 2, 2], ["ahua", "T2", "m2", 1, 1], ["ahua", "T2", "m2", 2, 3],
    ["baseline", "T1", "m1", 1, 1], ["baseline", "T1", "m1", 2, null], ["baseline", "T1", "m2", 1, 1], ["baseline", "T1", "m2", 2, 1],
    ["baseline", "T2", "m1", 1, null], ["baseline", "T2", "m1", 2, null], ["baseline", "T2", "m2", 1, null], ["baseline", "T2", "m2", 2, null],
  ];
  const ARM_CANON = { ahua: "A_ir_ahuav", baseline: "B_host_tests" };
  const TASK_CANON = { T1: "t01_pure_fixture", T2: "t02_io_fixture", T9: "t09_fixture" };
  const OPP = { T1: ["o01", "o02"], T2: ["o03", "o04"], T9: ["o09", "o10"] };
  const rid = (i) => ("01SYNTESTRV" + String(i).padStart(4, "0")).padEnd(26, "0");   // Crockford 基 32（无 I/L/O/U）
  const hx = (i) => "0".repeat(63) + (i % 16).toString(16);
  // 与驱动件同口径：valid_by_round＝第几轮合法（1＝首答即合法），repair_rounds＝轮次−1；null＝3 轮修复用尽仍不合法。
  function rec(i, armId, taskId, modelId, vbr, over = {}) {
    const rounds = vbr === null ? 1 + 3 : vbr;
    const rr = Math.max(0, rounds - 1);
    const first = vbr === 1, fin = vbr !== null;
    const retry = first ? 0 : 5;
    return {
      run_id: rid(i), arm: ARM_CANON[armId], task_id: TASK_CANON[taskId], opportunity_ids: OPP[taskId],
      model: { name: modelId, version: "fixture-model-v1", family_attainment: "unknown", seat: "selftest" },
      seed: 20261219, temperature: 0, prompt_hash: hx(1),
      tokens: { prompt: 10, context: 20, output: 30, retry, total: 10 + 20 + 30 + retry },
      wall_ms: 1000 + i,
      outcome: {
        first_pass_semantically_valid: first, repair_rounds: rr, repaired: !first && fin && rr <= 3, final_valid: fin,
        gate: { exit_code: fin ? 0 : 1, codes: fin ? [] : ["E_CONTEXT_INCOMPLETE"] },
        merge: { decision: fin ? "accept" : "reject", expected: fin ? "accept" : "reject" },
        timed_out: false, failed: false, excluded: false, exclusion_reason: "none",
      },
      raw_output: { blob_hash: hx(2), size: 128 },
      tool: { name: "selftest-gate", version: "1" },
      ts: "2026-12-19T00:00:00.000Z",
      ...over,
    };
  }
  const events = rows.map(([arm, task, model, repeat, vbr], i) => ({
    kind: "run_record", arm, task, cluster: task === "T1" ? "pure" : "io", model, repeat, record: rec(i + 1, arm, task, model, vbr),
  }));
  const plan = {
    runId: "selftest", seed: 20261219, phase: "main", max_rounds: 3, synthetic: true, n_repeats: 2, n_models: 2,
    arms: [{ id: "ahua", schema_arm: "A_ir_ahuav" }, { id: "baseline", schema_arm: "B_host_tests" }],
    models: [{ id: "m1", name: "m1" }, { id: "m2", name: "m2" }],
    tasks: [{ id: "T1", task_id: "t01_pure_fixture", cluster: "pure" }, { id: "T2", task_id: "t02_io_fixture", cluster: "io" }],
  };
  const B = Number(flag("--B", 10000));
  const r = judge(events, plan, { B, refReport: null, parseReport: null });
  // M1 输入接线：引用完整率报告走机器可读分量（符号 / 非终结符取较小者），缺报告即 NOT_MEASURED。
  const outDir = path.join(ROOT, "benchmarks", "scripts", "out");
  fs.mkdirSync(outDir, { recursive: true });
  const mkRef = (f, name) => { const p = path.join(outDir, name); fs.writeFileSync(p, JSON.stringify({ counts: { FAIL: f.structural_fails ? 1 : 0, WARN: 0 }, completeness: f })); return p; };
  const refPartial = mkRef({ symbol_refs: { total: 10, defined: 10, ratio: 1 }, grammar_nonterminals: { total: 5, defined: 4, ratio: 0.8 }, structural_fails: 0 }, "selftest-ref-partial.json");
  const refFull = mkRef({ symbol_refs: { total: 10, defined: 10, ratio: 1 }, grammar_nonterminals: { total: 5, defined: 5, ratio: 1 }, structural_fails: 0 }, "selftest-ref-full.json");
  const parsePath = path.join(outDir, "selftest-parse-report.json");
  fs.writeFileSync(parsePath, JSON.stringify({ examples_total: 4, examples_parsed: 4 }));
  const m1Partial = judge(events, plan, { B, refReport: refPartial, parseReport: parsePath });
  const m1Full = judge(events, plan, { B, refReport: refFull, parseReport: parsePath });
  const lyingPath = path.join(outDir, "selftest-ref-lying.json");
  fs.writeFileSync(lyingPath, JSON.stringify({ counts: { FAIL: 3, WARN: 0 }, completeness: { symbol_refs: { total: 10, defined: 10, ratio: 1 }, grammar_nonterminals: { total: 5, defined: 5, ratio: 1 }, structural_fails: 3 } }));
  const m1Lying = judge(events, plan, { B, refReport: lyingPath, parseReport: parsePath });
  // —— canonical 记录口径的第二个夹具：单任务×单模型×2 重复（网格 4 单元），外加 1 条身份不符记录与 1 条被拒 attempt。
  const planX = {
    runId: "selftest-x", seed: 20261219, phase: "main", max_rounds: 3, synthetic: true, n_repeats: 2, n_models: 1,
    arms: [{ id: "ahua", schema_arm: "A_ir_ahuav" }, { id: "baseline", schema_arm: "B_host_tests" }],
    models: [{ id: "m9", name: "m9" }], tasks: [{ id: "T9", task_id: "t09_fixture", cluster: "pure" }],
  };
  const wx = (arm, repeat, vbr, over = {}) => ({ kind: "run_record", arm, task: "T9", model: "m9", repeat, cluster: "pure", record: rec(200 + repeat + (arm === "ahua" ? 0 : 50), arm, "T9", "m9", vbr, over) });
  const failedRec = { ...rec(202, "ahua", "T9", "m9", null), outcome: { ...rec(202, "ahua", "T9", "m9", null).outcome, failed: true } };
  const excludedRec = { ...rec(252, "baseline", "T9", "m9", 1), outcome: { ...rec(252, "baseline", "T9", "m9", 1).outcome, excluded: true, exclusion_reason: "platform_fault" } };
  const mismatchRec = { ...rec(253, "baseline", "T9", "m9", 2), model: { name: "m9x", version: "fixture-model-v1", family_attainment: "unknown", seat: "selftest" } };
  const evX = [
    wx("ahua", 1, 2),
    { ...wx("ahua", 2, null), record: failedRec },
    wx("baseline", 1, 1),
    { ...wx("baseline", 2, 1), record: excludedRec },
    { ...wx("baseline", 3, 2), record: mismatchRec },
    { kind: "attempt_end", status: "record_rejected", arm: "baseline", task: "T9", model: "m9", repeat: 4, detail: "tokens.total 缺失" },
  ];
  const rx = judge(evX, planX, { B: 200, refReport: null, parseReport: null });
  const truncated = judge(events.slice(0, 13), plan, { B: 200, refReport: null, parseReport: null });
  const checks = [
    ["M2 ahua 宏平均 = 0.625", r.M2_A2.macro === 0.625, r.M2_A2.macro],
    ["M2 baseline 宏平均 = 0.375", r.M2_A2.baseline_macro === 0.375, r.M2_A2.baseline_macro],
    ["M2 每模型 m1 = 0.5", r.M2_A2.per_model.m1.rate === 0.5, r.M2_A2.per_model.m1.rate],
    ["M2 每模型 m2 = 0.75", r.M2_A2.per_model.m2.rate === 0.75, r.M2_A2.per_model.m2.rate],
    ["M2 宏平均门槛 FAIL（0.625<0.75）", r.M2_A2.gates.macro_ge_75.state === "FAIL", r.M2_A2.gates.macro_ge_75.state],
    ["M2 每模型≥60% FAIL（m1 掉线）", r.M2_A2.gates.each_model_ge_60.state === "FAIL", r.M2_A2.gates.each_model_ge_60.state],
    ["M2 ≥0.8×基线 PASS（2.0≥0.8×0.375）", r.M2_A2.gates.ge_0_8_baseline.state === "PASS", r.M2_A2.gates.ge_0_8_baseline.state],
    ["M3 ahua 宏平均 = 0.875", r.M3_A3.macro === 0.875, r.M3_A3.macro],
    ["M3 baseline 宏平均 = 0.375", r.M3_A3.baseline_macro === 0.375, r.M3_A3.baseline_macro],
    ["M3 增益 = +0.5 → 绝对与增益门槛均 PASS", r.M3_A3.state === "PASS", r.M3_A3.state],
    ["M1 无报告时 NOT_MEASURED（不可评≠通过）", r.M1.state === "NOT_MEASURED", r.M1.state],
    ["M1 引用完整率取两分量较小者（0.8）", m1Partial.M1.reference_completeness === 0.8, m1Partial.M1.reference_completeness],
    ["M1 分量未达 100% 即 FAIL", m1Partial.M1.state === "FAIL", m1Partial.M1.state],
    ["M1 报告自报 ratio=1 但 counts.FAIL>0 仍判 FAIL（不放过）", m1Lying.M1.state === "FAIL" && m1Lying.M1.reference_completeness === 0, m1Lying.M1.state + "/" + m1Lying.M1.reference_completeness],
    ["M1 两分量均 100% 且无结构性 FAIL 才 PASS", m1Full.M1.state === "PASS" && m1Full.M1.reference_completeness === 1, m1Full.M1.state + "/" + m1Full.M1.reference_completeness],
    ["配对差值 0.25 落在 CI 内", r.M2_A2.paired_diff_ci.lo <= 0.25 && r.M2_A2.paired_diff_ci.hi >= 0.25, JSON.stringify(r.M2_A2.paired_diff_ci)],
    ["p 值取自 (count+1)/(B+1)（未取整前应落在该网格上）", (() => { const raw = r.M2_A2.p_superior_raw; return raw > 0 && raw <= 1 && Math.abs(raw * (B + 1) - Math.round(raw * (B + 1))) < 1e-9; })(), r.M2_A2.p_superior_raw],
    ["Holm 族含 A2/A3 两条", r.holm.rows.length === 2, r.holm.rows.length],
    ["token 台账统计到 token 分项不全的记录数（canonical 下应恒为 0）", r.token_ledger.attempts_with_incomplete_tokens === 0, r.token_ledger.attempts_with_incomplete_tokens],
    ["轮次预算 2<3 时 M3 判 NOT_MEASURED（不得当作通过）", judge(events, { ...plan, max_rounds: 2 }, { B: 200, refReport: null, parseReport: null }).M3_A3.state === "NOT_MEASURED", judge(events, { ...plan, max_rounds: 2 }, { B: 200, refReport: null, parseReport: null }).M3_A3.state],
    // —— canonical run_record 口径（PM m-85aae81b4b60 方案甲 + m-d42c09fb761e 第 1 条）——
    ["夹具记录本身过 canonical 校验（与 run.schema 同口径）", validateRunRecord(events[0].record).length === 0, JSON.stringify(validateRunRecord(events[0].record))],
    ["A2/A3 单位只读 record.outcome，failed=true 记 0 分", rx.M2_A2.macro === 0 && rx.M3_A3.macro === 0.5, `A2=${rx.M2_A2.macro} A3=${rx.M3_A3.macro}`],
    ["excluded=true 行不入分母，单列进 canonical.excluded_records", rx.canonical.excluded_records === 1 && rx.M2_A2.baseline_macro === 0.25, `剔除 ${rx.canonical.excluded_records} 基线 ${rx.M2_A2.baseline_macro}`],
    ["1 轮修复率：首答合法与 failed 都不进分母（PM 口径）", rx.M3_A3.secondary_one_repair.ahua.eligible_attempts === 1 && rx.M3_A3.secondary_one_repair.ahua.one_round_repaired === 1, JSON.stringify(rx.M3_A3.secondary_one_repair.ahua)],
    ["1 轮修复率取 repair_rounds==1 且 final_valid", rx.M3_A3.secondary_one_repair.ahua.rate === 1 && /首答/.test(rx.M3_A3.secondary_one_repair.ahua.caliber), rx.M3_A3.secondary_one_repair.ahua.rate],
    ["非 canonical 记录/被拒 attempt：记 0 分并入异常，缺口不静默", rx.anomalies_total === 2 && rx.canonical.id_mismatch === 1 && rx.coverage.extra_attempts === 2, `异常 ${rx.anomalies_total}/身份不符 ${rx.canonical.id_mismatch}/超网格 ${rx.coverage.extra_attempts}`],
    ["记录缺口显式报出（不可评≠通过）", r.coverage.records_missing === 0 && truncated.coverage.records_missing === 3, `${r.coverage.records_missing}/${truncated.coverage.records_missing}`],
  ];
  // 确定性：同 seed 两次结果必须逐字节一致
  const r2 = judge(events, plan, { B, refReport: null, parseReport: null });
  const strip = (o) => JSON.stringify({ a: o.M2_A2.p_superior, b: o.M3_A3.p_gain_ge_15pp, c: o.M2_A2.ci_macro });
  checks.push(["bootstrap 同 seed 可复现", strip(r) === strip(r2), strip(r) + " vs " + strip(r2)]);
  let bad = 0;
  for (const [name, ok, got] of checks) { if (!ok) bad++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : "  实得 " + got}`); }
  console.log(`自测 ${checks.length} 条，不通过 ${bad} 条`);
  return bad ? 1 : 0;
}

// ---------- CLI ----------
if (has("--selftest")) process.exit(selftest());
const RUN = flag("--run", null);
if (!RUN) { console.error("用法: node aggregate-metrics.mjs --run <runs/runId> [--json out] [--md out] [--B 10000] [--ref-report f] [--parse-report f] | --selftest"); process.exit(2); }
const runDir = path.resolve(RUN);
const evPath = path.join(runDir, "events.jsonl");
const planPath = path.join(runDir, "plan.json");
if (!fs.existsSync(evPath) || !fs.existsSync(planPath)) { console.error("run 目录缺 events.jsonl 或 plan.json:", runDir); process.exit(2); }
let badLines = 0;
const events = fs.readFileSync(evPath, "utf8").split("\n").filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch { badLines++; return null; } }).filter((e) => e && (e.kind === "run_record" || e.kind === "attempt_end"));
const plan = JSON.parse(fs.readFileSync(planPath, "utf8"));
const res = judge(events, plan, { B: Number(flag("--B", 10000)), refReport: flag("--ref-report", null), parseReport: flag("--parse-report", null) });
if (badLines) { res.unparseable_ledger_lines = badLines; console.log(`注意：events.jsonl 有 ${badLines} 行无法解析，已从统计中剔除（台账只增不改，此处不回填）。`); }
const outJson = path.resolve(flag("--json", path.join(ROOT, "benchmarks", "scripts", "out", `metrics-${plan.runId}.json`)));
fs.mkdirSync(path.dirname(outJson), { recursive: true });
fs.writeFileSync(outJson, JSON.stringify(res, null, 2) + "\n");
const md = [
  `# M1–M3 判定（runId=${plan.runId}）`, "",
  res.synthetic ? "> **数据源＝synthetic 夹具（plan.synthetic=true）：以下数字只证明管线可算，不构成任何指标结论。**" : "> 数据源＝真实运行记录。",
  "",
  "| 指标 | 状态 | 关键值 | 阈值 |", "| --- | --- | --- | --- |",
  `| M1 规范自洽 | ${res.M1.state} | 解析率 ${res.M1.example_parse_rate ?? "-"} / 引用完整 ${res.M1.reference_completeness ?? "-"} | 两项均须 100% |`,
  `| M2/A2 一次语义合法率 | ${res.M2_A2.state} | 宏平均 ${res.M2_A2.macro ?? "-"}（基线 ${res.M2_A2.baseline_macro ?? "-"}，每模型 ${Object.values(res.M2_A2.per_model || {}).map((v) => v.rate).join("/")}） | 宏≥0.75、每模型≥0.60、≥0.8×基线 |`,
  `| M3/A3 ≤3 轮修复 | ${res.M3_A3.state} | ${res.M3_A3.macro ?? "-"}（基线 ${res.M3_A3.baseline_macro ?? "-"}，增益 ${res.M3_A3.gain_pp ?? "-"}pp；次要 1 轮修复率 Ahua ${res.M3_A3.secondary_one_repair?.ahua?.rate ?? "-"} / 基线 ${res.M3_A3.secondary_one_repair?.baseline?.rate ?? "-"}） | 主 ≥0.80 且 ≥+15pp；1 轮修复率 ≥0.60 只随报 |`,
  "",
  `canonical 原始记录 ${res.canonical.run_records} 条；无可用记录 attempt ${res.canonical.attempts_without_usable_record} 个（驱动异常/记录被拒 ${res.canonical.record_rejected_in_ledger}，均按 §1 L22 计 0 分，不剔分母）；剔除 ${res.canonical.excluded_records}，重复 ${res.canonical.duplicate_records}，身份不符 ${res.canonical.id_mismatch}；记录缺口 ${res.coverage.records_missing}/${res.coverage.expected_units ?? "?"}（无终局事件＝不可评，绝不默认通过）。`,
  "",
  `配对差值 95% CI（任务簇 bootstrap B=${res.B}，seed=${res.seed}）：A2 ${JSON.stringify(res.M2_A2.paired_diff_ci || {})}，A3 ${JSON.stringify(res.M3_A3.paired_diff_ci || {})}`,
  `Holm 族（α=0.05，仅统计宣称，与发布门槛分离）：${JSON.stringify(res.holm.rows || res.holm)}`,
  res.anomalies_total ? `异常 attempt（计入失败）：${res.anomalies_total} 个` : "异常 attempt：0",
  res.token_ledger.attempts_with_incomplete_tokens ? `注意：${res.token_ledger.attempts_with_incomplete_tokens} 条记录 token 分项不全（canonical 下不应出现）。` : "token 五分项全部入账。",
  res.small_sample_warning ? `**${res.small_sample_warning}**` : "",
  `JSON → ${path.relative(ROOT, outJson).replace(/\\/g, "/")}`,
].join("\n") + "\n";
const mdPath = path.resolve(flag("--md", outJson.replace(/\.json$/, ".md")));
fs.writeFileSync(mdPath, md);
console.log(md);
const states = [res.M1.state, res.M2_A2.state, res.M3_A3.state];
process.exit(states.every((s) => s === "PASS") ? 0 : 1);
