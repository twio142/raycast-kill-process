import { execFile } from "child_process";
import { isWindows } from "./platform";

export type MemoryStatus = {
  /**
   * The kernel's system-wide free memory percentage: the same figure `memory_pressure` prints
   * as "System-wide memory free percentage" (both read xnu's `memorystatus_level`).
   */
  freePercent?: number;
  /** Activity Monitor's pressure colour, from `kern.memorystatus_vm_pressure_level`. */
  pressure?: "normal" | "warning" | "critical";
};

const PRESSURE_LEVELS: Record<number, MemoryStatus["pressure"]> = { 1: "normal", 2: "warning", 4: "critical" };

export const PRESSURE_EMOJI: Record<NonNullable<MemoryStatus["pressure"]>, string> = {
  normal: "🟢",
  warning: "🟠",
  critical: "🔴",
};

/**
 * Reads both values in one `sysctl` call on macOS. Resolves to an empty status on Windows or when
 * they cannot be read, so the caller just leaves them out.
 */
export function fetchMemoryStatus(): Promise<MemoryStatus> {
  if (isWindows) {
    return Promise.resolve({});
  }

  return new Promise((resolve) => {
    execFile(
      "/usr/sbin/sysctl",
      ["kern.memorystatus_level", "kern.memorystatus_vm_pressure_level"],
      { encoding: "utf8" },
      (_error, stdout) => {
        // sysctl prints the names it could read even when another fails, so match each by name.
        const read = (name: string) => {
          const match = new RegExp(`^${name.replace(/\./g, "\\.")}: (\\d+)$`, "m").exec(stdout ?? "");
          return match ? parseInt(match[1], 10) : undefined;
        };
        const level = read("kern.memorystatus_level");
        const pressureLevel = read("kern.memorystatus_vm_pressure_level");
        resolve({
          freePercent: level !== undefined && level <= 100 ? level : undefined,
          pressure: pressureLevel === undefined ? undefined : PRESSURE_LEVELS[pressureLevel],
        });
      },
    );
  });
}
