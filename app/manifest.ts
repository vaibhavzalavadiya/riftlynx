import type { MetadataRoute } from "next";
import { brand } from "@/lib/brand";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: brand.title,
    short_name: brand.name,
    description: brand.description,
    start_url: "/",
    display: "standalone",
    background_color: brand.background,
    theme_color: brand.background,
    icons: [
      { src: "/riftowl-192.png", sizes: "192x192", type: "image/png" },
      { src: "/riftowl-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
