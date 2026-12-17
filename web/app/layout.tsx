import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Remote Control Phone',
  description: 'Безопасное удалённое управление телефоном с подтверждением на устройстве.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
