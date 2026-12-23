import type { MetadataRoute } from "next";
import { PRODUCT_NAME } from "@/lib/product";

/** Lets phones install the web app to the home screen, where it opens full screen like an app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: PRODUCT_NAME,
    short_name: "Generations",
    start_url: "/",
    display: "standalone",
    background_color: "#000000",
    theme_color: "#000000",
    icons: [
      { src: "/generations-icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/generations-icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/generations-icon-180.png", sizes: "180x180", type: "image/png" },
    ],
  };
}
