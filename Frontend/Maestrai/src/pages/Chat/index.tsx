import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { MaestraiLogo } from '../../components/MaestraiBrand';
import { AdvancedSettingsDrawer } from './AdvancedSettingsDrawer';
import { DesignArtifactCard } from './DesignArtifactCard';
import type { DesignArtifact } from './DesignArtifactCard';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  resumeChatStream,
  stopActiveChatStream,
  useChatDataQuery,
  useChatMessagesQuery,
  useDeleteConversationMutation,
  useSendChatMutation,
  useUpdateConversationMutation,
} from './query';
import type { ChatMessageItem, ComposerMode } from './types';
import { useChatSettingsStore } from '../../store/chatSettingsStore';

function normalizeMarkdownTables(markdown: string): string {
  const isPipeRow = (line: string) => /^\s*\|.*\|\s*$/.test(line);
  const isSeparatorLike = (line: string) => /^\s*\|[\s|:-]*-{2,}[\s|:-]*\|\s*$/.test(line);

  return markdown
    .split(/(```[\s\S]*?```)/g)
    .map((segment) => {
      if (segment.startsWith('```')) return segment;
      const lines = segment.split(/\r?\n/);
      const out: string[] = [];
      for (let i = 0; i < lines.length; i += 1) {
        const current = lines[i];
        const next = lines[i + 1];
        if (next !== undefined && isPipeRow(current) && isSeparatorLike(next)) {
          if (out.length > 0 && out[out.length - 1].trim() !== '') {
            out.push('');
          }
          const headerCols = current.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').length;
          const rawCells = next.trim().replace(/^\|/, '').replace(/\|$/, '').split('|');
          const fixedCells = Array.from({ length: headerCols }, (_, idx) => {
            const cell = (rawCells[idx] ?? '').trim();
            return /^:?-{1,}:?$/.test(cell) ? cell.replace(/-+/g, '---') : '---';
          });
          out.push(current);
          out.push(`| ${fixedCells.join(' | ')} |`);
          i += 1;
          continue;
        }
        out.push(current);
      }
      return out.join('\n');
    })
    .join('\n');
}

function ChatMarkdown({ children }: { children: string }) {
  const normalized = normalizeMarkdownTables(children);
  return (
    <div className="chat-markdown text-sm text-base-content leading-relaxed">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children: heading }) => <h1 className="my-3 text-2xl font-bold">{heading}</h1>,
          h2: ({ children: heading }) => <h2 className="my-3 text-xl font-semibold">{heading}</h2>,
          h3: ({ children: heading }) => <h3 className="my-2 text-lg font-semibold">{heading}</h3>,
          p: ({ children: paragraph }) => <p className="my-2 whitespace-pre-wrap">{paragraph}</p>,
          ul: ({ children: items }) => <ul className="my-2 list-disc space-y-1 pl-6">{items}</ul>,
          ol: ({ children: items }) => <ol className="my-2 list-decimal space-y-1 pl-6">{items}</ol>,
          blockquote: ({ children: quote }) => (
            <blockquote className="my-3 border-l-4 border-primary/40 pl-4 italic text-base-content/80">
              {quote}
            </blockquote>
          ),
          a: ({ children: link, ...props }) => (
            <a className="text-primary underline break-all" {...props}>{link}</a>
          ),
          pre: ({ children: code }) => (
            <pre className="my-3 max-w-full overflow-x-auto rounded-xl bg-base-200 p-4 text-sm">
              {code}
            </pre>
          ),
          code: ({ className, children: code, ...props }) => (
            <code
              className={className
                ? `${className} font-mono`
                : 'rounded bg-base-200 px-1.5 py-0.5 font-mono text-[0.9em]'}
              {...props}
            >
              {code}
            </code>
          ),
          table: ({ children: cells }) => (
            <div className="my-3 max-w-full overflow-x-auto">
              <table className="table table-sm w-full">{cells}</table>
            </div>
          ),
        }}
      >
        {normalized}
      </ReactMarkdown>
    </div>
  );
}

interface ConversationStreamSession {
  isGenerating: boolean;
  optimisticPrompt: string | null;
  streamingContent: string;
  optimisticUserMessageId: string | null;
  uploadProgress: number | null;
}

const EMPTY_STREAM_SESSION: ConversationStreamSession = {
  isGenerating: false,
  optimisticPrompt: null,
  streamingContent: '',
  optimisticUserMessageId: null,
  uploadProgress: null,
};

