import { Link } from 'react-router-dom';
import { DataGridTable, type DataGridColumn } from '../../components/DataGridTable';
import { AppShell } from '../../components/MaestraiBrand';
import { SAMPLE_AGENT_STEPS, SAMPLE_SOURCES } from './query';
import type { AgentStepRow, SourceDetailRow } from './types';

function MessageDetails() {
  const stepColumns: DataGridColumn<AgentStepRow>[] = [
    { key: 'step', label: 'Step' },
    { key: 'tool', label: 'Tool', render: (v) => <span className="font-semibold">{v}</span> },
    {
      key: 'status',
      label: 'Status',
      render: (v) => (
        <span className="badge badge-sm bg-success-content text-success border-0 font-semibold px-2.5">
          {v}
        </span>
      ),
    },
    { key: 'duration', label: 'Duration' },
  ];

  const sourceColumns: DataGridColumn<SourceDetailRow>[] = [
    { key: 'num', label: '#' },
    {
      key: 'type',
      label: 'Type',
      render: (v) => (
        <span className="badge badge-sm bg-secondary text-primary border-0 font-medium px-2.5">
          {v}
        </span>
      ),
    },
    { key: 'title', label: 'Title', render: (v) => <span className="font-semibold">{v}</span> },
    { key: 'urlOrPath', label: 'Url or path' },
  ];

  return (
    <AppShell variant="app" mobileTitle="Message details">
      <div className="space-y-6 max-w-6xl">
        <div className="flex items-center gap-3">
          <Link
            to="/chat"
            className="btn btn-sm bg-base-100 border-base-300 hover:bg-base-200 rounded-xl font-medium"
          >
            Back to chat
          </Link>
          <h1 className="text-2xl font-bold text-base-content">Message details</h1>
        </div>

        {/* 4 Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {[
            { label: 'Status', value: 'completed' },
            { label: 'Finish reason', value: 'stop' },
            { label: 'Tokens (in / out)', value: '[N] / [N]' },
            { label: 'Latency', value: '[N] ms' },
          ].map((stat) => (
            <div key={stat.label} className="card bg-base-100 border border-base-300 rounded-2xl p-4 space-y-1">
              <div className="text-xs text-base-content/60">{stat.label}</div>
              <div className="text-sm font-bold text-base-content">{stat.value}</div>
            </div>
          ))}
        </div>

        {/* Agent Steps Section */}
        <section className="space-y-2.5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
            Agent steps
          </h2>
          <DataGridTable
            columns={stepColumns}
            data={SAMPLE_AGENT_STEPS}
            rowKey="id"
            defaultSortKey="step"
            searchPlaceholder="Search steps"
            showPagination={false}
            showFilterRowByDefault={false}
            renderExpandedRow={(row) => (
              <div className="space-y-2 text-sm">
                <div>
                  <div className="text-xs text-base-content/60">Arguments</div>
                  <div className="font-semibold text-base-content">{row.argumentsText}</div>
                </div>
                <div>
                  <div className="text-xs text-base-content/60">Observation</div>
                  <div className="font-semibold text-base-content">{row.observationText}</div>
                </div>
              </div>
            )}
          />
        </section>

        {/* Sources Section */}
        <section className="space-y-2.5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-base-content/60">
            Sources
          </h2>
          <DataGridTable
            columns={sourceColumns}
            data={SAMPLE_SOURCES}
            rowKey="id"
            searchPlaceholder="Search sources"
            showPagination={false}
            showFilterRowByDefault={false}
          />
        </section>
      </div>
    </AppShell>
  );
}

export default MessageDetails;
