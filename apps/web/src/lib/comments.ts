import type { CommentDto, NotificationDto, RefOptionDto } from '@team-app/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { toast } from './toast';

const keys = {
  comments: (pageId: string) => ['comments', pageId] as const,
  mentionable: (pageId: string) => ['mentionable', pageId] as const,
  notifications: ['notifications'] as const,
};

export const useComments = (pageId: string) =>
  useQuery({
    queryKey: keys.comments(pageId),
    queryFn: () => api<CommentDto[]>(`/api/pages/${pageId}/comments`),
    refetchInterval: 20_000,
  });

export const useMentionable = (pageId: string, enabled: boolean) =>
  useQuery({
    queryKey: keys.mentionable(pageId),
    queryFn: () => api<RefOptionDto[]>(`/api/pages/${pageId}/mentionable`),
    enabled,
    staleTime: 60_000,
  });

export function useCommentActions(pageId: string) {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: keys.comments(pageId) });
  const onError = (e: Error) => toast(e.message);
  return {
    add: useMutation({
      mutationFn: (body: string) =>
        api(`/api/pages/${pageId}/comments`, { method: 'POST', body: { body } }),
      onError,
      onSettled: refresh,
    }),
    edit: useMutation({
      mutationFn: ({ id, body }: { id: string; body: string }) =>
        api(`/api/comments/${id}`, { method: 'PATCH', body: { body } }),
      onError,
      onSettled: refresh,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`/api/comments/${id}`, { method: 'DELETE' }),
      onError,
      onSettled: refresh,
    }),
  };
}

export const useNotifications = () =>
  useQuery({
    queryKey: keys.notifications,
    queryFn: () => api<NotificationDto[]>('/api/notifications'),
    refetchInterval: 30_000,
  });

export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids?: string[]) =>
      api('/api/notifications/read', { method: 'POST', body: ids ? { ids } : {} }),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.notifications }),
  });
}
