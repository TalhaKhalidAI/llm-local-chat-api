import { useMemo, useState } from 'react';
import { AppShell } from '../../components/MaestraiBrand';
import { useAdminDashboardQuery } from './query';

const CHART_XS = [46, 156, 266, 376, 486, 596, 706];
const CHART_BOTTOM = 190;
const DONUT_CIRCUMFERENCE = 2 * Math.PI * 60;

function DonutChart({
  label,
  segments,
}: {
  label: string;
  segments: { label: string; value: number; color: string }[];
}) {
  return (
    <div className="flex min-h-56 items-center justify-center gap-5">
      <svg viewBox="0 0 180 180" role="img" aria-label={label} className="h-40 w-40 shrink-0">
        <circle cx="90" cy="90" r="60" fill="none" stroke="#e7e2dc" strokeWidth="28" />
        <g transform="rotate(-90 90 90)">
          {segments.map((segment, index) => {
            const length = DONUT_CIRCUMFERENCE * (segment.value / 100);
            const preceding = segments.slice(0, index)
              .reduce((sum, prior) => sum + DONUT_CIRCUMFERENCE * (prior.value / 100), 0);
            return (
              <circle
                key={`${segment.label}-${index}`}
                cx="90"
                cy="90"
                r="60"
                fill="none"
                stroke={segment.color}
                strokeWidth="28"
                strokeDasharray={`${length} ${DONUT_CIRCUMFERENCE - length}`}
                strokeDashoffset={-preceding}
              />
            );
          })}
        </g>
      </svg>
      <ul className="space-y-2.5">
        {segments.map((segment) => (
          <li key={segment.label} className="flex items-center gap-2 text-sm text-base-content">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: segment.color }} />
            {segment.label}
          </li>
        ))}
      </ul>
    </div>
  );
}

