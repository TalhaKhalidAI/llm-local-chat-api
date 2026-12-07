import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { MaestraiLogo } from '../../components/MaestraiBrand';
import { AdvancedSettingsDrawer } from './AdvancedSettingsDrawer';
import {
  DEFAULT_ADVANCED_SETTINGS,
  INITIAL_CONVERSATIONS,
  INITIAL_MESSAGES,
  INITIAL_SOURCES,
} from './query';
import type { AdvancedSettingsState, ChatMessageItem, ComposerMode } from './types';

function Chat() {
  const navigate = useNavigate();
  const [conversations] = useState(INITIAL_CONVERSATIONS);
  const [activeConvId, setActiveConvId] = useState('c1');
  const [convSearch, setConvSearch] = useState('');
  const [selectedProject, setSelectedProject] = useState('all');
  const [selectedModel, setSelectedModel] = useState('Llama-3.1-8B-Instruct');
  const [messages, setMessages] = useState<ChatMessageItem[]>(INITIAL_MESSAGES);
  const [input, setInput] = useState('');
  const [mode, setMode] = useState<ComposerMode>('chat');
  const [useWeb, setUseWeb] = useState(false);
  const [useDocs, setUseDocs] = useState(false);
  const [useAgent, setUseAgent] = useState(true);
  const [agentSteps, setAgentSteps] = useState(3);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [advSettings, setAdvSettings] = useState<AdvancedSettingsState>(DEFAULT_ADVANCED_SETTINGS);

  const activeConv = conversations.find((c) => c.id === activeConvId) || conversations[0];
  const filteredConvs = conversations.filter((c) => {
    const matchText = !convSearch.trim() || c.title.toLowerCase().includes(convSearch.toLowerCase());
    const matchProj = selectedProject === 'all' || c.project === selectedProject;
    return matchText && matchProj;
  });

  const pinned = filteredConvs.filter((c) => c.pinned);
  const recent = filteredConvs.filter((c) => !c.pinned);

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    if (!text) return;
    const userMsg: ChatMessageItem = { id: `u-${Date.now()}`, role: 'user', content: text };
    const assistantMsg: ChatMessageItem = {
      id: `a-${Date.now() + 1}`,
      role: 'assistant',
      content: `[Assistant reply for "${text}" in ${mode} mode]`,
      sources: INITIAL_SOURCES,
      stepsLabel: useAgent ? `Steps (${agentSteps}): web_search [N] ms, db_lookup [N] ms` : undefined,
      versionIndex: 1,
      versionTotal: 1,
    };
    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    setInput('');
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
              className="btn btn-sm bg-base-100 border-base-300 rounded-xl lg:hidden"
            >
              Menu
            </label>
            <h1 className="font-semibold text-base text-base-content truncate">
              {activeConv?.title || 'New conversation'}
            </h1>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <select
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value)}
              className="select select-sm select-bordered bg-base-100 border-base-300 rounded-xl text-sm font-medium"
            >
              <option value="Llama-3.1-8B-Instruct">Llama-3.1-8B-Instruct</option>
              <option value="Qwen2.5-Coder-7B-Instruct">Qwen2.5-Coder-7B-Instruct</option>
              <option value="DeepSeek-V2-Lite-Chat">DeepSeek-V2-Lite-Chat</option>
            </select>
            <button type="button" className="btn btn-sm bg-base-100 border-base-300 rounded-xl font-medium">
              Pin
            </button>
            <button type="button" className="btn btn-sm bg-base-100 border-base-300 rounded-xl font-medium">
              Archive
            </button>
          </div>
        </header>

        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Chat Thread + Composer */}
          <div className="flex-1 flex flex-col min-w-0 bg-base-200">
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
              {messages.map((msg) =>
                msg.role === 'user' ? (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-xs sm:max-w-md rounded-2xl bg-secondary px-4 py-3 text-sm text-base-content">
                      {msg.content}
                    </div>
                  </div>
                ) : (
                  <div key={msg.id} className="max-w-xl">
                    <div className="card bg-base-100 border border-base-300 rounded-2xl p-4 sm:p-5 space-y-3">
                      <div className="flex flex-wrap items-center gap-2 text-sm text-base-content leading-relaxed">
                        <span>{msg.content}</span>
                        {msg.sources?.map((s) => (
                          <span
                            key={s.index}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-secondary px-2 py-0.5 text-xs text-primary font-medium"
                          >
                            <span className="font-bold">{s.index}</span>
                            <span>{s.type}</span>
                          </span>
                        ))}
                      </div>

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
                        {['Good', 'Bad', 'Edit', 'Regenerate'].map((act) => (
                          <button
                            key={act}
                            type="button"
                            className="btn btn-xs sm:btn-sm bg-base-100 border-base-300 hover:bg-base-200 rounded-xl font-medium"
                          >
                            {act}
                          </button>
                        ))}
                        {msg.versionTotal && (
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
            </div>

            {/* Bottom Composer */}
            <form
              onSubmit={handleSend}
              className="bg-base-100 border-t border-base-300 p-3 sm:p-4 space-y-2.5 shrink-0"
            >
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
              <div className="flex items-center gap-2">
                <label className="btn btn-sm sm:btn-md bg-base-100 border-base-300 rounded-xl font-medium cursor-pointer">
                  Attach
                  <input type="file" className="hidden" />
                </label>
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Message"
                  className="input input-bordered bg-base-200 border-base-300 rounded-xl flex-1 text-sm"
                />
                <button type="submit" className="btn btn-primary btn-sm sm:btn-md rounded-xl px-5 font-semibold">
                  Send
                </button>
              </div>
            </form>
          </div>

          {/* Right Panel: Sources & This Conversation */}
          <aside className="hidden xl:flex flex-col w-72 shrink-0 bg-base-100 border-l border-base-300 p-4 space-y-5 overflow-y-auto">
            <div className="space-y-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-base-content/60">
                Sources
              </div>
              {INITIAL_SOURCES.map((src) => (
                <div
                  key={src.index}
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
                [N] requests · [N] tokens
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
              onClick={() => setMessages([])}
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
              onChange={(e) => setSelectedProject(e.target.value)}
              className="select select-sm select-bordered bg-base-100 border-base-300 rounded-xl w-full font-medium"
            >
              <option value="all">All projects</option>
              <option value="VeriFlow Backend">VeriFlow Backend</option>
              <option value="Contracts">Contracts</option>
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
                    onClick={() => setActiveConvId(conv.id)}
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
                    onClick={() => setActiveConvId(conv.id)}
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
