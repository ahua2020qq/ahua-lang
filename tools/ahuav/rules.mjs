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
  BackendProfile: "BackendProfile",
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
    add("/fallback", n.fallback, K.Plan, "回退目标是计划");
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
function checkC6(out, g, byId, indexOf) {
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
        if (!next || next.kind !== K.Plan) {
          out.push(mk("E_FALLBACK_CHAIN_BROKEN", "/nodes/" + indexOf.get(cur) + "/fallback", cur.id,
            "回退目标存在且是 Plan", "回退目标 " + fb + " 解析不到计划", "C6：链断在缺失的目标上"));
          break;
        }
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
