import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants.js";

const root = fileURLToPath(new URL(".", import.meta.url));

function gitRevision(...args) {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "desconocido";
  }
}

export default function config(phase) {
  const mobileHost = process.env.EVA_MOBILE_HOST;
  const development = phase === PHASE_DEVELOPMENT_SERVER;
  const localIdentity = development
    ? `EVA ${JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version} ? Local ? ${gitRevision("rev-parse", "--abbrev-ref", "HEAD")} ? ${gitRevision("rev-parse", "--short", "HEAD")}`
    : undefined;
  return {
    turbopack: { root },
    ...(!development ? { typescript: { tsconfigPath: "tsconfig.build.json" } } : {}),
    ...(localIdentity ? { distDir: ".next-eva-dev", env: { EVA_LOCAL_IDENTITY: localIdentity } } : {}),
    async headers() {
      const headers = [{ key: "Permissions-Policy", value: "camera=(self)" }];
      return [
        ...["/employee", "/business"].map((source) => ({ source, headers })),
        {
          source: "/employee/setup",
          headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
        },
      ];
    },
    ...(phase === PHASE_DEVELOPMENT_SERVER && mobileHost ? {
      allowedDevOrigins: [mobileHost],
      async rewrites() {
        return [{ source: "/eva-api/:path*", destination: "http://127.0.0.1:8000/:path*" }];
      },
    } : {}),
  };
}
