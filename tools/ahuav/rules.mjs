#!/usr/bin/env node
// AHUA ahuav：规则层（schema 表达不了的跨字段、跨节点规则）
// 覆盖 C2（节点 id 唯一、引用存在且种类正确、补丁目标存在）、C6（图级回退链）、C4（反例闭合）、
// 补丁 F1（op → 权威效果类别与最低角色）、F2（前置哈希契约）。
// 依据：schema/README.md 规则 1、6、7、9、11、12；schema/ahualedger.schema.json 的 waiver/state 定义；
// spec/0.2-draft.md §5；docs/decision-plan-v0.2.md 的 C1–C10 清单。
// 零依赖，不导入 tools/ahuac 的任何代码。
// 码表归口（已回报 PM；未裁决前由 CLI 的 OWNER_UNION 白名单显式放行并在 stderr 列明，不静默）：
//   · E_GRAPH_REF_UNRESOLVED、E_GRAPH_DUPLICATE_NODE_ID 登记 owner 是 ahuac，但 README 规则 1 要求独立
//     验证器同样检查 id 唯一与引用完整性，ahuav 复用注册码而不是自造新码。
//   · E_JSON_*、E_INPUT_UNREADABLE 属共用的严格 JSON 层，规则 10 要求 ahuav 自己实现并出同码。
import { GraphIndex, graphBase } from "./hash.mjs";
import { checkLedgerRecord } from "./evidence.mjs";

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

// op → 权威效果类别（README 规则 11 逐字）。
const OP_EFFECT = {
  set_impl: "impl",
  set_note: "note",
  set_interface: "interface",
  add_dependency: "dependency",
  remove_dependency: "dependency",
  add_node: "structure",
  remove_node: "structure",
  replace_subgraph: "structure",
};
// op → 禁止提议的角色。规范只写死了 Builder 的边界（README 规则 6、spec §5 权限分层），
// 所以这里只排除 Builder；Critic/Tester 够不够格改接口与结构是未决问题，不自行收紧。
const OP_FORBIDDEN_ROLE = {
  set_interface: ["Builder"],
  add_dependency: ["Builder"],
  remove_dependency: ["Builder"],
  add_node: ["Builder"],
  remove_node: ["Builder"],
  replace_subgraph: ["Builder"],
};
// F2 前置哈希契约（spec §5 逐字）。add_node 与 remove_node 规范未列要求，故不在此凭空加。
const OP_EXPECT = {
  set_impl: ["semantic_hash", "interface_closure_hash"],
  set_interface: ["semantic_hash", "interface_closure_hash"],
  set_note: ["semantic_hash"],
  add_dependency: ["interface_closure_hash"],
  remove_dependency: ["interface_closure_hash"],
  replace_subgraph: ["root_hash"],
};
// 引用字段的种类要求。null 表示规范只要求"指向存在的节点"，种类未锁定，不猜。
const K = {
  Contract: "Contract", Metric: "Metric", Dataset: "Dataset", Capability: "Capability", Policy: "Policy",
  Counterexample: "Counterexample", Obligation: "Obligation", Transform: "Transform", Merge: "Merge",
  Hypothesis: "Hypothesis", CandidateSet: "CandidateSet", ExecutionGraph: "ExecutionGraph", Plan: "Plan",
  BackendProfile: "BackendProfile", VerificationPolicy: "VerificationPolicy",
};

function mk(code, path, node, expected, actual, hint, kind, pa) {
  return {
    code, severity: "error", kind: kind || "hint",
    message: code + " " + path + "：" + actual,
    node: node || null, path, expected, actual, hint,
    // ahuadiag 的 kind 条件：privileged_action 与 hint 一律 fixable=false；只有 patch_candidate 才 true
    // （且必须带 patch_template 与 verified_on）。本层不自动修补丁，所以恒为 false。
    fixable: false, patch_template: null,
    privileged_action: pa || null, verified_on: null,
  };
}

// 单个节点里要核对的引用：返回 [{rel, id, want, how}]，rel 是相对该节点的 JSON pointer。
function nodeRefs(n) {
  const R = [];
  const add = (rel, id, want, how) => { if (id !== undefined && id !== null) R.push({ rel, id, want, how }); };
  if (n.kind === K.Transform) {
    add("/contract", n.contract, K.Contract, "Transform 必须绑契约");
    add("/capability", n.capability, K.Capability, "Transform 绑能力；未绑定则全部效果拒绝（规则 2）");
    (n.depends || []).forEach((id, i) => add("/depends/" + i, id, K.Transform, "transform.depends 的允许种类只有 Transform（spec/0.1-core.md:104）"));
    (n.calibration || []).forEach((c, i) => {
      add("/calibration/" + i + "/dataset", c && c.dataset, K.Dataset, "校准项绑已声明数据集");
      add("/calibration/" + i + "/metric", c && c.metric, K.Metric, "校准项绑已声明指标");
    });
  } else if (n.kind === K.Contract) {
    (n.stat || []).forEach((s, i) => {
      add("/stat/" + i + "/metric", s && s.metric, K.Metric, "stat 条款只能引用已声明指标（规则 3）");
      add("/stat/" + i + "/dataset", s && s.dataset, K.Dataset, "stat 条款只能引用已声明数据集（规则 3）");
    });
  } else if (n.kind === K.Obligation) {
    add("/target", n.target, K.Transform, "obligation.target 的允许种类只有 Transform（spec/0.1-core.md:104）");
  } else if (n.kind === K.Counterexample) {
    add("/target", n.target, K.Transform, "counterexample.target 的允许种类只有 Transform（spec/0.1-core.md:104）");
  } else if (n.kind === K.Hypothesis) {
    if (n.falsifiable) {
      add("/falsifiable/metric", n.falsifiable.metric, K.Metric, "可证伪块引用已声明指标");
      add("/falsifiable/dataset", n.falsifiable.dataset, K.Dataset, "可证伪块引用已声明数据集");
    }
    (n.counterexamples || []).forEach((id, i) => add("/counterexamples/" + i, id, K.Counterexample, "假设挂反例"));
    (n.tests || []).forEach((id, i) => add("/tests/" + i, id, K.Obligation, "hypothesis.tests 的允许种类只有 Obligation（spec/0.1-core.md:107）"));
  } else if (n.kind === K.CandidateSet) {
    add("/target", n.target, K.Transform, "候选集的目标是被争议的那个变换（spec/0.1-core.md §8 允许种类表）");
    (n.candidates || []).forEach((id, i) => add("/candidates/" + i, id, K.Transform, "候选只能是 Transform（spec/0.2-draft.md:107：同一变换的多个实现是多个 Transform 节点）"));
  } else if (n.kind === K.Merge) {
    (n.targets || []).forEach((id, i) => add("/targets/" + i, id, K.Transform, "merge.targets 的允许种类只有 Transform（spec/0.1-core.md:104）"));
    const rq = n.requires || {};
    (rq.obligations || []).forEach((id, i) => add("/requires/obligations/" + i, id, K.Obligation, "requires.obligations 只能是义务，证据 id 不得手填"));
    (rq.counterexamples_closed || []).forEach((id, i) => add("/requires/counterexamples_closed/" + i, id, K.Counterexample, "requires.counterexamples_closed 只能是反例"));
  } else if (n.kind === K.Plan) {
    add("/graph", n.graph, K.ExecutionGraph, "计划属于某个执行图");
    add("/backend", n.backend, K.BackendProfile, "计划绑后端画像");
    // /fallback 的种类不在 C2 判：缺失与非 Plan 一律由 C6 单发 E_FALLBACK_CHAIN_BROKEN（PM m-f74639fc57e5 第 6 条，保单码）。
    add("/refinement_obligation", n.refinement_obligation, K.Obligation, "细化义务");
  } else if (n.kind === K.ExecutionGraph) {
    (n.plans || []).forEach((id, i) => add("/plans/" + i, id, K.Plan, "执行图列计划"));
    (n.nodes || []).forEach((en, i) => (en && en.impls || []).forEach((id, j) => add("/nodes/" + i + "/impls/" + j, id, K.Transform, "图内算子的可互换实现只能是 Transform")));
  }
  return R;
}

