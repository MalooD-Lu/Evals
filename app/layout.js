import './globals.css';
import { Toaster } from 'sonner';

export const metadata = {
  title: 'Voice Agent Eval Platform',
  description: 'Label voice agent calls against a structured metric framework',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body className="antialiased">
        {children}
        <Toaster position="top-right" richColors />
      </body>
    </html>
  );
}
