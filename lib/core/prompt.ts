/**
 * 给模型的 systemPrompt 段。
 * 段落内容只描述 pwsh_safe 的增量能力，不重复 bash 的通用说明。
 */

export function promptText() {
  return (
    "pwsh_safe is a PowerShell execution tool on Windows. It adds two guarantees over running pwsh directly: " +
    "(1) the script is auto-fixed for common Bash-isms before it runs " +
    "(ls -la -> Get-ChildItem -Force, export X=Y -> $env:X=Y, /dev/null -> $null, CRLF / pasted prompts / " +
    "backslash line-continuations), and (2) it is sent as UTF-8 base64 inside a pure-ASCII ScriptBlock template, so quotes, $, " +
    "backslashes, newlines and CJK text need no escaping. Read the [auto-fix] lines in the result to see what " +
    "changed; blocking pitfalls are refused with a fix suggestion instead of running."
  );
}
