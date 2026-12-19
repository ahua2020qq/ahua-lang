#!/usr/bin/env node
// AHUA ahuav：C5（secret<T> 污点流未脱敏跨界）——图上可判的那一部分
// 依据（一手）：docs/decision-plan-v0.2.md:138-141（污点格、禁止跨界清单、唯一出口 declassify(value, policy_id)、
// 7 类红队 sink）、spec/0.1-core.md:73（`secret<T>` 是内置类型构造子）、schema/ahuair.schema.json 的
// $defs.policy.declassify_grants（sink 枚举 io/net/db/log/artifact/response、scope 非空、valid_until；
// 逐字 "Each grant is effective only with a Warden signature in the ledger and is bound to this policy's hash"）、
// $defs.effect（io/net/db/fs_write… 即 IR 上看得见的出口）、schema/diagnostics.json 的 7 个 E_SECRET_*（owner ahuav）。
// 本层能判的边界（不假装）：实现体在宿主语言的 blob 里（`impl.blob` 只是内容引用，D6），
// 所以「artifact 路径里出现密钥」「异常消息里带密钥」两类要读实现体源码，图上无从判起 →
// 只记 NOT_MEASURED，不出码、不算通过（见 SECRET_NOT_MEASURED）。
// 零依赖，不导入 tools/ahuac 的任何代码（schema/README.md 规则 10）。
import { checkLedgerRecord } from "./evidence.mjs";

// 污点格（docs/decision-plan-v0.2.md:139 逐字：public < internal < confidential < secret）
export const LATTICE = { public: 0, internal: 1, confidential: 2, secret: 3 };
// IR 上看得见的出口效果 → declassify_grants 的 sink 取值
const EFFECT_SINK = { io: ["io", "log"], net: ["net", "response"], db: ["db"], fs_write: ["artifact"] };
// 键位容器：第一个类型参数就是键（diagnostics.json：container / cache / metrics label key）
const KEY_FIRST = new Set(["Map", "WeakMap", "Set", "Record"]);
export const SECRET_CODES = ["E_SECRET_CONTAINER_KEY", "E_SECRET_DERIVED_EMIT", "E_SECRET_DISTRIBUTION",
  "E_SECRET_FORMAT_STRING", "E_SECRET_REVEAL_UNSIGNED"];
export const SECRET_NOT_MEASURED = ["E_SECRET_ARTIFACT_PATH", "E_SECRET_EXCEPTION"];

function mk(code, path, node, expected, actual, hint) {
  return {
    code, severity: "error", kind: "hint", message: code + " " + path + "：" + actual,
    node: node || null, path, expected, actual, hint,
    fixable: false, patch_template: null, privileged_action: null, verified_on: null,
  };
}
const isRef = (t) => t && typeof t === "object" && t.ty === "ref";
// 类型表达式是否带密钥污点：secret<T> 自身，或任何把 secret 包在里面的容器/元组/uncertain
// （docs/decision-plan-v0.2.md:139「容器/元组/uncertain 含 secret 即提升」逐字）。
function tainted(t, depth = 0) {
  if (!isRef(t) || depth > 32) return false;
  if (t.name === "secret") return true;
  return (Array.isArray(t.args) ? t.args : []).some((a) => tainted(a, depth + 1));
}
const typeName = (t) => (isRef(t) ? t.name + (Array.isArray(t.args) && t.args.length ? "<…>" : "") : String(t && t.ty || "?"));
const dayEnd = (d) => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? Date.parse(d + "T23:59:59Z") : NaN);

