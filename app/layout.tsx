import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Suspense } from "react";
import { StoreScrollMotion } from "./store-scroll-motion";
import "./globals.css";
import "./laptop-image-framing.css";
import "./storefront-responsive.css";
import "./store-pages.css";
import "./store-motion.css";
import "./laptop-experience.css";
import "./store-theme.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "iPro Technologies | Used Laptops in Bangalore",
  icons: {icon:{url:"/ipro-technologies-logo.webp",type:"image/webp"}},
  description: "Browse used laptops, desktops, monitors and accessories in Bangalore. Compare prices, specifications and listed availability.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      data-scroll-behavior="smooth"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {children}
        <Suspense fallback={null}><StoreScrollMotion /></Suspense>
      </body>
    </html>
  );
}
