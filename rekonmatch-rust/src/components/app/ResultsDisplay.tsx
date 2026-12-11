import { useState, useEffect, useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Copy, Search, Download, CheckCircle2, AlertCircle, CopyCheck, Loader2, Filter } from 'lucide-react';
import { type Row } from '@/lib/mock-data';
import { type ColumnType } from '@/hooks/useExcelMatcher';
import { cn } from '@/lib/utils';

interface ResultsDisplayProps {
  activeTab: 'primary' | 'secondary';
  setActiveTab: (tab: 'primary' | 'secondary') => void;
  filteredResults: Row[] | null;
  secondaryFilteredResults: Row[] | null;
  displayColumns: string[];
  secondaryDisplayColumns: string[];
  columnTypes: Record<string, ColumnType>;
  columnColors: Record<string, string>;
  isLinkingEnabled: boolean;
  primaryLinkColumn: string;
  secondaryLinkColumn: string;
  isProcessing: boolean;
  handleCopyResults: (dataToCopy: Row[] | null, columns: string[], colTypes: Record<string, ColumnType>) => void;
  handleExportExcel: (
    dataToExport: Row[] | null,
    columns: string[],
    colTypes: Record<string, ColumnType>,
    type: 'primary' | 'secondary'
  ) => void;
  handleRowClick: (row: Row) => void;
  handleSecondaryRowClick: (row: Row) => void;
  formatCell: (value: any, type?: ColumnType) => string;
  secondaryDataHeaders: string[];
}

