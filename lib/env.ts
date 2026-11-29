import fs from "node:fs";
import path from "node:path";

/**
 * Read a variable from process.env, falling back to THIS project's .env.local.
 * (tsx scripts don't get Next.js env loading.) Never reads env files from other folders.
 */
export function getEnv(name: string): string | undefined {
  const fromProcess = process.env[name]?.trim();
  if (fromProcess) return fromProcess;
  const envFile = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envFile)) return undefined;
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && m[1] === name) {
      const v = m[2].replace(/^["']|["']$/g, "").trim();
      return v || undefined;
    }
  }
  return undefined;
}
