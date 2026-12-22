'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authApi, type User, type LoginRequest } from '@/lib/apiClient';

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
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => authApi.logout(),
    onSuccess: () => {
      queryClient.clear();
      if (typeof window !== 'undefined') {
        window.localStorage.removeItem('rv_user');
        window.localStorage.removeItem('rv_access_token');
        window.location.replace('/login');
      }
    },
  });
}

export function useCurrentUser(): { user: User | null; isLoading: boolean; error: Error | null } {
  const { data: user, isLoading, error } = useQuery({
    queryKey: ['user'],
    queryFn: () => authApi.fetchCurrentUser(),
    initialData: () => authApi.getCurrentUser() ?? undefined,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  return { user: user ?? null, isLoading, error: error };
}

export function useRequireAuth(allowedRoles?: ('ADMIN' | 'DOCTOR' | 'CAREGIVER' | 'PATIENT')[]) {
  const { user, isLoading, error } = useCurrentUser();

  const userRole = user?.role;
  const hasAccess = allowedRoles ? (userRole ? allowedRoles.includes(userRole) : false) : !!user;

  return { user, isLoading, error, hasAccess };
}