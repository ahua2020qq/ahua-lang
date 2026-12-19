// Why the runner refused an input, or why a run is not evidence. The code is one of the runner's
// in schema/diagnostics.json; the message says which input and what is the matter with it.

import { diagnostic, type Diagnostic } from '../../ahuac/src/diag.ts';

export class RunnerError extends Error {
  code: string;
  /** A JSON pointer into the input the finding is about, when it has one. */
  path: string | null;
  constructor(code: string, message: string, path: string | null = null) {
    super(message);
    this.name = 'RunnerError';
    this.code = code;
    this.path = path;
  }
  diagnostic(): Diagnostic {
    return diagnostic(this.code, this.message, { path: this.path });
  }
}

export const invalid = (message: string, path: string | null = null): RunnerError => new RunnerError('E_RUNNER_INPUT_INVALID', message, path);
export const notExecutable = (message: string, path: string | null = null): RunnerError => new RunnerError('E_RUNNER_NOT_EXECUTABLE', message, path);
