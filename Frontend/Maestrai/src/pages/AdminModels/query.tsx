import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { http } from '../../api/http/https';
import {
  activeLanguageModelSchema,
  availableModelsSchema,
  healthSchema,
  visionModelsSchema,
} from './schema';

const modelKeys = ['admin-models', 'active-model', 'vision-models'] as const;
const MODEL_LIFECYCLE_TIMEOUT_MS = 10 * 60 * 1000;

export function useAdminModelsQuery() {
  return useQuery({
    queryKey: modelKeys,
    queryFn: async () => {
      const [models, active, vision, visionActive, health] = await Promise.all([
        http.get<unknown>('/app/v1/models'),
        http.get<unknown>('/app/v1/active_model'),
        http.get<unknown>('/app/v1/vision/models'),
        http.get<unknown>('/app/v1/vision/active_model'),
        http.get<unknown>('/app/v1/health'),
      ]);
      return {
        models: availableModelsSchema.parse(models).data,
        active: activeLanguageModelSchema.parse(active),
        vision: visionModelsSchema.parse(vision),
        visionActive: visionModelsSchema.shape.active_model.parse(visionActive),
        health: healthSchema.parse(health),
      };
    },
  });
}

export function useModelLifecycleMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (action: {
      type: 'load-language' | 'unload-language' | 'load-vision' | 'unload-vision';
      modelName?: string;
      projectorName?: string;
      gpuLayers?: number;
    }) => {
      if (action.type === 'load-language') {
        if (!action.modelName) throw new Error('Choose a language model first.');
        return http.post('/app/v1/load_model', undefined, {
          params: { model_name: action.modelName },
          timeout: MODEL_LIFECYCLE_TIMEOUT_MS,
        });
      }
      if (action.type === 'unload-language') {
        return http.post('/app/v1/unload_model', undefined, { timeout: MODEL_LIFECYCLE_TIMEOUT_MS });
      }
      if (action.type === 'load-vision') {
        const body = new FormData();
        if (action.modelName) body.append('model_name', action.modelName);
        if (action.projectorName) body.append('mmproj_name', action.projectorName);
        if (action.gpuLayers !== undefined) body.append('gpu_layers', String(action.gpuLayers));
        return http.post('/app/v1/vision/load_model', body, {
          headers: { 'Content-Type': 'multipart/form-data' },
          timeout: MODEL_LIFECYCLE_TIMEOUT_MS,
        });
      }
      return http.post('/app/v1/vision/unload_model', undefined, { timeout: MODEL_LIFECYCLE_TIMEOUT_MS });
    },
    onSuccess: async () => {
      await Promise.all(modelKeys.map((queryKey) => queryClient.invalidateQueries({ queryKey: [queryKey] })));
    },
  });
}
