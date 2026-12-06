'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authApi, type User, type LoginRequest } from '@/lib/apiClient';
import { useRouter } from 'next/navigation';

export function useLogin() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ identifier, password }: LoginRequest) => {
      if (!identifier) throw new Error('Identifier is required');
      return authApi.login(identifier, password);
    },
    onSuccess: (response) => {
      queryClient.setQueryData(['user'], response.user);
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

  return { user: user ?? null, isLoading, error: error };
}

export function useRequireAuth(allowedRoles?: ('ADMIN' | 'DOCTOR' | 'CAREGIVER' | 'PATIENT')[]) {
  const { user, isLoading, error } = useCurrentUser();
  const router = useRouter();

  const userRole = user?.role;
  const hasAccess = allowedRoles ? (userRole ? allowedRoles.includes(userRole) : false) : !!user;

  if (!isLoading && (!user || !hasAccess)) {
    router.push('/unauthorized');
  }

  return { user, isLoading, error, hasAccess };
}