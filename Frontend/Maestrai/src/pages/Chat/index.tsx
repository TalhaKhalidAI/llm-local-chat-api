import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { MaestraiLogo } from '../../components/MaestraiBrand';
import { AdvancedSettingsDrawer } from './AdvancedSettingsDrawer';
import { DesignArtifactCard } from './DesignArtifactCard';
import type { DesignArtifact } from './DesignArtifactCard';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  useChatDataQuery,
  useChatMessagesQuery,
  useSendChatMutation,
  useUpdateConversationMutation,
} from './query';
import type { ChatMessageItem, ComposerMode } from './types';
import { useChatSettingsStore } from '../../store/chatSettingsStore';

function ChatMarkdown({ children }: { children: string }) {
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
        {children}
      </ReactMarkdown>
    </div>
  );
}

function Chat() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeConvId = searchParams.get('conversation_id');
  const selectedProject = searchParams.get('project_id') ?? 'all';
  const hasInitializedConversation = useRef(false);
  const [convSearch, setConvSearch] = useState('');
  const [selectedModelOverride, setSelectedModelOverride] = useState('');
  const [input, setInput] = useState('');
  const activeRequestController = useRef<AbortController | null>(null);
  const [optimisticPrompt, setOptimisticPrompt] = useState<string | null>(null);
  const [streamingContent, setStreamingContent] = useState('');
  const [optimisticUserMessageId, setOptimisticUserMessageId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [mode, setMode] = useState<ComposerMode>('chat');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [useWeb, setUseWeb] = useState(false);
  const [useDocs, setUseDocs] = useState(false);
  const [useAgent, setUseAgent] = useState(true);
  const [agentSteps, setAgentSteps] = useState(3);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const advSettings = useChatSettingsStore((state) => state.advancedSettings);
  const setAdvSettings = useChatSettingsStore((state) => state.setAdvancedSettings);
  const dataQuery = useChatDataQuery();
  const selectedModel = selectedModelOverride || dataQuery.data?.model.active_model || '';
  const messagesQuery = useChatMessagesQuery(activeConvId ?? undefined);
  const sendChat = useSendChatMutation();
  const updateConversation = useUpdateConversationMutation();
  const activeConvData = dataQuery.data?.conversations.find((conversation) => conversation.id === activeConvId);
  const conversations = (dataQuery.data?.conversations ?? []).map((conversation) => ({
    id: conversation.id,
    title: conversation.title,
    pinned: conversation.is_pinned,
    projectId: conversation.project_id ?? 'all',
    project: dataQuery.data?.projects.find((project) => project.id === conversation.project_id)?.name ?? 'Standalone',
    archived: conversation.is_archived,
  }));

  useEffect(() => () => activeRequestController.current?.abort(), []);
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
    if (optimisticUserMessageId && messages.some((message) => message.id === optimisticUserMessageId)) {
      setOptimisticPrompt(null);
      setStreamingContent('');
      setOptimisticUserMessageId(null);
    }
  }, [messages, optimisticUserMessageId]);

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

  const submitPrompt = async (
    text: string,
    branchFromUserMessage?: ChatMessageItem,
    clearComposer = false,
  ) => {
    if (!text.trim() || !selectedModel || sendChat.isPending || activeRequestController.current) return;
    const requestController = new AbortController();
    activeRequestController.current = requestController;
    const branchUserIndex = branchFromUserMessage
      ? messages.findIndex((message) => message.id === branchFromUserMessage.id)
      : -1;
    const history = branchUserIndex >= 0 ? messages.slice(0, branchUserIndex) : messages;
    const requestMessages = [
      ...history.map(({ role, content }) => ({ role, content })),
      { role: 'user', content: text.trim() },
    ];
    setError('');
    setOptimisticPrompt(text.trim());
    setStreamingContent('');
    setOptimisticUserMessageId(null);
    setUploadProgress(selectedFile ? 0 : null);
    let responseUserMessageId: string | null = null;
    try {
      const response = await sendChat.mutateAsync({
        model: selectedModel,
        messages: requestMessages,
        conversationId: activeConvId ?? undefined,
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
        file: selectedFile ?? undefined,
        onUploadProgress: setUploadProgress,
        onStreamContent: (content) => setStreamingContent((previous) => previous + content),
        signal: requestController.signal,
      });
      responseUserMessageId = response.user_message_id;
      setOptimisticUserMessageId(responseUserMessageId);
      setSearchParams({
        conversation_id: response.conversation_id,
        ...(selectedProject !== 'all' ? { project_id: selectedProject } : {}),
      });
      if (clearComposer) {
        setInput('');
        setSelectedFile(null);
        setEditingMessageId(null);
      }
    } catch (requestError) {
      if (!requestController.signal.aborted) {
        setError(requestError instanceof Error ? requestError.message : 'Could not send this message.');
      }
    } finally {
      if (activeRequestController.current === requestController) {
        activeRequestController.current = null;
      }
      setUploadProgress(null);
      if (!responseUserMessageId) {
        setOptimisticPrompt(null);
        setStreamingContent('');
        setOptimisticUserMessageId(null);
      }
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

  return (
    <div className="drawer lg:drawer-open h-screen overflow-hidden bg-base-200">
      <input id="chat-sidebar-drawer" type="checkbox" className="drawer-toggle" />

      {/* Center + Right Workspace */}
      <div className="drawer-content flex flex-col h-screen min-w-0">
        {/* Top Chat Header */}
        <header className="bg-base-100 border-b border-base-300 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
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
                        disabled={sendChat.isPending}
                        onClick={() => editMessage(msg)}
                        className="btn btn-xs bg-base-100 border-base-300 hover:bg-base-200 rounded-xl font-medium"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={sendChat.isPending}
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
                          disabled={sendChat.isPending}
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
              {optimisticPrompt !== null && (
                <>
                  <div className="flex flex-col items-end">
                    <div className="max-w-xs whitespace-pre-wrap break-words rounded-2xl bg-secondary px-4 py-3 text-sm text-base-content">
                      {optimisticPrompt}
                    </div>
                  </div>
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
                  onClick={() => setUseWeb((v) => !v)}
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
                  onClick={() => setUseDocs((v) => !v)}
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
                  onClick={() => setUseAgent((v) => !v)}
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
                      onClick={() => setAgentSteps((s) => Math.max(1, s - 1))}
                      className="btn btn-xs btn-square bg-base-100 border-base-300 rounded-lg"
                    >
                      -
                    </button>
                    <span className="text-xs font-semibold text-base-content">
                      {agentSteps} steps
                    </span>
                    <button
                      type="button"
                      onClick={() => setAgentSteps((s) => Math.min(6, s + 1))}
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
                        disabled={sendChat.isPending}
                        onClick={() => setSelectedFile(null)}
                        className="btn btn-xs"
                      >
                        Remove
                      </button>
                    </div>
                    {sendChat.isPending && (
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
                {sendChat.isPending ? (
                  <button
                    type="button"
                    onClick={() => activeRequestController.current?.abort()}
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
      <div className="drawer-side z-30">
        <label htmlFor="chat-sidebar-drawer" aria-label="close sidebar" className="drawer-overlay" />
        <aside className="w-60 h-full bg-base-100 border-r border-base-300 flex flex-col justify-between p-3">
          <div className="space-y-3 overflow-y-auto">
            <div className="flex items-center justify-between px-1 pt-1">
              <Link to="/chat" className="flex items-center gap-2 font-bold text-base">
                <MaestraiLogo className="w-4 h-4 text-primary" />
                <span>Maestrai</span>
              </Link>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="btn btn-ghost btn-xs xl:hidden text-primary"
              >
                Settings
              </button>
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

            {pinned.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-base-content/50 px-1">
                  Pinned
                </div>
                {pinned.map((conv) => (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => selectConversation(conv.id)}
                    className={`btn btn-sm w-full justify-start rounded-xl font-medium border truncate ${
                      activeConvId === conv.id
                        ? 'bg-secondary border-primary/20 text-base-content'
                        : 'bg-base-100 border-base-300 text-base-content'
                    }`}
                  >
                    {conv.title}
                  </button>
                ))}
              </div>
            )}

            {recent.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-base-content/50 px-1">
                  Recent
                </div>
                {recent.map((conv) => (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => selectConversation(conv.id)}
                    className={`btn btn-sm w-full justify-start rounded-xl font-medium border truncate ${
                      activeConvId === conv.id
                        ? 'bg-secondary border-primary/20 text-base-content'
                        : 'bg-base-100 border-base-300 text-base-content'
                    }`}
                  >
                    {conv.title}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-base-300/60 space-y-2">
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
