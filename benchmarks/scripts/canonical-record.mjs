#!/usr/bin/env node
// Ahua T10：bench-run:v0 canonical 记录件的构造与校验（PM 裁决 m-85aae81b4b60 方案甲）。
//
// 为什么自带校验器：本机仓库不装 node_modules（`benchmarks/schemas/tests/validate.mjs` 需要 ajv 8，
//   只在外部工程可见）。本件用 zcode 的 5 个 run-* 样件对账（见 --selfcheck），口径与 schema 一致；
//   一旦 PM 把 ajv 纳入依赖，改调 ajv 即可，本件仍保留作 fast-path。
// 口径来源（唯一权威）：benchmarks/schemas/run.schema.json（urn:ahua:schema:bench-run:v0，additionalProperties=false）。
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const CROCK = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export function ulid(now = Date.now()) {
  let t = now, out = "";
  for (let i = 0; i < 10; i++) { out = CROCK[t % 32] + out; t = Math.floor(t / 32); }
  const r = crypto.randomBytes(16);
  for (let i = 0; i < 16; i++) out += CROCK[r[i] % 32];
  return out;
}
export const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/;
export const SHA_RE = /^[0-9a-f]{64}$/;
const TASK_RE = /^t[0-9]{2}[a-z0-9_]*$/;
const OPP_RE = /^o[0-9]{2}$/;
export { TASK_RE, OPP_RE, FAMILIES, DECISIONS, EXCLUSION_REASONS };
const CODE_RE = /^E_[A-Z][A-Z0-9_]*$/;
const TS_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$/;
export const ARMS = ["B_host_tests", "A_ir_ahuav", "R_ir_direct", "R_compact_ops", "R_host_annotated",
  "ABL_no_IR", "ABL_no_CONTEXT", "ABL_no_PATCH", "ABL_no_EVIDENCE", "ABL_no_MEMORY", "ABL_no_MULTIAGENT"];
const FAMILIES = ["attested", "self_reported", "unknown"];
const DECISIONS = ["accept", "reject"];
const EXCLUSION_REASONS = ["none", "platform_fault", "credential_failure"];
const isInt = (v) => Number.isInteger(v);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

export const RUN_KEYS = ["run_id", "arm", "task_id", "opportunity_ids", "model", "seed", "temperature", "prompt_hash",
  "context_slice_digest", "tokens", "wall_ms", "outcome", "raw_output", "tool", "ts"];
export const REQUIRED = ["run_id", "arm", "task_id", "opportunity_ids", "model", "seed", "temperature", "prompt_hash", "tokens", "wall_ms", "outcome", "tool", "ts"];
export const TOKEN_KEYS = ["prompt", "context", "output", "retry", "total"];
export const OUTCOME_KEYS = ["first_pass_semantically_valid", "repair_rounds", "repaired", "final_valid", "gate", "merge", "timed_out", "failed", "excluded", "exclusion_reason"];

