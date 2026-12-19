#!/usr/bin/env node
// Ahua T10：离线回放驱动件（仅供 run-measure.mjs 的管线自测，不接任何模型端点）。
//
// 为什么要有它：M1–M3 的记账/哈希/续跑/聚合链路必须能在"还没有真实模型运行"时被证明是通的；
//   同时它**不能自己造结果**——每条 attempt 的合法位与 token 数只能来自 --records 里已登记的记录，
//   查不到记录就返回 status:"missing_record"（run-measure 记为 driver_error），绝不默认成功。
//
// 输出契约（PM 裁决 m-85aae81b4b60 方案甲）：只回 facts，字段词表与 benchmarks/schemas/run.schema.json
//   的 outcome/tokens 完全一致；run-measure 负责补 run_id/seed/temperature/prompt_hash/tool/ts 并做 canonical 校验。
//   本件不猜数：记录里缺 token 分项就原样缺着返回（缺字段会被 canonical 校验拒成 record_rejected）。
// 记录件（JSONL，一行一条，语义真相 = valid_by_round）：
//   {"arm","task","model","repeat","valid_by_round":1|2|3|null,"rounds_used":n,
//    "tokens":{"prompt","context","output","retry","total?"},"output":"文本",
//    "gate_codes":["E_*"]?, "expected_merge":"accept|reject"?, "timed_out"?:true, "failed"?:true,
//    "excluded"?:true, "exclusion_reason"?:...}
// 轮次口径（与 run.schema.json 的 repaired="Fixed within the 3 allowed repair rounds" 对齐）：
//   plan.max_rounds＝**修复轮预算**（§2 A3 的"≤3 轮修复"），总轮次＝1 次首答 + max_rounds 轮修复；
//   rounds_used＝该 attempt 实际消耗的总轮次（第 1 轮是首次生成，不算修复）→ repair_rounds = max(0, rounds_used - 1)。
//   PM 信 m-85aae81b4b60 的机械映射写作 rounds_used→repair_rounds，这里按 schema 语义减 1；
//   两种口径下 A2/A3 判定完全一致（夹具实测一致），只有 §2 A3 的次要"1 轮修复率"数值不同，已在回报信里并列给出。
//   valid_by_round=null ⇒ 修复预算用尽仍未合法：first_pass=false、final_valid=false、repair_rounds=max_rounds。
// 用法：node drivers/replay-driver.mjs --records <f.jsonl> --arm .. --task .. --model .. --repeat ..
//        --max-rounds <n> --raw-out <path>
// 退出码：0 = 输出了结果行（含 missing_record 情形）；2 = 记录件缺失/不可读。
import fs from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(n); return i > -1 ? argv[i + 1] : d; };
const REC = flag("--records", null);
if (!REC || !fs.existsSync(path.resolve(REC))) { console.error("缺 --records 或文件不存在"); process.exit(2); }
const want = { arm: flag("--arm"), task: flag("--task"), model: flag("--model"), repeat: Number(flag("--repeat", 0)) };
const out = flag("--raw-out", null);
const maxRounds = Number(flag("--max-rounds", 3));
let hit = null;
for (const line of fs.readFileSync(path.resolve(REC), "utf8").split("\n")) {
  if (!line.trim()) continue;
  const r = JSON.parse(line);
  if (r.arm === want.arm && r.task === want.task && r.model === want.model && r.repeat === want.repeat) { hit = r; break; }
}
if (!hit) {
  console.log(JSON.stringify({ status: "missing_record", error: `records 内无 ${JSON.stringify(want)}` }));
  process.exit(0);
}
const text = String(hit.output ?? `replayed ${want.arm}/${want.task}/${want.model}#${want.repeat}`);
if (out) { fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true }); fs.writeFileSync(out, text); }

const vbr = hit.valid_by_round === undefined ? null : hit.valid_by_round;
const rounds_used = Number.isInteger(hit.rounds_used) ? hit.rounds_used : (vbr === null ? 1 + maxRounds : vbr);
const repair_rounds = Math.max(0, rounds_used - 1);
const first = vbr === 1;
const final = vbr !== null;
const timedOut = hit.timed_out === true;
const failed = hit.failed === true || timedOut;
const excluded = hit.excluded === true;
const decision = final && !failed ? "accept" : "reject";
const t = hit.tokens || {};
const tokens = { prompt: t.prompt, context: t.context, output: t.output, retry: t.retry };
// total 只在记录里显式存在时透传，否则留缺由 run-measure 按四项求和补齐（四项齐才补）。
if (Number.isInteger(t.total)) tokens.total = t.total;
console.log(JSON.stringify({
  status: "ok",
  facts: {
    first_pass_semantically_valid: first,
    repair_rounds,
    repaired: !first && final && repair_rounds <= 3,
    final_valid: final,
    gate: { exit_code: final && !failed ? 0 : 1, codes: Array.isArray(hit.gate_codes) ? hit.gate_codes : [] },
    merge: { decision, expected: hit.expected_merge ?? decision },
    timed_out: timedOut,
    failed,
    excluded,
    exclusion_reason: excluded ? (hit.exclusion_reason ?? "platform_fault") : "none",
    context_slice_digest: hit.context_slice_digest ?? null,
    tokens,
  },
  raw_output: out || null,
  driver_version: "replay-driver/2",
  notes: `synthetic-replay：来自 records 夹具（valid_by_round=${JSON.stringify(vbr)}，rounds_used=${rounds_used}），不代表任何真实模型行为`,
}));