function checkRefs(out, byId, base, node, refs) {
  for (const r of refs) {
    const id = r.id;
    if (typeof id !== "string" || !ULID.test(id)) continue;
    const path = base + r.rel;
    const hit = byId.get(id);
    if (!hit) {
      out.push(mk("E_GRAPH_REF_UNRESOLVED", path, node, r.want ? "指向图内存在的 " + r.want + " 节点" : "指向图内存在的节点",
        "没有 id 为 " + id + " 的节点", r.how));
    } else if (r.want && hit.kind !== r.want) {
      out.push(mk("E_GRAPH_REF_UNRESOLVED", path, node, "引用种类应为 " + r.want, "实际指向 " + String(hit.kind) + " 节点", r.how));
    }
  }
}

// C6：每个执行图至少一个 classical baseline；每个非基线计划的回退链同图、无环、终止于基线。
// 「fallback 指向缺失或非 Plan」这一支从 C2 移到这里单发（PM m-f74639fc57e5 第 6 条：同一缺陷不出两套码）。
// 预扫全部 Plan 节点而不是只沿链走：没被任何 ExecutionGraph.plans 列出的孤立计划同样要有断点判定，
// 否则移交后就漏判。基线计划的 fallback 必为 null 由 ahuair schema 的 allOf 在 C1 拦下（形状不过不跑规则层），
// 所以这里 reachable 的只有非基线计划。
function checkC6(out, g, byId, indexOf) {
  for (const n of g.nodes) {
    if (!n || n.kind !== K.Plan) continue;
    const fb = n.fallback;
    if (typeof fb !== "string" || fb === "") continue;
    const hit = byId.get(fb);
    if (hit && hit.kind === K.Plan) continue;
    out.push(mk("E_FALLBACK_CHAIN_BROKEN", "/nodes/" + indexOf.get(n) + "/fallback", n.id,
      "回退目标存在且是 Plan", hit ? "回退目标 " + fb + " 是 " + String(hit.kind) + " 节点" : "回退目标 " + fb + " 在图里没有对应节点",
      "C6：链断在非计划的目标上，改指同图内的一个计划"));
  }
  for (const n of g.nodes) {
    if (!n || n.kind !== K.ExecutionGraph) continue;
    const at = "/nodes/" + indexOf.get(n);
    const plans = (n.plans || []).map((id) => byId.get(id)).filter((p) => p && p.kind === K.Plan);
    if (!plans.length) {
      out.push(mk("E_PLAN_NO_FALLBACK", at + "/plans", n.id, "执行图至少有一个 is_classical_baseline 为 true 的计划",
        "图里没有任何可解析的 Plan 节点", "C6 图级规则：先补经典基线计划"));
      continue;
    }
    if (!plans.some((p) => p.is_classical_baseline === true)) {
      out.push(mk("E_PLAN_NO_FALLBACK", at + "/plans", n.id, "至少一个 classical baseline",
        plans.length + " 个计划没有一个是 is_classical_baseline", "C6：补一个确定性经典后端计划兜底"));
    }
    for (const p of plans) {
      if (p.is_classical_baseline === true) continue;
      const seen = new Set([p.id]);
      let cur = p;
      for (;;) {
        const fb = cur.fallback;
        if (typeof fb !== "string") {
          out.push(mk(cur === p ? "E_PLAN_NO_FALLBACK" : "E_FALLBACK_CHAIN_BROKEN", "/nodes/" + indexOf.get(cur) + "/fallback", cur.id,
            "非基线计划有可行回退链", cur.id + " 的 fallback 为空", "C6：指向同图内的一个回退计划"));
          break;
        }
        const next = byId.get(fb);
        if (!next || next.kind !== K.Plan) break; // 这一支的断点已由上面的预扫按 /fallback 落码，链上不再重复出第二次
        if (next.graph !== p.graph) {
          out.push(mk("E_FALLBACK_CHAIN_BROKEN", "/nodes/" + indexOf.get(next) + "/graph", next.id,
            "回退链停留在同一个执行图", next.id + " 属于图 " + String(next.graph) + "，链起点是图 " + String(p.graph), "C6：跨图回退不可执行"));
          break;
        }
        if (next.is_classical_baseline === true) break;
        if (seen.has(next.id)) {
          out.push(mk("E_FALLBACK_CYCLE", "/nodes/" + indexOf.get(next) + "/fallback", next.id,
            "回退链无环并终止于 classical baseline", "链 " + Array.from(seen).join(" 到 ") + " 再指回 " + next.id, "C6：拆环，末位改指基线计划"));
          break;
        }
        seen.add(next.id);
        cur = next;
      }
    }
  }
}

// C7：多候选比较里 IR 上判得出的那部分（E_CANDIDATE_CONTRACT）。
// 一手依据：schema/diagnostics.json 的释义逐字（"A candidate fails a hard contract and cannot be selected.
// When every candidate fails, all are rejected and no ranking applies."）、spec/0.2-draft.md:107
// （同一变换的多个实现是多个 Transform 节点，全部记录，IR 里不选中）、spec/0.1-core.md:104
// （candidate_set.target / candidates 只能是 Transform）、schema/ahuair.schema.json 的
// selection_rule.confirm_set（逐字 "Held-out confirmation set, separate from any development set"）。
// 不判的两件（ahuav.mjs 在 stderr 记 NOT_MEASURED，不算通过）：比较维度与结果的账本侧——选择本身是账本事件，
// IR 里没有比较结果；"平票不得自动通过"——条款写在 selection_rule.rule 的自由文本里，机器读不出。
// confirm_set 与图内某个 Dataset 同一份 blob 时报的是"该组候选不能被有效选中"这一后果（注册表口径的
// cannot be selected），语义归口待 PM 定（是否另开码）。
function checkCandidates(out, g, byId, indexOf) {
  const devBlobs = new Map();
  for (const n of g.nodes) {
    if (n && n.kind === K.Dataset && n.content && typeof n.content.blob_hash === "string") devBlobs.set(n.content.blob_hash, n.name || n.id);
  }
  for (const n of g.nodes) {
    if (!n || n.kind !== K.CandidateSet) continue;
    const at = "/nodes/" + indexOf.get(n);
    const target = byId.get(n.target);
    if (!target || target.kind !== K.Transform) continue; // 悬空与种类不符由 C2 出码，这里不重复
    // 目标自己绑的契约都不成立时，「候选与目标同契约」这句没有可比对象：留给 C2，别在坏引用上再叠一条。
    const tc = byId.get(target.contract);
    if (!tc || tc.kind !== K.Contract) continue;
    const cands = (Array.isArray(n.candidates) ? n.candidates : []).map((id, i) => ({ id, i, node: byId.get(id) }))
      .filter((c) => c.node && c.node.kind === K.Transform);
    let fails = 0;
    for (const c of cands) {
      const why = [];
      if (c.node.contract !== target.contract) {
        why.push("候选 " + (c.node.name || c.id) + " 绑的契约是 " + String(c.node.contract) + "，目标 " + (target.name || target.id) + " 绑的是 " + String(target.contract));
      }
      if (c.node.impl === null || c.node.impl === undefined) why.push("候选 " + (c.node.name || c.id) + " 只有接口声明，没有实现体（impl=null，按定义还不是一条可选实现）");
      if (!why.length) continue;
      fails++;
      out.push(mk("E_CANDIDATE_CONTRACT", at + "/candidates/" + c.i, n.id,
        "候选必须声明与目标同一条硬契约且带实现体，才进比较",
        why.join("；") + " → 该候选不能被选中",
        "C7：不合格候选先剔除；整组都不合格时不排名"));
    }
    if (cands.length && fails === cands.length) {
      out.push(mk("E_CANDIDATE_CONTRACT", at + "/candidates", n.id,
        "至少一个候选通过硬契约", "候选集里 " + cands.length + " 个候选全部不合格：整组拒绝，不排名（no ranking applies）",
        "C7：全部拒绝时按 on_fail 处理，不得挑一个「勉强最好」的"));
    }
    const cs = n.selection_rule && n.selection_rule.confirm_set;
    if (cs && typeof cs.blob_hash === "string" && devBlobs.has(cs.blob_hash)) {
      out.push(mk("E_CANDIDATE_CONTRACT", at + "/selection_rule/confirm_set", n.id,
        "确认集是图外另备的 held-out blob，与任何开发集不同一份",
        "确认集 blob 与图内数据集 " + devBlobs.get(cs.blob_hash) + " 是同一份内容（" + cs.blob_hash.slice(0, 12) + "…）：开发集当确认集用，比较证据无效，该组候选不能被有效选中",
        "C7：held-out 确认集与开发集必须分离（schema/ahuair.schema.json candidate_set.selection_rule.confirm_set 逐字）"));
    }
  }
}

