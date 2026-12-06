import { apiClient } from '@/lib/apiClient';

export interface HealthResponse {
  status: string;
  database: string;
  redis: string;
  websocketClients: number;
  memory: { rssMb: number; heapUsedMb: number };
  uptimeSeconds: number;
  timestamp: string;
}

export const healthApi = {
  getHealthz: () => apiClient.get<HealthResponse>('/healthz'),
};