import type { Metadata } from "next";
import "./globals.css";
import { Providers } from "@/components/Providers";
import { Navbar } from "@/components/Navbar";

export const metadata: Metadata = {
  title: "OPNfi — Fixed-Rate Yield on OPN Chain",
  description:
    "Yield tokenization, fixed-rate primitives and a PT/SY AMM for OPN Chain.",
};

const FONT = "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap";

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link rel="stylesheet" href={FONT} />
      </head>
      <body>
        <Providers>
          <Navbar />
          <div className="container">{children}</div>
        </Providers>
      </body>
    </html>
  );
}
