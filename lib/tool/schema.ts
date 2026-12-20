/**
 * 工具对外契约：描述、参数 schema（由注入的 z 构建）、拒绝骨架。
 * 纯数据 + 纯函数，不依赖 omp 上下文，便于单测与复用。
 */

/** 拒绝执行时返回的固定骨架（与成功结果同形）。 */
export const REFUSED_BASE = Object.freeze({
  exitCode: null,
  signal: null,
  timedOut: false,
  aborted: false,
  refused: true,
  stdout: { text: "", truncated: false },
  stderr: { text: "", truncated: false },
});

export function toolDescription() {
  return (
    "Run a PowerShell script on Windows through the omp pwshx executor. " +
    "Two protections in one call: (1) the script is auto-fixed for common Bash-isms before execution " +
    "(ls -la -> Get-ChildItem -Force, export X=Y -> $env:X='Y', /dev/null -> $null, CRLF/pasted prompts/" +
    "backslash continuations, and more); (2) the fixed script is sent as UTF-8 base64 inside a pure-ASCII " +
    "ScriptBlock template so quotes, $, backslashes, newlines and CJK text arrive exactly as written — " +
    "no escaping gymnastics. " +
    "Write the script naturally as a multiline string. Each call runs in a fresh pwsh process: no state " +
    "(cwd, variables, functions) persists between calls — pass workdir instead of using cd. " +
    "Paths use native Windows form (C:\\...). " +
    "Blocking pitfalls (e.g. bare npm/npx/pnpm without .cmd, $var: scope trap) are refused with a fix suggestion " +
    "instead of running. The result always reports what was auto-fixed and what was only warned about."
  );
}

/** pi.zod 的最小形状：只用到 string/number 与 describe/optional。 */
export interface ZodField {
  describe(text: string): ZodField;
  optional(): ZodField;
}
export interface ZodLike {
  object(shape: Record<string, ZodField>): unknown;
  string(): ZodField;
  number(): ZodField;
}

/**
 * 构建 pwsh_safe 的参数 schema。
 */
export function buildParameters(z: ZodLike): unknown {
  return z.object({
    script: z
      .string()
      .describe(
        "The full PowerShell script to execute, as a line or multiline string. Do NOT escape quotes or backslashes — write it exactly as it should run. Common Bash-isms are detected and fixed automatically.",
      ),
    description: z
      .string()
      .describe("Clear, concise description of what this script does in active voice, 5-10 words (shown in the UI)."),
    workdir: z
      .string()
      .optional()
      .describe("Working directory for this call. Defaults to the session workspace; a relative path resolves against it."),
    timeoutMs: z
      .number()
      .optional()
      .describe("Timeout in milliseconds (default 120000). The process is killed on expiry."),
  });
}
