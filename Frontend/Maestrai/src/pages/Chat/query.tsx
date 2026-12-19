import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { axiosInstance, http } from '../../api/http/https';
import { axiosConfig } from '../../api/http/config';
import { projectListSchema } from '../Projects/schema';
import { DEFAULT_CHAT_SETTINGS } from '../../store/chatSettingsStore';
import {
  advancedSettingsSchema,
  chatCompletionSchema,
  chatConversationListSchema,
  chatMessageListSchema,
  chatModelSchema,
  chatStreamChunkSchema,
} from './schema';
import type { AdvancedSettingsState } from './types';

export const DEFAULT_ADVANCED_SETTINGS = DEFAULT_CHAT_SETTINGS;

async function readChatStream(
  request: Record<string, unknown>,
  onContent: (content: string) => void,
) {
  let buffer = '';
  let content = '';
  let conversationId: string | undefined;
  let projectId: string | null | undefined;
  let userMessageId: string | undefined;
  let receivedDone = false;
  let readOffset = 0;

  const processEvent = (event: string) => {
    const data = event
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (!data) return;
    if (data === '[DONE]') {
      receivedDone = true;
      return;
    }

    const chunk = chatStreamChunkSchema.parse(JSON.parse(data));
    conversationId ??= chunk.conversation_id;
    projectId ??= chunk.project_id;
    userMessageId ??= chunk.user_message_id;
    for (const choice of chunk.choices ?? []) {
      const delta = choice.delta?.content;
      if (delta) {
        content += delta;
        onContent(delta);
      }
    }
  };

  const consume = (text: string) => {
    buffer += text;
    const events = buffer.split(/\r?\n\r?\n/);
    buffer = events.pop() ?? '';
    events.forEach(processEvent);
  };

  const response = await axiosInstance.post<string>(
    '/app/v1/chat/completions',
    request,
    {
      skipToast: true,
      timeout: axiosConfig.chatTimeout,
      responseType: 'text',
      adapter: 'xhr',
      onDownloadProgress: (progress) => {
        const target = progress.event?.target;
        if (typeof XMLHttpRequest === 'undefined' || !(target instanceof XMLHttpRequest)) return;
        const responseText = target.responseText;
        consume(responseText.slice(readOffset));
        readOffset = responseText.length;
      },
    },
  );
  consume(response.data.slice(readOffset));
  if (buffer.trim()) processEvent(buffer);
  if (!receivedDone || !conversationId || !userMessageId) {
    throw new Error('The response stream ended before the chat response was complete.');
  }

  return {
    conversation_id: conversationId,
    project_id: projectId ?? null,
    user_message_id: userMessageId,
    assistant_message_id: null,
    choices: [{ message: { content }, finish_reason: 'stop' }],
  };
}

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
      onStreamContent,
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
      onStreamContent?: (content: string) => void;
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
        : await readChatStream({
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
            stream: true,
            use_web: useWeb,
            use_rag: useRag,
            agentic_mode: agenticMode,
            max_agent_steps: maxAgentSteps,
          }, onStreamContent ?? (() => {}));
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
