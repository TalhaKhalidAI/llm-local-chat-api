import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { TableAction, TableColumn } from './Table';

export interface DataGridColumn<T = any> extends TableColumn<T> {
  groupable?: boolean;
  filterable?: boolean;
  getValue?: (row: T) => any;
}

export interface DataGridTableProps<T = any> {
  columns: DataGridColumn<T>[];
  data: T[];
  rowKey?: string;
  zebra?: boolean;
  hover?: boolean;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  showRowNumbers?: boolean;
  emptyMessage?: string;
  onRowClick?: (row: T, index: number) => void;
  className?: string;
  isLoading?: boolean;
  actions?: TableAction<T>[];
  actionRenderer?: (row: T, index: number) => React.ReactNode;
  itemsPerPage?: number;
  showPagination?: boolean;
  showSearch?: boolean;
  searchPlaceholder?: string;
  defaultSortKey?: string;
  defaultSortDirection?: 'asc' | 'desc';
  showCheckbox?: boolean;
  selectedRows?: T[];
  onRowSelect?: (row: T, checked: boolean) => void;
  onSelectAll?: (checked: boolean) => void;
  checkboxDisabled?: (row: T) => boolean;
  selectable?: boolean;
  checkboxColor?: 'primary' | 'secondary' | 'accent' | 'success' | 'warning' | 'error' | 'ghost';
  renderExpandedRow?: (row: T) => React.ReactNode;
  autoDiscoverColumns?: boolean;
  defaultGroupBy?: string[];
  showFilterRowByDefault?: boolean;
  showGroupPanel?: boolean;
}

interface FlatGroupRow {
  type: 'group';
  groupKey: string;
  field: string;
  label: string;
  value: string;
  count: number;
  depth: number;
}

interface FlatDataRow<T> {
  type: 'data';
  row: T;
  index: number;
}

type FlatRow<T> = FlatGroupRow | FlatDataRow<T>;

const formatAutoCaption = (field: string): string =>
  field
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, (c) => c.toUpperCase());

const ACTION_VARIANT_CLASS: Record<string, string> = {
  info: 'bg-base-100 border-info/40 text-info hover:bg-info/10',
  warning: 'bg-base-100 border-warning/40 text-warning hover:bg-warning/10',
  error: 'bg-base-100 border-error/40 text-error hover:bg-error/10',
  success: 'bg-base-100 border-success/40 text-success hover:bg-success/10',
  primary: 'btn-primary text-primary-content',
  ghost: 'btn-ghost text-base-content/70',
  default: 'bg-base-100 border-primary/40 text-primary hover:bg-secondary',
};