// effect → 码（PM `m-364d278a2750` 第 1 条给的映射；这七支在 schema/diagnostics.json 里 owner 就是 ahuav）。
// 一手依据：schema/ahuair.schema.json#/$defs/effect 的枚举与描述（"eval covers Function(); native covers
// native addon/FFI; proto_mutate covers prototype-chain mutation"）＋ #/$defs/capability
//（allow 为空＝deny everything / default deny D4；"Always wins over allow; deny net covers equivalent channels"）。
const HOST_EFFECT_CODE = {
  eval: "E_HOST_EVAL",
  dynamic_import: "E_HOST_DYNAMIC_IMPORT",
  child_process: "E_HOST_CHILD_PROCESS",
  native: "E_HOST_FFI",
  worker: "E_HOST_WORKER",
  proto_mutate: "E_HOST_PROTOTYPE_CHAIN",
  net: "E_CAPABILITY_NET",
};
export const HOST_EFFECT_CODES = Object.values(HOST_EFFECT_CODE);
// 本层判不了、也不猜的：`io`/`db`/`fs_write`/`unsafe` 等越权效果在注册表里没有对应码（网络等价通道那一支
// 自 PM `m-54ed3954cb04` 起按 E_CAPABILITY_NET_ALIAS 落了，见下面的 netAliasHits）。
// 这类一律 stderr 声明 NOT_MEASURED，不计入通过。
export const EFFECT_ALIAS_NOTE = "io/db 越权效果本身仍无码（网络等价通道已按 E_CAPABILITY_NET_ALIAS 落判）";

// C01（PM `m-54ed3954cb04` 第 1 条 ＋ zcode `m-313da46f646c` 给的固定形态）：被 deny 的 net 换 io/db 走。
// 零 ahuair schema 改动——`$defs/effect_grant.scope` 本来就是「任意非空字符串：paths, hosts, sinks」，
// 所以把网络端点照两种形态写进 io/db 的 scope 即构成等价通道：
//   URL 形态  ^[A-Za-z][A-Za-z0-9+.-]*://[A-Za-z0-9.-]+(:[0-9]{1,5})?(/.*)?$
//   主机加端口 ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?:[0-9]{1,5}$
// 裸主机名、路径、`users.orders`、`key:value` 都不算（zcode 逐字），也不加第三种形态。
const NET_FORM = [/^[A-Za-z][A-Za-z0-9+.-]*:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?(\/.*)?$/, /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?:[0-9]{1,5}$/];
const ALIAS_EFFECTS = new Set(["io", "db"]);
export const isNetworkScope = (s) => typeof s === "string" && NET_FORM.some((re) => re.test(s));

export function netAliasHits(g, byId) {
  const hits = [];
  for (const n of (g && g.nodes) || []) {
    if (!n || n.kind !== K.Transform) continue;
    const fixed = (n.interface && n.interface.effects && Array.isArray(n.interface.effects.fixed)) ? n.interface.effects.fixed : [];
    if (!fixed.some((e) => ALIAS_EFFECTS.has(e))) continue;
    const cap = typeof n.capability === "string" ? byId.get(n.capability) : null;
    if (!cap || cap.kind !== K.Capability) continue; // 能力引用不成立归 C2
    if (!(Array.isArray(cap.deny) ? cap.deny : []).some((d) => d && d.effect === "net")) continue;
    (Array.isArray(cap.allow) ? cap.allow : []).forEach((a, k) => {
      if (!a || !ALIAS_EFFECTS.has(a.effect)) return;
      (Array.isArray(a.scope) ? a.scope : []).forEach((s, si) => {
        if (isNetworkScope(s)) hits.push({ n, cap, effect: a.effect, k, si, scope: s });
      });
    });
  }
  return hits;
}


// Transform 绑定的能力集：allow − deny（deny 压过 allow）。能力引用不成立时返回 null——
// 那是 C2 的活（E_GRAPH_REF_UNRESOLVED），不在坏引用上推效果结论。
function effectGrant(n, byId) {
  const cap = typeof n.capability === "string" ? byId.get(n.capability) : null;
  if (!cap || cap.kind !== K.Capability) return null;
  const of = (list) => new Set((Array.isArray(list) ? list : []).map((x) => x && x.effect).filter((e) => typeof e === "string"));
  const denied = of(cap.deny);
  const allowed = new Set([...of(cap.allow)].filter((e) => !denied.has(e)));
  return { cap, allowed, inAllow: of(cap.allow), denied };
}

// 越权效果的清单（含没有码的那些），供判定层与 stderr 声明共用同一份口径，不各算一遍。
function effectViolations(g, byId) {
  const rows = [];
  let poly = 0;
  for (const n of g.nodes) {
    if (!n || n.kind !== K.Transform) continue;
    const ef = n.interface && n.interface.effects;
    if (!ef || typeof ef !== "object") continue;
    if (typeof ef.poly === "string") { poly++; continue; }
    if (!Array.isArray(ef.fixed)) continue;
    const grant = effectGrant(n, byId);
    if (!grant) continue;
    ef.fixed.forEach((e, j) => {
      if (!grant.allowed.has(e)) rows.push({ n, e, j, inAllow: grant.inAllow.has(e), inDeny: grant.denied.has(e), code: HOST_EFFECT_CODE[e] || null });
    });
  }
  return { rows, poly };
}

// 效果层的不可评计数（poly 效果集 + 有越权但注册表无码）。ahuav.mjs 靠它在 stderr 声明 NOT_MEASURED。
export function effectGapCounts(g, byId) {
  const { rows, poly } = effectViolations(g, byId);
  return { poly, unmapped: rows.filter((r) => !r.code).length };
}

