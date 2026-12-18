import React, { useEffect, useMemo, useRef, useState } from 'react';

export interface TableColumn<T = any> {
  key: string;
  label: string;
  render?: (value: any, row: T) => React.ReactNode;
  sortable?: boolean;
  searchable?: boolean;
  align?: 'left' | 'center' | 'right';
  width?: string | number;
  hideOnMobile?: boolean;
}

export interface TableAction<T = any> {
  label?: string;
  icon?: React.ReactNode;
  onClick: (row: T, index: number) => void;
  title?: string;
  variant?: 'info' | 'warning' | 'error' | 'success' | 'primary' | 'ghost' | 'default';
  size?: 'xs' | 'sm' | 'md';
  showOnHover?: boolean;
  disabled?: (row: T) => boolean;
  render?: (row: T, index: number) => React.ReactNode;
}

export interface TableProps<T = any> {
  columns: TableColumn<T>[];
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
  themeAware?: boolean;
  checkboxColor?: 'primary' | 'secondary' | 'accent' | 'success' | 'warning' | 'error' | 'ghost';
  headerClassName?: string;
  headerTextClassName?: string;
  rowClassName?: string;
  cellClassName?: string;
  renderExpandedRow?: (row: T) => React.ReactNode;
  maxHeight?: string | number;
  fillHeight?: boolean;
}

const ACTION_VARIANT_CLASS: Record<string, string> = {
  info: 'btn-outline border-info/40 text-info hover:bg-info/10',
  warning: 'btn-outline border-warning/40 text-warning hover:bg-warning/10',
  error: 'btn-outline border-error/40 text-error hover:bg-error/10',
  success: 'btn-outline border-success/40 text-success hover:bg-success/10',
  primary: 'btn-primary text-primary-content',
  ghost: 'btn-ghost text-base-content/70',
  default: 'bg-base-100 border-primary/40 text-primary hover:bg-secondary',
};

