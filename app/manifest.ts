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
      { src: "/riftlynx-192.png", sizes: "192x192", type: "image/png" },
      { src: "/riftlynx-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
