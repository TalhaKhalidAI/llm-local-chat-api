import { Link, useParams } from 'react-router-dom';
import { DataGridTable, type DataGridColumn } from '../../components/DataGridTable';
import { AppShell } from '../../components/MaestraiBrand';
import { useMessageDetailsQuery } from './query';

interface AgentStepRow {
  id: string;
  step: number;
  tool: string;
  status: string;
  duration: string;
  argumentsText: string;
  observationText: string;
}

interface SourceRow {
  id: string;
  num: number;
  type: string;
  title: string;
  urlOrPath: string;
}

function MessageDetails() {
  const { id } = useParams<{ id: string }>();
  const messageQuery = useMessageDetailsQuery(id);
  const message = messageQuery.data;
  const steps: AgentStepRow[] = (message?.tool_calls ?? []).map((toolCall) => ({
    id: toolCall.id,
    step: toolCall.step_index,
    tool: toolCall.tool_name,
    status: toolCall.status,
    duration: toolCall.duration_ms === null || toolCall.duration_ms === undefined
      ? 'Not reported'
      : `${toolCall.duration_ms} ms`,
    argumentsText: JSON.stringify(toolCall.arguments),
    observationText: toolCall.observation ?? '',
  }));
  const sources: SourceRow[] = (message?.citations ?? []).map((citation) => ({
    id: citation.id,
    num: citation.citation_index,
    type: citation.source_type,
    title: citation.title,
    urlOrPath: citation.url_or_path,
  }));

  const stepColumns: DataGridColumn<AgentStepRow>[] = [
    { key: 'step', label: 'Step' },
    { key: 'tool', label: 'Tool', render: (value) => <span className="font-semibold">{value}</span> },
    { key: 'status', label: 'Status' },
    { key: 'duration', label: 'Duration' },
  ];
  const sourceColumns: DataGridColumn<SourceRow>[] = [
    { key: 'num', label: '#' },
    { key: 'type', label: 'Type' },
    { key: 'title', label: 'Title', render: (value) => <span className="font-semibold">{value}</span> },
    { key: 'urlOrPath', label: 'URL or path' },
  ];

  return (
    <AppShell variant="app" mobileTitle="Message details">
      <div className="space-y-6 max-w-6xl">
        <div className="flex items-center gap-3">
          <Link
            to={message ? `/chat?conversation_id=${encodeURIComponent(message.conversation_id)}` : '/chat'}
            className="btn btn-sm bg-base-100 border-base-300 hover:bg-base-200 rounded-xl font-medium"
          >
            Back to chat
          </Link>
          <h1 className="text-2xl font-bold text-base-content">Message details</h1>
        </div>

        {messageQuery.isLoading && <p role="status" className="text-sm text-base-content/60">Loading message…</p>}
        {messageQuery.isError && (
          <p role="alert" className="alert alert-error text-sm">
            {messageQuery.error instanceof Error ? messageQuery.error.message : 'Could not load message details.'}
          </p>
        )}
        {message && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {[
                { label: 'Status', value: message.status },
                { label: 'Finish reason', value: message.finish_reason ?? 'Not reported' },
                { label: 'Tokens (in / out)', value: `${message.prompt_tokens} / ${message.completion_tokens}` },
                { label: 'Latency', value: message.latency_ms === null || message.latency_ms === undefined ? 'Not reported' : `${message.latency_ms} ms` },
              ].map((stat) => (
                <div key={stat.label} className="card bg-base-100 border border-base-300 rounded-2xl p-4 space-y-1">
                  <div className="text-xs text-base-content/60">{stat.label}</div>
                  <div className="text-sm font-bold text-base-content">{stat.value}</div>
                </div>
              ))}
            </div>
            <section className="space-y-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">Agent steps</h2>
              <DataGridTable
                columns={stepColumns}
                data={steps}
                rowKey="id"
                defaultSortKey="step"
                searchPlaceholder="Search steps"
                showPagination={false}
                showFilterRowByDefault={false}
                renderExpandedRow={(row) => (
                  <div className="space-y-2 text-sm">
                    <div><div className="text-xs text-base-content/60">Arguments</div><div className="font-semibold">{row.argumentsText}</div></div>
                    <div><div className="text-xs text-base-content/60">Observation</div><div className="font-semibold">{row.observationText}</div></div>
                  </div>
                )}
              />
              {!steps.length && <p className="text-sm text-base-content/60">No tool calls for this message.</p>}
            </section>
            <section className="space-y-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">Sources</h2>
              <DataGridTable
                columns={sourceColumns}
                data={sources}
                rowKey="id"
                searchPlaceholder="Search sources"
                showPagination={false}
                showFilterRowByDefault={false}
              />
              {!sources.length && <p className="text-sm text-base-content/60">No citations for this message.</p>}
            </section>
          </>
        )}
      </div>
    </AppShell>
  );
}

export default MessageDetails;
