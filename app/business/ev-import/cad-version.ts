export const minimumCadVersion = "2.0.4";

function segments(version: unknown) {
  if (typeof version !== "string" || !/^\d{1,5}(?:\.\d{1,5}){0,3}$/.test(version)) return null;
  const parts = version.split(".").map(Number);
  return parts.every(n => n <= 65535) ? parts : null;
}

const minimum = segments(minimumCadVersion)!;

// Protocol, coordinator and financial source checks are independent of this floor.
export function meetsCadMinimum(version: unknown): boolean {
  const parts = segments(version);
  if (!parts) return false;
  for (let i = 0; i < 4; i++) {
    const delta = (parts[i] ?? 0) - (minimum[i] ?? 0);
    if (delta !== 0) return delta > 0;
  }
  return true;
}
