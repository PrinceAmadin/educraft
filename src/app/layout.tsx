import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { Providers } from "@/app/providers";
import { APP_NAME, BRAND_NAME } from "@/lib/constants";
import { siteUrl } from "@/lib/site-url";
import "./globals.css";

// The fonts are self-hosted (public/fonts, the Google Fonts files, OFL) since
// 8 Dec 2026: Vercel's build machines were handed extension-less Google Fonts
// links (`font?kit=…`) that next/font/google 14.2 cannot read, which failed
// every deploy. Nothing here calls Google any more.

const inter = localFont({
  src: "../../public/fonts/inter-latin-normal.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-inter",
  display: "swap",
});

// Inter's `latin-ext` file carries the naira sign (U+20A6). Its own family,
// limited to its range, sits first in every stack (tailwind.config.ts), so the
// browser only downloads it when a page actually uses one of its characters.
// No metric fallback: that would catch every other character.
const interExt = localFont({
  src: "../../public/fonts/inter-latin-ext-normal.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-inter-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF",
    },
  ],
});

// JetBrains Mono has no naira glyph. Its generated metric fallback is a local
// Arial, which would catch every "₦" and draw it heavy beside the mono digits,
// so it's switched off and the Tailwind mono stack hands the glyph to Inter.
const jetbrainsMono = localFont({
  src: "../../public/fonts/jetbrains-mono-latin-normal.woff2",
  variable: "--font-jetbrains-mono",
  weight: "500 600",
  style: "normal",
  display: "swap",
  adjustFontFallback: false,
});

/* Editorial accent — italic only, used on single emphasised words */
const instrumentSerif = localFont({
  src: [
    { path: "../../public/fonts/instrument-serif-latin-normal.woff2", weight: "400", style: "normal" },
    { path: "../../public/fonts/instrument-serif-latin-italic.woff2", weight: "400", style: "italic" },
  ],
  variable: "--font-instrument-serif",
  display: "swap",
});

/* Display face. Set at the two weights the type scale actually uses —
   500 for the quiet headline variant, 600 for statement type. A tight
   grotesk survives the -0.045em tracking the display scale applies. */
const interTight = localFont({
  src: "../../public/fonts/inter-tight-latin-normal.woff2",
  variable: "--font-display",
  weight: "500 600",
  style: "normal",
  display: "swap",
});

export const metadata: Metadata = {
  // Resolves relative asset URLs (the OG/Twitter image, if one's added later)
  // to an absolute one. Without this Next.js warns at build time and falls
  // back to localhost, which is never reachable by a link-preview crawler.
  // Override with NEXT_PUBLIC_SITE_URL once a custom domain is attached.
  metadataBase: new URL(siteUrl()),
  title: {
    default: `${BRAND_NAME} — Academic work, done properly`,
    template: `%s · ${APP_NAME}`,
  },
  description:
    "Final year projects, seminar reports, defence decks and IT reports — researched, written and quality-checked by specialists, for university students across Nigeria.",
  icons: {
    icon: [
      { url: "/icons/icon.svg", type: "image/svg+xml" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    // Opaque on purpose: iOS paints transparent icon pixels black.
    apple: "/icons/apple-touch-icon.png",
  },
  appleWebApp: { capable: true, title: "EduCraft", statusBarStyle: "default" },
  openGraph: {
    title: BRAND_NAME,
    description: "Academic work, done properly.",
    type: "website",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FFFFFF" },
    { media: "(prefers-color-scheme: dark)", color: "#0B1120" },
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // Light is the default theme, so the server HTML carries no theme class —
    // next-themes' inline script adds `dark` before paint for readers who chose it.
    <html
      lang="en"
      suppressHydrationWarning
      className={`${inter.variable} ${interExt.variable} ${jetbrainsMono.variable} ${interTight.variable} ${instrumentSerif.variable}`}
    >
      <body className="min-h-screen bg-background font-sans text-foreground">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
