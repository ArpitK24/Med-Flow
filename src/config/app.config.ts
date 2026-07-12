import { registerAs } from '@nestjs/config';

export interface AppConfig {
  port: number;
  apiPrefix: string;
  nodeEnv: string;
  corsOrigins: string;
}

export default registerAs('app', (): AppConfig => {
  const corsOrigins: string = process.env.CORS_ORIGINS ?? 'http://localhost:3000';

  return {
    port: parseInt(process.env.PORT ?? '3000', 10),
    apiPrefix: process.env.API_PREFIX ?? 'api/v1',
    nodeEnv: process.env.NODE_ENV ?? 'development',
    corsOrigins,
  };
});