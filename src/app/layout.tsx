import type { Metadata } from "next";
import { Fraunces, IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import { Nav } from "@/components/Nav";
import { SmoothScroll } from "@/components/SmoothScroll";
import { TimeOfDayController } from "@/components/TimeOfDayController";
import { LOADING_SCRIPT } from "@/lib/loadingVeil";
import { VIEW_RESTORE_SCRIPT } from "@/lib/scene/viewMode";
import { TOD_RESTORE_SCRIPT } from "@/lib/todRestore";
import "lenis/dist/lenis.css";
import "./globals.css";

const fraunces = Fraunces({
  variable: "--font-display",
  subsets: ["latin"],
  display: "swap",
});

const plexSans = IBM_Plex_Sans({
  variable: "--font-sans",
  subsets: ["latin"],
  display: "swap",
});

const plexMono = IBM_Plex_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  weight: ["400", "500"],
  display: "swap",
});

const SITE_TITLE = "Jason Chen — Robotics engineer";

export const metadata: Metadata = {
  // Production URL. Update if a custom domain is added later.
  metadataBase: new URL("https://nishuy52.vercel.app"),
  title: {
    default: SITE_TITLE,
    template: "%s · Jason Chen",
  },
  description:
    "Jason Chen — robotics engineer. Computer Engineering at NUS College. Projects in ROS 2, autonomous robots and embedded systems.",
  // OG image arrives in phase 8.
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning: the inline scripts set the time-of-day
    // variables on <html>'s style and its data-journey attribute before
    // hydration (this element only; children are still checked).
    <html
      lang="en"
      className={`${fraunces.variable} ${plexSans.variable} ${plexMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: `${TOD_RESTORE_SCRIPT}${VIEW_RESTORE_SCRIPT};${LOADING_SCRIPT};` }} />
      </head>
      <body>
        <a href="#main" className="skip-link">
          Skip to content
        </a>
        <Nav />
        <TimeOfDayController />
        <SmoothScroll />
        <main id="main" tabIndex={-1}>
          {children}
        </main>
        <Analytics />
      </body>
    </html>
  );
}
