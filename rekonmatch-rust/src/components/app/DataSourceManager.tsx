import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Progress } from '@/components/ui/progress';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { type UploadProgress, type BackupProgress, type SwapProgress } from '@/hooks/useExcelMatcher';
import {
  Loader2,
  FileSpreadsheet,
  ArrowRightLeft,
  Upload,
  Plus,
  Link2,
  Fingerprint,
  HardDrive,
  Wand2,
  Download,
  UploadCloud,
  Files,
} from 'lucide-react';

interface DataSourceManagerProps {
  primaryDataHeaders: string[];
  primaryFileName: string;
  primaryFileList?: string[];
  secondaryDataHeaders: string[];
  secondaryFileName: string;
  secondaryFileList?: string[];
  primaryRowCount?: number;
  secondaryRowCount?: number;
  primaryAppendIdColumn: string;
  setPrimaryAppendIdColumn: (value: string) => void;
  secondaryAppendIdColumn: string;
  setSecondaryAppendIdColumn: (value: string) => void;
  isLoadingFile: 'primary' | 'secondary' | false;
  uploadProgress?: UploadProgress | null;
  backupProgress?: BackupProgress | null;
  swapProgress?: SwapProgress | null;
  primaryFileInputRef: React.RefObject<HTMLInputElement>;
  secondaryFileInputRef: React.RefObject<HTMLInputElement>;
  handleFileChange: (event: React.ChangeEvent<HTMLInputElement>, fileType: 'primary' | 'secondary') => void;
  handleUploadClick: (fileType: 'primary' | 'secondary', action?: 'replace' | 'append') => void;
  handleSwapFiles: () => void;
  isLinkingEnabled: boolean;
  primaryLinkColumn: string;
  setPrimaryLinkColumn: (value: string) => void;
  secondaryLinkColumn: string;
  setSecondaryLinkColumn: (value: string) => void;
  currentTheme: string;
  openConvertDialog: () => void;
  handleConvertAllScientific: () => Promise<void>;
  handleExportBackup?: () => void;
  handleImportBackup?: (event?: React.ChangeEvent<HTMLInputElement>) => void;
  storageEstimate?: {
    usageMB: number;
    quotaMB: number;
    percent: number;
    isPersisted?: boolean;
  } | null;
}