function checkEffects(out, g, byId, indexOf) {
  const { rows } = effectViolations(g, byId);
  for (const r of rows) {
    if (!r.code) continue;
    const cap = byId.get(r.n.capability);
    out.push(mk(r.code, "/nodes/" + indexOf.get(r.n) + "/interface/effects/fixed/" + r.j, r.n.id,
      "效果 " + r.e + " 要在绑定能力 " + (cap && cap.name ? cap.name : r.n.capability) + " 的 allow 里，且不在 deny 里",
      r.inAllow ? "allow 授了 " + r.e + "，但被 deny 压过（deny 永远赢过 allow）"
        : r.inDeny ? "allow 未授予 " + r.e + "，且 deny 明写拒绝该效果"
        : "allow 未授予 " + r.e + "（能力是默认拒绝）",
      "schema/README.md:98 规则 2 逐字：Transform 的接口效果 ⊆ capability 的 allow − deny。" +
        "默认拒绝见 $defs/capability.allow「Empty = deny everything (default deny, D4)」，" +
        "$defs/effect 注释另写 eval covers Function()、native covers native addon/FFI、proto_mutate covers prototype-chain mutation"));
  }
}

// C01 出码：落点与归属节点都钉在能力那条 allow 的 scope 上（要改的就是那行端点写法），行为人 Transform 写在 actual 里。
function checkNetAlias(out, g, byId, indexOf) {
  for (const h of netAliasHits(g, byId)) {
    out.push(mk("E_CAPABILITY_NET_ALIAS", "/nodes/" + indexOf.get(h.cap) + "/allow/" + h.k + "/scope/" + h.si, h.cap.id,
      "deny 了 net 的能力，io/db 的 scope 里不得出现网络端点形态（scheme://host[:port] 或 host:port）",
      `能力 ${h.cap.name || h.cap.id} 禁了 net，却在 ${h.effect} 授权里把 scope 写成 "${h.scope}"；${h.n.name || h.n.id} 用 ${h.effect} 出口就到了同一个网络对端`,
      "注册表 E_CAPABILITY_NET_ALIAS 逐字：A denied effect is reached through an equivalent channel, for example io or db carrying network traffic." +
        "＋$defs/capability.deny「Always wins over allow; deny net covers equivalent channels」。" +
        "形态按 PM m-54ed3954cb04 第 1 条与 zcode m-313da46f646c 的两种固定写法，零 schema 改动；裸主机名/路径/key:value 不算端点"));
  }
}

// E_QUANTUM_UNVERIFIED（PM m-364d278a2750 第 2 条的第一支）：验证策略落在四档里唯一「不可独立验证」那一档。
// 依据逐字：schema/ahuair.schema.json:1403「Four tiers (D8). not_independently_verifiable may never enter a
// high-risk automatic merge」＋ docs/decision-plan-v0.2.md:182「后者不得入高风险自动合并」。
// 第二支（approximate / 量子后端结果缺 classical 校验或误差界）不在本轮：Merge 的释义写明
// 「Risk tier and required signatures are derived mechanically, never authored」，IR 里没有任何字段能表示
// 「哪条结果用了哪个后端、有没有配经典核对」，触发条件要 v3 设计表定；本层只在 stderr 声明未判。
function checkVerification(out, g, indexOf) {
  for (const n of g.nodes) {
    if (!n || n.kind !== K.VerificationPolicy) continue;
    if (n.tier !== "not_independently_verifiable") continue;
    out.push(mk("E_QUANTUM_UNVERIFIED", "/nodes/" + indexOf.get(n) + "/tier", n.id,
      "自动合并所依据的验证策略不能落在 not_independently_verifiable 档",
      "本图把验证策略声明为四档里唯一「不可独立验证」的那一档（tier=not_independently_verifiable）",
      "D8 四档＋「后者不得入高风险自动合并」（schema/ahuair.schema.json:1403、docs/decision-plan-v0.2.md:182）。" +
        "换 classical_efficient / cross_backend / statistical_only 任一档，或给出可重放的 classical 核验方法与误差界"));
  }
}

// 第二支未判的计数：图上有多少后端画像属于「近似或非经典」类——这些结果怎么用才算未验证，要设计表定档。
export function quantumGapCount(g) {
  return (g.nodes || []).filter((n) => n && n.kind === K.BackendProfile &&
    (n.approximate === true || !["cpu", "gpu"].includes(n.class))).length;
}

// E_TEST_SUITE_WEAK（PM m-364d278a2750 第 3 条）：E1 义务的套件既没有隐藏 oracle，
// 预注册的 mutation score 下限又低于本层采用的 0.60 —— 注册表释义：这样的套件「cannot back E1 evidence」。
// 阈值 0.60 取自 PM 该条指令（不是 schema 里的常量；schema 只约束 unit_interval∈[0,1] 且 oracle=false 时必填）。
// 同一指令里「高风险 0.70」那一档要看 risk tier，而 Merge 的 risk tier 按 schema 释义是机械推导、IR 不落字段
// → 该分档未判，只在 stderr 声明。
export const SUITE_MUTATION_FLOOR = 0.60;
function checkSuites(out, g, indexOf) {
  for (const n of g.nodes) {
    if (!n || n.kind !== K.Obligation || n.level !== "E1") continue;
    const ts = n.test_suite;
    if (!ts || ts.oracle !== false) continue;
    const ms = ts.mutation_score_min;
    if (typeof ms !== "number" || ms >= SUITE_MUTATION_FLOOR) continue;
    out.push(mk("E_TEST_SUITE_WEAK", "/nodes/" + indexOf.get(n) + "/test_suite/mutation_score_min", n.id,
      "oracle=false 的套件要把 mutation_score_min 预注册到 " + SUITE_MUTATION_FLOOR + " 以上才撑得起 E1",
      "该义务点名的套件既没有隐藏 oracle（oracle=false），预注册的变异分下限又只有 " + ms,
      "注册表 E_TEST_SUITE_WEAK 逐字：A test suite reports pass but has no hidden oracle and its mutation score " +
        "is below the pre-registered threshold. It cannot back E1 evidence.（阈值 0.60 出自 PM m-364d278a2750 第 3 条；" +
        "D3/agents/roles.md:21 只写「隐藏/oracle 测试或 mutation score 达阈值」，具体数值待 v3 设计表定档）"));
  }
}

