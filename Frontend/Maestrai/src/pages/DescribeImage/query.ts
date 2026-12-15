import { useMutation } from '@tanstack/react-query';
import { http } from '../../api/http/https';
import { activeLanguageModelSchema } from '../AdminModels/schema';
import {
  createdConversationSchema,
  createdMessageSchema,
  imageDescriptionSchema,
} from './schema';

export function useDescribeImageMutation() {
  return useMutation({
    mutationFn: async ({
      image,
      prompt,
      saveToConversation,
    }: {
      image: File;
      prompt: string;
      saveToConversation: boolean;
    }) => {
      const activeModel = saveToConversation
        ? activeLanguageModelSchema.parse(await http.get<unknown>('/app/v1/active_model')).active_model
        : null;
      const conversation = saveToConversation
        ? createdConversationSchema.parse(await http.post<unknown>('/app/v1/conversations/', {
            title: `Image: ${image.name}`.slice(0, 255),
            default_model: activeModel ?? 'vision',
          }, { skipToast: true }))
        : null;

      try {
        const body = new FormData();
        body.append('image', image);
        body.append('prompt', prompt);
        if (conversation) body.append('session_id', conversation.id);
        const response = await http.post<unknown>('/app/v1/vision/describe', body, {
          headers: { 'Content-Type': 'multipart/form-data' },
          skipToast: true,
           timeout: 180_000,
        });
        const description = imageDescriptionSchema.parse(response);

        if (conversation) {
          const userMessage = createdMessageSchema.parse(await http.post<unknown>('/app/v1/messages/', {
            conversation_id: conversation.id,
            role: 'user',
            content: prompt.trim() || `Describe the image ${image.name}.`,
            model_used: activeModel,
          }, { skipToast: true }));
          await http.post('/app/v1/messages/', {
            conversation_id: conversation.id,
            parent_message_id: userMessage.id,
            role: 'assistant',
            content: [
              description.vision_report.summary,
              `Description: ${description.vision_report.subjects_and_details}`,
              `Visible text: ${description.vision_report.visible_text || 'None detected.'}`,
            ].join('\n\n'),
            model_used: activeModel,
            finish_reason: 'stop',
          }, { skipToast: true });
        }

        return { description, conversationId: conversation?.id ?? null };
      } catch (error) {
        if (conversation) {
          try {
            await http.delete(`/app/v1/conversations/${conversation.id}`, {
              params: { hard_delete: false },
              skipToast: true,
            });
          } catch (cleanupError) {
            const primaryMessage = error instanceof Error ? error.message : 'Image processing failed.';
            const cleanupMessage = cleanupError instanceof Error ? cleanupError.message : 'Conversation cleanup failed.';
            throw new Error(`${primaryMessage} Additionally, the incomplete conversation could not be removed: ${cleanupMessage}`);
          }
        }
        throw error;
      }
    },
  });
}
