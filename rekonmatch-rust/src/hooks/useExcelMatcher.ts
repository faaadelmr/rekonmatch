import { useState, useCallback, useRef, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { useToast } from '@/hooks/use-toast';
import { type Row } from '@/lib/mock-data';

export type { Row };

export type ColumnType = 'text' | 'number' | 'currency' | 'date';
export type SearchOperator = 'contains' | 'equals' | 'startsWith' | 'endsWith';

export interface SearchCriterion {
  value: string;
  operator: SearchOperator;
}

export interface DisplayTemplate {
  displayColumns: string[];
  columnTypes: Record<string, ColumnType>;
  columnColors: Record<string, string>;
}

export interface UploadProgress {
  fileType: 'primary' | 'secondary';
  stage: string;
  percent: number;
  detail: string;
}

export interface BackupProgress {
  mode: 'export' | 'import';
  stage: string;
  percent: number;
  detail: string;
}

export interface SwapProgress {
  stage: string;
  percent: number;
  detail: string;
}

interface RustDisplayTemplate {
  name: string;
  columns: string[];
  columnTypes?: Record<string, ColumnType>;
  columnColors?: Record<string, string>;
}

interface DatasetMeta {
  fileName: string | null;
  fileList: string[];
  headers: string[];
  rowCount: number;
}

interface AppendSummary {
  added: number;
  updated: number;
  duplicates: number;
  totalRows: number;
}

interface ImportResult {
  meta: DatasetMeta;
  headersMismatch: boolean;
  expectedHeaders: string[];
  incomingHeaders: string[];
  appendSummary?: AppendSummary | null;
}

interface InitialStatePayload {
  primary: DatasetMeta;
  secondary: DatasetMeta;
  primaryTemplates: RustDisplayTemplate[];
  secondaryTemplates: RustDisplayTemplate[];
  settings: Record<string, any>;
  dbSizeBytes: number;
}

interface ScientificConvertResult {
  convertedCells: number;
  updatedRows: number;
}

function toTemplateRecord(list: RustDisplayTemplate[] | undefined): Record<string, DisplayTemplate> {
  const out: Record<string, DisplayTemplate> = {};
  if (!Array.isArray(list)) return out;
  for (const item of list) {
    out[item.name] = {
      displayColumns: item.columns || [],
      columnTypes: (item.columnTypes || {}) as Record<string, ColumnType>,
      columnColors: item.columnColors || {},
    };
  }
  return out;
}

function toStorageEstimate(sizeBytes: number) {
  const usageMB = Number((sizeBytes / (1024 * 1024)).toFixed(2));
  const quotaMB = 10240; // 10 GB virtual display quota for local SQLite
  const percent = Math.min(100, Number(((usageMB / quotaMB) * 100).toFixed(2)));
  return { usageMB, quotaMB, percent, isPersisted: true };
}

export function excelSerialDateToJSDate(serial: number): Date {
  if (typeof serial !== 'number' || Number.isNaN(serial)) {
    return new Date(Number.NaN);
  }
  const excelEpoch = new Date(Date.UTC(1899, 11, 30));
  const jsDate = new Date(excelEpoch.getTime() + serial * 86400000);
  const tzOffset = jsDate.getTimezoneOffset() * 60000;
  return new Date(jsDate.getTime() + tzOffset);
}

function formatDateMMDDYYYY(date: Date): string {
  if (Number.isNaN(date.getTime())) return 'Invalid Date';
  return date.toLocaleDateString('en-US', {
    month: '2-digit',
    day: '2-digit',
    year: 'numeric',
  });
}

const idrCurrencyFormatter = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

function parseLocalizedNumber(raw: string): number {
  let clean = raw.trim();
  if (clean.includes('.') && clean.includes(',')) {
    if (clean.indexOf('.') < clean.indexOf(',')) {
      clean = clean.replace(/\./g, '').replace(',', '.');
    } else {
      clean = clean.replace(/,/g, '');
    }
  } else if (clean.includes(',')) {
    const parts = clean.split(',');
    if (parts[parts.length - 1].length === 3) {
      clean = clean.replace(/,/g, '');
    } else {
      clean = clean.replace(',', '.');
    }
  } else if (clean.includes('.')) {
    const parts = clean.split('.');
    if (parts[parts.length - 1].length === 3) {
      clean = clean.replace(/\./g, '');
    }
  }
  return Number(clean.replace(/[^0-9.-]+/g, ''));
}

export const formatCell = (value: any, type: ColumnType = 'text'): string => {
  if (value === null || value === undefined || value === '') return '';

  switch (type) {
    case 'date': {
      if (typeof value === 'number') {
        return formatDateMMDDYYYY(excelSerialDateToJSDate(value));
      }
      if (typeof value === 'string') {
        const numVal = Number(value);
        if (!Number.isNaN(numVal) && numVal > 30000 && numVal < 60000) {
          return formatDateMMDDYYYY(excelSerialDateToJSDate(numVal));
        }
        const parsedDate = new Date(value);
        if (!Number.isNaN(parsedDate.getTime())) {
          return formatDateMMDDYYYY(parsedDate);
        }
      }
      return String(value);
    }
    case 'number': {
      if (typeof value === 'number') return String(value);
      const numValue = parseLocalizedNumber(String(value));
      return Number.isNaN(numValue) ? String(value) : String(numValue);
    }
    case 'currency': {
      if (typeof value === 'number') return idrCurrencyFormatter.format(value);
      const stripped = String(value).trim().replace(/^(Rp|IDR|\$)\s*/i, '');
      const numValue = parseLocalizedNumber(stripped);
      return Number.isNaN(numValue) ? String(value) : idrCurrencyFormatter.format(numValue);
    }
    case 'text':
    default:
      return String(value);
  }
};

export const useExcelMatcher = () => {
  const { toast } = useToast();

  const [appState, setAppState] = useState<'initial' | 'loaded'>('initial');
  const [activeTab, setActiveTab] = useState<'primary' | 'secondary'>('primary');

  const [primaryDataHeaders, setPrimaryDataHeaders] = useState<string[]>([]);
  const [primaryFileName, setPrimaryFileName] = useState<string>('');
  const [primaryFileList, setPrimaryFileList] = useState<string[]>([]);
  const [primaryRowCount, setPrimaryRowCount] = useState<number>(0);

  const [secondaryDataHeaders, setSecondaryDataHeaders] = useState<string[]>([]);
  const [secondaryFileName, setSecondaryFileName] = useState<string>('');
  const [secondaryFileList, setSecondaryFileList] = useState<string[]>([]);
  const [secondaryRowCount, setSecondaryRowCount] = useState<number>(0);

  const [isLoadingFile, setIsLoadingFile] = useState<'primary' | 'secondary' | false>(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [backupProgress, setBackupProgress] = useState<BackupProgress | null>(null);
  const [swapProgress, setSwapProgress] = useState<SwapProgress | null>(null);

  const [isRestoringStorage, setIsRestoringStorage] = useState<boolean>(true);
  const [restoreStatus, setRestoreStatus] = useState<string>('Memuat penyimpanan lokal...');

  const primaryFileInputRef = useRef<HTMLInputElement>(null);
  const secondaryFileInputRef = useRef<HTMLInputElement>(null);

  const [primaryLinkColumn, setPrimaryLinkColumn] = useState<string>('');
  const [secondaryLinkColumn, setSecondaryLinkColumn] = useState<string>('');
  const [primaryAppendIdColumn, setPrimaryAppendIdColumn] = useState<string>('');
  const [secondaryAppendIdColumn, setSecondaryAppendIdColumn] = useState<string>('');

  const [searchColumns, setSearchColumns] = useState<Set<string>>(new Set());
  const [secondarySearchColumns, setSecondarySearchColumns] = useState<Set<string>>(new Set());
  const [primaryDisplayColumns, setPrimaryDisplayColumns] = useState<string[]>([]);
  const [secondaryDisplayColumns, setSecondaryDisplayColumns] = useState<string[]>([]);

  const [searchCriteria, setSearchCriteria] = useState<Record<string, SearchCriterion>>({});
  const [secondarySearchCriteria, setSecondarySearchCriteria] = useState<Record<string, SearchCriterion>>({});

  const [columnTypes, setColumnTypes] = useState<Record<string, ColumnType>>({});
  const [columnColors, setColumnColors] = useState<Record<string, string>>({});

  const [primaryDisplayTemplates, setPrimaryDisplayTemplates] = useState<Record<string, DisplayTemplate>>({});
  const [secondaryDisplayTemplates, setSecondaryDisplayTemplates] = useState<Record<string, DisplayTemplate>>({});
  const [newPrimaryTemplateName, setNewPrimaryTemplateName] = useState<string>('');
  const [newSecondaryTemplateName, setNewSecondaryTemplateName] = useState<string>('');

  const [filteredResults, setFilteredResults] = useState<Row[] | null>(null);
  const [secondaryFilteredResults, setSecondaryFilteredResults] = useState<Row[] | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [includeEmptyRowsInResults, setIncludeEmptyRowsInResults] = useState<boolean>(false);

  const [currentTheme, setCurrentTheme] = useState<string>('dark');
  const [selectedPrimaryRow, setSelectedPrimaryRow] = useState<Row | null>(null);
  const [currentLookupValue, setCurrentLookupValue] = useState<string | number>('');
  const [isSecondarySheetOpen, setIsSecondarySheetOpen] = useState<boolean>(false);
  const [isPrimarySheetOpen, setIsPrimarySheetOpen] = useState<boolean>(false);
  const [primaryResults, setPrimaryResults] = useState<Row[]>([]);
  const [secondaryResults, setSecondaryResults] = useState<Row[]>([]);

  const [isConvertDialogOpen, setIsConvertDialogOpen] = useState<boolean>(false);
  const [columnsToConvert, setColumnsToConvert] = useState<Set<string>>(new Set());
  const [fileTypeToConvert, setFileTypeToConvert] = useState<'primary' | 'secondary'>('primary');

  const [isValidationDialogOpen, setIsValidationDialogOpen] = useState<boolean>(false);
  const [validationMismatchInfo, setValidationMismatchInfo] = useState<{
    missing: string[];
    added: string[];
  } | null>(null);
  const [pendingUploadSide, setPendingUploadSide] = useState<'primary' | 'secondary' | null>(null);

  const [storageEstimate, setStorageEstimate] = useState<{
    usageMB: number;
    quotaMB: number;
    percent: number;
    isPersisted?: boolean;
  } | null>(null);

  const applyInitialPayload = useCallback((payload: InitialStatePayload) => {
    setPrimaryDataHeaders(payload.primary.headers);
    setPrimaryFileName(payload.primary.fileName || '');
    setPrimaryFileList(payload.primary.fileList);
    setPrimaryRowCount(payload.primary.rowCount);

    setSecondaryDataHeaders(payload.secondary.headers);
    setSecondaryFileName(payload.secondary.fileName || '');
    setSecondaryFileList(payload.secondary.fileList);
    setSecondaryRowCount(payload.secondary.rowCount);

    setPrimaryDisplayTemplates(toTemplateRecord(payload.primaryTemplates));
    setSecondaryDisplayTemplates(toTemplateRecord(payload.secondaryTemplates));

    const s = payload.settings || {};
    if (Array.isArray(s.primaryDisplayColumns)) setPrimaryDisplayColumns(s.primaryDisplayColumns);
    else setPrimaryDisplayColumns(payload.primary.headers);

    if (Array.isArray(s.secondaryDisplayColumns)) setSecondaryDisplayColumns(s.secondaryDisplayColumns);
    else setSecondaryDisplayColumns(payload.secondary.headers);

    if (Array.isArray(s.searchColumns)) setSearchColumns(new Set(s.searchColumns));
    if (Array.isArray(s.secondarySearchColumns)) setSecondarySearchColumns(new Set(s.secondarySearchColumns));
    if (typeof s.primaryLinkColumn === 'string') setPrimaryLinkColumn(s.primaryLinkColumn);
    if (typeof s.secondaryLinkColumn === 'string') setSecondaryLinkColumn(s.secondaryLinkColumn);
    if (typeof s.primaryAppendIdColumn === 'string') setPrimaryAppendIdColumn(s.primaryAppendIdColumn);
    if (typeof s.secondaryAppendIdColumn === 'string') setSecondaryAppendIdColumn(s.secondaryAppendIdColumn);
    if (s.columnTypes && typeof s.columnTypes === 'object') setColumnTypes(s.columnTypes);
    if (s.columnColors && typeof s.columnColors === 'object') setColumnColors(s.columnColors);
    if (typeof s.includeEmptyRowsInResults === 'boolean') setIncludeEmptyRowsInResults(s.includeEmptyRowsInResults);

    setStorageEstimate(toStorageEstimate(payload.dbSizeBytes || 0));
    setAppState(payload.primary.headers.length > 0 || payload.secondary.headers.length > 0 ? 'loaded' : 'initial');
  }, []);

  const updateStorageEstimate = useCallback(async () => {
    try {
      const sizeBytes = await invoke<number>('get_storage_stats');
      setStorageEstimate(toStorageEstimate(sizeBytes));
    } catch {
      // ignore in non-tauri preview
    }
  }, []);

  useEffect(() => {
    const syncTheme = () => {
      setCurrentTheme(localStorage.getItem('rekonmatch_theme') || 'dark');
    };
    syncTheme();
    window.addEventListener('themeChanged', syncTheme);
    return () => window.removeEventListener('themeChanged', syncTheme);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        setRestoreStatus('Memulihkan data & template tersimpan...');
        const payload = await invoke<InitialStatePayload>('load_initial_state');
        if (active) {
          applyInitialPayload(payload);
        }
      } catch (err) {
        console.error('Failed to load initial state from SQLite:', err);
      } finally {
        if (active) setIsRestoringStorage(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [applyInitialPayload]);

  // Persist UI settings to SQLite whenever layout/link config changes after initial load
  useEffect(() => {
    if (isRestoringStorage || appState === 'initial') return;
    const timer = setTimeout(() => {
      invoke('save_ui_settings', {
        settings: {
          primaryDisplayColumns,
          secondaryDisplayColumns,
          searchColumns: Array.from(searchColumns),
          secondarySearchColumns: Array.from(secondarySearchColumns),
          primaryLinkColumn,
          secondaryLinkColumn,
          primaryAppendIdColumn,
          secondaryAppendIdColumn,
          columnTypes,
          columnColors,
          includeEmptyRowsInResults,
        },
      }).catch(() => {});
    }, 300);
    return () => clearTimeout(timer);
  }, [
    isRestoringStorage,
    appState,
    primaryDisplayColumns,
    secondaryDisplayColumns,
    searchColumns,
    secondarySearchColumns,
    primaryLinkColumn,
    secondaryLinkColumn,
    primaryAppendIdColumn,
    secondaryAppendIdColumn,
    columnTypes,
    columnColors,
    includeEmptyRowsInResults,
  ]);

  // Query Primary dataset via Rust
  useEffect(() => {
    if (primaryDataHeaders.length === 0) {
      setFilteredResults(null);
      return;
    }
    const activeCriteria: Record<string, SearchCriterion> = {};
    searchColumns.forEach((col) => {
      if (searchCriteria[col]?.value?.trim()) {
        activeCriteria[col] = searchCriteria[col];
      }
    });
    if (Object.keys(activeCriteria).length === 0) {
      setFilteredResults(null);
      return;
    }

    const timer = setTimeout(async () => {
      setIsProcessing(true);
      try {
        const res = await invoke<Row[]>('query_dataset', {
          side: 'primary',
          criteria: activeCriteria,
          includeEmptyRows: includeEmptyRowsInResults,
        });
        setFilteredResults(res);
      } catch (err: any) {
        toast({ title: 'Gagal mencari data utama', description: String(err), variant: 'destructive' });
      } finally {
        setIsProcessing(false);
      }
    }, 180);

    return () => clearTimeout(timer);
  }, [searchCriteria, searchColumns, primaryDataHeaders, includeEmptyRowsInResults, toast]);

  // Query Secondary dataset via Rust
  useEffect(() => {
    if (secondaryDataHeaders.length === 0) {
      setSecondaryFilteredResults(null);
      return;
    }
    const activeCriteria: Record<string, SearchCriterion> = {};
    secondarySearchColumns.forEach((col) => {
      if (secondarySearchCriteria[col]?.value?.trim()) {
        activeCriteria[col] = secondarySearchCriteria[col];
      }
    });
    if (Object.keys(activeCriteria).length === 0) {
      setSecondaryFilteredResults(null);
      return;
    }

    const timer = setTimeout(async () => {
      setIsProcessing(true);
      try {
        const res = await invoke<Row[]>('query_dataset', {
          side: 'secondary',
          criteria: activeCriteria,
          includeEmptyRows: includeEmptyRowsInResults,
        });
        setSecondaryFilteredResults(res);
      } catch (err: any) {
        toast({ title: 'Gagal mencari data sekunder', description: String(err), variant: 'destructive' });
      } finally {
        setIsProcessing(false);
      }
    }, 180);

    return () => clearTimeout(timer);
  }, [secondarySearchCriteria, secondarySearchColumns, secondaryDataHeaders, includeEmptyRowsInResults, toast]);

  const applyImportResult = useCallback(
    (side: 'primary' | 'secondary', res: ImportResult, append: boolean) => {
      if (res.headersMismatch) {
        const missing = res.expectedHeaders.filter((h) => !res.incomingHeaders.includes(h));
        const added = res.incomingHeaders.filter((h) => !res.expectedHeaders.includes(h));
        setValidationMismatchInfo({ missing, added });
        setPendingUploadSide(side);
        setIsValidationDialogOpen(true);
        return;
      }

      if (side === 'primary') {
        setPrimaryDataHeaders(res.meta.headers);
        setPrimaryFileName(res.meta.fileName || '');
        setPrimaryFileList(res.meta.fileList);
        setPrimaryRowCount(res.meta.rowCount);
        if (!append) {
          setPrimaryDisplayColumns(res.meta.headers);
          setSearchColumns(new Set());
          setSearchCriteria({});
          setFilteredResults(null);
        }
      } else {
        setSecondaryDataHeaders(res.meta.headers);
        setSecondaryFileName(res.meta.fileName || '');
        setSecondaryFileList(res.meta.fileList);
        setSecondaryRowCount(res.meta.rowCount);
        if (!append) {
          setSecondaryDisplayColumns(res.meta.headers);
          setSecondarySearchColumns(new Set());
          setSecondarySearchCriteria({});
          setSecondaryFilteredResults(null);
        }
      }

      setAppState('loaded');
      updateStorageEstimate();

      if (res.appendSummary) {
        toast({
          title: 'Data Berhasil Ditambahkan',
          description: `+${res.appendSummary.added} baru, ${res.appendSummary.updated} diperbarui, ${res.appendSummary.duplicates} duplikat dilewati.`,
        });
      } else {
        toast({
          title: `Berhasil Memuat ${side === 'primary' ? 'Data Utama' : 'Data Sekunder'}`,
          description: `${res.meta.rowCount.toLocaleString()} baris & ${res.meta.headers.length} kolom berhasil dimuat.`,
        });
      }
    },
    [toast, updateStorageEstimate]
  );

  const handleUploadClick = useCallback(
    async (fileType: 'primary' | 'secondary', action: 'replace' | 'append' = 'replace') => {
      try {
        const selected = await openDialog({
          multiple: true,
          filters: [{ name: 'Spreadsheet', extensions: ['xlsx', 'xls', 'xlsb', 'ods', 'csv'] }],
        });
        if (!selected) return;

        const filePaths = Array.isArray(selected) ? selected : [selected];
        if (filePaths.length === 0) return;

        const appendIdCol = fileType === 'primary' ? primaryAppendIdColumn : secondaryAppendIdColumn;
        setIsLoadingFile(fileType);

        let totalAdded = 0;
        let totalUpdated = 0;
        let totalDuplicates = 0;
        let lastResult: ImportResult | null = null;
        let lastAppend = false;

        for (let i = 0; i < filePaths.length; i++) {
          const filePath = filePaths[i];
          const fileName = filePath.split(/[/\\]/).pop() || filePath;
          const append = action === 'append' || i > 0;
          const pct = Math.max(10, Math.round(((i + 0.5) / filePaths.length) * 100));

          setUploadProgress({
            fileType,
            stage:
              filePaths.length > 1
                ? `Memproses berkas ${i + 1} dari ${filePaths.length}...`
                : 'Membaca & memproses data...',
            percent: pct,
            detail: fileName,
          });

          const res = await invoke<ImportResult>('import_file_from_path', {
            side: fileType,
            filePath,
            append,
            appendIdCol: appendIdCol || null,
          });

          if (res.headersMismatch) {
            applyImportResult(fileType, res, append);
            return;
          }

          lastResult = res;
          lastAppend = append;
          if (res.appendSummary) {
            totalAdded += res.appendSummary.added;
            totalUpdated += res.appendSummary.updated;
            totalDuplicates += res.appendSummary.duplicates;
          }
        }

        if (lastResult) {
          setUploadProgress({ fileType, stage: 'Selesai', percent: 100, detail: `${filePaths.length} berkas diproses` });
          if (filePaths.length > 1 && lastResult.appendSummary) {
            const combinedRes: ImportResult = {
              ...lastResult,
              appendSummary: {
                added: totalAdded,
                updated: totalUpdated,
                duplicates: totalDuplicates,
                totalRows: lastResult.meta.rowCount,
              },
            };
            applyImportResult(fileType, combinedRes, lastAppend);
          } else {
            applyImportResult(fileType, lastResult, lastAppend);
          }
        }
      } catch (err: any) {
        toast({ title: 'Gagal membaca file', description: String(err), variant: 'destructive' });
      } finally {
        setIsLoadingFile(false);
        setUploadProgress(null);
      }
    },
    [primaryAppendIdColumn, secondaryAppendIdColumn, applyImportResult, toast]
  );

  const handleFileChange = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>, fileType: 'primary' | 'secondary') => {
      const files = Array.from(event.target.files || []);
      event.target.value = '';
      if (files.length === 0) return;

      const hasExisting =
        (fileType === 'primary' && primaryDataHeaders.length > 0) ||
        (fileType === 'secondary' && secondaryDataHeaders.length > 0);
      const appendIdCol = fileType === 'primary' ? primaryAppendIdColumn : secondaryAppendIdColumn;

      setIsLoadingFile(fileType);

      try {
        let totalAdded = 0;
        let totalUpdated = 0;
        let totalDuplicates = 0;
        let lastResult: ImportResult | null = null;
        let lastAppend = false;

        for (let i = 0; i < files.length; i++) {
          const file = files[i];
          const isAppend = hasExisting || i > 0;
          const pct = Math.max(10, Math.round(((i + 0.5) / files.length) * 100));

          setUploadProgress({
            fileType,
            stage: files.length > 1 ? `Memproses berkas ${i + 1} dari ${files.length}...` : 'Memproses data...',
            percent: pct,
            detail: file.name,
          });

          const buffer = await file.arrayBuffer();
          const bytes = Array.from(new Uint8Array(buffer));
          const res = await invoke<ImportResult>('import_file_from_bytes', {
            side: fileType,
            fileName: file.name,
            bytes,
            append: isAppend,
            appendIdCol: appendIdCol || null,
          });

          if (res.headersMismatch) {
            applyImportResult(fileType, res, isAppend);
            return;
          }

          lastResult = res;
          lastAppend = isAppend;
          if (res.appendSummary) {
            totalAdded += res.appendSummary.added;
            totalUpdated += res.appendSummary.updated;
            totalDuplicates += res.appendSummary.duplicates;
          }
        }

        if (lastResult) {
          if (files.length > 1 && lastResult.appendSummary) {
            const combinedRes: ImportResult = {
              ...lastResult,
              appendSummary: {
                added: totalAdded,
                updated: totalUpdated,
                duplicates: totalDuplicates,
                totalRows: lastResult.meta.rowCount,
              },
            };
            applyImportResult(fileType, combinedRes, lastAppend);
          } else {
            applyImportResult(fileType, lastResult, lastAppend);
          }
        }
      } catch (err: any) {
        toast({ title: 'Gagal memproses file', description: String(err), variant: 'destructive' });
      } finally {
        setIsLoadingFile(false);
        setUploadProgress(null);
      }
    },
    [primaryDataHeaders.length, secondaryDataHeaders.length, primaryAppendIdColumn, secondaryAppendIdColumn, applyImportResult, toast]
  );

  const handleConfirmUpload = useCallback(async () => {
    if (!pendingUploadSide) return;
    const fileType = pendingUploadSide;
    const appendIdCol = fileType === 'primary' ? primaryAppendIdColumn : secondaryAppendIdColumn;
    setIsValidationDialogOpen(false);
    setIsLoadingFile(fileType);
    try {
      const [side, meta, summary] = await invoke<['primary' | 'secondary', DatasetMeta, AppendSummary]>(
        'confirm_append_rows',
        { appendIdCol: appendIdCol || null }
      );
      if (side === 'primary') {
        setPrimaryDataHeaders(meta.headers);
        setPrimaryFileName(meta.fileName || '');
        setPrimaryFileList(meta.fileList);
        setPrimaryRowCount(meta.rowCount);
      } else {
        setSecondaryDataHeaders(meta.headers);
        setSecondaryFileName(meta.fileName || '');
        setSecondaryFileList(meta.fileList);
        setSecondaryRowCount(meta.rowCount);
      }
      updateStorageEstimate();
      toast({
        title: 'Data Berhasil Digabungkan',
        description: `+${summary.added} baru, ${summary.updated} diperbarui, ${summary.duplicates} duplikat.`,
      });
    } catch (err: any) {
      toast({ title: 'Gagal menggabungkan data', description: String(err), variant: 'destructive' });
    } finally {
      setValidationMismatchInfo(null);
      setPendingUploadSide(null);
      setIsLoadingFile(false);
    }
  }, [pendingUploadSide, primaryAppendIdColumn, secondaryAppendIdColumn, updateStorageEstimate, toast]);

  const handleCancelUpload = useCallback(async () => {
    setIsValidationDialogOpen(false);
    setValidationMismatchInfo(null);
    setPendingUploadSide(null);
    await invoke('cancel_pending_upload').catch(() => {});
  }, []);

  const handleSwapFiles = useCallback(async () => {
    setSwapProgress({ stage: 'Menukar Data Utama & Sekunder...', percent: 50, detail: 'Memperbarui data & indeks...' });
    try {
      const [pMeta, sMeta] = await invoke<[DatasetMeta, DatasetMeta]>('swap_datasets');
      setPrimaryDataHeaders(pMeta.headers);
      setPrimaryFileName(pMeta.fileName || '');
      setPrimaryFileList(pMeta.fileList);
      setPrimaryRowCount(pMeta.rowCount);

      setSecondaryDataHeaders(sMeta.headers);
      setSecondaryFileName(sMeta.fileName || '');
      setSecondaryFileList(sMeta.fileList);
      setSecondaryRowCount(sMeta.rowCount);

      const oldPDisp = primaryDisplayColumns;
      setPrimaryDisplayColumns(secondaryDisplayColumns);
      setSecondaryDisplayColumns(oldPDisp);

      const oldPSearch = searchColumns;
      setSearchColumns(secondarySearchColumns);
      setSecondarySearchColumns(oldPSearch);

      const oldPCrit = searchCriteria;
      setSearchCriteria(secondarySearchCriteria);
      setSecondarySearchCriteria(oldPCrit);

      const oldPLink = primaryLinkColumn;
      setPrimaryLinkColumn(secondaryLinkColumn);
      setSecondaryLinkColumn(oldPLink);

      setFilteredResults(null);
      setSecondaryFilteredResults(null);
      toast({ title: 'Data Berhasil Ditukar', description: 'Data Utama dan Sekunder telah ditukar.' });
    } catch (err: any) {
      toast({ title: 'Gagal menukar data', description: String(err), variant: 'destructive' });
    } finally {
      setSwapProgress(null);
    }
  }, [
    primaryDisplayColumns,
    secondaryDisplayColumns,
    searchColumns,
    secondarySearchColumns,
    searchCriteria,
    secondarySearchCriteria,
    primaryLinkColumn,
    secondaryLinkColumn,
    toast,
  ]);

  const handleReset = useCallback(async () => {
    try {
      await invoke('reset_all_data');
      setPrimaryDataHeaders([]);
      setPrimaryFileName('');
      setPrimaryFileList([]);
      setPrimaryRowCount(0);
      setSecondaryDataHeaders([]);
      setSecondaryFileName('');
      setSecondaryFileList([]);
      setSecondaryRowCount(0);
      setSearchColumns(new Set());
      setSecondarySearchColumns(new Set());
      setPrimaryDisplayColumns([]);
      setSecondaryDisplayColumns([]);
      setSearchCriteria({});
      setSecondarySearchCriteria({});
      setFilteredResults(null);
      setSecondaryFilteredResults(null);
      setPrimaryLinkColumn('');
      setSecondaryLinkColumn('');
      setAppState('initial');
      updateStorageEstimate();
      toast({ title: 'Reset Selesai', description: 'Seluruh data lokal telah dihapus.' });
    } catch (err: any) {
      toast({ title: 'Gagal mereset data', description: String(err), variant: 'destructive' });
    }
  }, [toast, updateStorageEstimate]);

  const handleSearchColumnToggle = (column: string, checked: boolean) => {
    setSearchColumns((prev) => {
      const next = new Set(prev);
      if (checked) next.add(column);
      else next.delete(column);
      return next;
    });
  };

  const handleSecondarySearchColumnToggle = (column: string, checked: boolean) => {
    setSecondarySearchColumns((prev) => {
      const next = new Set(prev);
      if (checked) next.add(column);
      else next.delete(column);
      return next;
    });
  };

  const handleSearchCriteriaChange = (column: string, value: string, isSecondary: boolean) => {
    const setter = isSecondary ? setSecondarySearchCriteria : setSearchCriteria;
    setter((prev) => ({
      ...prev,
      [column]: { value, operator: prev[column]?.operator || 'equals' },
    }));
  };

  const handleSearchOperatorChange = (column: string, operator: SearchOperator, isSecondary: boolean) => {
    const setter = isSecondary ? setSecondarySearchCriteria : setSearchCriteria;
    setter((prev) => ({
      ...prev,
      [column]: { value: prev[column]?.value || '', operator },
    }));
  };

  const handleClearSearchCriteria = useCallback((type: 'primary' | 'secondary') => {
    if (type === 'primary') {
      setSearchCriteria({});
      setFilteredResults(null);
    } else {
      setSecondarySearchCriteria({});
      setSecondaryFilteredResults(null);
    }
  }, []);

  const handleDisplayColumnToggle = (column: string, checked: boolean, type: 'primary' | 'secondary' = 'primary') => {
    const setter = type === 'primary' ? setPrimaryDisplayColumns : setSecondaryDisplayColumns;
    setter((prev) => (checked ? (prev.includes(column) ? prev : [...prev, column]) : prev.filter((c) => c !== column)));
  };

  const handleSelectAllDisplayColumns = (checked: boolean, type: 'primary' | 'secondary' = 'primary') => {
    if (type === 'primary') {
      setPrimaryDisplayColumns(checked ? [...primaryDataHeaders] : []);
    } else {
      setSecondaryDisplayColumns(checked ? [...secondaryDataHeaders] : []);
    }
  };

  const moveDisplayColumn = (startIndex: number, endIndex: number, type: 'primary' | 'secondary' = 'primary') => {
    const setter = type === 'primary' ? setPrimaryDisplayColumns : setSecondaryDisplayColumns;
    setter((prev) => {
      const next = [...prev];
      const [removed] = next.splice(startIndex, 1);
      if (removed !== undefined) next.splice(endIndex, 0, removed);
      return next;
    });
  };

  const handleColumnTypeChange = (column: string, type: ColumnType) => {
    setColumnTypes((prev) => ({ ...prev, [column]: type }));
  };

  const handleColumnColorChange = (column: string, color: string) => {
    setColumnColors((prev) => ({ ...prev, [column]: color }));
  };

  const handleTemplateAction = async (
    action: 'save' | 'load' | 'delete',
    type: 'primary' | 'secondary',
    name?: string
  ) => {
    const cleanName = name?.trim();
    if (!cleanName) return;

    if (action === 'save') {
      const tpl: RustDisplayTemplate = {
        name: cleanName,
        columns: type === 'primary' ? primaryDisplayColumns : secondaryDisplayColumns,
        columnTypes,
        columnColors,
      };
      const updated = await invoke<RustDisplayTemplate[]>('save_template', { side: type, template: tpl });
      if (type === 'primary') {
        setPrimaryDisplayTemplates(toTemplateRecord(updated));
        setNewPrimaryTemplateName('');
      } else {
        setSecondaryDisplayTemplates(toTemplateRecord(updated));
        setNewSecondaryTemplateName('');
      }
      toast({ title: 'Template Disimpan', description: `Template "${cleanName}" berhasil disimpan.` });
    } else if (action === 'load') {
      const map = type === 'primary' ? primaryDisplayTemplates : secondaryDisplayTemplates;
      const found = map[cleanName];
      if (found) {
        if (type === 'primary') setPrimaryDisplayColumns(found.displayColumns);
        else setSecondaryDisplayColumns(found.displayColumns);
        if (found.columnTypes) setColumnTypes((prev) => ({ ...prev, ...found.columnTypes }));
        if (found.columnColors) setColumnColors((prev) => ({ ...prev, ...found.columnColors }));
      }
    } else if (action === 'delete') {
      const updated = await invoke<RustDisplayTemplate[]>('delete_template', { side: type, name: cleanName });
      if (type === 'primary') setPrimaryDisplayTemplates(toTemplateRecord(updated));
      else setSecondaryDisplayTemplates(toTemplateRecord(updated));
    }
  };

  const handleIncludeEmptyRowsToggle = useCallback((checked: boolean) => {
    setIncludeEmptyRowsInResults(checked);
  }, []);

  const handleCopyResults = useCallback(
    (dataToCopy: Row[] | null, columns: string[], colTypes: Record<string, ColumnType>) => {
      if (!dataToCopy || dataToCopy.length === 0) return;
      const headerLine = columns.join('\t');
      const bodyLines = dataToCopy.map((row) =>
        columns.map((col) => formatCell(row[col], colTypes[col] || 'text')).join('\t')
      );
      const tsv = [headerLine, ...bodyLines].join('\n');
      navigator.clipboard?.writeText(tsv).then(
        () => toast({ title: 'Disalin ke Clipboard', description: `${dataToCopy.length} baris disalin.` }),
        () => toast({ title: 'Gagal menyalin', variant: 'destructive' })
      );
    },
    [toast]
  );

  const handleExportExcel = useCallback(
    async (
      dataToExport: Row[] | null,
      columns: string[],
      colTypes: Record<string, ColumnType>,
      type: 'primary' | 'secondary'
    ) => {
      if (!dataToExport || dataToExport.length === 0) return;
      try {
        const defaultName = `rekonmatch-${type}-${new Date().toISOString().slice(0, 10)}.xlsx`;
        const sheetName = type === 'primary' ? 'Hasil Utama' : 'Hasil Sekunder';
        const targetPath = await saveDialog({
          defaultPath: defaultName,
          filters: [{ name: 'Excel Workbook', extensions: ['xlsx'] }],
        });
        if (!targetPath) return;

        const formattedRows = dataToExport.map((row) => {
          const out: Row = {};
          for (const col of columns) {
            const cType = colTypes[col] || 'text';
            out[col] = cType === 'text' ? (row[col] ?? '') : formatCell(row[col], cType);
          }
          return out;
        });

        await invoke('export_excel_file', {
          filePath: targetPath,
          sheetName,
          headers: columns,
          rows: formattedRows,
        });
        toast({ title: 'Ekspor Excel Berhasil', description: `Disimpan ke ${targetPath}` });
      } catch (err: any) {
        toast({ title: 'Gagal Ekspor Excel', description: String(err), variant: 'destructive' });
      }
    },
    [toast]
  );

  const handleRowClick = async (row: Row, sourceType: 'primary' | 'secondary') => {
    if (sourceType === 'primary') {
      if (!primaryLinkColumn || !secondaryLinkColumn) return;
      const lookupVal = String(row[primaryLinkColumn] ?? '').trim();
      if (!lookupVal) return;
      setSelectedPrimaryRow(row);
      setCurrentLookupValue(lookupVal);
      const matches = await invoke<Row[]>('query_dataset', {
        side: 'secondary',
        criteria: { [secondaryLinkColumn]: { value: lookupVal, operator: 'equals' } },
        includeEmptyRows: false,
      });
      setSecondaryResults(matches.filter((r) => !r.__isNotFound));
      setIsSecondarySheetOpen(true);
    } else {
      if (!primaryLinkColumn || !secondaryLinkColumn) return;
      const lookupVal = String(row[secondaryLinkColumn] ?? '').trim();
      if (!lookupVal) return;
      setCurrentLookupValue(lookupVal);
      const matches = await invoke<Row[]>('query_dataset', {
        side: 'primary',
        criteria: { [primaryLinkColumn]: { value: lookupVal, operator: 'equals' } },
        includeEmptyRows: false,
      });
      setPrimaryResults(matches.filter((r) => !r.__isNotFound));
      setIsPrimarySheetOpen(true);
    }
  };

  const handleColumnToConvertToggle = (column: string, checked: boolean) => {
    setColumnsToConvert((prev) => {
      const next = new Set(prev);
      if (checked) next.add(column);
      else next.delete(column);
      return next;
    });
  };

  const handleConvertScientific = async () => {
    if (columnsToConvert.size === 0) return;
    setIsProcessing(true);
    try {
      const res = await invoke<ScientificConvertResult>('convert_scientific_notation', {
        side: fileTypeToConvert,
        columns: Array.from(columnsToConvert),
      });
      setIsConvertDialogOpen(false);
      setColumnsToConvert(new Set());
      toast({
        title: 'Konversi Notasi Ilmiah Selesai',
        description: `${res.convertedCells} sel pada ${res.updatedRows} baris dikonversi.`,
      });
    } catch (err: any) {
      toast({ title: 'Gagal konversi', description: String(err), variant: 'destructive' });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleConvertAllScientific = async () => {
    setIsProcessing(true);
    try {
      let totalCells = 0;
      if (primaryDataHeaders.length > 0) {
        const pRes = await invoke<ScientificConvertResult>('convert_scientific_notation', {
          side: 'primary',
          columns: primaryDataHeaders,
        });
        totalCells += pRes.convertedCells;
      }
      if (secondaryDataHeaders.length > 0) {
        const sRes = await invoke<ScientificConvertResult>('convert_scientific_notation', {
          side: 'secondary',
          columns: secondaryDataHeaders,
        });
        totalCells += sRes.convertedCells;
      }
      toast({
        title: 'Konversi Massal Selesai',
        description: `${totalCells} sel notasi ilmiah berhasil diperbaiki.`,
      });
    } catch (err: any) {
      toast({ title: 'Gagal konversi massal', description: String(err), variant: 'destructive' });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleExportBackup = useCallback(async () => {
    try {
      const targetPath = await saveDialog({
        defaultPath: `rekonmatch-backup-${new Date().toISOString().slice(0, 10)}.rekon`,
        filters: [{ name: 'RekonMatch Backup', extensions: ['rekon', 'json'] }],
      });
      if (!targetPath) return;
      setBackupProgress({ mode: 'export', stage: 'Mengekspor berkas cadangan...', percent: 50, detail: targetPath });
      await invoke('export_backup_file', { filePath: targetPath });
      toast({ title: 'Cadangan Berhasil Diekspor', description: `Disimpan ke ${targetPath}` });
    } catch (err: any) {
      toast({ title: 'Gagal Ekspor Cadangan', description: String(err), variant: 'destructive' });
    } finally {
      setBackupProgress(null);
    }
  }, [toast]);

  const handleImportBackup = useCallback(
    async (_event?: React.ChangeEvent<HTMLInputElement>) => {
      try {
        const selected = await openDialog({
          multiple: false,
          filters: [{ name: 'RekonMatch Backup', extensions: ['rekon', 'json'] }],
        });
        if (!selected || Array.isArray(selected)) return;
        setBackupProgress({ mode: 'import', stage: 'Memulihkan data dari berkas cadangan...', percent: 50, detail: selected });
        const payload = await invoke<InitialStatePayload>('import_backup_file', { filePath: selected });
        applyInitialPayload(payload);
        toast({ title: 'Cadangan Berhasil Dipulihkan', description: 'Seluruh dataset & template telah dimuat.' });
      } catch (err: any) {
        toast({ title: 'Gagal Memulihkan Cadangan', description: String(err), variant: 'destructive' });
      } finally {
        setBackupProgress(null);
      }
    },
    [applyInitialPayload, toast]
  );

  return {
    appState,
    activeTab,
    setActiveTab,
    primaryDataHeaders,
    primaryFileName,
    primaryFileList,
    secondaryDataHeaders,
    secondaryFileName,
    secondaryFileList,
    isLoadingFile,
    primaryFileInputRef,
    secondaryFileInputRef,
    handleFileChange,
    handleUploadClick,
    handleReset,
    handleSwapFiles,
    isLinkingEnabled: primaryDataHeaders.length > 0 && secondaryDataHeaders.length > 0,
    primaryLinkColumn,
    setPrimaryLinkColumn,
    secondaryLinkColumn,
    setSecondaryLinkColumn,
    searchColumns,
    secondarySearchColumns,
    primaryDisplayColumns,
    secondaryDisplayColumns,
    searchCriteria,
    secondarySearchCriteria,
    columnTypes,
    columnColors,
    primaryDisplayTemplates,
    secondaryDisplayTemplates,
    newPrimaryTemplateName,
    setNewPrimaryTemplateName,
    newSecondaryTemplateName,
    setNewSecondaryTemplateName,
    filteredResults,
    secondaryFilteredResults,
    isProcessing,
    currentTheme,
    selectedPrimaryRow,
    primaryRowCount,
    secondaryRowCount,
    primaryAppendIdColumn,
    setPrimaryAppendIdColumn,
    secondaryAppendIdColumn,
    setSecondaryAppendIdColumn,
    setSelectedPrimaryRow,
    currentLookupValue,
    isSecondarySheetOpen,
    isPrimarySheetOpen,
    primaryResults,
    secondaryResults,
    includeEmptyRowsInResults,
    handleIncludeEmptyRowsToggle,
    handleSearchColumnToggle,
    handleSecondarySearchColumnToggle,
    handleSelectAllDisplayColumns: (checked: boolean) => handleSelectAllDisplayColumns(checked, 'primary'),
    handleSelectAllSecondaryDisplayColumns: (checked: boolean) => handleSelectAllDisplayColumns(checked, 'secondary'),
    handleDisplayColumnToggle: (column: string, checked: boolean) => handleDisplayColumnToggle(column, checked, 'primary'),
    handleSecondaryDisplayColumnToggle: (column: string, checked: boolean) => handleDisplayColumnToggle(column, checked, 'secondary'),
    moveDisplayColumn: (startIndex: number, endIndex: number) => moveDisplayColumn(startIndex, endIndex, 'primary'),
    moveSecondaryDisplayColumn: (startIndex: number, endIndex: number) => moveDisplayColumn(startIndex, endIndex, 'secondary'),
    handleColumnTypeChange,
    handleColumnColorChange,
    handleSaveTemplate: (type: 'primary' | 'secondary') =>
      handleTemplateAction('save', type, type === 'primary' ? newPrimaryTemplateName : newSecondaryTemplateName),
    handleLoadTemplate: (name: string, type: 'primary' | 'secondary') => handleTemplateAction('load', type, name),
    handleDeleteTemplate: (name: string, type: 'primary' | 'secondary') => handleTemplateAction('delete', type, name),
    handleSearchCriteriaChange,
    handleSearchOperatorChange,
    handleClearSearchCriteria,
    handleCopyResults,
    handleExportExcel,
    handleRowClick: (row: Row) => handleRowClick(row, 'primary'),
    handleSecondaryRowClick: (row: Row) => handleRowClick(row, 'secondary'),
    setIsSecondarySheetOpen,
    setIsPrimarySheetOpen,
    formatCell,
    isConvertDialogOpen,
    setIsConvertDialogOpen,
    columnsToConvert,
    fileTypeToConvert,
    setFileTypeToConvert,
    handleColumnToConvertToggle,
    handleConvertScientific,
    handleConvertAllScientific,
    isValidationDialogOpen,
    setIsValidationDialogOpen,
    validationMismatchInfo,
    handleConfirmUpload,
    handleCancelUpload,
    storageEstimate,
    updateStorageEstimate,
    handleExportBackup,
    handleImportBackup,
    uploadProgress,
    backupProgress,
    swapProgress,
    isRestoringStorage,
    restoreStatus,
  };
};
