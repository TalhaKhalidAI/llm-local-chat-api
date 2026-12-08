import { z } from 'zod';

export const availableModelsSchema = z.object({
  data: z.array(z.object({ id: z.string(), path: z.string().optional() })),
});

export const activeLanguageModelSchema = z.object({
  ready: z.boolean(),
  active_model: z.string().nullable(),
  loaded_models: z.array(z.string()),
  orchestrator_enabled: z.boolean().optional(),
  vision_model: z.string().nullable().optional(),
  config: z.record(z.string(), z.unknown()).default({}),
});

export const visionModelsSchema = z.object({
  models: z.array(z.string()),
  projectors: z.array(z.string()),
  active_model: z.object({
    is_loaded: z.boolean(),
    model_name: z.string().nullable(),
    mmproj_name: z.string().nullable(),
    gpu_layers: z.number().nullable(),
  }),
});

export const visionActiveSchema = visionModelsSchema.shape.active_model;

export const healthSchema = z.object({
  status: z.string(),
  ready: z.boolean(),
  models_loaded: z.number(),
  loaded_models: z.array(z.string()),
  message: z.string(),
});
