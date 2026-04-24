import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'MatchUp',
  description: 'Digital signage advertising platform',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ja">
      <body className="min-h-screen bg-neutral-50 text-neutral-900 antialiased">
        {children}
      </body>
    </html>
  );
}
