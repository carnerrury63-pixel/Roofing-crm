import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter";
import "./globals.css";
import { PRODUCT_APPLE_ICON, PRODUCT_ICON, PRODUCT_NAME } from "@/lib/product";

export const metadata: Metadata = {
  title: PRODUCT_NAME,
  ...(PRODUCT_ICON
    ? { icons: { icon: PRODUCT_ICON, ...(PRODUCT_APPLE_ICON ? { apple: PRODUCT_APPLE_ICON } : {}) } }
    : {}),
  robots: { index: false, follow: false },
  // Added to a phone's home screen, it opens full screen like an app.
  appleWebApp: { capable: true, title: PRODUCT_NAME, statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0b1426" },
    { media: "(prefers-color-scheme: light)", color: "#3a3f47" },
  ],
  width: "device-width",
  initialScale: 1,
  // Lets the layout use the whole screen, padded around the notch and home bar.
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
