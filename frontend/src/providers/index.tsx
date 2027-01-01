'use client';

import { QueryProvider } from './queryProvider';
import { ThemeProvider, useTheme } from './themeProvider';
import type { ReactNode } from 'react';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <QueryProvider>{children}</QueryProvider>
    </ThemeProvider>
  );
}

export { useTheme };
