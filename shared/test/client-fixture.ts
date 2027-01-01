// Synthetic test credentials only. Never use these public values in deployments.
const entries = {
  'private-test-token': {
    id: 'test-client',
    secret: '42f0edc2ea62c4a648030010058c9d52e5679f8d25f505a25bf5d18755d139ee',
    tokenHash:
      '65275e53188f06a4b61109b81e514eacd0d728aa2e5ff5319aa20bc3e884b8c8'
  },
  'synthetic-audit-client-secret': {
    id: 'test-client',
    secret: '4f76930d700bbcf587514d870970298a1966913673410731e418b258e1951585',
    tokenHash:
      '405e20ff0c647e065227fdd387fbddd7546fa6776c3d75dd565cf149704fc9f8'
  },
  secret: {
    id: 'test-client',
    secret: 'e6946428e44cef18c206cf0c65ffbaa4ec67a1242390f5647fa1afeeb70f6992',
    tokenHash:
      '3f6dd555ceefde94b16659280f01de2d880ec4df6c4ff37c7604bd5b420064c3'
  },
  'test-api-token': {
    id: 'test-client',
    secret: '4d9e0ce11eae45894f9efbce1f530ca4b43e05f24ae5d446c4f1d505f72e8237',
    tokenHash:
      '75c69d51377b06f56db438b6405da46e6f4b22881e7ab145d45fdb83ea2bf049'
  },
  'schema-test-token': {
    id: 'schema-client',
    secret: 'd64595986669667fa5614e8a88e8533e914d1b66f410e08895704b66a05176ed',
    tokenHash:
      '27fd92421520e84691b9716d1c49c278a45cd47a4cde91f724fb7e9c02311e86'
  },
  'chat-test-token': {
    id: 'chat-client',
    secret: 'a099cca561bce86b9099d3a195c0d3b69410d3474a5198e3daa4576b80721a95',
    tokenHash:
      '4f7878734c99a9e96e0f3fa701d549686b03b15c8f8db0d1567b752be41a871b'
  },
  'other-test-token': {
    id: 'other-client',
    secret: 'e12eb86c3dde2a8d77c65dd46f4b3d424582a09e50391149b3b6148268be86b4',
    tokenHash:
      'b7612e1391d86c7e4f19f8541c684df78a64e2346e9f2798138ad0b8b5367630'
  },
  'test-reader': {
    id: 'test-client',
    secret: 'b8ffe2868cddc23d23641f6d9bbd9b8bf3ad2e6367a27724d22b33b551139b08',
    tokenHash:
      '1d016b3eec7d0456548e591db96e60c6bb0dd7639132e62bd43b3a17b3852ed1'
  },
  'test-ai': {
    id: 'test-client',
    secret: '52cbf3662a83c69b92c0f5df2cfb8aa295767c4ef5a5ba0cd432e3750e572c1b',
    tokenHash:
      'd56d69042d230070b6e99786962fab6f408a37fda7d8262aa09c293ad660327f'
  }
}

const entry = (value: string) => {
  const found =
    entries[value as keyof typeof entries] ??
    Object.values(entries).find((e) => `${e.id}.${e.secret}` === value)
  if (!found) throw new Error('Unknown synthetic fixture')
  return found
}
export const credential = (seed: string) => {
  const e = entry(seed)
  return `${e.id}.${e.secret}`
}
export const fixtureClient = (seed: string) => {
  const e = entry(seed)
  return {
    id: e.id,
    owner: 'test-owner',
    tokenHash: e.tokenHash,
    issuedAt: new Date(Date.now() - 60000).toISOString(),
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
    revokedAt: null,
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
}
export const clientConfiguration = (seed: string) =>
  JSON.stringify([fixtureClient(seed)])
export const testRate = {
  url: 'https://auth-limiter.test',
  token: 'synthetic-redis-token'
}
