import { PHASE_DEVELOPMENT_SERVER } from "next/constants.js";

export default function config(phase) {
  const mobileHost = process.env.EVA_MOBILE_HOST;
  return {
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
