'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authApi, apiClient, type User, type LoginRequest } from '@/lib/apiClient';
import { useRouter } from 'next/navigation';
import { useCallback } from 'react';

export function useLogin() {
  const router = useRouter();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ email, password }: LoginRequest) => authApi.login(email, password),
    onSuccess: (response) => {
      queryClient.setQueryData(['user'], response.user);
      const defaultRoute = response.user.role === 'ADMIN' ? '/admin' : '/doctor';
      router.push(defaultRoute);
      router.refresh();
    },
  });
}

export function useLogout() {
  const router = useRouter();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => authApi.logout(),
    onSuccess: () => {
      queryClient.clear();
      router.push('/login');
      router.refresh();
    },
  });
}

export function useCurrentUser(): { user: User | null; isLoading: boolean; error: Error | null } {
  const { data: user, isLoading, error } = useQuery({
    queryKey: ['user'],
    queryFn: () => authApi.getCurrentUser(),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  return { user: user ?? null, isLoading, error: error as Error | null };
}

export function useRequireAuth(allowedRoles?: ('ADMIN' | 'DOCTOR')[]) {
  const { user, isLoading, error } = useCurrentUser();
  const router = useRouter();

  const userRole = user?.role;
  const hasAccess = allowedRoles ? (userRole ? allowedRoles.includes(userRole) : false) : !!user;

  if (!isLoading && (!user || !hasAccess)) {
    router.push('/unauthorized');
  }

  return { user, isLoading, error, hasAccess };
}