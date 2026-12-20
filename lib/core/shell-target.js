/**
 * 平台与 shell 解析 —— 不做任何子进程探测。
 * 移植自 dsh-pwshx（MIT），去除 DSH 依赖；shell 版本由配置显式给出，默认 pwsh。
 */

/** @returns {string} 'win32' | 'linux' | 'darwin' ... */
export function hostPlatform() {
  return process.platform === "win32" ? "win32" : process.platform;
}

/**
 * @param {'auto'|'pwsh'|'powershell51'|'bash'|undefined} explicit
 * @param {string} [platform]
 * @returns {'pwsh'|'powershell51'|'bash'}
 */
export function resolveShell(explicit, platform = hostPlatform()) {
  if (explicit && explicit !== "auto") return explicit;
  return platform === "win32" ? "pwsh" : "bash";
}

/** @param {string} shell */
export function isWindowsShell(shell) {
  return shell === "pwsh" || shell === "powershell51";
}
