// Ahua 0.1 Core Subset — normative grammar (DRAFT, recognition only; actions are added by the reference parser)
// Generator: Peggy 5.1.1 (tested 2026-12-19); pin the version in CI.
// Design: text references nodes by name; ULIDs are bound by tools. Every IR field has exactly one textual form.

program
  = _ header _ (_ item)* _ EOF

header
  = "ahua" !idchar _ version _ ";"

version
  = $(integer ("." integer)+ ("-" ident)?)

item
  = policy / capability / metric_decl / dataset / intent / contract / hypothesis
  / counterexample / obligation / transform / candidate_set / merge / edge / extension

// ---- separators ----
_             = (ws / comment)*
ws            = [ \t\r\n]
comment       = "//" (![\r\n] .)* / "/*" (!"*/" .)* "*/"
idchar        = [A-Za-z0-9_$]

// ---- lexemes ----
name          = $([a-z][A-Za-z0-9_]* ("." [a-z][A-Za-z0-9_]*)*)
type_name     = $([A-Za-z][A-Za-z0-9_]* ("." [A-Za-z][A-Za-z0-9_]*)*)
ident         = $([a-z] [a-z0-9_]*)
// An extension id has its own lexicon: the shape of extensions[].id in schema/ahuair.schema.json.
// It is not a name: no underscore, no uppercase, no dot.
extension_id  = $([a-z0-9]+ ("-" [a-z0-9]+)*) !idchar
// The five escapes are the whole set (spec/0.1-core.md §4): an unknown one is not text.
string        = $("\"" ("\\" ["\\nrt] / [^"\\\r\n])* "\"")
number        = $("-"? integer ("." [0-9]+)?)
integer       = [0-9]+
boolean       = ("true" / "false") !idchar
date          = $([0-9] [0-9] [0-9] [0-9] "-" [0-9] [0-9] "-" [0-9] [0-9])
sha           = $("sha256:" [0-9a-f]*)
hex64         = $("sha256:" [0-9a-f]|64|)
semver        = $([0-9]+ "." [0-9]+ "." [0-9]+ ("-" [0-9A-Za-z.-]+)?)
// Inside a character class Peggy reads `\s` as the letter s, so the whitespace of JavaScript's \s is
// spelled out. The path may carry a `;`, as the IR pattern allows; the `;` that closes the item is the
// one followed by whitespace, `}` or the end of the file.
url           = $("https://" [A-Za-z0-9.-]+ ("/" url_char*)?)
url_char      = !(";" url_end) [^"\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]
url_end       = [\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF] / "}" / !.
blob          = hex64 _ "size" !idchar _ integer (_ external)?
external      = "external" !idchar _ url
name_list     = name (_ "," _ name)*

// ---- policy ----
policy
  = "policy" !idchar _ name _ "{" _ (policy_item _)* "}"
policy_item
  = license / license_allowlist / data_policy / human_review / grant / note
license          = "license" !idchar _ string _ ";"
license_allowlist= "license_allowlist" !idchar _ string (_ "," _ string)* _ ";"
data_policy      = "data" !idchar _ "{" _ (data_item _)* "}"
data_item
  = "max_classification" !idchar _ classification _ ";"
  / "pii_allowed" !idchar _ boolean _ ";"
  / "regions" !idchar _ string (_ "," _ string)* _ ";"
  / "retention_days" !idchar _ integer _ ";"
classification   = ("public" / "internal" / "confidential" / "secret") !idchar
human_review     = "human_review_floor" !idchar _ ("mechanical_only" / "warden_on_high_risk" / "always") !idchar _ ";"
grant            = "grant" !idchar _ name _ "{" _ (grant_item _)* "}"
grant_item
  = "sink" !idchar _ sink _ ";"
  / "purpose" !idchar _ string _ ";"
  / "scope" !idchar _ string (_ "," _ string)* _ ";"
  / "not_before" !idchar _ date _ ";"
  / "valid_until" !idchar _ date _ ";"
  / note
sink             = ("io" / "net" / "db" / "log" / "artifact" / "response") !idchar

// ---- capability ----
capability
  = "capability" !idchar _ name _ "{" _ (capability_item _)* "}"
capability_item
  = "allow" !idchar _ effect_grant (_ "," _ effect_grant)* _ ";"
  / "deny" !idchar _ effect_grant (_ "," _ effect_grant)* _ ";"
  / budget
  / note
effect_grant
  = effect (_ "(" string (_ "," _ string)* _ ")")?
effect           = ("io" / "fs_read" / "fs_write" / "net" / "db" / "gpu" / "rand" / "time" / "secret_read" / "secret_write"
                 / "unsafe" / "eval" / "dynamic_import" / "native" / "child_process" / "worker" / "proto_mutate") !idchar

// ---- metric / dataset ----
metric_decl
  = "metric" !idchar _ name _ "{" _ (metric_item _)* "}"
// The IR Metric node has no note, so the block has none either.
metric_item
  = "unit" !idchar _ string _ ";"
  / "higher_is_better" !idchar _ boolean _ ";"
  / "description" !idchar _ string _ ";"
dataset
  = "dataset" !idchar _ name _ "{" _ (dataset_item _)* "}"
dataset_item
  = "content" !idchar _ blob _ ";"
  / "license" !idchar _ string _ ";"
  / note

// ---- intent ----
intent
  = "intent" !idchar _ name _ "{" _ (intent_item _)* "}"
intent_item
  = "goal" !idchar _ string _ ";"
  / "accepts" !idchar _ name_list _ ";"
  / "risk" !idchar _ string _ ";"
  / note

// ---- contract ----
contract
  = "contract" !idchar _ name _ interface _ "{" _ (contract_item _)* "}"
contract_item
  = "pre" !idchar _ expr _ ";"
  / "post" !idchar _ expr _ ";"
  / stat
  / budget
  / note
stat
  = "stat" !idchar _ name _ "on" !idchar _ name _ (cmp_op _ expr / "satisfies" !idchar _ expr)
    _ "at" !idchar _ unit_interval _ "with" !idchar _ integer _ "samples" !idchar _ "by" !idchar _ string
    _ "mc" !idchar _ ("none_declared" / "holm_bonferroni" / "benjamini_hochberg") !idchar
    _ "applies" !idchar _ string _ "until" !idchar _ date _ ";"
cmp_op     = "<=" / ">=" / "!=" / "==" / "<" / ">"
budget
  = "budget" !idchar _ resource _ "<=" _ integer _ ("static" / "runtime") !idchar _ "per" !idchar _ ("call" / "suite" / "day") !idchar _ ";"
resource   = ("cpu_ms" / "memory_bytes" / "gpu_ms" / "net_bytes" / "fs_writes" / "wall_ms" / "cost_micros" / "processes") !idchar

// ---- hypothesis / counterexample ----
hypothesis
  = "hypothesis" !idchar _ name _ "{" _ (hypothesis_item _)* "}"
hypothesis_item
  = "statement" !idchar _ string _ ";"
  / falsifiable
  / "tests" !idchar _ name_list _ ";"
  / "counterexamples" !idchar _ name_list _ ";"
  / note
falsifiable
  = "falsifiable" !idchar _ "{" _ (falsifiable_item _)* "}"
falsifiable_item
  = "metric" !idchar _ name _ ";"
  / "dataset" !idchar _ name _ ";"
  / "fail_if" !idchar _ expr _ ";"
  / "procedure" !idchar _ blob _ ";"
counterexample
  = "counterexample" !idchar _ name _ "{" _ (counterexample_item _)* "}"
counterexample_item
  = "target" !idchar _ name _ ";"
  / "case" !idchar _ string _ ";"
  / "repro" !idchar _ blob _ ";"
  / "expected_violation" !idchar _ string _ ";"
  / note

// ---- obligation ----
obligation
  = "obligation" !idchar _ name _ "{" _ (obligation_item _)* "}"
obligation_item
  = "target" !idchar _ name _ ";"
  / "level" !idchar _ ("E0" / "E1") !idchar _ (check / test_suite) _ ";"
  / note
check       = "check" !idchar _ name
test_suite  = "suite" !idchar _ blob _ "oracle" !idchar _ boolean (_ "mutation_score_min" !idchar _ unit_interval)?

// ---- transform ----
transform
  = "transform" !idchar _ name _ interface _ "{" _ (transform_item _)* "}"
transform_item
  = "contract" !idchar _ name _ ";"
  / "capability" !idchar _ name _ ";"
  / impl
  / "calibration" !idchar _ "{" _ (calibration_item _)* "}"
  / "depends" !idchar _ name_list _ ";"
  / note
impl
  = "impl" !idchar _ blob _ "lang" !idchar _ ("typescript" / "javascript") !idchar _ "entry" !idchar _ name _ ";"
  / "impl" !idchar _ "none" !idchar _ ";"
calibration_item
  = "site" !idchar _ name _ ";"
  / "dataset" !idchar _ name _ ";"
  / "metric" !idchar _ name _ ";"
  / "max_error" !idchar _ unit_interval _ ";"
  / "min_samples" !idchar _ integer _ ";"
  / "applicability" !idchar _ string _ ";"
  / "valid_until" !idchar _ date _ ";"

// ---- candidate set / merge / edge / extension ----
candidate_set
  = "candidate_set" !idchar _ name _ "{" _ (candidate_item _)* "}"
candidate_item
  = "target" !idchar _ name _ ";"
  / "candidates" !idchar _ name_list _ ";"
  / "selection_rule" !idchar _ "{" _ (rule_item _)* "}"
  / note
rule_item
  = "rule" !idchar _ string _ ";"
  / "confirm_set" !idchar _ blob _ ";"
  / "metric_version" !idchar _ semver _ ";"
merge
  = "merge" !idchar _ name _ "{" _ (merge_item _)* "}"
merge_item
  = "targets" !idchar _ name_list _ ";"
  / "obligations" !idchar _ name_list _ ";"
  / "counterexamples_closed" !idchar _ name_list _ ";"
  / "on_fail" !idchar _ ("reject" / "hold") !idchar _ ";"
  / note
edge
  = "edge" !idchar _ "from" !idchar _ name _ "to" !idchar _ name _ "kind" !idchar _ ("depends" / "refines") !idchar _ ";"
extension
  = "extension" !idchar _ extension_id _ "version" !idchar _ semver _ ";"

// ---- interface (types and effects) ----
// Whitespace and comments may stand before every closing `)`, `>` and `}` of an interface, as anywhere else.
interface
  = (_ "type_params" !idchar _ ident (_ "," _ ident)*)? _ "(" _ (param (_ "," _ param)*)? _ ")" _ "->" _ type _ "effects" !idchar _ effect_set
param      = ident _ ":" _ type
effect_set = "{" _ (effect (_ "," _ effect)*)? _ "}" / "{" _ "poly" !idchar _ ident _ "}"
// `fn` is also a valid type_name, so the function type has to be tried first: in the other order
// fn_type could never match.
type       = fn_type / type_ref
type_ref   = type_name (_ "<" _ type (_ "," _ type)* _ ">")?
fn_type    = "fn" !idchar _ "(" _ (type (_ "," _ type)*)? _ ")" _ "->" _ type _ "effects" !idchar _ effect_set

// ---- expressions ----
expr
  = or_expr
// `!idchar` belongs to the word operators only: `!a`, `a&&b` and `a||b` are the spellings of §7.
or_expr    = and_expr (_ (("or" !idchar) / "||") _ and_expr)*
and_expr   = not_expr (_ (("and" !idchar) / "&&") _ not_expr)*
not_expr   = (("not" !idchar / "!") _)* cmp
cmp        = atom (_ ("<=" / ">=" / "!=" / "==" / "<" / ">") _ atom)?
// `true` and `false` are literals (spec/0.1-core.md §7), so they are tried before a name: in the other
// order `ref` would always take them. They cannot be called: `true(1)` is not text.
atom       = quant / boolean / call / ref / literal / "(" _ expr _ ")"
quant      = ("all" / "exists") !idchar _ ident _ "in" !idchar _ name _ "{" _ expr _ "}"
call       = name _ "(" _ (expr (_ "," _ expr)*)? _ ")"
ref        = name
literal    = number / string
unit_interval = $([0-9]+ ("." [0-9]+)?) !idchar

note = "note" !idchar _ string _ ";"
EOF = !.