export function checkGraph(g) {
  const out = [];
  if (!g || typeof g !== "object" || !Array.isArray(g.nodes)) return out;
  const byId = new Map();
  const indexOf = new Map();
  g.nodes.forEach((n, i) => {
    indexOf.set(n, i);
    if (!n || typeof n.id !== "string" || !ULID.test(n.id)) return;
    if (byId.has(n.id)) {
      out.push(mk("E_GRAPH_DUPLICATE_NODE_ID", "/nodes/" + i + "/id", n.id, "节点 id 全图唯一",
        n.id + " 已被 /nodes/" + indexOf.get(byId.get(n.id)) + "/id 占用",
        "规则 1：同 id 让所有指向它的引用产生歧义，整图不可规范化"));
      return;
    }
    byId.set(n.id, n);
  });
  if (typeof g.policy === "string" && ULID.test(g.policy)) {
    checkRefs(out, byId, "", null, [{ rel: "/policy", id: g.policy, want: K.Policy, how: "图级策略必须指向 Policy 节点（规则 1）" }]);
  }
  (g.edges || []).forEach((e, i) => {
    if (!e || typeof e !== "object") return;
    for (const side of ["from", "to"]) {
      const id = e[side];
      if (typeof id === "string" && ULID.test(id) && !byId.has(id)) {
        out.push(mk("E_GRAPH_REF_UNRESOLVED", "/edges/" + i + "/" + side, null, "连线端点指向图内节点",
          side + " 端 " + id + " 不在节点清单里", "C2 引用完整性"));
      }
    }
    // §8 允许种类表末两行：edge.from 只取 Transform；edge.to 是唯一开放多种类的位置，但不能指向 from 端那个节点自己。
    const from = typeof e.from === "string" ? byId.get(e.from) : null;
    if (from && from.kind !== K.Transform) {
      out.push(mk("E_GRAPH_REF_UNRESOLVED", "/edges/" + i + "/from", e.from, "edge.from 的允许种类只有 Transform（spec/0.1-core.md:109）",
        "from 端 " + e.from + " 是 " + from.kind + " 节点", "C2 引用完整性"));
    }
    if (from && typeof e.to === "string" && e.to === e.from) {
      out.push(mk("E_GRAPH_REF_UNRESOLVED", "/edges/" + i + "/to", e.from, "edge.to 不得是 from 端已指的节点（边不连接节点自身，spec/0.1-core.md:110）",
        "from 与 to 同为 " + e.from, "C2 引用完整性"));
    }
  });
  for (const n of g.nodes) {
    if (!n || typeof n.id !== "string" || byId.get(n.id) !== n) continue;
    checkRefs(out, byId, "/nodes/" + indexOf.get(n), n.id, nodeRefs(n));
    if (n.kind === K.ExecutionGraph && Array.isArray(n.edges)) {
      const inner = new Set((n.nodes || []).map((x) => x && x.id));
      n.edges.forEach((e, i) => {
        for (const side of ["from", "to"]) {
          const a = e && e[side];
          if (a && typeof a.node === "string" && ULID.test(a.node) && !inner.has(a.node)) {
            out.push(mk("E_GRAPH_REF_UNRESOLVED", "/nodes/" + indexOf.get(n) + "/edges/" + i + "/" + side + "/node", n.id,
              "端口连线的 node 指向同一执行图的图内节点", "图 " + n.id + " 的节点清单里没有 " + a.node + "（图内 id 与 IR 节点 id 是两套命名空间）",
              "C2 引用完整性"));
          }
        }
      });
    }
  }
  checkC6(out, g, byId, indexOf);
  checkCandidates(out, g, byId, indexOf);
  checkEffects(out, g, byId, indexOf);
  checkNetAlias(out, g, byId, indexOf);
  checkVerification(out, g, indexOf);
  checkSuites(out, g, indexOf);
  return out;
}

// F2 值核对用的哈希口径来源：canonicalization.md §5.1（semantic_hash / interface_closure_hash）与根哈希。
// 基图有重复 id 或引用悬空时 GraphIndex 会抛错；此时只保留"缺字段"判定，不在坏图上臆造不符结论。
function hashProvider(g, baseHash) {
  let idx = null;
  try { idx = new GraphIndex(g); } catch { idx = null; }
  const safe = (fn) => (id) => {
    if (!idx || typeof id !== "string" || !ULID.test(id) || !idx.byId.has(id)) return null;
    try { return fn(id); } catch { return null; }
  };
  let root = typeof baseHash === "string" ? baseHash : null;
  return {
    semantic: safe((id) => idx.semanticHash(id)),
    closure: safe((id) => idx.interfaceHash(id)),
    root: () => {
      if (root == null) { try { root = graphBase(g); } catch { root = null; } }
      return root;
    },
  };
}

export function checkPatch(p, g, baseHash) {
  const out = [];
  if (!p || typeof p !== "object" || !Array.isArray(p.ops)) return out;
  // 切片闭合性（PM m-364d278a2750 第 4 条）：schema 把 closure_complete 定成 const true，
  // 所以 false 首先是一条形状错。但它的含义不是「字段写错格式」而是「切片漏了依赖，这份补丁不能应用」，
  // 读侧要的是这个结论——ahuav.mjs 因此在 check 层把那条 const 违规换成本码（c1 纯形状仍报 schema）。
  if (p.context_slice && p.context_slice.closure_complete === false) {
    out.push(mk("E_CONTEXT_INCOMPLETE", "/context_slice/closure_complete", null,
      "closure_complete=true：切片带齐依赖闭包，补丁才可应用",
      "补丁自报 closure_complete=false：切片漏了依赖，这份补丁不得应用、LLM 不得编辑该切片",
      "注册表逐字：A context slice omitted a dependency, so closure_complete is false. Patches derived from such a slice must not be applied.（D7，docs/decision-plan-v0.2.md:174「closure_complete=false 时 LLM 不得编辑该切片；隐藏依赖失败记 E_CONTEXT_INCOMPLETE 实证」；schema/ahuapatch.schema.json:57-60 const true）"));
  }
  const hashes = hashProvider(g, baseHash);
  const byId = new Map();
  if (g && Array.isArray(g.nodes)) for (const n of g.nodes) if (n && typeof n.id === "string" && !byId.has(n.id)) byId.set(n.id, n);
  if (typeof baseHash === "string" && p.base !== baseHash) {
    out.push(mk("E_PATCH_BASE_MISMATCH", "/base", null, "base 等于目标图的规范化根哈希 " + baseHash, String(p.base),
      "整份补丁按 base 拒绝，不做自动三方合并（spec §5 并发）"));
  }
  const temps = new Map();
  p.ops.forEach((op, i) => {
    if (op && op.op === "add_node" && typeof op.temp === "string") {
      if (temps.has(op.temp)) {
        out.push(mk("E_GRAPH_REF_UNRESOLVED", "/ops/" + i + "/temp", null, "临时标签在补丁内唯一",
          op.temp + " 已在 /ops/" + temps.get(op.temp) + "/temp 声明过", "规则 6：重复标签让应用期的 id 替换产生歧义"));
      } else temps.set(op.temp, i);
    }
  });
  p.ops.forEach((op, i) => {
    if (!op || typeof op !== "object" || typeof op.op !== "string") return;
    const at = "/ops/" + i;
    const derived = OP_EFFECT[op.op];
    if (!derived) {
      out.push(mk("E_SCHEMA_MALFORMED", at + "/op", null, "八个结构操作之一", String(op.op), "未登记的操作名一律拒绝"));
      return;
    }
    const role = p.proposer && p.proposer.role;
    const forb = OP_FORBIDDEN_ROLE[op.op] || [];
    if (!Array.isArray(op.effects) || !op.effects.includes(derived)) {
      out.push(mk("E_PATCH_ROLE_FORBIDDEN", at + "/effects", null, "effects 必须包含按 op 推导出的 " + derived,
        Array.isArray(op.effects) ? op.effects.join(",") || "（空数组）" : "（缺字段）",
        "规则 11：" + op.op + " 漏报 " + derived + " 效果等于用更低权限绕过角色门"));
    }
    if (forb.includes(role)) {
      out.push(mk("E_PATCH_ROLE_FORBIDDEN", at + "/op", null, op.op + " 不得由 " + forb.join("/") + " 提议",
        "proposer.role=" + String(role), "规则 6：Builder 只能提议 set_impl 与 set_note"));
    }
    (Array.isArray(op.requires_roles) ? op.requires_roles : []).forEach((rr, j) => {
      if (forb.includes(rr)) {
        out.push(mk("E_PATCH_ROLE_FORBIDDEN", at + "/requires_roles/" + j, null, "requires_roles 只表达所需授权或会签",
          rr + " 出现在 " + op.op + " 的会签清单里，但该角色无权提议此操作", "规则 6：会签清单不得扩大提议者权限"));
      }
    });
    for (const h of OP_EXPECT[op.op] || []) {
      if (!op.expect || typeof op.expect !== "object" || typeof op.expect[h] !== "string") {
        out.push(mk("E_PATCH_PRECONDITION_INCOMPLETE", at + "/expect/" + h, null, op.op + " 必须带 " + h + " 前置哈希",
          op.expect ? Object.keys(op.expect).join(",") || "（空对象）" : "没有 expect 字段",
          "F2：缺前置哈希的补丁无法判定并发冲突"));
        continue;
      }
      // F2 的另一半：expect 的值必须等于目标当前的哈希（schema/README.md 规则里 E_PATCH_CONFLICT 的口径）。
      // dependency 类操作没有 node 字段（ahuapatch 的 $defs 只给 from/to），前置哈希锚在 from 节点上
      // ——与 rehash-patch「无 node 取 from」同口径（PM m-7dd02191162d 第 2 条）。
      const anchor = op.node != null ? op.node : op.from;
      const want = h === "root_hash" ? hashes.root() : h === "semantic_hash" ? hashes.semantic(op.node) : hashes.closure(anchor);
      if (want && op.expect[h] !== want) {
        out.push(mk("E_PATCH_CONFLICT", at + "/expect/" + h, typeof anchor === "string" ? anchor : null, want, op.expect[h],
          "前置哈希与当前图不符：补丁来自过期的切片，整份按并发冲突拒绝"));
      }
    }
    const targets = [];
    if (op.node != null) targets.push(["/node", op.node]);
    if (op.from != null) targets.push(["/from", op.from]);
    if (op.to != null) targets.push(["/to", op.to]);
    if (op.redirect_to != null) targets.push(["/redirect_to", op.redirect_to]);
    (Array.isArray(op.remove) ? op.remove : []).forEach((id, j) => targets.push(["/remove/" + j, id]));
    for (const [rel, id] of targets) {
      if (typeof id !== "string") continue;
      if (ULID.test(id)) {
        if (g && !byId.has(id)) {
          out.push(mk("E_GRAPH_REF_UNRESOLVED", at + rel, id, "补丁目标在 base 图里存在", id + " 不在节点清单里", "C2 补丁目标存在性"));
        }
      } else if (!temps.has(id)) {
        out.push(mk("E_GRAPH_REF_UNRESOLVED", at + rel, null, "补丁内的临时标签须由同补丁的 add_node 声明",
          id + " 没有任何 add_node 声明它", "规则 6：未声明的临时标签在应用期无从替换成真实 id"));
      }
    }
    if (op.op === "replace_subgraph" && Array.isArray(op.remove) && ULID.test(String(op.remove[0]))) {
      const t = op.remove[0];
      out.push(mk("E_QUORUM_INSUFFICIENT", at + "/remove/0", t,
        "两名独立 Verifier 对 replace_subgraph 的账本签名", "本层看不到账本，无法确认签名是否齐",
        "规则 6：签名是账本事实，只能经请求复核动作取得，ahuav 不代签", "privileged_action",
        { action: "request_review", target: t, requires_roles: ["Verifier"], note: "两名独立 Verifier 的账本签名；不得写进 IR 或补丁" }));
    }
  });
  return out;
}

