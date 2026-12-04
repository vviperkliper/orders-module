import { useQuery } from '@tanstack/react-query';
import { emailSchema } from '@fena/shared';
import { api, ApiError } from '../api/client';

/** Looks up a customer once the email is syntactically valid (same schema as the server). */
export function useCustomer(email: string) {
  const parsed = emailSchema.safeParse(email);
  const normalized = parsed.success ? parsed.data : '';
  return useQuery({
    queryKey: ['customer', normalized],
    queryFn: () => api.customer(normalized),
    enabled: normalized !== '',
    retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
    staleTime: 30_000,
  });
}