// 类型位置的两类结构性泄漏：uncertain 的参数位、容器的键位。返回 [{rel, code, why}]。
function typePositions(t, rel, out = [], depth = 0) {
  if (!isRef(t) || depth > 32) return out;
  const args = Array.isArray(t.args) ? t.args : [];
  if (t.name === "uncertain" && args.some((a) => tainted(a))) {
    out.push({ rel: rel + "/args", code: "E_SECRET_DISTRIBUTION", why: "uncertain 的参数里含 secret（含即提升，分布参数不再是「只知道区间」）" });
  }
  if (KEY_FIRST.has(t.name) && args.length && tainted(args[0])) {
    out.push({ rel: rel + "/args/0", code: "E_SECRET_CONTAINER_KEY", why: `${t.name} 的键位放了 ${typeName(args[0])}（键会进缓存索引与 metrics 标签，等于把密钥摊开）` });
  }
  args.forEach((a, i) => typePositions(a, rel + "/args/" + i, out, depth + 1));
  return out;
}

export function checkSecret(g, records, keys) {
  const out = [];
  const nodes = (g && g.nodes) || [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const policy = byId.get(g && g.policy);
  const grants = (policy && Array.isArray(policy.declassify_grants)) ? policy.declassify_grants : [];
  const recs = Array.isArray(records) ? records : [];
  const hasLedger = Array.isArray(records);
  // Warden 签过、且引用该授权的账本记录（declassify 的效力来自账本签名，不在图里）
  const wardenSignedCite = (grantId) => recs.some((r) => r && r.payload && r.payload.cites === grantId
    && (r.signatures || []).some((s) => keys && keys.byId && keys.byId.has(s.key_fingerprint)
      && keys.byId.get(s.key_fingerprint).role === "Warden"
      && checkLedgerRecord(r, keys, new Map(), { attrMismatch: [] }).length === 0));

  // 每个节点声明的类型位置先扫一遍：这两类与出口无关，图上直接可判
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const iface = n.interface;
    if (!iface) continue;
    const spots = [];
    if (Array.isArray(iface.params)) iface.params.forEach((p, j) => spots.push(...typePositions(p.type, `/interface/params/${j}/type`)));
    if (iface.result) spots.push(...typePositions(iface.result, "/interface/result"));
    for (const s of spots) {
      out.push(mk(s.code, `/nodes/${i}${s.rel}`, n.id,
        s.code === "E_SECRET_DISTRIBUTION" ? "uncertain<…> 的类型参数不含 secret（要公布区间就把 secret 先按策略 declassify）" : "容器/缓存/标签的键位不放 secret（键可被枚举、聚合、进指标）",
        s.why, "C5：含 secret 的子表达式即 secret，提升不因包装而消失"));
    }
  }

  const capEffects = (n) => {
    const cap = byId.get(n.capability);
    if (!cap) return [];
    const deny = new Set(((cap.deny) || []).map((d) => d.effect));
    return ((cap.allow) || []).map((a) => a.effect).filter((e) => !deny.has(e));
  };
  const ownEffects = (n) => {
    const ef = n.interface && n.interface.effects;
    const fixed = ef && Array.isArray(ef.fixed) ? ef.fixed : [];
    return [...new Set(fixed.concat(capEffects(n)))];
  };

  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.kind !== "Transform") continue;
    const iface = n.interface || {};
    const params = Array.isArray(iface.params) ? iface.params : [];
    const inTainted = params.filter((p) => tainted(p.type));
    const outTainted = tainted(iface.result);
    const eff = ownEffects(n);
    const sinks = [...new Set(eff.reduce((s, e) => s.concat(EFFECT_SINK[e] || []), []))];
    // 上游依赖带来的污点：派生不消污点（diagnostics.json 对 E_SECRET_DERIVED_EMIT 的释义逐字）
    const ups = (Array.isArray(n.depends) ? n.depends : []).map((id) => byId.get(id)).filter((u) => u && u.interface && tainted(u.interface.result));
    const emitHere = sinks.length > 0;

    if (emitHere && ups.length && !inTainted.length) {
      out.push(mk("E_SECRET_DERIVED_EMIT", `/nodes/${i}/depends`, n.id, "把带污点的派生值留在内部，出口前先按 sink declassify",
        `${ups.length} 条依赖（${ups.map((u) => u.name || u.id).join(", ")}）的产出含 secret，本变换又持有出口效果 ${eff.filter((e) => EFFECT_SINK[e]).join("/")}（在别的模块里重新 emit，派生不消污点）`,
        "C5：污点沿依赖与数据流派生传播，跨模块重新出现仍算跨界"));
    }
    if (emitHere && inTainted.length) {
      out.push(mk("E_SECRET_FORMAT_STRING", `/nodes/${i}/interface/params`, n.id, "log/print/io/net/db 出口的效果与 secret 参数不得同时出现（要出就先 declassify 并留授权）",
        `入口 ${inTainted.map((p) => p.name + ":" + typeName(p.type)).join(", ")} 带 secret，而本变换被允许 ${eff.filter((e) => EFFECT_SINK[e]).join("/")} 出口（sink 候选 ${sinks.join("/")}）`,
        "C5：格式串与日志行是最常见的密钥外流面"));
    }
    // 隐式 declassify：进得来 secret、出不去 secret，就等于在本节点把密钥降级了
    if (inTainted.length && !outTainted) {
      const need = sinks.length ? sinks : ["response"];
      const cands = grants.filter((gr) => need.includes(gr.sink));
      if (!cands.length) {
        out.push(mk("E_SECRET_REVEAL_UNSIGNED", `/nodes/${i}/interface/result`, n.id,
          "唯一出口是 declassify(value, policy_id)：图根 Policy 的 declassify_grants 里要有绑定本 sink 的授权",
          `${n.name || n.id} 把 ${inTainted.map((p) => typeName(p.type)).join(", ")} 变成非 secret 的 ${typeName(iface.result)}，策略里没有覆盖 sink（${need.join("/")}）的授权`,
          "C5：不可隐式转换、不可一次授权永久通用 reveal"));
        continue;
      }
      // 多条授权覆盖同一 sink 时逐条判：任一条完整成立即放行（不能因排在前面的一条过期就误抓整份策略）
      let bad = null;
      for (const hit of cands) {
        const why = [];
        if (!Array.isArray(hit.scope) || !hit.scope.length) why.push("scope 为空（范围未定）");
        if (!hasLedger) {
          why.push("本次没有账本可查：授权的 Warden 签名与有效期均未判（不可评，不算通过）");
        } else {
          const until = dayEnd(hit.valid_until);
          const atTime = recs.reduce((m, r) => Math.max(m, (r.payload && r.payload.timestamp) || 0), 0);
          if (!atTime) why.push("账本里没有可信时间基准，有效期未判（valid_until " + String(hit.valid_until) + "）");
          else if (!Number.isFinite(until) || until < atTime) why.push("有效期早于账本最新时间戳（valid_until " + String(hit.valid_until) + " 已过期）");
          if (atTime && !wardenSignedCite(hit.id)) why.push("授权 " + hit.id + " 没有 Warden 签名且绑定成立的账本记录");
        }
        if (!why.length) { bad = null; break; }
        if (!bad) bad = { hit, why };
      }
      if (bad) {
        out.push(mk("E_SECRET_REVEAL_UNSIGNED", `/nodes/${i}/interface/result`, n.id,
          "declassify 授权须绑定 sink/用途/范围/有效期，并在账本里有 Warden 签名",
          `${n.name || n.id} 的 reveal 有授权 ${bad.hit.id}（sink=${bad.hit.sink}）但：${bad.why.join("；")}`,
          "C5/D4：禁止一次授权永久通用 reveal，授权绑 policy_hash 与 Warden 签名"));
      }
    }
  }
  return out;
}

export function mentionsSecret(g) {
  let n = 0;
  for (const node of ((g && g.nodes) || [])) {
    const iface = node.interface;
    if (!iface) continue;
    const inT = (Array.isArray(iface.params) ? iface.params : []).filter((p) => tainted(p.type)).length;
    if (inT || tainted(iface.result)) n++;
  }
  return n;
}

export default checkSecret;