// P02（设计表 v2.3-r1 §3.1 归并表第 1 行；注册表 0.0.14-seed 释义逐字："A validator that does not apply patches reports it,
// and only it, for a patch with several operations when one of them fails its own checks, and writes the op-level codes it held back
// into the diagnostic detail, in a structured suppress field; an operation that fails in a single-operation patch keeps its own code"）：
// 不应用补丁的校验器遇到「两个及以上操作、其中任一操作过不了自己的检查」的补丁，只发 E_PATCH_NON_ATOMIC。
// 被压下的是 op 级诊断（落点 /ops/<i>/…），一条不丢：写进本条诊断明细（actual）末尾的结构化 suppress。
// ahuadiag v0 的诊断件是 additionalProperties:false、四锚不动，没有独立的 suppress 字段，所以形状定死为 actual 末尾的
// `suppress=[…]`：JSON 数组，每项固定键 code/severity/kind/path/node，privileged_action 另带 action/target/requires_roles；
// 装不下时末项是 {truncated, omitted, codes}，码集永远完整，便于逐例对账。
// 不在这里压的：补丁级的码（/base、/context_slice/…）不是 op 级码，照发；单操作补丁不走本函数，失败的操作仍发自己的码。
// 抑制范围以设计表为准（实现方不得自行扩张抑制范围），本层只此一处。
const OP_LEVEL = /^\/ops\/(\d+)(\/|$)/;
export const SUPPRESS_MARK = "suppress=";
// ahuadiag 的 actual / message 都是 ahuair $defs.text（maxLength 2000），message 还要带上码名与落点，所以给 actual 留余量。
const ACTUAL_MAX = 1900;
export function mergeNonAtomic(p, diags) {
  const ops = p && Array.isArray(p.ops) ? p.ops : [];
  if (ops.length < 2) return diags;
  const held = diags.filter((d) => OP_LEVEL.test(String(d && d.path)));
  if (!held.length) return diags;
  const kept = diags.filter((d) => !OP_LEVEL.test(String(d && d.path)));
  const failing = [...new Set(held.map((d) => Number(OP_LEVEL.exec(d.path)[1])))].sort((a, b) => a - b);
  const tally = new Map();
  for (const d of held) tally.set(d.code, (tally.get(d.code) || 0) + 1);
  const codes = [...tally.keys()].sort().map((c) => c + "×" + tally.get(c)).join("、");
  const which = failing.length <= 12
    ? `第 ${failing.map((i) => i + 1).join("、")} 个`
    : `其中 ${failing.length} 个（第 ${failing[0] + 1} 到第 ${failing[failing.length - 1] + 1} 个之间）`;
  const head = `补丁有 ${ops.length} 个操作，${which}过不了自己的检查；整份补丁不会应用，本轮只发本码。` +
    `被压下的 ${held.length} 条 op 级诊断（${codes}）：`;
  const entry = (d) => {
    const e = { code: d.code, severity: d.severity, kind: d.kind, path: d.path, node: d.node || null };
    if (d.kind === "privileged_action" && d.privileged_action) {
      e.action = d.privileged_action.action;
      e.target = d.privileged_action.target;
      e.requires_roles = d.privileged_action.requires_roles;
    }
    return e;
  };
  const fits = (list) => head.length + SUPPRESS_MARK.length + JSON.stringify(list).length <= ACTUAL_MAX;
  // 逐条往里装，装到上限为止；装不下的由末项点名条数与全部码。
  const items = [];
  let n = 0;
  while (n < held.length && fits(items.concat(entry(held[n])))) { items.push(entry(held[n])); n++; }
  if (n < held.length) {
    const rest = new Map();
    for (const d of held.slice(n)) rest.set(d.code, (rest.get(d.code) || 0) + 1);
    const tail = { truncated: true, omitted: held.length - n, codes: [...rest.keys()].sort().map((c) => c + "×" + rest.get(c)) };
    // 给末项腾位置：装不下的整条退回去，重新计数
    while (items.length && !fits(items.concat(tail))) {
      const back = items.pop();
      n--;
      rest.set(back.code, (rest.get(back.code) || 0) + 1);
      tail.omitted = held.length - n;
      tail.codes = [...rest.keys()].sort().map((c) => c + "×" + rest.get(c));
    }
    items.push(tail);
  }
  const actual = head + SUPPRESS_MARK + JSON.stringify(items);
  return [...kept, mk("E_PATCH_NON_ATOMIC", "/ops", null,
    "补丁整份应用或整份不应用：两个及以上操作的补丁里，每个操作都过得了自己的检查",
    actual,
    "spec/0.2-draft.md §5：整份补丁一次应用，任一操作失败则全部不应用。不应用补丁的校验器只报本码；" +
    "被压下的 op 级码在 actual 末尾的 suppress 字段里（ahuadiag v0 没有独立字段，锚不动），按里面的码逐条改完整份重提")];
}
// 读回 mergeNonAtomic 写下的 suppress（没有则 null）。对账方与测试都用它，不各自写正则。
export function parseSuppress(diag) {
  const text = typeof (diag && diag.actual) === "string" ? diag.actual : "";
  const at = text.lastIndexOf(SUPPRESS_MARK);
  if (at < 0) return null;
  try {
    const v = JSON.parse(text.slice(at + SUPPRESS_MARK.length));
    return Array.isArray(v) ? v : null;
  } catch { return null; }
}
// 给一条已生成的诊断挂结构化 suppress（与 mergeNonAtomic 同一格式：actual / message 末尾的 `suppress=[…]`）。
// 只用于设计表 v2.3-r1 §3.1 归并表里「本层的专用码顶掉了另一个码」的那几行（T01 的套件哈希、S03 的 fs_write 出口）：
// 被顶掉的码照表留痕，不静默丢；error 码集不变。
export function withSuppress(diag, entries) {
  const add = SUPPRESS_MARK + JSON.stringify(entries);
  return { ...diag, actual: diag.actual + add, message: diag.message + add };
}
// R08–R11（PM m-a8745e26dc6b 第 2 项；注册表 0.0.14-seed 的 E_CONTEXT_INCOMPLETE / E_CONTEXT_STALE / E_UNDECLARED_SYMBOL /
// E_EXTERNAL_UNTRUSTED）：补丁所依据的上下文切片（ahuacontext）由调用方经 --context 给出，这里拿它对照基图与补丁判四件事。
// 只判 IR 与切片上读得出的事实；切片的 repo_hash 对照不了仓库（本层只拿得到基图），由 CLI 在 stderr 声明。
//   R08 切片不完整：closure_complete=false；或 excluded[] 里 reason 是 out_of_closure / truncated 的那一项恰好被引用。
//   R09 切片过期：切片的 base（切片取自哪份图的规范化根哈希）不等于基图实算的根哈希。
//   R10 未声明符号：操作的 impl.entry 既不是图里（基图或切片节点）任何 Transform 的入口，也不在切片的 externals 里。
//   R11 外部符号不可信：引用到的外部符号必须 trusted=true 且 source 全串匹配 ^trusted-by:(warden|registry):[0-9a-f]{64}$。
// 落点：R08 / R09 在切片上（/context/…）；R10 / R11 在引用它的那个操作上（/ops/<i>/impl/entry，属 op 级诊断，
// 多操作补丁里按 P02 归并进 E_PATCH_NON_ATOMIC 的 suppress）。没有 --context 时这四支都不判。
export const TRUSTED_SOURCE = /^trusted-by:(warden|registry):[0-9a-f]{64}$/;
export function checkContext(ctx, p, g, baseHash) {
  const out = [];
  if (!ctx || typeof ctx !== "object") return out;
  const inSlice = (rel) => `/context${rel}`;
  const stringLeaves = (v, acc = new Set()) => {
    if (typeof v === "string") acc.add(v);
    else if (v && typeof v === "object") for (const x of Object.values(v)) stringLeaves(x, acc);
    return acc;
  };
  // R08：闭合性。补丁自报的 closure_complete 是 schema 的 const true，切片说的才算数。
  if (ctx.closure_complete === false) {
    out.push(mk("E_CONTEXT_INCOMPLETE", inSlice("/closure_complete"), null,
      "closure_complete=true：切片带齐依赖闭包，补丁才可应用",
      "切片自报 closure_complete=false（补丁自报 " + (p && p.context_slice ? String(p.context_slice.closure_complete) : "?") +
        "）：切片漏了依赖，这份补丁不得应用、LLM 不得编辑该切片",
      "注册表逐字：A context slice omitted a dependency, so closure_complete is false. Patches derived from such a slice must not be applied." +
      "（D7，docs/decision-plan-v0.2.md:174；schema/ahuacontext.schema.json 的 closure_complete）"));
  }
  // 「被引用」＝补丁的操作或切片的节点里出现了同一个字符串（节点 id、入口名……逐叶比对，不做模糊匹配）。
  const refs = stringLeaves(p && p.ops);
  for (const n of (Array.isArray(ctx.nodes) ? ctx.nodes : [])) stringLeaves(n, refs);
  (Array.isArray(ctx.excluded) ? ctx.excluded : []).forEach((x, j) => {
    if (!x || (x.reason !== "out_of_closure" && x.reason !== "truncated")) return;
    if (typeof x.ref !== "string" || !refs.has(x.ref)) return;
    out.push(mk("E_CONTEXT_INCOMPLETE", inSlice("/excluded/" + j), null,
      "被引用的依赖都在切片里：excluded[] 里 out_of_closure / truncated 的那一项不被补丁的操作或切片的节点引用",
      `excluded[${j}] 把 ${x.ref} 记为 ${x.reason}，而补丁的操作或切片的节点引用了它：切片漏了依赖，这份补丁不得应用`,
      "注册表逐字：A context slice omitted a dependency, so closure_complete is false. Patches derived from such a slice must not be applied." +
      "（PM m-a8745e26dc6b：excluded out_of_closure/truncated 且被引用）"));
  });
  // R09：切片取自哪份图。repo_hash 那一半本层对照不了仓库，CLI 在 stderr 声明。
  if (typeof baseHash === "string" && ctx.base !== baseHash) {
    out.push(mk("E_CONTEXT_STALE", inSlice("/base"), null,
      "切片的 base 等于目标图的规范化根哈希 " + baseHash, String(ctx.base),
      "注册表逐字：A context slice is out of date: the repository or graph changed after the slice was taken. Patches derived from it must not be applied." +
      "（ahuacontext.schema.json：base \"re-verified before a patch is applied\"）"));
  }
  // R10 / R11：操作带进来的实现入口。「图内声明」＝基图或切片节点里某个 Transform 的 impl.entry。
  const entryOf = (impl) => (impl && typeof impl === "object" && typeof impl.entry === "string" ? impl.entry : null);
  const declared = new Set();
  const collect = (nodes) => { for (const n of (Array.isArray(nodes) ? nodes : [])) { const e = entryOf(n && n.impl); if (e) declared.add(e); } };
  collect(g && g.nodes);
  collect(ctx.nodes);
  const externals = Array.isArray(ctx.externals) ? ctx.externals : [];
  const judge = (entry, at, node) => {
    if (!entry) return;
    const k = externals.findIndex((x) => x && x.symbol === entry);
    if (k >= 0) {
      const x = externals[k];
      const trusted = x.trusted === true && typeof x.source === "string" && TRUSTED_SOURCE.test(x.source);
      if (!trusted) {
        out.push(mk("E_EXTERNAL_UNTRUSTED", at, node || null,
          `外部符号 ${entry} 要可信才可引用：trusted=true，且 source 全串匹配 trusted-by:(warden|registry):<64 位十六进制摘要>`,
          `切片 externals[${k}]：trusted=${String(x.trusted)}，source=${typeof x.source === "string" ? x.source : "（缺）"}`,
          "注册表逐字：A context slice or patch relies on an external symbol that is declared but not marked trusted." +
          "（C9：false = declared but not trusted; referencing it fails closed；PM m-a8745e26dc6b）"));
      }
      return;
    }
    if (!declared.has(entry)) {
      out.push(mk("E_UNDECLARED_SYMBOL", at, node || null,
        "impl.entry 是图里已声明的实现入口（基图或切片节点的 Transform.impl.entry），或切片 externals 里登记的符号",
        `${entry} 既不是任何 Transform 的 impl.entry，也不在切片的 externals 里`,
        "注册表逐字：A patch references a symbol that is neither declared in the slice nor a trusted external."));
    }
  };
  (Array.isArray(p && p.ops) ? p.ops : []).forEach((op, i) => {
    if (!op || typeof op !== "object") return;
    if (op.op === "set_impl") judge(entryOf(op.impl), `/ops/${i}/impl/entry`, op.node);
    else if (op.op === "add_node") judge(entryOf(op.node && op.node.impl), `/ops/${i}/node/impl/entry`, null);
    else if (op.op === "replace_subgraph") {
      (Array.isArray(op.add) ? op.add : []).forEach((a, k) => judge(entryOf(a && a.node && a.node.impl), `/ops/${i}/add/${k}/node/impl/entry`, null));
    }
  });
  return out;
}

