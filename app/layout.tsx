import type { Metadata } from "next";
import Navbar from "@/components/Navbar";
import "./main.scss";

export const metadata: Metadata = {
  title: "Tower",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-bs-theme="dark">
      <body>
        <Navbar />
        {children}
      </body>
    </html>
  );
}
