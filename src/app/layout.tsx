import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "VirtualOffice — 遠端虛擬辦公室",
  description:
    "具備 3D 互動空間、虛擬辦公桌隱私控制、多媒體聊天室與 WebRTC 會議室投影的現代遠端虛擬辦公室平台",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-Hant" className="dark">
      <body className="min-h-screen bg-slate-950 text-slate-100 antialiased selection:bg-indigo-500/40 selection:text-white">
        {children}
      </body>
    </html>
  );
}
