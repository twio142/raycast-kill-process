import { execFile } from "child_process";
import { isWindows } from "./platform";

/** What the detail panel shows beyond the list row. Each field is unset when it could not be read. */
export type ProcessDetails = {
  /** The full command line, arguments included. */
  command?: string;
  /** The account the process runs as. */
  user?: string;
  startedAt?: Date;
};

const EXEC_OPTIONS = { maxBuffer: 4 * 1024 * 1024, windowsHide: true, encoding: "utf8" as const };
/** Same reason as in platform.ts: readable non-ASCII names and an English `lstart`. */
const MAC_PS_ENV = { LC_ALL: "en_US.UTF-8" };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Parses `ps -ww -o user=,lstart=,command=` for one process. `lstart` is always five fields,
 * e.g. `Tue Dec  8 09:41:02 2026`, in local time; the command is the rest of the line.
 */
export function parseMacProcessDetails(stdout: string): ProcessDetails | undefined {
  const line = stdout.split("\n").find((item) => item.trim() !== "");
  if (!line) {
    return undefined;
  }
  const match = line.match(/^\s*(\S+)\s+\w{3}\s+(\w{3})\s+(\d{1,2})\s+(\d{1,2}):(\d{2}):(\d{2})\s+(\d{4})\s+(.*)$/);
  if (!match) {
    return undefined;
  }
  const [, user, monthName, day, hours, minutes, seconds, year, command] = match;
  const month = MONTHS.indexOf(monthName);
  const startedAt = month < 0 ? undefined : new Date(+year, month, +day, +hours, +minutes, +seconds);
  return { user, startedAt, command: command.trim() || undefined };
}

type WindowsDetailsJson = { c?: string | null; u?: string | null; s?: string | null };

/** Parses the JSON written by the PowerShell script below. */
export function parseWindowsProcessDetails(stdout: string): ProcessDetails | undefined {
  const trimmed = stdout.trim();
  if (!trimmed || trimmed === "null") {
    return undefined;
  }
  const json = JSON.parse(trimmed) as WindowsDetailsJson;
  const startedAt = json.s ? new Date(json.s) : undefined;
  return {
    command: json.c?.trim() || undefined,
    user: json.u?.trim() || undefined,
    startedAt: startedAt && !Number.isNaN(startedAt.getTime()) ? startedAt : undefined,
  };
}

function buildWindowsScript(processId: number): string {
  return `
$ErrorActionPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { }
$p = Get-CimInstance Win32_Process -Filter "ProcessId = ${processId}"
if ($null -eq $p) { 'null'; exit 0 }
$user = $null
try {
  $owner = Invoke-CimMethod -InputObject $p -MethodName GetOwner
  if ($owner.User) { $user = if ($owner.Domain) { "$($owner.Domain)\\$($owner.User)" } else { $owner.User } }
} catch { }
$started = $null
if ($p.CreationDate) { $started = $p.CreationDate.ToUniversalTime().ToString('o') }
@{ c = $p.CommandLine; u = $user; s = $started } | ConvertTo-Json -Compress
`;
}

function run(executable: string, args: string[], env?: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    const options = env ? { ...EXEC_OPTIONS, env: { ...process.env, ...env } } : EXEC_OPTIONS;
    execFile(executable, args, options, (error, stdout) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(stdout);
    });
  });
}

/**
 * Reads the full command line, owner and start time of one process. Resolves to undefined
 * when the process is gone. Run on demand for the selected row only: the regular refresh
 * stays a single cheap `ps`.
 */
export async function fetchProcessDetails(processId: number): Promise<ProcessDetails | undefined> {
  if (!Number.isInteger(processId) || processId < 0) {
    return undefined;
  }
  if (isWindows) {
    const script = buildWindowsScript(processId);
    const stdout = await run("powershell", [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-EncodedCommand",
      Buffer.from(script, "utf16le").toString("base64"),
    ]);
    return parseWindowsProcessDetails(stdout);
  }
  try {
    const stdout = await run("ps", ["-ww", "-p", String(processId), "-o", "user=,lstart=,command="], MAC_PS_ENV);
    return parseMacProcessDetails(stdout);
  } catch {
    // `ps -p` exits with 1 when the process no longer exists.
    return undefined;
  }
}

/** Elapsed time as its two largest units, e.g. `3d 4h`, `5h 12m`, `7m 3s`. */
export function formatElapsed(milliseconds: number): string {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) {
    return "0s";
  }
  const totalSeconds = Math.floor(milliseconds / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) {
    return `${days}d ${hours}h`;
  }
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds}s`;
  }
  return `${seconds}s`;
}

/**
 * `text` as inline code, which wraps like a normal line where a code block would not. The
 * delimiter is one backtick longer than any run inside, and padded when `text` starts or ends
 * with a backtick, so the content stays verbatim. Line breaks become spaces, as in any span.
 */
export function toInlineCode(text: string): string {
  const flat = text.replace(/\r?\n/g, " ");
  const longestRun = Math.max(0, ...(flat.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longestRun + 1);
  const padding = flat.startsWith("`") || flat.endsWith("`") ? " " : "";
  return `${fence}${padding}${flat}${padding}${fence}`;
}
