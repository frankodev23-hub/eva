import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Eva Business",
    short_name: "Eva Business",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#073b31",
    icons: [
      { src: "/eva-icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/eva-icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