function Chat() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeConvId = searchParams.get('conversation_id');
  const selectedProject = searchParams.get('project_id') ?? 'all';
  const hasInitializedConversation = useRef(false);
  const [convSearch, setConvSearch] = useState('');
  const [editingConvId, setEditingConvId] = useState<string | null>(null);
  const [editingConvTitle, setEditingConvTitle] = useState('');
  const [openMenuConvId, setOpenMenuConvId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sessionsByConv, setSessionsByConv] = useState<Record<string, ConversationStreamSession>>({});
  const controllersByConvRef = useRef<Record<string, AbortController>>({});
  const resumeControllerRef = useRef<AbortController | null>(null);
  const stoppedConvIdRef = useRef<string | null>(null);
  const activeConvIdRef = useRef<string | null>(activeConvId);
  activeConvIdRef.current = activeConvId;

  const activeSessionKey = activeConvId ?? '__new__';
  const activeSession = sessionsByConv[activeSessionKey] ?? EMPTY_STREAM_SESSION;
  const isGenerating = activeSession.isGenerating;
  const optimisticPrompt = activeSession.optimisticPrompt;
  const streamingContent = activeSession.streamingContent;
  const optimisticUserMessageId = activeSession.optimisticUserMessageId;
  const uploadProgress = activeSession.uploadProgress;

  const updateSession = (
    key: string,
    updater: (prev: ConversationStreamSession) => ConversationStreamSession,
  ) => {
    setSessionsByConv((prev) => ({
      ...prev,
      [key]: updater(prev[key] ?? EMPTY_STREAM_SESSION),
    }));
  };

  const moveSession = (fromKey: string, toKey: string) => {
    if (fromKey === toKey) return;
    const ctrl = controllersByConvRef.current[fromKey];
    if (ctrl) {
      controllersByConvRef.current[toKey] = ctrl;
      delete controllersByConvRef.current[fromKey];
    }
    setSessionsByConv((prev) => {
      const existing = prev[fromKey];
      if (!existing) return prev;
      const next = { ...prev };
      next[toKey] = existing;
      delete next[fromKey];
      return next;
    });
  };

  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const advSettings = useChatSettingsStore((state) => state.advancedSettings);
  const setAdvSettings = useChatSettingsStore((state) => state.setAdvancedSettings);
  const mode = useChatSettingsStore((state) => state.mode);
  const setMode = useChatSettingsStore((state) => state.setMode);
  const useWeb = useChatSettingsStore((state) => state.useWeb);
  const setUseWeb = useChatSettingsStore((state) => state.setUseWeb);
  const useDocs = useChatSettingsStore((state) => state.useDocs);
  const setUseDocs = useChatSettingsStore((state) => state.setUseDocs);
  const useAgent = useChatSettingsStore((state) => state.useAgent);
  const setUseAgent = useChatSettingsStore((state) => state.setUseAgent);
  const agentSteps = useChatSettingsStore((state) => state.agentSteps);
  const setAgentSteps = useChatSettingsStore((state) => state.setAgentSteps);
  const selectedModelOverride = useChatSettingsStore((state) => state.selectedModelOverride);
  const setSelectedModelOverride = useChatSettingsStore((state) => state.setSelectedModelOverride);
  const dataQuery = useChatDataQuery();
  const selectedModel = selectedModelOverride || dataQuery.data?.model.active_model || '';
  const messagesQuery = useChatMessagesQuery(activeConvId ?? undefined);
  const sendChat = useSendChatMutation();
  const updateConversation = useUpdateConversationMutation();
  const deleteConversation = useDeleteConversationMutation();
  const activeConvData = dataQuery.data?.conversations.find((conversation) => conversation.id === activeConvId);
  const conversations = (dataQuery.data?.conversations ?? []).map((conversation) => ({
    id: conversation.id,
    title: conversation.title,
    pinned: conversation.is_pinned,
    projectId: conversation.project_id ?? 'all',
    project: dataQuery.data?.projects.find((project) => project.id === conversation.project_id)?.name ?? 'Standalone',
    archived: conversation.is_archived,
  }));

  useEffect(() => () => {
    Object.values(controllersByConvRef.current).forEach((ctrl) => ctrl.abort());
    resumeControllerRef.current?.abort();
  }, []);

  useEffect(() => {
    if (!activeConvId) return;
    if (controllersByConvRef.current[activeConvId] || sessionsByConv[activeConvId]?.isGenerating) return;
    if (stoppedConvIdRef.current === activeConvId) return;
    const controller = new AbortController();
    resumeControllerRef.current = controller;
    let cancelled = false;

    void (async () => {
      try {
        const resumed = await resumeChatStream(
          activeConvId,
          (delta) => {
            if (cancelled) return;
            updateSession(activeConvId, (prev) => ({
              ...prev,
              isGenerating: true,
              streamingContent: prev.streamingContent + delta,
            }));
          },
          controller.signal,
          (meta) => {
            if (cancelled) return;
            updateSession(activeConvId, (prev) => ({
              ...prev,
              isGenerating: true,
              optimisticUserMessageId: meta.userMessageId,
            }));
          },
        );
        if (cancelled) return;
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['chat-data'] }),
          queryClient.invalidateQueries({ queryKey: ['chat-messages', resumed?.conversation_id ?? activeConvId] }),
        ]);
      } catch {
        // Ignore abort on unmount / conversation switch
      } finally {
        if (resumeControllerRef.current === controller) {
          resumeControllerRef.current = null;
        }
        if (!cancelled) {
          updateSession(activeConvId, (prev) => ({ ...prev, isGenerating: false }));
        }
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      if (resumeControllerRef.current === controller) {
        resumeControllerRef.current = null;
      }
    };
  }, [activeConvId, queryClient]);
  const messages: ChatMessageItem[] = (messagesQuery.data ?? []).map((message) => {
    const designCitation = message.citations.find(
      (citation) => {
        const markup = citation.snippet?.trim() ?? '';
        const isCompleteMarkup = /<\/svg>\s*$/i.test(markup) || /<\/html>\s*$/i.test(markup);
        return citation.url_or_path?.startsWith('figma:') && isCompleteMarkup;
      },
    );
    const [kind = 'webpage', breakpoint = 'desktop', encodedLibraries = ''] = designCitation?.url_or_path
      ?.split(':')
      .slice(1) ?? [];
    const libraries = encodedLibraries
      .split(',')
      .filter(Boolean)
      .map((library) => decodeURIComponent(library));
    const designArtifact: DesignArtifact | undefined = designCitation?.snippet
      ? {
          kind,
          breakpoint,
          markup: designCitation.snippet,
          ...(encodedLibraries ? { libraries } : {}),
        }
      : undefined;

    return {
      id: message.id,
      role: message.role === 'user' ? 'user' : 'assistant',
      content: message.content ?? '',
      designArtifact,
      sources: message.citations.map((citation, sourceIndex) => ({
        index: sourceIndex + 1,
        type: (citation.source_type === 'image' || citation.source_type === 'code' || citation.source_type === 'document'
          ? citation.source_type
          : 'web') as 'web' | 'document' | 'image' | 'code',
        title: citation.title ?? citation.url ?? `Source ${sourceIndex + 1}`,
        subtitle: citation.snippet ?? citation.url ?? citation.url_or_path ?? '',
      })),
      stepsLabel: message.tool_calls.length
        ? `Steps (${message.tool_calls.length}): ${message.tool_calls.map((step) => `${step.tool_name ?? 'tool'} ${step.duration_ms ?? 0} ms`).join(', ')}`
        : undefined,
      userFeedback: message.user_feedback,
      parentMessageId: message.parent_message_id,
    };
  });

  useEffect(() => {
    if (!optimisticUserMessageId) return;
    const userIndex = messages.findIndex((message) => message.id === optimisticUserMessageId);
    if (userIndex < 0) return;
    const hasAssistantReply = messages.slice(userIndex + 1).some((message) => message.role === 'assistant');
    if (hasAssistantReply || !streamingContent) {
      updateSession(activeSessionKey, (prev) => ({
        ...prev,
        optimisticPrompt: null,
        streamingContent: '',
        optimisticUserMessageId: null,
      }));
    }
  }, [messages, optimisticUserMessageId, streamingContent, activeSessionKey]);

  useEffect(() => {
    const projectId = searchParams.get('project_id');
    if (
      !projectId
      || searchParams.has('conversation_id')
      || searchParams.get('new_chat') === '1'
      || !dataQuery.data
    ) return;
    const firstProjectConversation = dataQuery.data.conversations.find(
      (conversation) => conversation.project_id === projectId,
    );
    if (!firstProjectConversation) return;
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('conversation_id', firstProjectConversation.id);
    setSearchParams(nextParams, { replace: true });
  }, [dataQuery.data, searchParams, setSearchParams]);

  useEffect(() => {
    if (hasInitializedConversation.current || !dataQuery.data) return;
    if (!activeConvId && selectedProject === 'all' && searchParams.get('new_chat') !== '1') {
      const conversationToOpen = dataQuery.data.conversations[0];
      if (conversationToOpen) setSearchParams({ conversation_id: conversationToOpen.id }, { replace: true });
    }
    hasInitializedConversation.current = true;
  }, [activeConvId, dataQuery.data, searchParams, selectedProject, setSearchParams]);

  const activeConv = conversations.find((conversation) => conversation.id === activeConvId);
  const filteredConvs = conversations.filter((c) => {
    const matchText = !convSearch.trim() || c.title.toLowerCase().includes(convSearch.toLowerCase());
    const matchProj = selectedProject === 'all' || c.projectId === selectedProject;
    return matchText && matchProj;
  });

  const pinned = filteredConvs.filter((c) => c.pinned);
  const recent = filteredConvs.filter((c) => !c.pinned);

  const handleStop = () => {
    const targetKey = activeSessionKey;
    if (activeConvId) {
      stoppedConvIdRef.current = activeConvId;
    }
    controllersByConvRef.current[targetKey]?.abort();
    delete controllersByConvRef.current[targetKey];
    resumeControllerRef.current?.abort();
    resumeControllerRef.current = null;
    updateSession(targetKey, (prev) => ({ ...prev, isGenerating: false }));
    sendChat.reset();
    if (activeConvId) {
      void stopActiveChatStream(activeConvId).catch(() => {});
    }
  };

  const submitPrompt = async (
    text: string,
    branchFromUserMessage?: ChatMessageItem,
    clearComposer = false,
  ) => {
    let sessionKey = activeConvId ?? '__new__';
    if (!text.trim() || !selectedModel || sessionsByConv[sessionKey]?.isGenerating || controllersByConvRef.current[sessionKey]) return;
    const requestController = new AbortController();
    controllersByConvRef.current[sessionKey] = requestController;
    const startedConvId = activeConvId;
    if (startedConvId) {
      stoppedConvIdRef.current = null;
    }
    const fileToSend = selectedFile ?? undefined;
    if (clearComposer) {
      setInput('');
      setSelectedFile(null);
      setEditingMessageId(null);
    }
    if (searchParams.get('new_chat') === '1') {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('new_chat');
      setSearchParams(nextParams, { replace: true });
    }
    const branchUserIndex = branchFromUserMessage
      ? messages.findIndex((message) => message.id === branchFromUserMessage.id)
      : -1;
    const history = branchUserIndex >= 0 ? messages.slice(0, branchUserIndex) : messages;
    const requestMessages = [
      ...history.map(({ role, content }) => ({ role, content })),
      { role: 'user', content: text.trim() },
    ];
    setError('');
    updateSession(sessionKey, () => ({
      isGenerating: true,
      optimisticPrompt: text.trim(),
      streamingContent: '',
      optimisticUserMessageId: null,
      uploadProgress: fileToSend ? 0 : null,
    }));
    let responseUserMessageId: string | null = null;
    try {
      const response = await sendChat.mutateAsync({
        model: selectedModel,
        messages: requestMessages,
        conversationId: startedConvId ?? undefined,
        projectId: selectedProject === 'all' ? undefined : selectedProject,
        ...(branchFromUserMessage && branchUserIndex >= 0
          ? {
              parentMessageId: branchFromUserMessage.parentMessageId,
              parentMessageIdExplicit: true,
            }
          : {}),
        settings: advSettings,
        useWeb,
        useRag: useDocs,
        agenticMode: useAgent,
        maxAgentSteps: agentSteps,
        mode,
        file: fileToSend,
        onUploadProgress: (progress) => updateSession(sessionKey, (prev) => ({ ...prev, uploadProgress: progress })),
        onStreamContent: (content) => updateSession(sessionKey, (prev) => ({
          ...prev,
          streamingContent: prev.streamingContent + content,
        })),
        onStreamMeta: (meta) => {
          const prevKey = sessionKey;
          if (prevKey !== meta.conversationId) {
            moveSession(prevKey, meta.conversationId);
            sessionKey = meta.conversationId;
          }
          updateSession(sessionKey, (prev) => ({
            ...prev,
            optimisticUserMessageId: meta.userMessageId,
          }));
          if (activeConvIdRef.current === startedConvId) {
            setSearchParams({
              conversation_id: meta.conversationId,
              ...(selectedProject !== 'all' ? { project_id: selectedProject } : {}),
            }, { replace: true });
          }
          void queryClient.invalidateQueries({ queryKey: ['chat-data'] });
        },
        signal: requestController.signal,
      });
      responseUserMessageId = response.user_message_id;
      updateSession(sessionKey, (prev) => ({
        ...prev,
        optimisticUserMessageId: responseUserMessageId,
      }));
      if (activeConvIdRef.current === startedConvId || activeConvIdRef.current === response.conversation_id) {
        setSearchParams({
          conversation_id: response.conversation_id,
          ...(selectedProject !== 'all' ? { project_id: selectedProject } : {}),
        });
      }
    } catch (requestError) {
      if (requestController.signal.aborted) {
        void queryClient.invalidateQueries({ queryKey: ['chat-data'] });
        if (sessionKey !== '__new__') {
          void queryClient.invalidateQueries({ queryKey: ['chat-messages', sessionKey] });
        }
      } else {
        setError(requestError instanceof Error ? requestError.message : 'Could not send this message.');
      }
    } finally {
      if (controllersByConvRef.current[sessionKey] === requestController) {
        delete controllersByConvRef.current[sessionKey];
      }
      updateSession(sessionKey, (prev) => ({
        ...prev,
        isGenerating: false,
        uploadProgress: null,
        ...(!responseUserMessageId
          ? { optimisticPrompt: null, streamingContent: '', optimisticUserMessageId: null }
          : {}),
      }));
    }
  };

  const handleSend = (event: React.FormEvent) => {
    event.preventDefault();
    const branchUserMessage = editingMessageId
      ? messages.find((message) => message.id === editingMessageId)
      : undefined;
    void submitPrompt(input, branchUserMessage, true);
  };

  const editMessage = (message: ChatMessageItem) => {
    setEditingMessageId(message.id);
    setInput(message.content);
    setError('');
  };

  const selectConversation = (conversationId: string) => {
    const conversation = dataQuery.data?.conversations.find((item) => item.id === conversationId);
    const projectId = conversation?.project_id ?? 'all';
    setSearchParams({
      conversation_id: conversationId,
      ...(projectId !== 'all' ? { project_id: projectId } : {}),
    });
  };

  const handleRegenerate = (message: ChatMessageItem) => {
    const userMessage = messages.find(
      (item) => item.id === message.parentMessageId && item.role === 'user',
    );
    if (!userMessage) {
      setError('Could not find the message to resend.');
      return;
    }
    void submitPrompt(userMessage.content, userMessage);
  };

  const handleFileDrop = (event: React.DragEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsDraggingFile(false);
    const file = event.dataTransfer.files[0];
    if (file) setSelectedFile(file);
  };

  const startRenameConversation = (conv: { id: string; title: string }) => {
    setOpenMenuConvId(null);
    setEditingConvId(conv.id);
    setEditingConvTitle(conv.title);
  };

  const commitRenameConversation = (convId: string) => {
    const trimmed = editingConvTitle.trim();
    setEditingConvId(null);
    if (!trimmed) return;
    updateConversation.mutate({ id: convId, changes: { title: trimmed } });
  };

  const handleDeleteConversation = (convId: string) => {
    setOpenMenuConvId(null);
    deleteConversation.mutate(
      { id: convId },
      {
        onSuccess: () => {
          if (activeConvId === convId) {
            setSearchParams({
              ...(selectedProject !== 'all' ? { project_id: selectedProject } : {}),
              new_chat: '1',
            });
          }
        },
      },
    );
  };

  const renderConversationRow = (conv: {
    id: string;
    title: string;
    pinned: boolean;
    archived: boolean;
  }) => {
    if (editingConvId === conv.id) {
      return (
        <form
          key={conv.id}
          onSubmit={(event) => {
            event.preventDefault();
            commitRenameConversation(conv.id);
          }}
          className="flex items-center gap-1"
        >
          <input
            type="text"
            autoFocus
            value={editingConvTitle}
            onChange={(event) => setEditingConvTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setEditingConvId(null);
              }
            }}
            aria-label="Rename conversation"
            className="input input-xs input-bordered bg-base-100 border-primary rounded-lg flex-1 min-w-0"
          />
          <button type="submit" className="btn btn-xs btn-primary rounded-lg" title="Save title">
            Save
          </button>
          <button
            type="button"
            onClick={() => setEditingConvId(null)}
            className="btn btn-xs btn-ghost rounded-lg"
            title="Cancel rename"
          >
            ✕
          </button>
        </form>
      );
    }

    const menuOpen = openMenuConvId === conv.id;
    return (
      <div key={conv.id} className="group relative flex items-center gap-1">
        <button
          type="button"
          onClick={() => {
            setOpenMenuConvId(null);
            selectConversation(conv.id);
          }}
          className={`btn btn-sm flex-1 min-w-0 justify-start rounded-xl font-medium border truncate ${
            activeConvId === conv.id
              ? 'bg-secondary border-primary/20 text-base-content'
              : 'bg-base-100 border-base-300 text-base-content'
          }`}
          title={conv.title}
        >
          <span className="truncate">{conv.title}</span>
        </button>
        <button
          type="button"
          aria-label={`Manage ${conv.title}`}
          aria-expanded={menuOpen}
          onClick={(event) => {
            event.stopPropagation();
            setOpenMenuConvId((current) => (current === conv.id ? null : conv.id));
          }}
          className={`btn btn-xs btn-ghost rounded-lg px-1.5 shrink-0 ${
            menuOpen ? 'opacity-100 bg-base-200' : 'opacity-60 group-hover:opacity-100 focus:opacity-100'
          }`}
          title="Manage conversation"
        >
          ⋯
        </button>
        {menuOpen && (
          <div
            className="absolute right-0 top-9 z-30 w-40 rounded-xl border border-base-300 bg-base-100 p-1 shadow-lg space-y-0.5"
            role="menu"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => startRenameConversation(conv)}
              className="btn btn-xs btn-ghost w-full justify-start rounded-lg font-normal"
            >
              Rename
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={updateConversation.isPending}
              onClick={() => {
                setOpenMenuConvId(null);
                updateConversation.mutate({ id: conv.id, changes: { is_pinned: !conv.pinned } });
              }}
              className="btn btn-xs btn-ghost w-full justify-start rounded-lg font-normal"
            >
              {conv.pinned ? 'Unpin' : 'Pin'}
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={updateConversation.isPending}
              onClick={() => {
                setOpenMenuConvId(null);
                updateConversation.mutate({ id: conv.id, changes: { is_archived: !conv.archived } });
              }}
              className="btn btn-xs btn-ghost w-full justify-start rounded-lg font-normal"
            >
              {conv.archived ? 'Unarchive' : 'Archive'}
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={deleteConversation.isPending}
              onClick={() => handleDeleteConversation(conv.id)}
              className="btn btn-xs btn-ghost w-full justify-start rounded-lg font-normal text-error"
            >
              Delete
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className={`drawer ${sidebarOpen ? 'lg:drawer-open' : ''} h-screen overflow-hidden bg-base-200`}>
      <input id="chat-sidebar-drawer" type="checkbox" className="drawer-toggle" />

      {/* Center + Right Workspace */}
      <div className="drawer-content flex flex-col h-screen min-w-0">
        {/* Top Chat Header */}
        <header className="bg-base-100 border-b border-base-300 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen((open) => !open)}
              aria-label={sidebarOpen ? 'Close sidebar' : 'Open sidebar'}
              title={sidebarOpen ? 'Close sidebar' : 'Open sidebar'}
              className="btn btn-square btn-sm bg-base-100 border-base-300 rounded-xl hidden lg:inline-flex"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className="h-4 w-4">
                <path strokeLinecap="round" d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
            <label
              htmlFor="chat-sidebar-drawer"
              aria-label="Open chat menu"
              title="Open menu"
              className="btn btn-square btn-sm bg-base-100 border-base-300 rounded-xl lg:hidden"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className="h-5 w-5">
                <path strokeLinecap="round" d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </label>
            <h1 className="font-semibold text-base text-base-content truncate">
              {activeConv?.title || 'New conversation'}
            </h1>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <select
              value={selectedModel}
              onChange={(e) => setSelectedModelOverride(e.target.value)}
              disabled={!dataQuery.data?.model.ready || !dataQuery.data.model.active_model}
              className="select select-sm select-bordered bg-base-100 border-base-300 rounded-xl text-sm font-medium"
            >
              {dataQuery.data?.model.active_model
                ? <option value={dataQuery.data.model.active_model}>{dataQuery.data.model.active_model}</option>
                : <option value="">No model loaded</option>}
            </select>
            <button
              type="button"
              disabled={!activeConv || updateConversation.isPending}
              onClick={() => activeConv && updateConversation.mutate({
                id: activeConv.id,
                changes: { is_pinned: !activeConvData?.is_pinned },
              })}
              className="btn btn-sm bg-base-100 border-base-300 rounded-xl font-medium"
            >
              {activeConvData?.is_pinned ? 'Unpin' : 'Pin'}
            </button>
            <button
              type="button"
              disabled={!activeConv || updateConversation.isPending}
              onClick={() => {
                if (!activeConv) return;
                updateConversation.mutate({ id: activeConv.id, changes: { is_archived: !activeConvData?.is_archived } });
              }}
              className="btn btn-sm bg-base-100 border-base-300 rounded-xl font-medium"
            >
              {activeConvData?.is_archived ? 'Unarchive' : 'Archive'}
            </button>
          </div>
        </header>

        {dataQuery.isError && (
          <p role="alert" className="alert alert-error mx-4 mt-3 text-sm">
            {dataQuery.error instanceof Error ? dataQuery.error.message : 'Could not load chat data.'}
          </p>
        )}
        {dataQuery.data && !dataQuery.data.model.ready && (
          <p role="status" className="alert alert-warning mx-4 mt-3 text-sm">
            No language model is loaded. Ask an administrator to load one before chatting.
          </p>
        )}
        {messagesQuery.isError && (
          <p role="alert" className="alert alert-error mx-4 mt-3 text-sm">
            {messagesQuery.error instanceof Error ? messagesQuery.error.message : 'Could not load conversation messages.'}
          </p>
        )}
        {error && <p role="alert" className="alert alert-error mx-4 mt-3 text-sm">{error}</p>}

        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Chat Thread + Composer */}
          <div className="flex-1 flex flex-col min-w-0 bg-base-200">
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
              {messagesQuery.isLoading && <p role="status" className="text-sm text-base-content/60">Loading messages…</p>}
              {!messagesQuery.isLoading && messages.length === 0 && (
                <p className="text-sm text-base-content/60">Start a conversation by sending a message.</p>
              )}
              {messages.map((msg) =>
                msg.role === 'user' ? (
                  <div key={msg.id} className="flex flex-col items-end gap-1">
                    <div className="max-w-xs sm:max-w-md whitespace-pre-wrap break-words rounded-2xl bg-secondary px-4 py-3 text-sm text-base-content">
                      {msg.content}
                    </div>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        disabled={isGenerating}
                        onClick={() => editMessage(msg)}
                        className="btn btn-xs bg-base-100 border-base-300 hover:bg-base-200 rounded-xl font-medium"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={isGenerating}
                        onClick={() => void submitPrompt(msg.content, msg)}
                        className="btn btn-xs bg-base-100 border-base-300 hover:bg-base-200 rounded-xl font-medium"
                      >
                        Resend
                      </button>
                    </div>
                  </div>
                ) : (
                  <div key={msg.id} className="max-w-xl">
                    <div className="card bg-base-100 border border-base-300 rounded-2xl p-4 sm:p-5 space-y-3">
                      <div>
                        <ChatMarkdown>{msg.content}</ChatMarkdown>
                        {msg.sources?.map((s) => (
                          <span
                            key={s.index}
                            className="ml-1 inline-flex items-center gap-1.5 rounded-lg bg-secondary px-2 py-0.5 text-xs text-primary font-medium"
                          >
                            <span className="font-bold">{s.index}</span>
                            <span>{s.type}</span>
                          </span>
                        ))}
                      </div>

                      {msg.designArtifact && <DesignArtifactCard artifact={msg.designArtifact} />}

                      {msg.stepsLabel && (
                        <div>
                          <Link
                            to={`/chat/message/${msg.id}`}
                            className="text-xs text-base-content/60 hover:text-primary hover:underline"
                          >
                            {msg.stepsLabel}
                          </Link>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={isGenerating}
                          onClick={() => handleRegenerate(msg)}
                          className="btn btn-xs sm:btn-sm bg-base-100 border-base-300 hover:bg-base-200 rounded-xl font-medium"
                        >
                          Regenerate
                        </button>
                        {msg.versionTotal && msg.versionTotal > 1 && (
                          <button
                            type="button"
                            className="btn btn-xs sm:btn-sm bg-base-100 border-base-300 rounded-xl font-medium"
                          >
                            ‹ {msg.versionIndex} / {msg.versionTotal} ›
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )
              )}
              {(optimisticPrompt !== null || isGenerating || Boolean(streamingContent)) && (
                <>
                  {optimisticPrompt !== null
                    && !(optimisticUserMessageId && messages.some((m) => m.id === optimisticUserMessageId))
                    && !(messages.length > 0 && messages[messages.length - 1]?.role === 'user' && messages[messages.length - 1]?.content.trim() === optimisticPrompt.trim()) && (
                    <div className="flex flex-col items-end">
                      <div className="max-w-xs whitespace-pre-wrap break-words rounded-2xl bg-secondary px-4 py-3 text-sm text-base-content">
                        {optimisticPrompt}
                      </div>
                    </div>
                  )}
                  <div className="max-w-xl">
                    <div className="card bg-base-100 border border-base-300 rounded-2xl p-4 sm:p-5">
                      {streamingContent
                        ? <ChatMarkdown>{streamingContent}</ChatMarkdown>
                        : <p role="status" className="text-sm text-base-content/60">Generating response…</p>}
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Bottom Composer */}
            <form
              onSubmit={handleSend}
              onDragOver={(event) => {
                if (!Array.from(event.dataTransfer.types).includes('Files')) return;
                event.preventDefault();
                setIsDraggingFile(true);
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setIsDraggingFile(false);
                }
              }}
              onDrop={handleFileDrop}
              className={`relative bg-base-100 border-t p-3 sm:p-4 space-y-2.5 shrink-0 ${
                isDraggingFile ? 'border-primary ring-2 ring-primary/30' : 'border-base-300'
              }`}
            >
              {isDraggingFile && (
                <div className="pointer-events-none absolute inset-2 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-base-100/95 text-sm font-semibold text-primary">
                  Drop file to attach
                </div>
              )}
              {editingMessageId && (
                <div className="flex items-center justify-between rounded-lg bg-secondary px-3 py-2 text-sm text-base-content">
                  <span>Editing message — sending creates a new branch.</span>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingMessageId(null);
                      setInput('');
                    }}
                    className="btn btn-ghost btn-xs"
                  >
                    Cancel
                  </button>
                </div>
              )}
              {/* Mode tabs */}
              <div className="inline-flex rounded-xl border border-base-300 bg-base-100 p-0.5">
                {(['chat', 'file', 'code'] as ComposerMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMode(m)}
                    className={`btn btn-sm rounded-lg capitalize font-medium border-0 px-5 ${
                      mode === m
                        ? 'btn-primary text-primary-content'
                        : 'bg-transparent text-base-content hover:bg-base-200'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>

              {/* Tool toggles + step stepper */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setUseWeb(!useWeb)}
                  className={`btn btn-sm rounded-xl font-medium border ${
                    useWeb
                      ? 'bg-secondary border-primary/30 text-primary'
                      : 'bg-base-100 border-base-300 text-base-content'
                  }`}
                >
                  Web
                </button>
                <button
                  type="button"
                  onClick={() => setUseDocs(!useDocs)}
                  className={`btn btn-sm rounded-xl font-medium border ${
                    useDocs
                      ? 'bg-secondary border-primary/30 text-primary'
                      : 'bg-base-100 border-base-300 text-base-content'
                  }`}
                >
                  Documents
                </button>
                <button
                  type="button"
                  onClick={() => setUseAgent(!useAgent)}
                  className={`btn btn-sm rounded-xl font-medium border ${
                    useAgent
                      ? 'bg-secondary border-primary/30 text-primary'
                      : 'bg-base-100 border-base-300 text-base-content'
                  }`}
                >
                  Agent
                </button>

                {useAgent && (
                  <div className="inline-flex items-center gap-2 ml-1">
                    <button
                      type="button"
                      onClick={() => setAgentSteps(Math.max(1, agentSteps - 1))}
                      className="btn btn-xs btn-square bg-base-100 border-base-300 rounded-lg"
                    >
                      -
                    </button>
                    <span className="text-xs font-semibold text-base-content">
                      {agentSteps} steps
                    </span>
                    <button
                      type="button"
                      onClick={() => setAgentSteps(Math.min(6, agentSteps + 1))}
                      className="btn btn-xs btn-square bg-base-100 border-base-300 rounded-lg"
                    >
                      +
                    </button>
                  </div>
                )}
              </div>

              {/* Input Row */}
              <div className="flex items-end gap-2">
                <label className="btn btn-sm sm:btn-md bg-base-100 border-base-300 rounded-xl font-medium cursor-pointer">
                  Attach
                  <input
                    type="file"
                    accept={mode === 'code' ? '*/*' : 'image/*,.pdf,.doc,.docx,.csv,.txt,.json,.md'}
                    className="hidden"
                    onChange={(event) => setSelectedFile(event.target.files?.[0] ?? null)}
                  />
                </label>
                {selectedFile && (
                  <div className="min-w-0 flex-1 text-xs text-base-content/70">
                    <div className="flex items-center gap-2">
                      <span className="truncate">{selectedFile.name}</span>
                      <button
                        type="button"
                        disabled={isGenerating}
                        onClick={() => setSelectedFile(null)}
                        className="btn btn-xs"
                      >
                        Remove
                      </button>
                    </div>
                    {isGenerating && (
                      <div className="mt-1 space-y-1" role="status" aria-live="polite">
                        <progress
                          className="progress progress-primary w-full"
                          {...(uploadProgress === null ? {} : { value: uploadProgress, max: 100 })}
                          aria-label="File upload progress"
                        />
                        <span>{uploadProgress === null
                          ? 'Uploading file…'
                          : uploadProgress < 100
                            ? `Uploading file… ${uploadProgress}%`
                            : 'Upload complete. Processing file…'}</span>
                      </div>
                    )}
                  </div>
                )}
                <textarea
                  rows={1}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }
                  }}
                  placeholder="Message"
                  aria-label="Message"
                  className="textarea textarea-bordered bg-base-200 border-base-300 rounded-xl min-h-12 max-h-48 flex-1 resize-y text-sm leading-5"
                />
                {isGenerating ? (
                  <button
                    type="button"
                    onClick={handleStop}
                    className="btn btn-error btn-sm sm:btn-md rounded-xl px-5 font-semibold"
                  >
                    Stop
                  </button>
                ) : (
                  <button type="submit" disabled={!selectedModel} className="btn btn-primary btn-sm sm:btn-md rounded-xl px-5 font-semibold">
                    {editingMessageId ? 'Resend' : 'Send'}
                  </button>
                )}
              </div>
            </form>
          </div>

          {/* Right Panel: Sources & This Conversation */}
          <aside className="hidden xl:flex flex-col w-72 shrink-0 bg-base-100 border-l border-base-300 p-4 space-y-5 overflow-y-auto">
            <div className="space-y-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-base-content/60">
                Sources
              </div>
              {messages.flatMap((message) => message.sources ?? []).map((src) => (
                <div
                  key={`${src.index}-${src.title}`}
                  className="card bg-base-100 border border-base-300 rounded-xl p-3 space-y-1"
                >
                  <div className="flex items-center gap-2">
                    <span className="badge badge-sm bg-secondary text-primary border-0 font-medium">
                      {src.type}
                    </span>
                    <span className="text-sm font-semibold text-base-content truncate">{src.title}</span>
                  </div>
                  <p className="text-xs text-base-content/60 truncate">{src.subtitle}</p>
                </div>
              ))}
            </div>

            <div className="space-y-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-base-content/60">
                This conversation
              </div>
              <div className="card bg-base-100 border border-base-300 rounded-xl p-3.5 text-sm font-semibold text-base-content">
                {messages.filter((message) => message.role === 'user').length} requests · {messages.length} messages
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="btn w-full bg-base-100 border-base-300 hover:bg-base-200 rounded-xl font-semibold text-sm"
              >
                Advanced settings
              </button>
            </div>
          </aside>
        </div>
      </div>

      {/* Left Conversations Sidebar */}
      <div className="drawer-side z-40">
        <label htmlFor="chat-sidebar-drawer" aria-label="close sidebar" className="drawer-overlay" />
        <aside className="w-64 h-full bg-base-100 border-r border-base-300 flex flex-col overflow-hidden">
          <div className="shrink-0 relative z-20 bg-base-100 p-3 pb-3 border-b border-base-300/60 space-y-2.5">
            <div className="flex items-center justify-between px-1 pt-1">
              <Link to="/chat" className="flex items-center gap-2 font-bold text-base">
                <MaestraiLogo className="w-4 h-4 text-primary" />
                <span>Maestrai</span>
              </Link>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  className="btn btn-ghost btn-xs xl:hidden text-primary"
                >
                  Settings
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarOpen(false)}
                  aria-label="Collapse sidebar"
                  title="Close sidebar"
                  className="btn btn-ghost btn-xs hidden lg:inline-flex"
                >
                  ✕
                </button>
                <label
                  htmlFor="chat-sidebar-drawer"
                  aria-label="Close mobile sidebar"
                  className="btn btn-ghost btn-xs lg:hidden"
                >
                  ✕
                </label>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setSearchParams({
                  ...(selectedProject !== 'all' ? { project_id: selectedProject } : {}),
                  new_chat: '1',
                });
                setInput('');
                setSelectedFile(null);
                setEditingMessageId(null);
                setError('');
              }}
              className="btn btn-primary btn-sm w-full rounded-xl font-semibold h-10"
            >
              New chat
            </button>

            <input
              type="text"
              placeholder="Search conversations"
              value={convSearch}
              onChange={(e) => setConvSearch(e.target.value)}
              className="input input-sm input-bordered bg-base-200 border-base-300 rounded-xl w-full"
            />

            <select
              value={selectedProject}
              onChange={(event) => {
                const nextParams = new URLSearchParams(searchParams);
                nextParams.delete('conversation_id');
                if (event.target.value === 'all') {
                  nextParams.delete('project_id');
                } else {
                  nextParams.set('project_id', event.target.value);
                }
                setSearchParams(nextParams);
              }}
              className="select select-sm select-bordered bg-base-100 border-base-300 rounded-xl w-full font-medium"
            >
              <option value="all">All projects</option>
              {(dataQuery.data?.projects ?? []).map((project) => (
                <option key={project.id} value={project.id}>{project.name}</option>
              ))}
            </select>
          </div>

          <div className="flex-1 overflow-y-auto px-3 pt-4 pb-3 space-y-4">
            {pinned.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-base-content/50 px-1">
                  Pinned
                </div>
                {pinned.map(renderConversationRow)}
              </div>
            )}

            {recent.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-base-content/50 px-1">
                  Recent
                </div>
                {recent.map(renderConversationRow)}
              </div>
            )}
          </div>

          <div className="shrink-0 relative z-20 bg-base-100 p-3 pt-2.5 border-t border-base-300/60 space-y-2">
            <div className="grid grid-cols-2 gap-1.5">
              <Link to="/projects" className="btn btn-xs bg-base-100 border-base-300 rounded-lg font-normal">
                Projects
              </Link>
              <Link to="/memory" className="btn btn-xs bg-base-100 border-base-300 rounded-lg font-normal">
                Memory
              </Link>
              <Link to="/usage" className="btn btn-xs bg-base-100 border-base-300 rounded-lg font-normal">
                Usage
              </Link>
              <Link to="/security" className="btn btn-xs bg-base-100 border-base-300 rounded-lg font-normal">
                Security
              </Link>
            </div>
            <button
              type="button"
              onClick={() => navigate('/trash')}
              className="btn btn-sm w-full justify-start bg-base-100 border-base-300 hover:bg-base-200 rounded-xl font-medium"
            >
              Archived and trash
            </button>
          </div>
        </aside>
      </div>

      <AdvancedSettingsDrawer
        open={settingsOpen}
        value={advSettings}
        onClose={() => setSettingsOpen(false)}
        onApply={setAdvSettings}
      />
    </div>
  );
}

export default Chat;
