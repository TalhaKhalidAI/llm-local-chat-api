import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { http } from '../../api/http/https';
import { axiosConfig } from '../../api/http/config';
import { projectListSchema } from '../Projects/schema';
import { DEFAULT_CHAT_SETTINGS } from '../../store/chatSettingsStore';
import {
  advancedSettingsSchema,
  chatCompletionSchema,
  chatConversationListSchema,
  chatMessageListSchema,
  chatModelSchema,
} from './schema';
import type { AdvancedSettingsState } from './types';

export const DEFAULT_ADVANCED_SETTINGS = DEFAULT_CHAT_SETTINGS;

export function useChatDataQuery() {
  return useQuery({
    queryKey: ['chat-data'],
    queryFn: async () => {
      const [conversations, projects, model] = await Promise.all([
        http.get<unknown>('/app/v1/conversations/', {
          params: { skip: 0, limit: 100, include_archived: true },
        }),
        http.get<unknown>('/app/v1/projects/', { params: { skip: 0, limit: 100 } }),
        http.get<unknown>('/app/v1/active_model'),
      ]);
      return {
        conversations: chatConversationListSchema.parse(conversations).conversations,
        projects: projectListSchema.parse(projects).projects,
        model: chatModelSchema.parse(model),
      };
    },
  });
}

export function useChatMessagesQuery(conversationId?: string) {
  return useQuery({
    queryKey: ['chat-messages', conversationId],
    enabled: Boolean(conversationId),
    queryFn: async () => chatMessageListSchema.parse(
      await http.get<unknown>(`/app/v1/messages/conversation/${conversationId}/branch`),
    ).messages,
  });
}

export function useSendChatMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      model,
      messages,
      conversationId,
      projectId,
      settings,
      useWeb,
      useRag,
      agenticMode,
      maxAgentSteps,
      file,
      parentMessageId,
      parentMessageIdExplicit,
      onUploadProgress,
    }: {
      model: string;
      messages: { role: string; content: string }[];
      conversationId?: string;
      projectId?: string;
      settings: AdvancedSettingsState;
      useWeb: boolean;
      useRag: boolean;
      agenticMode: boolean;
      maxAgentSteps: number;
      file?: File;
      parentMessageId?: string | null;
      parentMessageIdExplicit?: boolean;
      onUploadProgress?: (progress: number | null) => void;
    }) => {
      const validated = advancedSettingsSchema.parse(settings);
      const prompt = [...messages].reverse().find((message) => message.role === 'user')?.content;
      if (!prompt) throw new Error('Enter a message before sending.');
      const systemPrompts = validated.systemPrompts.map((content) => ({ content }));
      const response = file
        ? await (() => {
            const body = new FormData();
            body.append('model', model);
            body.append('prompt', prompt);
            body.append('system_prompts', JSON.stringify(systemPrompts));
            body.append('image', file);
            if (conversationId) body.append('conversation_id', conversationId);
            if (parentMessageId) body.append('parent_message_id', parentMessageId);
            if (parentMessageIdExplicit) body.append('parent_message_id_explicit', 'true');
            if (projectId) body.append('project_id', projectId);
            body.append('agentic_mode', String(agenticMode));
            body.append('max_agent_steps', String(maxAgentSteps));
            body.append('use_web', String(useWeb));
            body.append('use_rag', String(useRag));
            body.append('temperature', String(validated.temperature));
            body.append('max_tokens', String(validated.maxTokens));
            return http.post<unknown>('/app/v1/chat/completions/upload', body, {
              headers: { 'Content-Type': 'multipart/form-data' },
              skipToast: true,
              timeout: axiosConfig.chatTimeout,
              onUploadProgress: (event) => {
                const progress = event.total
                  ? Math.round((event.loaded / event.total) * 100)
                  : event.progress !== undefined
                    ? Math.round(event.progress * 100)
                    : null;
                onUploadProgress?.(progress);
              },
            });
          })()
        : await http.post<unknown>('/app/v1/chat/completions', {
            model,
            messages: [
              ...systemPrompts.map((item) => ({ role: 'system', content: item.content })),
              ...messages,
            ],
            conversation_id: conversationId ?? null,
            ...(parentMessageIdExplicit
              ? { parent_message_id: parentMessageId ?? null, parent_message_id_explicit: true }
              : parentMessageId
                ? { parent_message_id: parentMessageId }
                : {}),
            project_id: projectId ?? null,
            temperature: validated.temperature,
            max_tokens: validated.maxTokens,
            top_p: validated.topP,
            top_k: validated.topK,
            repeat_penalty: validated.repeatPenalty,
            stop: validated.stopSequences.split(',').map((part) => part.trim()).filter(Boolean),
            stream: false,
            use_web: useWeb,
            use_rag: useRag,
            agentic_mode: agenticMode,
            max_agent_steps: maxAgentSteps,
          }, { skipToast: true, timeout: axiosConfig.chatTimeout });
      return chatCompletionSchema.parse(response);
    },
    onSuccess: async (result) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['chat-data'] }),
        queryClient.invalidateQueries({ queryKey: ['chat-messages', result.conversation_id] }),
      ]);
    },
  });
}

export function useUpdateConversationMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, changes }: {
      id: string;
      changes: { is_pinned?: boolean; is_archived?: boolean; title?: string };
    }) => http.put(`/app/v1/conversations/${id}`, changes, { skipToast: true }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['chat-data'] }),
  });
}
