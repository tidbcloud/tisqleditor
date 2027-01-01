import { apiGuard } from '../api-security.ts'
import { testRate } from './client-fixture.ts'
export const testApiGuard = (
  request: Request,
  config: string | undefined,
  method?: string,
  options: NonNullable<Parameters<typeof apiGuard>[3]> = {}
) => apiGuard(request, config, method, { rateLimit: testRate, ...options })