export default function ResultsDisplay({
  activeTab,
  filteredResults,
  secondaryFilteredResults,
  displayColumns,
  secondaryDisplayColumns,
  columnTypes,
  columnColors,
  isLinkingEnabled,
  primaryLinkColumn,
  secondaryLinkColumn,
  isProcessing,
  handleCopyResults,
  handleExportExcel,
  handleRowClick,
  handleSecondaryRowClick,
  formatCell,
}: ResultsDisplayProps) {
  const [primaryLimit, setPrimaryLimit] = useState(150);
  const [secondaryLimit, setSecondaryLimit] = useState(150);

  useEffect(() => {
    setPrimaryLimit(150);
  }, [filteredResults]);

  useEffect(() => {
    setSecondaryLimit(150);
  }, [secondaryFilteredResults]);

  const isSecondary = activeTab === 'secondary';
  const results = isSecondary ? secondaryFilteredResults : filteredResults;
  const columns = isSecondary ? secondaryDisplayColumns : displayColumns;
  const limit = isSecondary ? secondaryLimit : primaryLimit;
  const setLimit = isSecondary ? setSecondaryLimit : setPrimaryLimit;
  const clickHandler = isSecondary ? handleSecondaryRowClick : handleRowClick;
  const canLink = isLinkingEnabled && Boolean(primaryLinkColumn) && Boolean(secondaryLinkColumn);

  const stats = useMemo(() => {
    if (!results) return { matched: 0, notFound: 0, duplicate: 0, total: 0 };
    let matched = 0;
    let notFound = 0;
    let duplicate = 0;
    for (const r of results) {
      if (r.__isNotFound) notFound++;
      else if (r.__isDuplicate) duplicate++;
      else if (!r.__isEmpty) matched++;
    }
    return { matched, notFound, duplicate, total: results.length };
  }, [results]);

  return (
    <section className="flex-1 flex flex-col min-h-0 rounded-xl border bg-card shadow-sm overflow-hidden">
      {/* Top Telemetry & Action Bar */}
      <div className="shrink-0 border-b px-4 py-2.5 bg-card flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <h2 className="text-sm font-semibold tracking-tight mr-1">
            {isSecondary ? 'Hasil Sekunder' : 'Hasil Utama'}
          </h2>

          {results !== null && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs tabular-nums">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-primary/15 text-primary font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {stats.matched.toLocaleString()} cocok
              </span>
              {stats.notFound > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-destructive/10 text-destructive font-medium">
                  <AlertCircle className="w-3.5 h-3.5" />
                  {stats.notFound.toLocaleString()} tidak ditemukan
                </span>
              )}
              {stats.duplicate > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 font-medium">
                  <CopyCheck className="w-3.5 h-3.5" />
                  {stats.duplicate.toLocaleString()} duplikat
                </span>
              )}
            </div>
          )}

          {isProcessing && (
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" />
              Memproses...
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant="outline"
            size="sm"
            className="h-8 text-xs gap-1.5"
            onClick={() => handleCopyResults(results, columns, columnTypes)}
            disabled={!results || results.length === 0}
          >
            <Copy className="w-3.5 h-3.5" />
            Salin
          </Button>
          <Button
            variant="default"
            size="sm"
            className="h-8 text-xs gap-1.5"
            onClick={() => handleExportExcel(results, columns, columnTypes, activeTab)}
            disabled={!results || results.length === 0}
          >
            <Download className="w-3.5 h-3.5" />
            Unduh .xlsx
          </Button>
        </div>
      </div>

      {/* Scrollable Data Grid */}
      <div className="overflow-auto max-h-[65vh] min-h-[340px]">
        {results && results.length > 0 ? (
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-muted/95 backdrop-blur-sm">
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-11 text-center text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {canLink ? 'Cek' : '#'}
                </TableHead>
                {columns.map((col, idx) => (
                  <TableHead
                    key={`h-${activeTab}-${col}-${idx}`}
                    className="text-xs font-semibold whitespace-nowrap"
                    style={{
                      backgroundColor: columnColors[col] ? `${columnColors[col]}26` : undefined,
                    }}
                  >
                    {col}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {results.slice(0, limit).map((row, index) => {
                if (row.__isDuplicate) {
                  return (
                    <TableRow
                      key={`${activeTab}-dup-${index}`}
                      className="bg-amber-500/10 hover:bg-amber-500/15"
                      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 40px' }}
                    >
                      <TableCell className="py-2 text-center text-xs text-muted-foreground tabular-nums">
                        {index + 1}
                      </TableCell>
                      <TableCell
                        colSpan={Math.max(1, columns.length)}
                        className="py-2 text-xs font-medium text-amber-800 dark:text-amber-300"
                      >
                        Kriteria pencarian ini adalah duplikat dari baris yang sudah ditampilkan.
                      </TableCell>
                    </TableRow>
                  );
                }

                return (
                  <TableRow
                    key={`${activeTab}-row-${index}`}
                    className={cn(
                      'transition-colors',
                      row.__isNotFound && 'bg-destructive/10 hover:bg-destructive/15'
                    )}
                    style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 40px' }}
                  >
                    <TableCell className="py-2 text-center">
                      {!row.__isNotFound && !row.__isEmpty && canLink ? (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-primary hover:text-primary"
                          onClick={() => clickHandler(row)}
                          title="Lihat data terkait"
                        >
                          <Search className="w-3.5 h-3.5" />
                        </Button>
                      ) : (
                        <span className="text-[11px] text-muted-foreground tabular-nums">{index + 1}</span>
                      )}
                    </TableCell>
                    {columns.map((col, colIdx) => (
                      <TableCell
                        key={`${activeTab}-cell-${index}-${col}-${colIdx}`}
                        className="py-2 text-xs whitespace-nowrap tabular-nums"
                        style={{
                          backgroundColor: columnColors[col] ? `${columnColors[col]}22` : undefined,
                        }}
                      >
                        {formatCell(row[col], row.__isNotFound ? 'text' : columnTypes[col])}
                      </TableCell>
                    ))}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : (
          <div className="h-full min-h-[280px] flex flex-col items-center justify-center p-8 text-center">
            <div className="p-3 rounded-xl bg-muted text-muted-foreground mb-3">
              {isProcessing ? (
                <Loader2 className="w-6 h-6 animate-spin text-primary" />
              ) : (
                <Filter className="w-6 h-6" />
              )}
            </div>
            <p className="text-sm font-medium text-foreground">
              {isProcessing
                ? 'Sedang mencocokkan data...'
                : results === null
                  ? 'Siap untuk Rekonsiliasi'
                  : 'Tidak Ada Data yang Cocok'}
            </p>
            <p className="text-xs text-muted-foreground max-w-sm mt-1">
              {isProcessing
                ? 'Mohon tunggu sebentar, hasil akan segera tampil di sini.'
                : results === null
                  ? 'Pilih kolom pencarian di panel kiri lalu tempel daftar nilai (1 nilai per baris) untuk melihat hasil pencocokan secara instan.'
                  : 'Coba periksa kembali kata kunci atau ubah operator pencocokan (Persis / Mengandung).'}
            </p>
          </div>
        )}
      </div>

      {/* Bottom Pagination Footer */}
      {results && results.length > limit && (
        <div className="shrink-0 flex flex-wrap items-center justify-between px-4 py-2 border-t bg-muted/30 text-xs text-muted-foreground gap-2 tabular-nums">
          <span>
            Menampilkan <strong className="text-foreground">{Math.min(limit, results.length).toLocaleString()}</strong> dari{' '}
            <strong className="text-foreground">{results.length.toLocaleString()}</strong> baris (Salin & Unduh .xlsx menyertakan 100% data).
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={() => setLimit((prev) => Math.min(prev + 250, results.length))}
            >
              +250 Baris
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-xs"
              onClick={() => setLimit(Math.min(results.length, 2000))}
            >
              {results.length > 2000 ? 'Maks (2.000)' : 'Tampilkan Semua'}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