// 返回错误串数组；空数组＝合法。逐条对应 schema 里的约束，便于把拒绝原因直接写进事件台账。
export function validateRunRecord(rec) {
  const e = [];
  if (rec === null || typeof rec !== "object" || Array.isArray(rec)) return ["记录必须是对象"];
  for (const k of Object.keys(rec)) if (!RUN_KEYS.includes(k)) e.push(`多余字段 ${k}（additionalProperties=false）`);
  for (const k of REQUIRED) if (rec[k] === undefined) e.push(`缺必填字段 ${k}`);
  if (rec.run_id !== undefined && !ULID_RE.test(String(rec.run_id))) e.push("run_id 必须是 26 位 Crockford ULID");
  if (rec.arm !== undefined && !ARMS.includes(rec.arm)) e.push(`arm=${rec.arm} 不在 canonical 枚举内`);
  if (rec.task_id !== undefined && !TASK_RE.test(String(rec.task_id))) e.push(`task_id=${rec.task_id} 不匹配 ^t[0-9]{2}[a-z0-9_]*$`);
  if (rec.opportunity_ids !== undefined) {
    if (!Array.isArray(rec.opportunity_ids) || rec.opportunity_ids.length < 1) e.push("opportunity_ids 至少 1 条");
    else {
      for (const o of rec.opportunity_ids) if (!OPP_RE.test(String(o))) e.push(`opportunity_id=${o} 不匹配 ^o[0-9]{2}$`);
      if (new Set(rec.opportunity_ids).size !== rec.opportunity_ids.length) e.push("opportunity_ids 重复（uniqueItems）");
    }
  }
  const m = rec.model;
  if (m !== undefined) {
    if (m === null || typeof m !== "object") e.push("model 必须是对象");
    else {
      for (const k of ["name", "version", "family_attainment", "seat"]) if (typeof m[k] !== "string" || !m[k]) e.push(`model.${k} 必填且为非空字符串`);
      for (const k of Object.keys(m)) if (!["name", "version", "family_attainment", "seat"].includes(k)) e.push(`model 多余字段 ${k}`);
      if (m.family_attainment !== undefined && !FAMILIES.includes(m.family_attainment)) e.push(`model.family_attainment=${m.family_attainment} ∉ ${FAMILIES.join("|")}`);
    }
  }
  if (rec.seed !== undefined && (!isInt(rec.seed) || rec.seed < 0)) e.push("seed 必须是非负整数");
  if (rec.temperature !== undefined && (!isNum(rec.temperature) || rec.temperature < 0)) e.push("temperature 必须是 ≥0 的数值");
  if (rec.prompt_hash !== undefined && !SHA_RE.test(String(rec.prompt_hash))) e.push("prompt_hash 必须是 64 位十六进制 sha256");
  if (rec.context_slice_digest !== undefined && rec.context_slice_digest !== null && !SHA_RE.test(String(rec.context_slice_digest))) e.push("context_slice_digest 必须是 sha256 或 null");
  const tk = rec.tokens;
  if (tk !== undefined) {
    if (tk === null || typeof tk !== "object") e.push("tokens 必须是对象");
    else {
      for (const k of TOKEN_KEYS) if (!isInt(tk[k]) || tk[k] < 0) e.push(`tokens.${k} 必须是非负整数（禁用浮点）`);
      for (const k of Object.keys(tk)) if (!TOKEN_KEYS.includes(k)) e.push(`tokens 多余字段 ${k}`);
    }
  }
  if (rec.wall_ms !== undefined && (!isInt(rec.wall_ms) || rec.wall_ms < 0)) e.push("wall_ms 必须是非负整数");
  const o = rec.outcome;
  if (o !== undefined) {
    if (o === null || typeof o !== "object") e.push("outcome 必须是对象");
    else {
      for (const k of OUTCOME_KEYS) if (o[k] === undefined) e.push(`outcome.${k} 必填`);
      for (const k of Object.keys(o)) if (!OUTCOME_KEYS.includes(k)) e.push(`outcome 多余字段 ${k}`);
      for (const k of ["first_pass_semantically_valid", "repaired", "final_valid", "timed_out", "failed", "excluded"]) if (typeof o[k] !== "boolean") e.push(`outcome.${k} 必须是布尔`);
      if (o.repair_rounds !== undefined && (!isInt(o.repair_rounds) || o.repair_rounds < 0 || o.repair_rounds > 10)) e.push("outcome.repair_rounds 必须是 0..10 的整数");
      const g = o.gate;
      if (g !== undefined) {
        if (g === null || typeof g !== "object") e.push("outcome.gate 必须是对象");
        else {
          if (!isInt(g.exit_code)) e.push("outcome.gate.exit_code 必须是整数");
          if (!Array.isArray(g.codes)) e.push("outcome.gate.codes 必须是数组");
          else {
            for (const c of g.codes) if (!CODE_RE.test(String(c))) e.push(`gate.codes 含非法码 ${c}（须 ^E_[A-Z][A-Z0-9_]*$）`);
            if (new Set(g.codes).size !== g.codes.length) e.push("gate.codes 重复（uniqueItems）");
          }
          for (const k of Object.keys(g)) if (!["exit_code", "codes"].includes(k)) e.push(`outcome.gate 多余字段 ${k}`);
        }
      }
      const mg = o.merge;
      if (mg !== undefined) {
        if (mg === null || typeof mg !== "object") e.push("outcome.merge 必须是对象");
        else {
          if (!DECISIONS.includes(mg.decision)) e.push("merge.decision ∉ accept|reject");
          if (!DECISIONS.includes(mg.expected)) e.push("merge.expected ∉ accept|reject");
          for (const k of Object.keys(mg)) if (!["decision", "expected"].includes(k)) e.push(`outcome.merge 多余字段 ${k}`);
        }
      }
      if (o.exclusion_reason !== undefined && !EXCLUSION_REASONS.includes(o.exclusion_reason)) e.push(`exclusion_reason=${o.exclusion_reason} ∉ ${EXCLUSION_REASONS.join("|")}`);
      if (o.excluded === true && o.exclusion_reason === "none") e.push("excluded=true 时必须写机械剔除理由（不得为 none）");
      if (o.excluded === false && o.exclusion_reason !== undefined && o.exclusion_reason !== "none") e.push("excluded=false 时 exclusion_reason 必须是 none");
    }
  }
  const ro = rec.raw_output;
  if (ro !== undefined) {
    if (ro === null || typeof ro !== "object") e.push("raw_output 必须是对象");
    else {
      if (!SHA_RE.test(String(ro.blob_hash))) e.push("raw_output.blob_hash 必须是 sha256");
      if (!isInt(ro.size) || ro.size < 0) e.push("raw_output.size 必须是非负整数");
      for (const k of Object.keys(ro)) if (!["blob_hash", "size"].includes(k)) e.push(`raw_output 多余字段 ${k}`);
    }
  }
  const tl = rec.tool;
  if (tl !== undefined) {
    if (tl === null || typeof tl !== "object") e.push("tool 必须是对象");
    else {
      for (const k of ["name", "version"]) if (typeof tl[k] !== "string" || !tl[k]) e.push(`tool.${k} 必填且为非空字符串`);
      for (const k of Object.keys(tl)) if (!["name", "version"].includes(k)) e.push(`tool 多余字段 ${k}`);
    }
  }
  if (rec.ts !== undefined && !TS_RE.test(String(rec.ts))) e.push("ts 必须是 ISO8601（秒级精度，带时区）");
  return e;
}

