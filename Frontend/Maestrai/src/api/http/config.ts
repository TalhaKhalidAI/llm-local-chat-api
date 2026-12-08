// config.ts
export const axiosConfig = {
  timeout: 10000,
  chatTimeout: 300000,
  retryCount: 2,
  refreshEndpoint: '/app/v1/users/refresh',
  fallbackUrls: {
    development: 'http://localhost:8000',
    production: ''
  }
} as const;