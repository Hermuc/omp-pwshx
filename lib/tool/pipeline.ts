/**
 * 执行流水线：validate → fix → check → gate → encode → run。
 * 只依赖 core/ 与 omp/exec，不碰工具注册，方便单测与复用。
 */

import { statSync } from "node:fs";
import { resolve } from "node:path";
import { fix } from "../core/fixer.js";
import { check, formatHits } from "../core/pscheck.js";
import { filterChecks } from "../core/checkgate.js";
import { executionGate } from "../core/danger-gate.js";
import { runScript, type PiRunner } from "../omp/exec.ts";
import { REFUSED_BASE } from "./schema.ts";
import type { PluginConfig } from "../config.ts";

export interface PipelineArgs {
  script?: unknown;
  description?: unknown;
  workdir?: unknown;
  timeoutMs?: unknown;
}

/**
 * 校验工具参数；不合法抛出 Error，合法则返回收窄后的字段。
 */
export function validateArgs(args: PipelineArgs | undefined): { script: string; description: string } {
  const violations: string[] = [];
  const script = typeof args?.script === "string" && args.script.trim().length > 0 ? args.script : undefined;
  const description =
    typeof args?.description === "string" && args.description.trim().length > 0 ? args.description : undefined;
  if (script === undefined) violations.push("pwsh_safe needs a non-empty string script");
  if (description === undefined) violations.push("pwsh_safe needs a non-empty string description");
  if (script === undefined || description === undefined) throw new Error(violations.join("; "));
  return { script, description };
}

/**
 * 解析 workdir：相对路径基于会话 cwd 解析。
 */
export function resolveWorkdir(workdir: unknown, cwd: unknown): string | undefined {
  if (typeof workdir !== "string" || workdir.length === 0) return typeof cwd === "string" ? cwd : undefined;
  if (/^[a-zA-Z]:[\\/]/.test(workdir) || workdir.startsWith("\\\\")) return workdir;
  if (typeof cwd !== "string" || cwd.length === 0) return workdir;
  return resolve(cwd, workdir);
}

/** 把命中规则压成给模型看的精简结构。 */
function toCheck(r: { id: string; title: string; fix: string }) {
  return { id: r.id, title: r.title, fix: r.fix };
}

export interface RuntimeRef {
  pwshPath: string;
  cwd?: string;
  signal?: AbortSignal;
}

/**
 * 跑完整流水线。
 */
export async function executePipeline(
  pi: PiRunner,
  args: PipelineArgs,
  ctx: { cwd?: unknown } | undefined,
  config: PluginConfig,
  runtime: RuntimeRef,
) {
  const { script } = validateArgs(args);
  const timeoutMs =
    typeof args.timeoutMs === "number" && Number.isFinite(args.timeoutMs) && args.timeoutMs > 0
      ? Math.floor(args.timeoutMs)
      : config.timeoutMs;

  // ① 前置修复
  const fx = fix(script, { platform: "win32", shell: "pwsh", level: config.fixLevel });

  // ② 坑位静态检查（阻断级直接拒绝，绝不执行）
  let advisory = [];
  if (config.checkMode !== "off") {
    const chk = check(fx.fixed);
    const applicable = filterChecks(chk.all, "pwsh");
    const blocking = applicable.filter((r) => r.severity === "blocking");
    advisory = applicable.filter((r) => r.severity === "advisory");
    if (config.checkMode === "block" && blocking.length > 0) {
      return {
        ...REFUSED_BASE,
        refusalReason:
          "blocking PowerShell pitfall(s) detected — not executed. Apply the suggested fix and retry:\n" +
          formatHits(blocking, "zh"),
        fixes: fx.fixes,
        warnings: fx.warnings,
        checks: blocking.map(toCheck),
      };
    }
  }

  // ③ 危险命令闸（防止被修复「洗白」后执行破坏性命令）
  const gate = executionGate(fx.fixed);
  if (gate !== null) {
    return {
      ...REFUSED_BASE,
      refusalReason: "dangerous command — refused auto-execution: " + gate,
      fixes: fx.fixes,
      warnings: fx.warnings,
      checks: advisory.map(toCheck),
    };
  }

  // ④ 执行目录：workdir 必须真实存在，否则 spawn 会报误导性的 ENOENT
  const cwd = runtime.cwd ?? (typeof ctx?.cwd === "string" ? ctx.cwd : undefined);
  const workdir = resolveWorkdir(args.workdir, cwd);
  if (workdir !== undefined) {
    let isDir = false;
    try {
      isDir = statSync(workdir).isDirectory();
    } catch {
      isDir = false;
    }
    if (!isDir) throw new Error(`pwsh_safe workdir does not exist or is not a directory: ${workdir}`);
  }

  // 审计字段先算好
  const fixedScript = fx.changed
    ? fx.fixed.length > 4000
      ? fx.fixed.slice(0, 4000) + "\n…[truncated at 4000 chars]"
      : fx.fixed
    : undefined;
  const base = {
    cwd: workdir ?? "",
    refused: false,
    fixes: fx.fixes,
    warnings: fx.warnings,
    checks: advisory.map(toCheck),
    ...(fixedScript === undefined ? {} : { fixedScript }),
  };

  // ⑤ 执行
  const result = await runScript(pi, {
    pwshPath: runtime.pwshPath,
    script: fx.fixed,
    cwd: workdir,
    timeoutMs,
    signal: runtime.signal,
    maxEncodedChars: config.maxEncodedChars,
  });

  if (result.aborted && !result.timedOut) {
    const err = new Error("tool call aborted");
    err.name = "AbortError";
    throw err;
  }

  // PowerShell non-terminating errors do not change the process exit code: a script can print
  // an error and still exit 0. Surface that so the model does not treat it as success.
  const hadErrors = result.exitCode === 0 && (result.stderr?.text ?? "").trim().length > 0;

  return {
    ...result,
    ...base,
    ...(hadErrors ? { hadErrors } : {}),
  };
}
