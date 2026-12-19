// Diagnostics in the shape of schema/ahuadiag.schema.json, so every Ahua tool reports the same way.

export const TOOL = { name: 'ahuac', version: '0.2.0' } as const;

/** 64 zeros: the value quoted as base when the input could not be read at all. */
export const NO_BASE = '0'.repeat(64);

export interface Diagnostic {
  code: string;
  severity: 'error' | 'warning';
  kind: 'hint';
  message: string;
  node: string | null;
  /** JSON pointer or code unit offset as "/offset/<n>", never a line number. */
  path: string | null;
  expected: unknown;
  actual: unknown;
  hint: string | null;
  fixable: boolean;
  patch_template: null;
  privileged_action: null;
  verified_on: null;
}

export interface DiagnosticDocument {
  ahua_diag: '0.2';
  tool: typeof TOOL;
  base: string;
  diagnostics: Diagnostic[];
}

export function diagnostic(code: string, message: string, fields: Partial<Diagnostic> = {}): Diagnostic {
  return {
    code,
    severity: 'error',
    kind: 'hint',
    message,
    node: null,
    path: null,
    expected: null,
    actual: null,
    hint: null,
    fixable: false,
    patch_template: null,
    privileged_action: null,
    verified_on: null,
    ...fields,
  };
}

export function diagnosticDocument(diagnostics: Diagnostic[], base: string = NO_BASE): DiagnosticDocument {
  return { ahua_diag: '0.2', tool: TOOL, base, diagnostics };
}
