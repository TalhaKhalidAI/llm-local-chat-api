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

interface StreamMeta {
  conversationId: string;
  projectId: string | null;
  userMessageId: string;
}

async function runSseRequest(
  execute: (
    onDownloadProgress: (progress: { event?: unknown }) => void,
  ) => Promise<{ status: number; data: string }>,
  onContent: (content: string) => void,
  signal: AbortSignal,
  onMeta?: (meta: StreamMeta) => void,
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
    const hadMeta = Boolean(conversationId && userMessageId);
    conversationId ??= chunk.conversation_id;
    projectId ??= chunk.project_id;
    userMessageId ??= chunk.user_message_id;
    if (!hadMeta && conversationId && userMessageId) {
      onMeta?.({
        conversationId,
        projectId: projectId ?? null,
        userMessageId,
      });
    }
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

  const result = (finishReason: string) => {
    if (!conversationId || !userMessageId) {
      throw new Error('The response stream ended before the chat response was complete.');
    }
    return {
      conversation_id: conversationId,
      project_id: projectId ?? null,
      user_message_id: userMessageId,
      assistant_message_id: null,
      choices: [{ message: { content }, finish_reason: finishReason }],
    };
  };

  let response: { status: number; data: string };
  try {
    response = await execute((progress) => {
      const target = progress.event && typeof progress.event === 'object' && 'target' in progress.event
        ? (progress.event as { target?: unknown }).target
        : undefined;
      if (typeof XMLHttpRequest === 'undefined' || !(target instanceof XMLHttpRequest)) return;
      const responseText = target.responseText;
      consume(responseText.slice(readOffset));
      readOffset = responseText.length;
    });
  } catch (error) {
    if (signal.aborted && conversationId && userMessageId) return result('cancelled');
    throw error;
  }

  if (response.status === 204) return null;

  consume((response.data ?? '').slice(readOffset));
  if (buffer.trim()) processEvent(buffer);
  if (!receivedDone || !conversationId || !userMessageId) {
    if (signal.aborted && conversationId && userMessageId) return result('cancelled');
    throw new Error('The response stream ended before the chat response was complete.');
  }

  return result('stop');
}

async function readChatStream(
  url: string,
  request: Record<string, unknown> | FormData,
  onContent: (content: string) => void,
  signal: AbortSignal,
  onUploadProgress?: (progress: number | null) => void,
  onMeta?: (meta: StreamMeta) => void,
) {
  const parsed = await runSseRequest(
    (onDownloadProgress) => axiosInstance.post<string>(url, request, {
      skipToast: true,
      timeout: axiosConfig.chatTimeout,
      responseType: 'text',
      adapter: 'xhr',
      ...(request instanceof FormData ? { headers: { 'Content-Type': 'multipart/form-data' } } : {}),
      signal,
      onUploadProgress: (progress) => {
        const percentage = progress.total
          ? Math.round((progress.loaded / progress.total) * 100)
          : progress.progress !== undefined
            ? Math.round(progress.progress * 100)
            : null;
        onUploadProgress?.(percentage);
      },
      onDownloadProgress,
    }),
    onContent,
    signal,
    onMeta,
  );
  if (!parsed) throw new Error('The response stream ended before the chat response was complete.');
  return parsed;
}

export async function resumeChatStream(
  conversationId: string,
  onContent: (content: string) => void,
  signal: AbortSignal,
  onMeta?: (meta: StreamMeta) => void,
) {
  return runSseRequest(
    (onDownloadProgress) => axiosInstance.get<string>(`/app/v1/chat/stream/${conversationId}`, {
      skipToast: true,
      timeout: axiosConfig.chatTimeout,
      responseType: 'text',
      adapter: 'xhr',
      signal,
      onDownloadProgress,
    }),
    onContent,
    signal,
    onMeta,
  );
}

export async function stopActiveChatStream(conversationId: string) {
  await http.post(`/app/v1/chat/stop/${conversationId}`, undefined, { skipToast: true });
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
      mode,
      file,
      parentMessageId,
      parentMessageIdExplicit,
      onUploadProgress,
      onStreamContent,
      onStreamMeta,
      signal,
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
      mode: 'chat' | 'file' | 'code';
      file?: File;
      parentMessageId?: string | null;
      parentMessageIdExplicit?: boolean;
      onUploadProgress?: (progress: number | null) => void;
      onStreamContent?: (content: string) => void;
      onStreamMeta?: (meta: StreamMeta) => void;
      signal: AbortSignal;
    }) => {
      const validated = advancedSettingsSchema.parse(settings);
      const prompt = [...messages].reverse().find((message) => message.role === 'user')?.content;
      if (!prompt) throw new Error('Enter a message before sending.');
      const systemPrompts = validated.systemPrompts.map((content) => ({ content }));
      const onContent = onStreamContent ?? (() => {});
      let response: unknown;
      if (file || mode === 'code') {
        const body = new FormData();
        body.append('model', model);
        body.append('prompt', prompt);
        body.append('system_prompts', JSON.stringify(systemPrompts));
        if (file) body.append(mode === 'code' ? 'code_file' : 'image', file);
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
        body.append('stream', 'true');
        response = await readChatStream(
          mode === 'code' ? '/app/v1/chat/completions/code' : '/app/v1/chat/completions/upload',
          body,
          onContent,
          signal,
          onUploadProgress,
          onStreamMeta,
        );
      } else {
        response = await readChatStream('/app/v1/chat/completions', {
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
          }, onContent, signal, undefined, onStreamMeta);
      }
      return chatCompletionSchema.parse(response);
    },
    onSuccess: async (result) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['chat-data'] }),
        queryClient.invalidateQueries({ queryKey: ['chat-messages', result.conversation_id] }),
      ]);
      if (result.choices[0]?.finish_reason === 'cancelled') {
        setTimeout(() => {
          void queryClient.invalidateQueries({ queryKey: ['chat-messages', result.conversation_id] });
        }, 500);
      }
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

export function useDeleteConversationMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, hardDelete = false }: { id: string; hardDelete?: boolean }) =>
      http.delete(`/app/v1/conversations/${id}`, {
        params: { hard_delete: hardDelete },
        skipToast: true,
      }),
    onSuccess: async (_data, variables) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['chat-data'] }),
        queryClient.invalidateQueries({ queryKey: ['chat-messages', variables.id] }),
      ]);
    },
  });
}
