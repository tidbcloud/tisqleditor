// Synthetic credentials for tests only.
export const clientConfiguration = (token: string) =>
  JSON.stringify([
    {
      id: 'test-client',
      token,
      role: 'operator',
      scopes: [
        'schema:read',
        'chat:create',
        'sql:refine',
        'jobs:read',
        'hello:read'
      ],
      databases: ['game']
    }
  ])