export default function DataSourceManager({
  primaryDataHeaders,
  primaryFileName,
  primaryFileList = [],
  secondaryDataHeaders,
  secondaryFileName,
  secondaryFileList = [],
  primaryRowCount = 0,
  secondaryRowCount = 0,
  primaryAppendIdColumn,
  setPrimaryAppendIdColumn,
  secondaryAppendIdColumn,
  setSecondaryAppendIdColumn,
  isLoadingFile,
  uploadProgress,
  backupProgress,
  swapProgress,
  primaryFileInputRef,
  secondaryFileInputRef,
  handleFileChange,
  handleUploadClick,
  handleSwapFiles,
  isLinkingEnabled,
  primaryLinkColumn,
  setPrimaryLinkColumn,
  secondaryLinkColumn,
  setSecondaryLinkColumn,
  openConvertDialog,
  handleConvertAllScientific,
  handleExportBackup,
  handleImportBackup,
  storageEstimate,
}: DataSourceManagerProps) {
  const [isConvertAllOpen, setIsConvertAllOpen] = useState(false);

  const renderDatasetBlock = (side: 'primary' | 'secondary') => {
    const isPrimary = side === 'primary';
    const headers = isPrimary ? primaryDataHeaders : secondaryDataHeaders;
    const fileName = isPrimary ? primaryFileName : secondaryFileName;
    const fileList = isPrimary ? primaryFileList : secondaryFileList;
    const rowCount = isPrimary ? primaryRowCount : secondaryRowCount;
    const appendIdCol = isPrimary ? primaryAppendIdColumn : secondaryAppendIdColumn;
    const setAppendIdCol = isPrimary ? setPrimaryAppendIdColumn : setSecondaryAppendIdColumn;
    const inputRef = isPrimary ? primaryFileInputRef : secondaryFileInputRef;
    const isThisLoading = isLoadingFile === side;
    const activeProgress = uploadProgress?.fileType === side ? uploadProgress : null;
    const hasData = headers.length > 0;

    return (
      <section className="rounded-xl border bg-card p-3.5 space-y-3">
        <input
          type="file"
          ref={inputRef}
          onChange={(e) => handleFileChange(e, side)}
          className="hidden"
          multiple
          accept=".xlsx, .xls, .xlsb, .ods, .csv"
        />

        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <FileSpreadsheet className="w-4 h-4 text-primary shrink-0" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {isPrimary ? 'Data Utama' : 'Data Sekunder'}
              </h3>
            </div>
            <p className="text-sm font-medium text-foreground truncate mt-1" title={fileName || 'Belum ada berkas'}>
              {fileName || 'Belum ada berkas dimuat'}
            </p>
          </div>

          {fileList.length > 1 && (
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="secondary" size="sm" className="h-6 px-2 text-[11px] gap-1 shrink-0 tabular-nums">
                  <Files className="w-3 h-3" />
                  {fileList.length} berkas
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-64 p-2.5" align="end">
                <p className="text-xs font-semibold mb-1.5">Daftar Berkas Dimuat</p>
                <ul className="space-y-1 text-xs text-muted-foreground max-h-44 overflow-y-auto">
                  {fileList.map((f, idx) => (
                    <li key={`${side}-file-${idx}`} className="truncate">
                      {idx + 1}. {f}
                    </li>
                  ))}
                </ul>
              </PopoverContent>
            </Popover>
          )}
        </div>

        {hasData && (
          <div className="flex items-center gap-3 text-xs text-muted-foreground tabular-nums bg-muted/50 px-2.5 py-1.5 rounded-lg">
            <span>
              <strong className="text-foreground font-semibold">{rowCount.toLocaleString()}</strong> baris
            </span>
            <span className="text-border">•</span>
            <span>
              <strong className="text-foreground font-semibold">{headers.length}</strong> kolom
            </span>
          </div>
        )}

        {isThisLoading && activeProgress ? (
          <div className="space-y-1.5 p-2.5 rounded-lg bg-muted/60 border">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-medium truncate">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-primary shrink-0" />
                {activeProgress.stage}
              </span>
              <span className="font-mono font-semibold tabular-nums text-primary">{activeProgress.percent}%</span>
            </div>
            <Progress value={activeProgress.percent} className="h-1.5" />
            <p className="text-[11px] text-muted-foreground truncate">{activeProgress.detail}</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant={hasData ? 'outline' : 'default'}
              size="sm"
              className="h-8 text-xs gap-1.5"
              onClick={() => handleUploadClick(side, 'replace')}
              disabled={!!isLoadingFile || !!backupProgress || !!swapProgress}
            >
              <Upload className="w-3.5 h-3.5" />
              {hasData ? 'Ganti Data' : 'Pilih Berkas'}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              className="h-8 text-xs gap-1.5"
              onClick={() => handleUploadClick(side, 'append')}
              disabled={!hasData || !!isLoadingFile || !!backupProgress || !!swapProgress}
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah Data
            </Button>
          </div>
        )}

        {hasData && (
          <div className="pt-1 space-y-1">
            <Label className="text-[11px] text-muted-foreground flex items-center gap-1">
              <Fingerprint className="w-3 h-3" />
              Kolom ID Unik (opsional untuk Tambah/Update)
            </Label>
            <Select
              value={appendIdCol || '__none__'}
              onValueChange={(v) => setAppendIdCol(v === '__none__' ? '' : v)}
            >
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="Tanpa kolom ID (lewati duplikat persis)" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">Tanpa kolom ID</SelectItem>
                {headers.map((h) => (
                  <SelectItem key={`${side}-id-${h}`} value={h}>
                    {h}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </section>
    );
  };

  return (
    <div className="space-y-3">
      {renderDatasetBlock('primary')}

      {isLinkingEnabled && (
        <div className="flex justify-center">
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-3 text-xs gap-1.5 rounded-full"
            onClick={handleSwapFiles}
            disabled={!!isLoadingFile || !!swapProgress || !!backupProgress}
          >
            {swapProgress ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ArrowRightLeft className="w-3.5 h-3.5" />
            )}
            {swapProgress ? swapProgress.stage : 'Tukar Utama ↔ Sekunder'}
          </Button>
        </div>
      )}

      {renderDatasetBlock('secondary')}

      {/* Column Linking */}
      {isLinkingEnabled && (
        <section className="rounded-xl border bg-card p-3.5 space-y-2.5">
          <div className="flex items-center gap-1.5">
            <Link2 className="w-4 h-4 text-primary" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Relasi Antar Tabel
            </h3>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-[11px] text-muted-foreground">Kolom Utama</Label>
              <Select
                value={primaryLinkColumn || '__none__'}
                onValueChange={(v) => setPrimaryLinkColumn(v === '__none__' ? '' : v)}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="Pilih kolom" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">Tidak terhubung</SelectItem>
                  {primaryDataHeaders.map((h) => (
                    <SelectItem key={`plink-${h}`} value={h}>
                      {h}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-[11px] text-muted-foreground">Kolom Sekunder</Label>
              <Select
                value={secondaryLinkColumn || '__none__'}
                onValueChange={(v) => setSecondaryLinkColumn(v === '__none__' ? '' : v)}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="Pilih kolom" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">Tidak terhubung</SelectItem>
                  {secondaryDataHeaders.map((h) => (
                    <SelectItem key={`slink-${h}`} value={h}>
                      {h}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </section>
      )}

      {/* Tools: Scientific Notation & Backup */}
      <section className="rounded-xl border bg-card p-3.5 space-y-3">
        <div className="flex items-center gap-1.5">
          <Wand2 className="w-4 h-4 text-primary" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Alat & Cadangan
          </h3>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" size="sm" className="h-8 text-xs" onClick={openConvertDialog}>
            Notasi Ilmiah (Pilih)
          </Button>
          <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => setIsConvertAllOpen(true)}>
            Perbaiki Semua (E+)
          </Button>
        </div>

        {backupProgress ? (
          <div className="space-y-1.5 p-2.5 rounded-lg bg-muted/60 border">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-medium truncate">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-primary shrink-0" />
                {backupProgress.stage}
              </span>
              <span className="font-mono font-semibold tabular-nums text-primary">
                {backupProgress.percent}%
              </span>
            </div>
            <Progress value={backupProgress.percent} className="h-1.5" />
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {handleExportBackup && (
              <Button variant="secondary" size="sm" className="h-8 text-xs gap-1.5" onClick={handleExportBackup}>
                <Download className="w-3.5 h-3.5" />
                Ekspor .rekon
              </Button>
            )}
            {handleImportBackup && (
              <Button
                variant="secondary"
                size="sm"
                className="h-8 text-xs gap-1.5"
                onClick={() => handleImportBackup()}
              >
                <UploadCloud className="w-3.5 h-3.5" />
                Impor .rekon
              </Button>
            )}
          </div>
        )}

        {storageEstimate && (
          <div className="pt-2 border-t space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
              <span className="flex items-center gap-1">
                <HardDrive className="w-3 h-3" />
                Penyimpanan Lokal
              </span>
              <span className="font-medium text-foreground">{storageEstimate.usageMB} MB</span>
            </div>
            <Progress value={Math.max(1, storageEstimate.percent)} className="h-1.5" />
          </div>
        )}
      </section>

      <AlertDialog open={isConvertAllOpen} onOpenChange={setIsConvertAllOpen}>
        <AlertDialogContent className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Konversi Semua Notasi Ilmiah?</AlertDialogTitle>
            <AlertDialogDescription className="text-sm">
              Seluruh nilai angka berformat notasi ilmiah (seperti <code>1.23E+15</code>) pada semua kolom akan diubah menjadi angka teks penuh.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setIsConvertAllOpen(false);
                handleConvertAllScientific();
              }}
            >
              Konversi Sekarang
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
