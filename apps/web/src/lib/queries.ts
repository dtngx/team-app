import type { ConfigDto, MeDto } from '@team-app/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export const meQuery = { queryKey: ['me'], queryFn: () => api<MeDto>('/api/me'), retry: false };
export const useMe = () => useQuery(meQuery);
export const configQuery = {
  queryKey: ['config'],
  queryFn: () => api<ConfigDto>('/api/config'),
  staleTime: Infinity,
};
export const useConfig = () => useQuery(configQuery);
