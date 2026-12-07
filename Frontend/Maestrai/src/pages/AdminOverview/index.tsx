import { useState } from 'react';
import { AppShell } from '../../components/MaestraiBrand';
import {
  SAMPLE_COMPLETION_POINTS,
  SAMPLE_DASHBOARD_DATES,
  SAMPLE_MODEL_SEGMENTS,
  SAMPLE_PROMPT_POINTS,
  SAMPLE_REQUEST_BARS,
  SAMPLE_TOP_USERS,
  SAMPLE_USER_STATUS_SEGMENTS,
} from './query.ts';

const chartXs = [46, 156, 266, 376, 486, 596, 706];
const chartBottom = 190;
const chartWidth = 720;
const donutCircumference = 2 * Math.PI * 60;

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
            const length = donutCircumference * (segment.value / 100);
            const precedingSegments = segments
              .slice(0, index)
              .reduce((total, previous) => total + donutCircumference * (previous.value / 100), 0);
            return (
              <circle
                key={`${segment.label}-${index}`}
                cx="90"
                cy="90"
                r="60"
                fill="none"
                stroke={segment.color}
                strokeWidth="28"
                strokeDasharray={`${length} ${donutCircumference - length}`}
                strokeDashoffset={-precedingSegments}
              />
            );
          })}
        </g>
      </svg>
      <ul className="space-y-2.5">
        {segments.map((segment, index) => (
          <li key={`${segment.label}-${index}`} className="flex items-center gap-2 text-sm text-base-content">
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

  const promptPath = SAMPLE_PROMPT_POINTS.map(
    (y, index) => `${index === 0 ? 'M' : 'L'} ${chartXs[index]} ${y}`
  ).join(' ');
  const completionPath = SAMPLE_COMPLETION_POINTS.map(
    (y, index) => `${index === 0 ? 'M' : 'L'} ${chartXs[index]} ${y}`
  ).join(' ');
  const promptArea = `${promptPath} L ${chartXs[chartXs.length - 1]} ${chartBottom} L ${chartXs[0]} ${chartBottom} Z`;
  const completionArea = `${completionPath} L ${chartXs[chartXs.length - 1]} ${chartBottom} L ${chartXs[0]} ${chartBottom} Z`;

  return (
    <AppShell variant="admin" mobileTitle="Dashboard">
      <div className="space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-base-content">Dashboard</h1>
          <div className="flex flex-wrap items-center gap-2">
            <span className="badge border-0 bg-secondary font-medium text-primary">
              Sample shapes, no real data
            </span>
            <div className="join">
              {(['7 days', '30 days', '90 days'] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setRange(item)}
                  aria-pressed={range === item}
                  className={`btn btn-sm join-item border-base-300 ${
                    range === item
                      ? 'btn-primary text-primary-content'
                      : 'bg-base-100 text-base-content hover:bg-base-200'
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
              <option value="model-1">[model]</option>
              <option value="model-2">[model]</option>
              <option value="model-3">[model]</option>
            </select>
          </div>
        </header>

        <section aria-label="Summary metrics" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            { label: 'Users', value: '[N]' },
            { label: 'Conversations', value: '[N]' },
            { label: 'Requests', value: '[N]' },
            { label: 'Total tokens', value: '[N]' },
          ].map((item) => (
            <div key={item.label} className="card space-y-1 rounded-2xl border border-base-300 bg-base-100 p-4">
              <div className="text-xs text-base-content/60">{item.label}</div>
              <div className="text-2xl font-bold text-base-content">{item.value}</div>
            </div>
          ))}
        </section>

        <section aria-label="Usage charts" className="grid grid-cols-1 gap-3 lg:grid-cols-12">
          <article className="card space-y-3 rounded-2xl border border-base-300 bg-base-100 p-4 lg:col-span-7">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-bold text-base-content">Tokens per day</h2>
              <span className="text-xs text-base-content/60">usage entries</span>
            </div>

            <svg
              viewBox={`0 0 ${chartWidth} 230`}
              role="img"
              aria-label={`Prompt and completion tokens over ${range.toLowerCase()}`}
              className="h-56 w-full"
              preserveAspectRatio="none"
            >
              {[30, 82, 134, 186].map((y) => (
                <g key={y}>
                  <text x="0" y={y + 4} className="fill-base-content/60 text-[12px]">[N]</text>
                  <line x1="46" y1={y} x2="710" y2={y} className="stroke-base-300" strokeWidth="1" />
                </g>
              ))}
              <path d={promptArea} fill="#ae461c" fillOpacity="0.12" />
              <path d={completionArea} fill="#78716c" fillOpacity="0.18" />
              <path d={promptPath} fill="none" stroke="#ae461c" strokeWidth="3" />
              <path d={completionPath} fill="none" stroke="#31847d" strokeWidth="3" />
              {SAMPLE_DASHBOARD_DATES.map((date, index) => (
                <text
                  key={`${date}-${index}`}
                  x={chartXs[index]}
                  y="211"
                  textAnchor="middle"
                  className="fill-base-content/60 text-[11px]"
                >
                  {date}
                </text>
              ))}
            </svg>

            <div className="flex flex-wrap gap-4 text-xs text-base-content">
              <span className="inline-flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-sm bg-primary" /> Prompt
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#31847d]" /> Completion
              </span>
            </div>
          </article>

          <article className="card space-y-3 rounded-2xl border border-base-300 bg-base-100 p-4 lg:col-span-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-bold text-base-content">Tokens by model</h2>
              <span className="text-xs text-base-content/60">usage summary</span>
            </div>
            <DonutChart label="Token share by model" segments={SAMPLE_MODEL_SEGMENTS} />
          </article>
        </section>

        <section aria-label="Additional dashboard charts" className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          <article className="card space-y-3 rounded-2xl border border-base-300 bg-base-100 p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-base-content">Top users by tokens</h2>
              <span className="text-xs text-base-content/60">usage entries</span>
            </div>
            <div className="space-y-3 py-1">
              {SAMPLE_TOP_USERS.map((width, index) => (
                <div key={index} className="flex items-center gap-3">
                  <span className="w-16 shrink-0 truncate text-[11px] text-base-content/60">[username]</span>
                  <div className="h-4 flex-1 overflow-hidden rounded-sm bg-base-200">
                    <div className="h-full rounded-sm bg-primary" style={{ width: `${width}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </article>

          <article className="card space-y-3 rounded-2xl border border-base-300 bg-base-100 p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-base-content">Requests per day</h2>
              <span className="text-xs text-base-content/60">usage entries</span>
            </div>
            <svg viewBox="0 0 360 190" role="img" aria-label="Requests per day" className="h-48 w-full">
              {[30, 80, 130, 180].map((y) => (
                <g key={y}>
                  <text x="0" y={y + 4} className="fill-base-content/60 text-[11px]">[N]</text>
                  <line x1="34" y1={y} x2="356" y2={y} className="stroke-base-300" strokeWidth="1" />
                </g>
              ))}
              {SAMPLE_REQUEST_BARS.map((height, index) => {
                const x = 42 + index * 44;
                return (
                  <g key={index}>
                    <rect
                      x={x}
                      y={180 - height}
                      width="26"
                      height={height}
                      rx="3"
                      fill="#c58a5b"
                    />
                    <text x={x + 13} y="188" textAnchor="middle" className="fill-base-content/60 text-[9px]">
                      [date]
                    </text>
                  </g>
                );
              })}
            </svg>
          </article>

          <article className="card space-y-3 rounded-2xl border border-base-300 bg-base-100 p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-base-content">Users by status</h2>
              <span className="text-xs text-base-content/60">users lists</span>
            </div>
            <DonutChart label="Users by status" segments={SAMPLE_USER_STATUS_SEGMENTS} />
          </article>
        </section>
      </div>
    </AppShell>
  );
}

export default AdminOverview;