export const DataGridTable = <T extends Record<string, any>>({
  columns,
  data = [],
  rowKey = 'id',
  zebra = false,
  hover = true,
  size = 'sm',
  showRowNumbers = false,
  emptyMessage = 'No records found',
  onRowClick,
  className = '',
  isLoading = false,
  actions,
  actionRenderer,
  itemsPerPage: initialItemsPerPage = 20,
  showPagination = true,
  showSearch = true,
  searchPlaceholder = 'Search records...',
  defaultSortKey,
  defaultSortDirection = 'asc',
  showCheckbox = false,
  selectedRows = [],
  onRowSelect,
  onSelectAll,
  checkboxDisabled,
  selectable = true,
  renderExpandedRow,
  autoDiscoverColumns = false,
  defaultGroupBy = [],
  showFilterRowByDefault = true,
  showGroupPanel = true,
}: DataGridTableProps<T>): JSX.Element => {
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialItemsPerPage);
  const [searchTerm, setSearchTerm] = useState('');
  const [sortKey, setSortKey] = useState<string | null>(defaultSortKey || null);
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>(defaultSortDirection);
  const containerRef = useRef<HTMLDivElement>(null);
  const [expandedRowKeys, setExpandedRowKeys] = useState<Record<string, boolean>>({});
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 849px)').matches : false
  );

  const [groupByKeys, setGroupByKeys] = useState<string[]>(defaultGroupBy);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [showFilterRow, setShowFilterRow] = useState<boolean>(showFilterRowByDefault);
  const [columnFilters, setColumnFilters] = useState<Record<string, string>>({});
  const [showColumnChooser, setShowColumnChooser] = useState(false);
  const [hiddenUserCols, setHiddenUserCols] = useState<Record<string, boolean>>({});
  const [enabledAutoCols, setEnabledAutoCols] = useState<Record<string, boolean>>({});
  const [draggedColKey, setDraggedColKey] = useState<string | null>(null);
  const [isGroupDropActive, setIsGroupDropActive] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setIsMobile(entry.contentRect.width < 850);
      }
    });
    observer.observe(el);
    setIsMobile(el.getBoundingClientRect().width < 850);
    return () => observer.disconnect();
  }, []);

  const autoDiscoveredColumns = useMemo<DataGridColumn<T>[]>(() => {
    if (!autoDiscoverColumns || !Array.isArray(data) || data.length === 0) return [];
    const configured = new Set(columns.map((c) => c.key));
    const discovered = new Set<string>();
    const sampleSize = Math.min(data.length, 20);
    for (let i = 0; i < sampleSize; i++) {
      const row = data[i];
      if (!row || typeof row !== 'object') continue;
      Object.keys(row).forEach((k) => {
        if (!configured.has(k) && typeof row[k] !== 'function') {
          discovered.add(k);
        }
      });
    }
    return Array.from(discovered).map((field) => ({
      key: field,
      label: formatAutoCaption(field),
      groupable: true,
      filterable: true,
      hideOnMobile: true,
      getValue: (r: T) => {
        const val = r?.[field];
        if (val === null || val === undefined) return '';
        if (typeof val === 'object') return JSON.stringify(val);
        return String(val);
      },
    }));
  }, [data, columns, autoDiscoverColumns]);

  const allColumns = useMemo<DataGridColumn<T>[]>(() => {
    const activeAuto = autoDiscoveredColumns.filter(
      (c) => enabledAutoCols[c.key] || groupByKeys.includes(c.key)
    );
    return [...columns, ...activeAuto];
  }, [columns, autoDiscoveredColumns, enabledAutoCols, groupByKeys]);

  const userVisibleColumns = useMemo(
    () => allColumns.filter((col) => !hiddenUserCols[col.key]),
    [allColumns, hiddenUserCols]
  );

  const hiddenMobileColumns = useMemo(
    () => (isMobile ? userVisibleColumns.filter((col) => col.hideOnMobile) : []),
    [userVisibleColumns, isMobile]
  );

  const visibleColumns = useMemo(
    () => (isMobile ? userVisibleColumns.filter((col) => !col.hideOnMobile) : userVisibleColumns),
    [userVisibleColumns, isMobile]
  );

  const hasExpandable = Boolean(renderExpandedRow || hiddenMobileColumns.length > 0);

  const getCellTextValue = (row: T, col: DataGridColumn<T>): string => {
    const raw = col.getValue ? col.getValue(row) : row[col.key];
    if (raw === null || raw === undefined) return '';
    if (typeof raw === 'object') return JSON.stringify(raw);
    return String(raw);
  };

  const searchableColumns = useMemo(
    () => allColumns.filter((col) => col.searchable !== false),
    [allColumns]
  );

  const filteredData = useMemo(() => {
    let result = data;
    if (searchTerm.trim() && searchableColumns.length > 0) {
      const term = searchTerm.toLowerCase().trim();
      result = result.filter((row) =>
        searchableColumns.some((col) => getCellTextValue(row, col).toLowerCase().includes(term))
      );
    }
    const activeColFilters = Object.entries(columnFilters).filter(([, v]) => v.trim() !== '');
    if (activeColFilters.length > 0) {
      result = result.filter((row) =>
        activeColFilters.every(([colKey, filterVal]) => {
          const col = allColumns.find((c) => c.key === colKey);
          if (!col) return true;
          return getCellTextValue(row, col).toLowerCase().includes(filterVal.toLowerCase().trim());
        })
      );
    }
    return result;
  }, [data, searchTerm, searchableColumns, columnFilters, allColumns]);

  const sortedData = useMemo(() => {
    if (!sortKey) return filteredData;
    const col = allColumns.find((c) => c.key === sortKey);
    const sorted = [...filteredData];
    sorted.sort((a, b) => {
      const aVal = col?.getValue ? col.getValue(a) : a[sortKey];
      const bVal = col?.getValue ? col.getValue(b) : b[sortKey];
      if (aVal === null || aVal === undefined) return 1;
      if (bVal === null || bVal === undefined) return -1;
      if (typeof aVal === 'number' && typeof bVal === 'number') {
        return sortDirection === 'asc' ? aVal - bVal : bVal - aVal;
      }
      const aStr = String(aVal).toLowerCase();
      const bStr = String(bVal).toLowerCase();
      return sortDirection === 'asc' ? aStr.localeCompare(bStr) : bStr.localeCompare(aStr);
    });
    return sorted;
  }, [filteredData, sortKey, sortDirection, allColumns]);

  const flattenedRows = useMemo<FlatRow<T>[]>(() => {
    if (groupByKeys.length === 0) {
      return sortedData.map((row, index) => ({ type: 'data', row, index }));
    }

    const buildGroups = (rows: T[], depth: number, parentKey: string): FlatRow<T>[] => {
      if (depth >= groupByKeys.length) {
        return rows.map((row, index) => ({ type: 'data', row, index }));
      }
      const field = groupByKeys[depth];
      const col =
        allColumns.find((c) => c.key === field) ||
        autoDiscoveredColumns.find((c) => c.key === field);
      const label = col?.label || formatAutoCaption(field);

      const map = new Map<string, T[]>();
      rows.forEach((r) => {
        const raw = col?.getValue ? col.getValue(r) : r[field];
        const val =
          raw === null || raw === undefined || raw === ''
            ? '(Empty)'
            : typeof raw === 'object'
              ? JSON.stringify(raw)
              : String(raw);
        const list = map.get(val) || [];
        list.push(r);
        map.set(val, list);
      });

      const out: FlatRow<T>[] = [];
      map.forEach((groupRows, val) => {
        const gKey = `${parentKey}|${field}=${val}`;
        out.push({
          type: 'group',
          groupKey: gKey,
          field,
          label,
          value: val,
          count: groupRows.length,
          depth,
        });
        if (!collapsedGroups[gKey]) {
          out.push(...buildGroups(groupRows, depth + 1, gKey));
        }
      });
      return out;
    };

    return buildGroups(sortedData, 0, 'root');
  }, [sortedData, groupByKeys, allColumns, autoDiscoveredColumns, collapsedGroups]);

  const totalItems = sortedData.length;
  const totalFlatItems = flattenedRows.length;
  const totalPages = Math.max(1, Math.ceil(totalFlatItems / pageSize));
  const safePage = currentPage > totalPages ? 1 : currentPage;

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, sortKey, sortDirection, columnFilters, groupByKeys, pageSize]);

  const paginatedRows = useMemo(() => {
    if (!showPagination) return flattenedRows;
    const start = (safePage - 1) * pageSize;
    return flattenedRows.slice(start, start + pageSize);
  }, [flattenedRows, safePage, pageSize, showPagination]);

  const pageDataRows = useMemo(
    () => paginatedRows.filter((item): item is FlatDataRow<T> => item.type === 'data').map((i) => i.row),
    [paginatedRows]
  );

  const isRowSelected = (row: T) => selectedRows.some((r) => r[rowKey] === row[rowKey]);
  const isAllSelected = useMemo(
    () => pageDataRows.length > 0 && pageDataRows.every((row) => selectedRows.some((r) => r[rowKey] === row[rowKey])),
    [pageDataRows, selectedRows, rowKey]
  );

  const addGroupField = (field: string) => {
    if (!field || groupByKeys.includes(field)) return;
    setGroupByKeys((prev) => [...prev, field]);
  };

  const removeGroupField = (field: string) => {
    setGroupByKeys((prev) => prev.filter((k) => k !== field));
  };

  const groupableOptions = useMemo(
    () => [...columns.filter((c) => c.groupable !== false), ...autoDiscoveredColumns],
    [columns, autoDiscoveredColumns]
  );

  const hasActions = !!(actions?.length || actionRenderer);
  const hasCheckbox = showCheckbox && selectable;
  const totalColSpan =
    visibleColumns.length +
    (hasExpandable ? 1 : 0) +
    (hasCheckbox ? 1 : 0) +
    (showRowNumbers ? 1 : 0) +
    (hasActions ? 1 : 0);

  const tableSizeClass =
    size === 'xs' ? 'table-xs' : size === 'md' ? 'table-md' : size === 'lg' ? 'table-lg' : 'table-sm';

  return (
    <div ref={containerRef} className={`flex flex-col gap-3 w-full min-w-0 ${className}`}>
      {/* Group Panel Toolbar */}
      {showGroupPanel && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsGroupDropActive(true);
          }}
          onDragLeave={() => setIsGroupDropActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsGroupDropActive(false);
            const colKey = e.dataTransfer.getData('text/plain') || draggedColKey;
            if (colKey) addGroupField(colKey);
            setDraggedColKey(null);
          }}
          className={`flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-2xl border bg-base-100 transition-colors ${
            isGroupDropActive ? 'border-dashed border-primary bg-secondary/40' : 'border-base-300'
          }`}
        >
          <div className="flex items-center flex-wrap gap-2 flex-1 min-w-48">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-base-content/60">
              Group panel:
            </span>
            {groupByKeys.length === 0 ? (
              <span className="text-xs text-base-content/50">
                Drag a column header here to group by it
              </span>
            ) : (
              groupByKeys.map((gKey, idx) => {
                const col = groupableOptions.find((c) => c.key === gKey);
                return (
                  <span
                    key={gKey}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-secondary text-primary border border-primary/25 text-xs font-medium"
                  >
                    <span>
                      {idx > 0 ? '↳ ' : ''}
                      {col?.label || formatAutoCaption(gKey)}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeGroupField(gKey)}
                      className="hover:opacity-70 cursor-pointer"
                      aria-label="Remove group"
                    >
                      ×
                    </button>
                  </span>
                );
              })
            )}
          </div>

          <div className="flex items-center flex-wrap gap-2 relative">
            <select
              value=""
              onChange={(e) => {
                if (e.target.value) addGroupField(e.target.value);
              }}
              className="select select-sm select-bordered bg-base-100 border-base-300 rounded-xl text-xs font-medium"
            >
              <option value="">+ Add group field..</option>
              {groupableOptions
                .filter((c) => !groupByKeys.includes(c.key))
                .map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
            </select>

            <button
              type="button"
              onClick={() => {
                setGroupByKeys([]);
                setCollapsedGroups({});
              }}
              className="btn btn-sm bg-base-100 border-primary/40 text-primary hover:bg-secondary rounded-xl font-medium"
            >
              Clear groups
            </button>

            <button
              type="button"
              onClick={() => setShowFilterRow((p) => !p)}
              className={`btn btn-sm rounded-xl font-medium border ${
                showFilterRow
                  ? 'bg-secondary border-primary/40 text-primary'
                  : 'bg-base-100 border-primary/40 text-primary hover:bg-secondary'
              }`}
            >
              Filter row
            </button>

            <button
              type="button"
              onClick={() => setShowColumnChooser((p) => !p)}
              className="btn btn-sm bg-base-100 border-primary/40 text-primary hover:bg-secondary rounded-xl font-medium"
            >
              Columns
            </button>

            {showColumnChooser && (
              <div className="absolute right-0 top-full mt-2 z-40 w-56 max-h-72 overflow-y-auto rounded-xl border border-base-300 bg-base-100 p-3 shadow-lg space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-primary">
                  Columns
                </div>
                {columns.map((c) => (
                  <label key={c.key} className="flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      className="checkbox checkbox-xs checkbox-primary"
                      checked={!hiddenUserCols[c.key]}
                      onChange={(e) =>
                        setHiddenUserCols((prev) => ({ ...prev, [c.key]: !e.target.checked }))
                      }
                    />
                    <span>{c.label}</span>
                  </label>
                ))}
                {autoDiscoveredColumns.length > 0 && (
                  <div className="pt-2 border-t border-base-300 space-y-1.5">
                    <div className="text-[10px] font-semibold uppercase text-base-content/50">
                      Extra fields
                    </div>
                    {autoDiscoveredColumns.map((c) => (
                      <label key={c.key} className="flex items-center gap-2 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          className="checkbox checkbox-xs checkbox-primary"
                          checked={Boolean(enabledAutoCols[c.key])}
                          onChange={(e) =>
                            setEnabledAutoCols((prev) => ({ ...prev, [c.key]: e.target.checked }))
                          }
                        />
                        <span>{c.label}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Search + Summary Bar */}
      {showSearch && searchableColumns.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="input input-bordered bg-base-100 border-base-300 rounded-xl flex items-center gap-2 w-full sm:max-w-sm">
            <svg viewBox="0 0 24 24" className="w-4 h-4 text-base-content/40 shrink-0" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              type="text"
              className="grow text-sm"
              placeholder={searchPlaceholder}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
            {searchTerm && (
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={() => setSearchTerm('')}
              >
                ✕
              </button>
            )}
          </label>
          <div className="text-xs text-base-content/60">
            <span className="font-semibold text-primary">{totalItems}</span> records ·{' '}
            {groupByKeys.length > 0
              ? `grouped by ${groupByKeys.length} level${groupByKeys.length > 1 ? 's' : ''}`
              : 'not grouped'}
          </div>
        </div>
      )}

      {/* Table Card */}
      <div className="w-full overflow-x-auto rounded-2xl border border-base-300 bg-base-100">
        <table className={`table text-base-content ${tableSizeClass} ${zebra ? 'table-zebra' : ''}`}>
          <thead className="bg-base-100 border-b border-base-300">
            <tr>
              {hasExpandable && <th className="w-9" />}
              {hasCheckbox && (
                <th className="w-10 text-center">
                  <input
                    type="checkbox"
                    className="checkbox checkbox-xs checkbox-primary"
                    checked={isAllSelected}
                    onChange={(e) => onSelectAll?.(e.target.checked)}
                  />
                </th>
              )}
              {showRowNumbers && <th className="w-10 text-center text-base-content/50">#</th>}
              {visibleColumns.map((col) => {
                const isSorted = sortKey === col.key;
                return (
                  <th
                    key={col.key}
                    draggable={col.groupable !== false}
                    onDragStart={(e) => {
                      setDraggedColKey(col.key);
                      e.dataTransfer.setData('text/plain', col.key);
                    }}
                    onClick={() => {
                      if (col.sortable === false) return;
                      if (sortKey === col.key) setSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
                      else {
                        setSortKey(col.key);
                        setSortDirection('asc');
                      }
                    }}
                    className={`text-[11px] font-semibold uppercase tracking-wider select-none ${
                      isSorted ? 'text-base-content' : 'text-base-content/60'
                    } ${col.sortable !== false ? 'cursor-pointer' : 'cursor-grab'} ${
                      col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1">
                      <span>{col.label}</span>
                      {col.sortable !== false && (
                        <span className={isSorted ? 'text-base-content' : 'text-base-content/40'}>
                          {isSorted ? (sortDirection === 'asc' ? '↑' : '↓') : '↕'}
                        </span>
                      )}
                    </span>
                  </th>
                );
              })}
              {hasActions && (
                <th className="text-right text-[11px] font-semibold uppercase tracking-wider text-base-content/60">
                  Actions
                </th>
              )}
            </tr>

            {showFilterRow && (
              <tr className="bg-base-100 border-b border-base-300">
                {hasExpandable && <th />}
                {hasCheckbox && <th />}
                {showRowNumbers && <th />}
                {visibleColumns.map((col) => (
                  <th key={`filter-${col.key}`} className="py-2 px-2">
                    {col.filterable !== false && col.searchable !== false ? (
                      <input
                        type="text"
                        placeholder="Filter"
                        value={columnFilters[col.key] || ''}
                        onChange={(e) =>
                          setColumnFilters((prev) => ({ ...prev, [col.key]: e.target.value }))
                        }
                        className="input input-sm input-bordered bg-base-200 border-base-300 rounded-xl w-full font-normal text-xs"
                      />
                    ) : null}
                  </th>
                ))}
                {hasActions && <th />}
              </tr>
            )}
          </thead>

          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan={totalColSpan} className="text-center py-12 text-base-content/60">
                  <span className="loading loading-spinner loading-sm text-primary mr-2" />
                  Loading...
                </td>
              </tr>
            ) : paginatedRows.length === 0 ? (
              <tr>
                <td colSpan={totalColSpan} className="text-center py-12 text-base-content/50">
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              paginatedRows.map((item, idx) => {
                if (item.type === 'group') {
                  const isCollapsed = Boolean(collapsedGroups[item.groupKey]);
                  return (
                    <tr
                      key={`grp-${item.groupKey}`}
                      onClick={() =>
                        setCollapsedGroups((prev) => ({
                          ...prev,
                          [item.groupKey]: !prev[item.groupKey],
                        }))
                      }
                      className="bg-secondary/75 hover:bg-secondary cursor-pointer border-b border-base-300"
                    >
                      <td colSpan={totalColSpan} style={{ paddingLeft: `${16 + item.depth * 24}px` }}>
                        <div className="flex items-center gap-2.5">
                          <span className="text-primary text-xs">{isCollapsed ? '▸' : '▾'}</span>
                          <span className="text-xs font-medium uppercase tracking-wide text-base-content/70">
                            {item.depth > 0 ? '↳ ' : ''}
                            {item.label}:
                          </span>
                          <span className="font-semibold text-sm text-base-content">{item.value}</span>
                          <span className="badge badge-sm bg-base-100 border-0 text-primary font-semibold px-2.5">
                            {item.count} {item.count === 1 ? 'record' : 'records'}
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                }

                const { row, index } = item;
                const rowId = row[rowKey] ?? idx;
                const isExpanded = Boolean(expandedRowKeys[String(rowId)]);
                const isSelected = isRowSelected(row);
                const isDisabled = checkboxDisabled?.(row) || false;

                return (
                  <React.Fragment key={rowId}>
                    <tr
                      onClick={() => onRowClick?.(row, index)}
                      className={`${hover ? 'hover:bg-base-200/60' : ''} ${
                        onRowClick ? 'cursor-pointer' : ''
                      } ${isSelected ? 'bg-secondary/40' : ''} border-b border-base-300/70`}
                    >
                      {hasExpandable && (
                        <td
                          className="text-center"
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedRowKeys((p) => ({ ...p, [String(rowId)]: !p[String(rowId)] }));
                          }}
                        >
                          <button
                            type="button"
                            className="btn btn-xs btn-square bg-base-100 border-base-300 rounded-lg"
                          >
                            {isExpanded ? '▾' : '▸'}
                          </button>
                        </td>
                      )}
                      {hasCheckbox && (
                        <td className="text-center" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            className="checkbox checkbox-xs checkbox-primary"
                            checked={isSelected}
                            disabled={isDisabled}
                            onChange={(e) => onRowSelect?.(row, e.target.checked)}
                          />
                        </td>
                      )}
                      {showRowNumbers && <td className="text-center text-base-content/50">{index + 1}</td>}
                      {visibleColumns.map((col) => (
                        <td
                          key={col.key}
                          className={`text-sm ${
                            col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left'
                          }`}
                        >
                          {col.render ? col.render(row[col.key], row) : (row[col.key] ?? '—')}
                        </td>
                      ))}
                      {hasActions && (
                        <td className="text-right">
                          {actionRenderer ? (
                            actionRenderer(row, index)
                          ) : (
                            <div className="inline-flex flex-wrap justify-end gap-1.5">
                              {actions?.map((action, aIdx) =>
                                action.render ? (
                                  <React.Fragment key={aIdx}>{action.render(row, index)}</React.Fragment>
                                ) : (
                                  <button
                                    key={aIdx}
                                    type="button"
                                    disabled={action.disabled?.(row)}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      action.onClick(row, index);
                                    }}
                                    className={`btn btn-xs sm:btn-sm rounded-xl font-medium ${
                                      ACTION_VARIANT_CLASS[action.variant || 'default'] || ACTION_VARIANT_CLASS.default
                                    }`}
                                  >
                                    {action.icon}
                                    {action.label}
                                  </button>
                                )
                              )}
                            </div>
                          )}
                        </td>
                      )}
                    </tr>

                    {hasExpandable && isExpanded && (
                      <tr className="bg-secondary/50 border-b border-base-300">
                        <td colSpan={totalColSpan} className="p-4">
                          {renderExpandedRow ? (
                            renderExpandedRow(row)
                          ) : (
                            <div className="flex flex-col gap-3">
                              {hiddenMobileColumns.map((col) => (
                                <div key={col.key} className="text-sm">
                                  <div className="text-xs text-base-content/60 font-medium">{col.label}</div>
                                  <div className="font-medium text-base-content">
                                    {col.render ? col.render(row[col.key], row) : (row[col.key] ?? '—')}
                                  </div>
                                </div>
                              ))}
                              {actions && actions.length > 0 && (
                                <div className="flex flex-col gap-2 pt-1">
                                  {actions.map((action, aIdx) => (
                                    <button
                                      key={aIdx}
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        action.onClick(row, index);
                                      }}
                                      className="btn btn-sm w-full bg-base-100 border-primary/40 text-primary hover:bg-secondary rounded-xl font-medium"
                                    >
                                      {action.label}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Footer Pagination */}
      {showPagination && (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-base-content/60">
          <span>
            Showing {totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1}-
            {Math.min(safePage * pageSize, totalItems)} of {totalItems || '[N]'}
          </span>

          <div className="flex items-center gap-2">
            <select
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="select select-sm select-bordered bg-base-100 border-base-300 rounded-xl text-xs font-medium"
            >
              {[5, 10, 20, 50].map((sz) => (
                <option key={sz} value={sz}>
                  {sz} per page
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={safePage === 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="btn btn-sm btn-square bg-base-100 border-base-300 rounded-xl"
              aria-label="Previous page"
            >
              ‹
            </button>
            <span className="px-2 text-xs font-medium text-base-content">
              Page {safePage} of {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage === totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="btn btn-sm btn-square bg-base-100 border-base-300 rounded-xl"
              aria-label="Next page"
            >
              ›
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default DataGridTable;