function AdminOverview() {
  const [range, setRange] = useState<'7 days' | '30 days' | '90 days'>('30 days');
  const [model, setModel] = useState('all');
  const dashboardQuery = useAdminDashboardQuery(Number.parseInt(range, 10), model === 'all' ? undefined : model);
  const dashboard = dashboardQuery.data;
  const entries = dashboard?.usage.entries ?? [];
  const dailyUsage = useMemo(() => {
    const rangeDays = Number.parseInt(range, 10);
    const end = new Date();
    const start = new Date(end);
    start.setDate(start.getDate() - rangeDays + 1);
    const stride = rangeDays / CHART_XS.length;
    return CHART_XS.map((_, index) => {
      const binStart = new Date(start.getTime() + index * stride * 86_400_000);
      const binEnd = new Date(start.getTime() + (index + 1) * stride * 86_400_000);
      const bin = entries.filter((entry) => {
        const createdAt = new Date(entry.created_at).getTime();
        return createdAt >= binStart.getTime() && createdAt < binEnd.getTime();
      });
      return {
        label: binStart.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
        prompt: bin.reduce((sum, entry) => sum + entry.prompt_tokens, 0),
        completion: bin.reduce((sum, entry) => sum + entry.completion_tokens, 0),
        requests: bin.length,
      };
    });
  }, [entries, range]);

  const yPoints = (values: number[]) => {
    const max = Math.max(...values, 1);
    return values.map((value) => CHART_BOTTOM - (value / max) * 145);
  };
  const promptPoints = yPoints(dailyUsage.map((day) => day.prompt));
  const completionPoints = yPoints(dailyUsage.map((day) => day.completion));
  const makePath = (points: number[]) => points
    .map((y, index) => `${index === 0 ? 'M' : 'L'} ${CHART_XS[index]} ${y}`)
    .join(' ');
  const promptPath = makePath(promptPoints);
  const completionPath = makePath(completionPoints);
  const makeArea = (path: string) =>
    `${path} L ${CHART_XS[CHART_XS.length - 1]} ${CHART_BOTTOM} L ${CHART_XS[0]} ${CHART_BOTTOM} Z`;

  const byModel = (dashboard?.summary.by_model ?? []).filter((item) =>
    model === 'all' || item.model === model
  );
  const modelTotal = byModel.reduce((sum, item) => sum + item.total_tokens, 0);
  const modelSegments = byModel.map((item, index) => ({
    label: item.model,
    value: modelTotal ? (item.total_tokens / modelTotal) * 100 : 0,
    color: ['#ae461c', '#31847d', '#c58a5b', '#78716c'][index % 4],
  })).filter((segment) => segment.value > 0);
  const userNames = new Map((dashboard?.users.users ?? []).map((user) => [user.id, user.username]));
  const topUsers = [...entries.reduce((totals, entry) => {
    totals.set(entry.user_id, (totals.get(entry.user_id) ?? 0) + entry.total_tokens);
    return totals;
  }, new Map<number, number>()).entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, 5);
  const maxUserTokens = Math.max(...topUsers.map(([, total]) => total), 1);
  const activeUsers = (dashboard?.users.users ?? []).filter((user) => user.is_active && !user.disabled).length;
  const disabledUsers = (dashboard?.users.users ?? []).length - activeUsers;
  const deletedUsers = dashboard?.deletedUsers.total ?? 0;
  const userTotal = activeUsers + disabledUsers + deletedUsers;
  const userStatusSegments = userTotal
    ? [
        { label: 'Active', value: (activeUsers / userTotal) * 100, color: '#31847d' },
        { label: 'Disabled', value: (disabledUsers / userTotal) * 100, color: '#9a7a43' },
        { label: 'Deleted', value: (deletedUsers / userTotal) * 100, color: '#b42318' },
      ].filter((segment) => segment.value > 0)
    : [];
  const maxRequests = Math.max(...dailyUsage.map((day) => day.requests), 1);

  return (
    <AppShell variant="admin" mobileTitle="Dashboard">
      <div className="space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-base-content">Dashboard</h1>
          <div className="flex flex-wrap items-center gap-2">
            <div className="join">
              {(['7 days', '30 days', '90 days'] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setRange(item)}
                  aria-pressed={range === item}
                  className={`btn btn-sm join-item border-base-300 ${
                    range === item ? 'btn-primary text-primary-content' : 'bg-base-100 text-base-content hover:bg-base-200'
                  }`}
                >
                  {item}
                </button>
              ))}
            </div>
            <select
              aria-label="Filter dashboard by model"
              value={model}
              onChange={(event) => setModel(event.target.value)}
              className="select select-sm select-bordered rounded-xl border-base-300 bg-base-100 font-medium"
            >
              <option value="all">All models</option>
              {byModel.map((item) => <option key={item.model} value={item.model}>{item.model}</option>)}
            </select>
          </div>
        </header>

        {dashboardQuery.isLoading && <p role="status" className="text-sm text-base-content/60">Loading dashboard…</p>}
        {dashboardQuery.isError && (
          <p role="alert" className="alert alert-error text-sm">
            {dashboardQuery.error instanceof Error ? dashboardQuery.error.message : 'Could not load dashboard data.'}
          </p>
        )}

        <section aria-label="Summary metrics" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            { label: 'Users', value: dashboard?.users.total },
            { label: 'Conversations', value: dashboard?.conversations.total },
            { label: 'Requests', value: dashboard?.summary.total_requests },
            { label: 'Total tokens', value: dashboard?.summary.total_tokens },
          ].map((item) => (
            <div key={item.label} className="card space-y-1 rounded-2xl border border-base-300 bg-base-100 p-4">
              <div className="text-xs text-base-content/60">{item.label}</div>
              <div className="text-2xl font-bold text-base-content">{item.value ?? '—'}</div>
            </div>
          ))}
        </section>

        <section aria-label="Usage charts" className="grid grid-cols-1 gap-3 lg:grid-cols-12">
          <article className="card space-y-3 rounded-2xl border border-base-300 bg-base-100 p-4 lg:col-span-7">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-bold text-base-content">Tokens per day</h2>
              <span className="text-xs text-base-content/60">usage entries</span>
            </div>
            <svg viewBox="0 0 720 230" role="img" aria-label={`Prompt and completion tokens over ${range.toLowerCase()}`} className="h-56 w-full" preserveAspectRatio="none">
              {[30, 82, 134, 186].map((y) => (
                <line key={y} x1="46" y1={y} x2="710" y2={y} className="stroke-base-300" strokeWidth="1" />
              ))}
              <path d={makeArea(promptPath)} fill="#ae461c" fillOpacity="0.12" />
              <path d={makeArea(completionPath)} fill="#78716c" fillOpacity="0.18" />
              <path d={promptPath} fill="none" stroke="#ae461c" strokeWidth="3" />
              <path d={completionPath} fill="none" stroke="#31847d" strokeWidth="3" />
              {dailyUsage.map((day, index) => (
                <text key={`${day.label}-${index}`} x={CHART_XS[index]} y="211" textAnchor="middle" className="fill-base-content/60 text-[11px]">
                  {day.label}
                </text>
              ))}
            </svg>
            <div className="flex flex-wrap gap-4 text-xs text-base-content">
              <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm bg-primary" /> Prompt</span>
              <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm bg-[#31847d]" /> Completion</span>
            </div>
          </article>

          <article className="card space-y-3 rounded-2xl border border-base-300 bg-base-100 p-4 lg:col-span-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-bold text-base-content">Tokens by model</h2>
              <span className="text-xs text-base-content/60">usage summary</span>
            </div>
            {modelSegments.length
              ? <DonutChart label="Token share by model" segments={modelSegments} />
              : <p className="py-12 text-center text-sm text-base-content/60">No model usage in this period.</p>}
          </article>
        </section>

        <section aria-label="Additional dashboard charts" className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          <article className="card space-y-3 rounded-2xl border border-base-300 bg-base-100 p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-base-content">Top users by tokens</h2>
              <span className="text-xs text-base-content/60">usage entries</span>
            </div>
            <div className="space-y-3 py-1">
              {topUsers.map(([userId, tokens]) => (
                <div key={userId} className="flex items-center gap-3">
                  <span className="w-16 shrink-0 truncate text-[11px] text-base-content/60">{userNames.get(userId) ?? `User ${userId}`}</span>
                  <div className="h-4 flex-1 overflow-hidden rounded-sm bg-base-200">
                    <div className="h-full rounded-sm bg-primary" style={{ width: `${(tokens / maxUserTokens) * 100}%` }} />
                  </div>
                </div>
              ))}
              {!topUsers.length && <p className="text-sm text-base-content/60">No usage entries.</p>}
            </div>
          </article>

          <article className="card space-y-3 rounded-2xl border border-base-300 bg-base-100 p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-base-content">Requests per period</h2>
              <span className="text-xs text-base-content/60">usage entries</span>
            </div>
            <svg viewBox="0 0 360 190" role="img" aria-label={`Requests over ${range.toLowerCase()}`} className="h-48 w-full">
              {[30, 80, 130, 180].map((y) => (
                <line key={y} x1="34" y1={y} x2="356" y2={y} className="stroke-base-300" strokeWidth="1" />
              ))}
              {dailyUsage.map((day, index) => {
                const height = (day.requests / maxRequests) * 150;
                const x = 42 + index * 44;
                return (
                  <g key={`${day.label}-${index}`}>
                    <rect x={x} y={180 - height} width="26" height={height} rx="3" fill="#c58a5b" />
                    <text x={x + 13} y="188" textAnchor="middle" className="fill-base-content/60 text-[9px]">{day.label}</text>
                  </g>
                );
              })}
            </svg>
          </article>

          <article className="card space-y-3 rounded-2xl border border-base-300 bg-base-100 p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-base-content">Users by status</h2>
              <span className="text-xs text-base-content/60">user lists</span>
            </div>
            {userStatusSegments.length
              ? <DonutChart label="Users by status" segments={userStatusSegments} />
              : <p className="py-12 text-center text-sm text-base-content/60">No users found.</p>}
          </article>
        </section>
      </div>
    </AppShell>
  );
}

export default AdminOverview;
