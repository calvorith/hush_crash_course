import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Hush Crash Course — medical school resources that actually fit your timetable',
  description:
    'Curated crash course notes and question banks for MB2, MB3 and MB4. Subscribe monthly, get instant Google Drive access.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