export const Table = <T extends Record<string, any>>({
  columns,
  data = [],
  rowKey = 'id',
  zebra = false,
  hover = true,
  size = 'sm',
  showRowNumbers = false,
  emptyMessage = 'No data available',
  onRowClick,
  className = '',
  isLoading = false,
  actions,
  actionRenderer,
  itemsPerPage = 10,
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
  headerClassName = '',
  headerTextClassName = '',
  rowClassName = '',
  cellClassName = '',
  renderExpandedRow,
}: TableProps<T>): JSX.Element => {
  const [currentPage, setCurrentPage] = useState(1);
  const [searchTerm, setSearchTerm] = useState('');
  const [sortKey, setSortKey] = useState<string | null>(defaultSortKey || null);
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>(defaultSortDirection);
  const containerRef = useRef<HTMLDivElement>(null);
  const [expandedRowKeys, setExpandedRowKeys] = useState<Record<string, boolean>>({});
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 819px)').matches : false
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setIsMobile(entry.contentRect.width < 820);
      }
    });
    observer.observe(el);
    setIsMobile(el.getBoundingClientRect().width < 820);
    return () => observer.disconnect();
  }, []);

  const hiddenMobileColumns = useMemo(
    () => (isMobile ? columns.filter((col) => col.hideOnMobile) : []),
    [columns, isMobile]
  );

  const visibleColumns = useMemo(
    () => (isMobile ? columns.filter((col) => !col.hideOnMobile) : columns),
    [columns, isMobile]
  );

  const hasExpandable = Boolean(renderExpandedRow || hiddenMobileColumns.length > 0);
  const searchableColumns = useMemo(() => columns.filter((col) => col.searchable !== false), [columns]);

  const filteredData = useMemo(() => {
    if (!searchTerm.trim() || searchableColumns.length === 0) return data;
    const term = searchTerm.toLowerCase().trim();
    return data.filter((row) =>
      searchableColumns.some((col) => {
        const value = row[col.key];
        return value !== null && value !== undefined && String(value).toLowerCase().includes(term);
      })
    );
  }, [data, searchTerm, searchableColumns]);

  const sortedData = useMemo(() => {
    if (!sortKey) return filteredData;
    const sorted = [...filteredData];
    sorted.sort((a, b) => {
      const aVal = a[sortKey];
      const bVal = b[sortKey];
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
  }, [filteredData, sortKey, sortDirection]);

  const totalItems = sortedData.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / itemsPerPage));
  const safePage = currentPage > totalPages ? 1 : currentPage;

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, sortKey, sortDirection]);

  const paginatedData = useMemo(() => {
    if (!showPagination) return sortedData;
    const start = (safePage - 1) * itemsPerPage;
    return sortedData.slice(start, start + itemsPerPage);
  }, [sortedData, safePage, itemsPerPage, showPagination]);

  const isRowSelected = (row: T) => selectedRows.some((r) => r[rowKey] === row[rowKey]);
  const isAllSelected = useMemo(
    () => paginatedData.length > 0 && paginatedData.every((row) => selectedRows.some((r) => r[rowKey] === row[rowKey])),
    [paginatedData, selectedRows, rowKey]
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
      {showSearch && searchableColumns.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="input input-bordered bg-base-100 border-base-300 rounded-xl flex items-center gap-2 w-full max-w-sm">
            <span className="text-base-content/50 text-sm">⌕</span>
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
          <span className="text-xs text-base-content/60">{totalItems} records</span>
        </div>
      )}

      <div className="w-full overflow-x-auto rounded-2xl border border-base-300 bg-base-100">
        <table className={`table text-base-content ${tableSizeClass} ${zebra ? 'table-zebra' : ''}`}>
          <thead className={`bg-base-200/70 border-b border-base-300 ${headerClassName}`}>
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
                    onClick={() => {
                      if (col.sortable === false) return;
                      if (sortKey === col.key) setSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
                      else {
                        setSortKey(col.key);
                        setSortDirection('asc');
                      }
                    }}
                    className={`text-xs font-semibold uppercase tracking-wider text-base-content/60 select-none ${
                      col.sortable !== false ? 'cursor-pointer hover:text-base-content' : ''
                    } ${col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left'} ${headerTextClassName}`}
                  >
                    <span className="inline-flex items-center gap-1">
                      {col.label}
                      {col.sortable !== false && (
                        <span className={isSorted ? 'text-primary' : 'text-base-content/40'}>
                          {isSorted ? (sortDirection === 'asc' ? '↑' : '↓') : '↕'}
                        </span>
                      )}
                    </span>
                  </th>
                );
              })}
              {hasActions && (
                <th className="text-right text-xs font-semibold uppercase tracking-wider text-base-content/60">
                  Actions
                </th>
              )}
            </tr>
          </thead>

          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan={totalColSpan} className="text-center py-10 text-base-content/60">
                  <span className="loading loading-spinner loading-sm text-primary mr-2" />
                  Loading...
                </td>
              </tr>
            ) : paginatedData.length === 0 ? (
              <tr>
                <td colSpan={totalColSpan} className="text-center py-10 text-base-content/50">
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              paginatedData.map((row, index) => {
                const rowId = row[rowKey] ?? index;
                const isExpanded = Boolean(expandedRowKeys[String(rowId)]);
                const isSelected = isRowSelected(row);
                return (
                  <React.Fragment key={rowId}>
                    <tr
                      onClick={() => onRowClick?.(row, index)}
                      className={`${hover ? 'hover:bg-base-200/60' : ''} ${
                        onRowClick ? 'cursor-pointer' : ''
                      } ${isSelected ? 'bg-secondary/50' : ''} ${rowClassName}`}
                    >
                      {hasExpandable && (
                        <td
                          className="text-center"
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedRowKeys((p) => ({ ...p, [String(rowId)]: !p[String(rowId)] }));
                          }}
                        >
                          <button type="button" className="btn btn-xs btn-square bg-base-100 border-base-300">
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
                            disabled={checkboxDisabled?.(row)}
                            onChange={(e) => onRowSelect?.(row, e.target.checked)}
                          />
                        </td>
                      )}
                      {showRowNumbers && <td className="text-center text-base-content/50">{index + 1}</td>}
                      {visibleColumns.map((col) => (
                        <td
                          key={col.key}
                          className={`${
                            col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left'
                          } ${cellClassName}`}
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
                                    className={`btn btn-xs sm:btn-sm rounded-lg font-medium ${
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
                      <tr className="bg-secondary/50">
                        <td colSpan={totalColSpan} className="p-4">
                          {renderExpandedRow ? (
                            renderExpandedRow(row)
                          ) : (
                            <div className="grid grid-cols-1 gap-2">
                              {hiddenMobileColumns.map((col) => (
                                <div key={col.key} className="text-sm">
                                  <span className="text-xs font-semibold text-base-content/60 uppercase block">
                                    {col.label}
                                  </span>
                                  <div>{col.render ? col.render(row[col.key], row) : (row[col.key] ?? '—')}</div>
                                </div>
                              ))}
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

      {showPagination && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-base-content/60">
          <span>
            Showing {totalItems === 0 ? 0 : (safePage - 1) * itemsPerPage + 1}–
            {Math.min(safePage * itemsPerPage, totalItems)} of {totalItems}
          </span>
          {totalPages > 1 && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage === 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="btn btn-xs bg-base-100 border-base-300"
              >
                ‹
              </button>
              <span className="font-medium text-base-content">
                Page {safePage} of {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage === totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="btn btn-xs bg-base-100 border-base-300"
              >
                ›
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default Table;
