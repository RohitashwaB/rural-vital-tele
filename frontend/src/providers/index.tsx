'use client';

import { AuthProvider, useAuth } from './authProvider';
import { QueryProvider } from './queryProvider';
import { ThemeProvider, useTheme } from './themeProvider';
import type { ReactNode } from 'react';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <AuthProvider>
        <QueryProvider>{children}</QueryProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

export { useAuth, useTheme };
