import type { BookingDto, BookingInput, ResourceDto, ResourceKind } from '@team-app/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { toast } from './toast';

const keys = {
  all: ['rooms'] as const,
  resources: ['rooms', 'resources'] as const,
  bookings: (from: string, to: string) => ['rooms', 'bookings', from, to] as const,
};

export const useResources = () =>
  useQuery({ queryKey: keys.resources, queryFn: () => api<ResourceDto[]>('/api/resources') });

export const useBookings = (from: string, to: string) =>
  useQuery({
    queryKey: keys.bookings(from, to),
    queryFn: () => api<BookingDto[]>(`/api/bookings?from=${from}&to=${to}`),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });

export function useRoomActions() {
  const qc = useQueryClient();
  const onError = (e: Error) => toast(e.message);
  const refresh = () => qc.invalidateQueries({ queryKey: keys.all });
  return {
    /** Fehler (z. B. Konflikt) zeigt der Dialog selbst. */
    saveBooking: useMutation({
      mutationFn: ({
        id,
        resourceId,
        ...body
      }: BookingInput & { id?: string; resourceId: string }) =>
        id
          ? api(`/api/bookings/${id}`, { method: 'PUT', body })
          : api(`/api/resources/${resourceId}/bookings`, { method: 'POST', body }),
      onSettled: refresh,
    }),
    removeBooking: useMutation({
      mutationFn: (id: string) => api(`/api/bookings/${id}`, { method: 'DELETE' }),
      onError,
      onSettled: refresh,
    }),
    addResource: useMutation({
      mutationFn: ({ ws, ...body }: { ws: string; name: string; kind: ResourceKind }) =>
        api(`/api/workspaces/${ws}/resources`, { method: 'POST', body }),
      onError,
      onSettled: refresh,
    }),
    updateResource: useMutation({
      mutationFn: ({
        id,
        ...body
      }: {
        id: string;
        name?: string;
        kind?: ResourceKind;
        location?: string;
        active?: boolean;
      }) => api(`/api/resources/${id}`, { method: 'PATCH', body }),
      onError,
      onSettled: refresh,
    }),
    removeResource: useMutation({
      mutationFn: (id: string) =>
        api<{ deactivated: boolean }>(`/api/resources/${id}`, { method: 'DELETE' }),
      onError,
      onSettled: refresh,
    }),
  };
}
