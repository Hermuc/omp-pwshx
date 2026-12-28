/**
 * PowerShell 7 探测与版本读取。
 * 纯 Node 实现（statSync / lstatSync 与 PATH 扫描），不依赖宿主服务，便于单测与移植。
 */

import { lstatSync, statSync } from "node:fs";
import { join } from "node:path";

const MINIMUM_MAJOR = 7;

export interface RuntimeInfo {
  path: string;
  source: string;
  version: string | undefined;
  major: number | undefined;
  usable: boolean;
}

/** pi.exec 的最小形状：只依赖实际用到的字段，便于单测与移植。 */
export interface PiExec {
  exec(
    cmd: string,
    args: string[],
    opts?: { signal?: AbortSignal },
  ): Promise<{ code?: number | null; stdout?: string; stderr?: string; killed?: boolean }>;
}

function pathCandidates(env = process.env) {
  const out = [];
  const push = (p) => {
    if (typeof p === "string" && p.length > 0 && !out.includes(p)) out.push(p);
  };
  const localAppData = env.LOCALAPPDATA ?? "";
  const programFiles = env.ProgramFiles ?? "C:\\Program Files";
  const userProfile = env.USERPROFILE ?? "";
  push(join(programFiles, "PowerShell", "7", "pwsh.exe"));
  push(join(localAppData, "Microsoft", "WindowsApps", "Microsoft.PowerShell_8wekyb3d8bbwe", "pwsh.exe"));
  push(join(userProfile, "scoop", "apps", "pwsh", "current", "pwsh.exe"));
  push(join(programFiles, "PowerShell", "7-preview", "pwsh.exe"));
  const pathVar = env.PATH ?? env.Path ?? "";
  for (const dir of pathVar.split(";")) {
    const d = dir.trim();
    if (d.length > 0) push(join(d, "pwsh.exe"));
  }
  return out;
}

/**
 * 解析可用的 pwsh.exe 路径。
 * @param {string} [overridePath]
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {{ path: string | undefined, source: string }}
 */
export function resolvePwshPath(overridePath, env = process.env) {
  const fileExists = (p) => {
    try {
      return statSync(p).isFile();
    } catch {
      // Windows App Execution Aliases (the MSIX pwsh stub in
      // %LOCALAPPDATA%\Microsoft\WindowsApps) are zero-byte reparse points
      // whose stat can fail (EACCES) although the path is executable. lstat
      // still sees the link itself, so accept it here; probeVersion() then
      // verifies the binary actually runs.
      try {
        return lstatSync(p).isSymbolicLink();
      } catch {
        return false;
      }
    }
  };
  if (typeof overridePath === "string" && overridePath.trim().length > 0) {
    if (fileExists(overridePath)) return { path: overridePath, source: "override" };
  }
  for (const candidate of pathCandidates(env)) {
    if (fileExists(candidate)) return { path: candidate, source: "auto" };
  }
  return { path: undefined, source: "none" };
}

/**
 * 读取 PowerShell 主版本号（通过 -EncodedCommand，避免参数转义问题）。
 */
export async function probeVersion(
  pi: PiExec,
  pwshPath: string,
  opts: { timeoutMs?: number } = {},
): Promise<{ version: string | undefined; major: number | undefined }> {
  const timeoutMs = opts.timeoutMs ?? 8000;
  const script = "$PSVersionTable.PSVersion.ToString()";
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const res = await pi.exec(pwshPath, ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], {
      signal: controller.signal,
    });
    if (timedOut) return { version: undefined, major: undefined };
    if (res?.killed) return { version: undefined, major: undefined };
    const text = String(res?.stdout ?? "");
    const m = /^\s*(\d+(?:\.\d+){0,3}(?:-[0-9A-Za-z.]+)?)\s*$/mu.exec(text);
    if (!m) return { version: undefined, major: undefined };
    const major = Number(m[1].split(".")[0]);
    return { version: m[1], major: Number.isFinite(major) ? major : undefined };
  } catch {
    return { version: undefined, major: undefined };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 探测可用运行时；未找到时返回 undefined。
 */
export async function detectRuntime(
  pi: PiExec,
  config: { overridePath?: string } = {},
): Promise<RuntimeInfo | undefined> {
  const { path, source } = resolvePwshPath(config.overridePath);
  if (path === undefined) return undefined;
  const { version, major } = await probeVersion(pi, path);
  const usable = major !== undefined && major >= MINIMUM_MAJOR;
  return { path, source, version, major, usable };
}
