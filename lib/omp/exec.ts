/**
 * omp 执行适配层：唯一与宿主 pi.exec 耦合的地方。
 * 输入：pwsh 路径、脚本明文、cwd、timeoutMs、signal。
 * 输出：归一化的 { exitCode, signal, timedOut, aborted, stdout, stderr }。
 */

const DEFAULT_MAX_ENCODED_CHARS = 24000;

/**
 * 纯 ASCII 模板：先固定 UTF-8 控制台编码，再把 UTF-8 base64 脚本解码成 ScriptBlock 执行。
 * 脚本内容只出现在 base64 载荷里，模板本身不含任何用户输入；
 * ScriptBlock 方式能保留 `param(...)` / `using` / `#Requires` 等脚本级语句。
 */
function buildRunnerCommand(payload: string): string {
  return (
    "[Console]::OutputEncoding=[Text.Encoding]::UTF8; $OutputEncoding=[Text.Encoding]::UTF8; " +
    "& ([ScriptBlock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" +
    payload +
    "')))); " +
    "if ($LASTEXITCODE) { exit $LASTEXITCODE }"
  );
}

/**
 * 把脚本编码成可直接交给 pwsh -Command 的纯 ASCII 命令串。
 * 超过上限时抛错，绝不静默截断。
 * @param {string} script
 * @param {{ maxChars?: number }} [opts]
 * @returns {{ command: string }}
 */
export function encodeScript(script: string, opts: { maxChars?: number } = {}): { command: string } {
  const maxChars = opts.maxChars ?? DEFAULT_MAX_ENCODED_CHARS;
  const payload = Buffer.from(script, "utf8").toString("base64");
  const command = buildRunnerCommand(payload);
  if (command.length > maxChars) {
    throw new Error(
      `pwsh_safe script too large: encoded command is ${command.length} chars, limit is ${maxChars}. Split the script into smaller calls.`,
    );
  }
  return { command };
}

export interface ExecResult {
  code?: number | null;
  exitCode?: number | null;
  signal?: string | null;
  stdout?: string;
  stderr?: string;
  killed?: boolean;
  timedOut?: boolean;
  truncated?: boolean;
}

export interface NormalizedResult {
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  aborted: boolean;
  stdout: { text: string; truncated: boolean };
  stderr: { text: string; truncated: boolean };
}

/**
 * 归一化 pi.exec 的返回值。
 */
export function normalizeExecResult(res: ExecResult | undefined, timedOut: boolean): NormalizedResult {
  const r = res ?? {};
  const stdout = typeof r.stdout === "string" ? r.stdout : "";
  const stderr = typeof r.stderr === "string" ? r.stderr : "";
  const exitCode = typeof r.code === "number" ? r.code : typeof r.exitCode === "number" ? r.exitCode : null;
  return {
    exitCode,
    signal: typeof r.signal === "string" ? r.signal : null,
    timedOut: timedOut === true || r.timedOut === true,
    aborted: r.killed === true && timedOut !== true,
    stdout: { text: stdout, truncated: r.truncated === true },
    stderr: { text: stderr, truncated: false },
  };
}

export interface RunRequest {
  pwshPath: string;
  script: string;
  cwd?: string;
  timeoutMs: number;
  signal?: AbortSignal;
  maxEncodedChars?: number;
}

export interface PiRunner {
  exec(
    cmd: string,
    args: string[],
    opts?: { cwd?: string; signal?: AbortSignal },
  ): Promise<ExecResult>;
}

/**
 * 通过 pi.exec 运行一段 PowerShell 脚本。
 */
export async function runScript(pi: PiRunner, req: RunRequest): Promise<NormalizedResult> {
  const { command } = encodeScript(req.script, { maxChars: req.maxEncodedChars });
  const args = ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command];

  let timedOut = false;
  let externallyAborted = false;
  const controller = new AbortController();
  const onExternalAbort = () => {
    externallyAborted = true;
    controller.abort();
  };
  if (req.signal !== undefined) {
    if (req.signal.aborted) externallyAborted = true;
    else req.signal.addEventListener("abort", onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, req.timeoutMs);

  try {
    const res = await pi.exec(req.pwshPath, args, {
      cwd: req.cwd,
      signal: controller.signal,
    });
    const normalized = normalizeExecResult(res, timedOut);
    return externallyAborted ? { ...normalized, aborted: true } : normalized;
  } catch (error) {
    if (timedOut) {
      return {
        exitCode: null,
        signal: null,
        timedOut: true,
        aborted: false,
        stdout: { text: "", truncated: false },
        stderr: { text: String(error?.message ?? error), truncated: false },
      };
    }
    if (externallyAborted) {
      return {
        exitCode: null,
        signal: null,
        timedOut: false,
        aborted: true,
        stdout: { text: "", truncated: false },
        stderr: { text: "", truncated: false },
      };
    }
    throw error;
  } finally {
    clearTimeout(timer);
    if (req.signal !== undefined) req.signal.removeEventListener("abort", onExternalAbort);
  }
}