// C4：未关闭的 counterexample 不可 merge（docs/decision-plan-v0.2.md:226）。
// 状态是账本事实，不在图里（ahuair 的 Counterexample 节点定义逐字："State ... is derived from the ledger (D5)"）；
// 闭合要能站住：refuted_by 必须引用一条绑定成立、且不是当事人自证的反证记录；
// waived_by 必须带 waiver（理由在记录里、到期日、风险台账摘要），exception 类要老板 + 人类 Warden 两把人类密钥。
// 依据：schema/ahualedger.schema.json 的 $defs.waiver 与 $defs.state_counterexample；
// docs/decision-plan-v0.2.md:131（不可豁免清单与双签）；diagnostics.json 的码释义。
export function checkCounterexamples(g, records, keys, blobs) {
  const out = [];
  const nodes = (g && g.nodes) || [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const recs = Array.isArray(records) ? records : [];
  const recById = new Map(recs.filter((r) => r && typeof r.id === "string").map((r) => [r.id, r]));
  const seqOf = (r) => (Number.isInteger(r.seq) ? r.seq : -1);
  const transitions = new Map();
  for (const r of recs) {
    if (!r || r.kind !== "transition" || !r.payload) continue;
    const k = r.payload.subject_kind + ":" + r.payload.subject_id;
    const list = transitions.get(k) || [];
    list.push(r);
    transitions.set(k, list);
  }
  const bindingBad = (r) => r ? checkLedgerRecord(r, keys, blobs || new Map(), { attrMismatch: [] }).length > 0 : true;

  // 账本里点名图里没有的主体，等于给不存在的反例记状态。
  for (const [k, list] of transitions) {
    const [kind, id] = k.split(":");
    if (!["counterexample", "obligation"].includes(kind)) continue;
    if (!ULID.test(id || "") || !byId.has(id)) {
      const r = list[list.length - 1];
      out.push(mk("E_GRAPH_REF_UNRESOLVED", "/payload/subject_id", r.id, "图里存在的 " + kind + " 节点 id",
        "账本记录 " + r.id + " 的 subject " + kind + "/" + id + " 不在被验证的图里", "账本事件的对象必须落在当前图上，否则状态无所依附"));
    }
  }

  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.kind !== "Counterexample") continue;
    const at = "/nodes/" + i;
    const list = (transitions.get("counterexample:" + n.id) || []).slice().sort((a, b) => seqOf(a) - seqOf(b));
    if (!list.length) {
      out.push(mk("E_COUNTEREXAMPLE_OPEN", at, n.id, "账本里有一条把该反例置为 refuted_by/waived_by 的有效事件",
        "没有任何状态事件，按 open 处理（open 与 waived 都不算闭合）", "C4：未关闭反例不可 merge"));
      continue;
    }
    const last = list[list.length - 1];
    const st = last.payload.to_state;
    if (bindingBad(last)) {
      out.push(mk("E_COUNTEREXAMPLE_FORGED_CLOSE", "/", last.id, "闭合事件自身的绑定（三摘要 + 注册表验签）成立",
        "状态事件 " + last.id + " 的绑定不成立，闭合无效", "规则 13/14：盖住闭合的签名先要验得过"));
      continue;
    }
    if (st === "open" || st === undefined) {
      out.push(mk("E_COUNTEREXAMPLE_OPEN", at, n.id, "refuted_by 或 waived_by", "账本最新状态仍是 open",
        "C4：未关闭反例不可 merge；先补反证或按策略走豁免"));
      continue;
    }
    if (st === "refuted_by") {
      const cite = last.payload.cites;
      const ev = typeof cite === "string" ? recById.get(cite) : null;
      if (!ev) {
        out.push(mk("E_COUNTEREXAMPLE_FORGED_CLOSE", "/payload/cites", last.id, "账本里一条 kind=evidence 的记录 id",
          cite === undefined ? "反例被标记 refuted_by 却没引用任何证据" : "引用的记录 " + cite + " 不在账本里",
          "E_COUNTEREXAMPLE_FORGED_CLOSE 释义：没有独立证据的闭合"));
        continue;
      }
      const evBad = bindingBad(ev);
      if (ev.kind !== "evidence" || evBad) {
        out.push(mk("E_COUNTEREXAMPLE_FORGED_CLOSE", "/payload/cites", last.id, "绑定成立且 kind=evidence 的记录",
          "引用的 " + cite + " kind=" + String(ev.kind) + (ev.kind === "evidence" ? "，且自身绑定不过" : ""),
          "被引记录不成立时闭合同样不成立"));
        continue;
      }
      if (ev.payload && ev.payload.producer_key_fingerprint && ev.payload.producer_key_fingerprint === last.payload.actor_key_fingerprint) {
        out.push(mk("E_SELF_ASSERTED", "/payload/actor_key_fingerprint", last.id, "反证的生产者与闭合事件的行为人不同",
          "同一把指纹 " + String(ev.payload.producer_key_fingerprint).slice(0, 12) + "… 既出证据又宣布反例被破",
          "C3/D3：自证自破不计入任何义务，闭合需独立证据"));
      }
      continue;
    }
    if (st === "waived_by") {
      const w = last.payload.waiver;
      const bad = [];
      if (!w) bad.push("缺 waiver 对象");
      else {
        if (!Number.isInteger(w.expires_at) || w.expires_at <= 0) bad.push("无到期日");
        else if (w.expires_at < (Number.isInteger(last.payload.timestamp) ? last.payload.timestamp : 0)) bad.push("到期日早于记录时间戳（过期豁免仍在生效）");
        if (typeof w.risk_register_digest !== "string" || /^0{64}$/.test(w.risk_register_digest)) bad.push("风险台账摘要缺失或全零");
      }
      const humans = (last.signatures || []).map((s) => keys.byId.get(s.key_fingerprint)).filter((k) => k && k.signer_kind === "human");
      const distinct = new Set((last.signatures || []).filter((s) => keys.byId.has(s.key_fingerprint) && keys.byId.get(s.key_fingerprint).signer_kind === "human").map((s) => s.key_fingerprint));
      if (w && w.class === "exception") {
        if (distinct.size < 2) bad.push("exception 类豁免需要两把不同的人类密钥（实际 " + distinct.size + " 把）");
        if (!humans.some((k) => k.signer_id === "boss")) bad.push("两把人类密钥里没有登记为 boss 的那把");
        if (!humans.some((k) => k.role === "Warden")) bad.push("两把人类密钥里没有登记为 Warden 的那把");
      } else if (!(last.signatures || []).some((s) => keys.byId.has(s.key_fingerprint) && keys.byId.get(s.key_fingerprint).role === "Warden")) {
        bad.push("豁免没有 Warden 密钥的签名");
      }
      if (bad.length) {
        out.push(mk("E_LEDGER_WAIVER_FORBIDDEN", "/payload/waiver", last.id,
          "ordinary：Warden 签名 + 理由 + 到期日 + 风险台账摘要；exception：另需 boss 与人类 Warden 两把不同人类密钥",
          bad.join("；"), "不可豁免清单（secret 外流、能力越权、无 classical baseline/fallback、安全关键）只能走 exception"));
      }
    }
  }
  return out;
}

export const RULE_LAYER = { OP_EFFECT, OP_FORBIDDEN_ROLE, OP_EXPECT, ULID, checkGraph, checkPatch, checkCounterexamples };
export default RULE_LAYER;