// 对账：zcode benchmarks/schemas/tests/MANIFEST.json 里 run 样件的期望结果必须与本件判定一致。
function selfcheck(root) {
  const dir = path.join(root, "benchmarks", "schemas", "tests");
  const man = JSON.parse(fs.readFileSync(path.join(dir, "MANIFEST.json"), "utf8"));
  let bad = 0, ran = 0;
  for (const s of man.samples) {
    if (s.schema !== "run") continue;
    ran++;
    const rec = JSON.parse(fs.readFileSync(path.join(dir, s.file), "utf8"));
    const errs = validateRunRecord(rec);
    const ok = errs.length === 0;
    const pass = ok === (s.expect === "valid");
    if (!pass) bad++;
    console.log(`${pass ? "OK  " : "FAIL"} ${String(s.expect).padEnd(7)} ${s.file}${ok ? "" : "  -> " + errs.join(" | ").slice(0, 140)}`);
  }
  const ex = path.join(root, "benchmarks", "schemas", "run.example.json");
  if (fs.existsSync(ex)) {
    ran++;
    const errs = validateRunRecord(JSON.parse(fs.readFileSync(ex, "utf8")));
    const pass = errs.length === 0;
    if (!pass) bad++;
    console.log(`${pass ? "OK  " : "FAIL"} valid   run.example.json${pass ? "" : "  -> " + errs.join(" | ").slice(0, 140)}`);
  }
  console.log(`canonical 校验器与 zcode 样件对账：${ran - bad}/${ran} 一致`);
  return bad ? 1 : 0;
}

if (process.argv.includes("--selfcheck")) process.exit(selfcheck(path.resolve(import.meta.dirname, "..", "..")));
