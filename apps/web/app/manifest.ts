import type { MetadataRoute } from "next";
import { PRODUCT_NAME } from "@/lib/product";

/** Lets phones install the web app to the home screen, where it opens full screen like an app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: PRODUCT_NAME,
    short_name: PRODUCT_NAME.length > 12 ? "CRM" : PRODUCT_NAME,
    start_url: "/",
    display: "standalone",
    background_color: "#0b1426",
    theme_color: "#0b1426",
    icons: [
      { src: "/icon", sizes: "512x512", type: "image/png" },
      { src: "/apple-icon", sizes: "180x180", type: "image/png" },
    ],
  };
}
