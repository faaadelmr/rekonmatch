import { useState } from 'react';
import { useExcelMatcher } from '@/hooks/useExcelMatcher';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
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
import {
  Loader2,
  HeartHandshake,
  Upload,
  UploadCloud,
  AlertTriangle,
  Table as TableIcon,
  RotateCcw,
  Info,
  HardDrive,
  Link2,
  PanelLeftClose,
  PanelLeftOpen,
  SlidersHorizontal,
  Database,
} from 'lucide-react';
import { ThemeSwitcher } from '@/components/ThemeSwitcher';
import { Toaster } from '@/components/ui/toaster';
import DataSourceManager from '@/components/app/DataSourceManager';
import QueryBuilder from '@/components/app/QueryBuilder';
import ResultsDisplay from '@/components/app/ResultsDisplay';
import SecondaryDataDialog from '@/components/app/SecondaryDataDialog';
import PrimaryDataDialog from '@/components/app/PrimaryDataDialog';
import ScientificNotationConverterDialog from '@/components/app/ScientificNotationConverterDialog';
import AppInfoDialog from '@/components/app/AppInfoDialog';
import UploadValidationDialog from '@/components/app/UploadValidationDialog';
import { cn } from '@/lib/utils';

export default function App() {
  const {
    appState,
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
    isLinkingEnabled,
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
    newSecondaryTemplateName,
    setNewPrimaryTemplateName,
    setNewSecondaryTemplateName,
    filteredResults,
    secondaryFilteredResults,
    isProcessing,
    currentTheme,
    primaryRowCount,
    secondaryRowCount,
    primaryAppendIdColumn,
    setPrimaryAppendIdColumn,
    secondaryAppendIdColumn,
    setSecondaryAppendIdColumn,
    currentLookupValue,
    isSecondarySheetOpen,
    isPrimarySheetOpen,
    primaryResults,
    secondaryResults,
    includeEmptyRowsInResults,
    handleIncludeEmptyRowsToggle,
    handleSearchColumnToggle,
    handleSecondarySearchColumnToggle,
    handleSelectAllDisplayColumns,
    handleSelectAllSecondaryDisplayColumns,
    handleDisplayColumnToggle,
    handleSecondaryDisplayColumnToggle,
    moveDisplayColumn,
    moveSecondaryDisplayColumn,
    handleColumnTypeChange,
    handleColumnColorChange,
    handleSaveTemplate,
    handleLoadTemplate,
    handleDeleteTemplate,
    handleSearchCriteriaChange,
    handleSearchOperatorChange,
    handleClearSearchCriteria,
    handleCopyResults,
    handleExportExcel,
    handleRowClick,
    handleSecondaryRowClick,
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
    activeTab,
    setActiveTab,
    storageEstimate,
    handleExportBackup,
    handleImportBackup,
    uploadProgress,
    backupProgress,
    swapProgress,
    isRestoringStorage,
    restoreStatus,
  } = useExcelMatcher();

  const [isInfoDialogOpen, setIsInfoDialogOpen] = useState(false);
  const [isResetConfirmOpen, setIsResetConfirmOpen] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [railSection, setRailSection] = useState<'query' | 'sources'>('query');

  const handlePrimaryDisplayColumnToggle = (column: string, checked: boolean) => {
    handleDisplayColumnToggle(column, checked);
  };

  const handleSelectAllPrimaryDisplayColumns = (checked: boolean) => {
    handleSelectAllDisplayColumns(checked);
  };

  if (isRestoringStorage) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center p-6 bg-background">
        <Card className="w-full max-w-md text-center border bg-card shadow-sm rounded-xl">
          <CardHeader className="pb-4">
            <div className="mx-auto bg-primary/10 text-primary p-3.5 rounded-xl w-fit mb-3">
              <Loader2 className="w-7 h-7 animate-spin text-primary" />
            </div>
            <CardTitle className="text-xl font-semibold">Memuat RekonMatch</CardTitle>
            <CardDescription className="text-sm text-muted-foreground pt-1 min-h-[20px]">
              {restoreStatus}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 pb-6">
            <div className="h-1.5 w-full bg-muted overflow-hidden rounded-full">
              <div className="h-full bg-primary animate-pulse w-full rounded-full" />
            </div>
            <div className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground pt-1">
              <HardDrive className="w-3.5 h-3.5 text-primary" />
              <span>Memulihkan data tersimpan dari penyimpanan lokal...</span>
            </div>
          </CardContent>
        </Card>
        <Toaster />
      </main>
    );
  }

  if (appState === 'initial') {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <header className="h-14 border-b bg-card px-4 sm:px-6 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 rounded-lg bg-primary/15 text-primary">
              <TableIcon className="w-5 h-5" />
            </div>
            <span className="font-semibold text-base tracking-tight">RekonMatch</span>
          </div>
          <div className="flex items-center gap-1.5">
            <Button variant="ghost" size="icon" onClick={() => setIsInfoDialogOpen(true)} aria-label="Tentang Aplikasi">
              <Info className="h-4 w-4" />
            </Button>
            <ThemeSwitcher />
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <Card className="w-full max-w-lg border bg-card shadow-sm rounded-xl">
            <CardHeader className="pb-4 space-y-2 text-left">
              <CardTitle className="text-2xl font-semibold tracking-tight">
                Mulai Rekonsiliasi Data
              </CardTitle>
              <CardDescription className="text-sm leading-relaxed text-muted-foreground">
                Unggah satu atau beberapa berkas Excel/CSV untuk melakukan pencocokan, penyaringan, dan perbandingan data tanpa rumus VLOOKUP atau MATCH.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <Alert className="text-left bg-amber-500/10 border-amber-500/30 text-amber-900 dark:text-amber-200">
                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                <AlertTitle className="font-semibold text-sm text-amber-800 dark:text-amber-300">
                  Format Header Kolom
                </AlertTitle>
                <AlertDescription className="text-xs text-amber-800/90 dark:text-amber-200/85">
                  Pastikan judul kolom berada pada <strong className="font-semibold">baris pertama</strong> di setiap berkas spreadsheet Anda.
                </AlertDescription>
              </Alert>

              <input
                type="file"
                ref={primaryFileInputRef}
                onChange={(e) => handleFileChange(e, 'primary')}
                className="hidden"
                multiple
                accept=".xlsx, .xls, .xlsb, .ods, .csv"
              />

              {isLoadingFile === 'primary' && uploadProgress ? (
                <div className="space-y-3 p-4 bg-muted/50 rounded-lg border text-left">
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-medium text-foreground flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-primary shrink-0" />
                      <span>{uploadProgress.stage}</span>
                    </span>
                    <span className="font-mono text-xs font-semibold tabular-nums text-primary">
                      {uploadProgress.percent}%
                    </span>
                  </div>
                  <Progress value={uploadProgress.percent} className="h-2" />
                  <div className="flex justify-between items-center text-xs text-muted-foreground">
                    <span className="truncate pr-2">{uploadProgress.detail}</span>
                    <span className="text-[11px] font-medium shrink-0">Proses Lokal</span>
                  </div>
                </div>
              ) : backupProgress ? (
                <div className="space-y-3 p-4 bg-muted/50 rounded-lg border text-left">
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-medium text-foreground flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-primary shrink-0" />
                      <span>{backupProgress.stage}</span>
                    </span>
                    <span className="font-mono text-xs font-semibold tabular-nums text-primary">
                      {backupProgress.percent}%
                    </span>
                  </div>
                  <Progress value={backupProgress.percent} className="h-2" />
                  <div className="flex justify-between items-center text-xs text-muted-foreground">
                    <span className="truncate pr-2">{backupProgress.detail}</span>
                    <span className="text-[11px] font-medium shrink-0">Pulihkan Cadangan</span>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-2.5 pt-1">
                  <Button
                    size="lg"
                    className="w-full h-12 text-sm font-semibold"
                    onClick={() => handleUploadClick('primary')}
                    disabled={!!isLoadingFile || !!backupProgress}
                  >
                    {currentTheme === 'pink' ? (
                      <HeartHandshake className="mr-2 h-4 w-4" />
                    ) : (
                      <Upload className="mr-2 h-4 w-4" />
                    )}
                    Pilih File Excel Utama
                  </Button>
                  <Button
                    variant="outline"
                    className="w-full h-10 text-sm gap-2"
                    onClick={() => handleImportBackup()}
                    disabled={!!isLoadingFile || !!backupProgress}
                  >
                    <UploadCloud className="w-4 h-4 text-primary" />
                    Pulihkan dari Berkas Cadangan (.rekon)
                  </Button>
                </div>
              )}
            </CardContent>
            <CardFooter className="border-t pt-4">
              <p className="text-xs text-muted-foreground w-full">
                Mendukung .xlsx, .xls, .xlsb, .csv, serta pemulihan cadangan .rekon. Semua proses berjalan secara lokal di perangkat Anda.
              </p>
            </CardFooter>
          </Card>
        </main>

        <AppInfoDialog isOpen={isInfoDialogOpen} onOpenChange={setIsInfoDialogOpen} />
        <Toaster />
      </div>
    );
  }

  return (
    <div className="h-screen overflow-hidden flex flex-col bg-background">
      {/* Desktop Top Bar */}
      <header className="h-14 shrink-0 border-b bg-card px-3 sm:px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0"
            onClick={() => setIsSidebarOpen((prev) => !prev)}
            aria-label="Tampilkan atau sembunyikan panel kontrol"
          >
            {isSidebarOpen ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
          </Button>
          <div className="flex items-center gap-2 shrink-0">
            <div className="p-1.5 rounded-lg bg-primary/15 text-primary">
              <TableIcon className="w-4 h-4" />
            </div>
            <h1 className="text-sm font-semibold tracking-tight hidden sm:block">RekonMatch</h1>
          </div>

          {/* Segmented Dataset Switcher */}
          <div className="flex items-center bg-muted p-0.5 rounded-lg ml-1 sm:ml-3 border">
            <button
              type="button"
              onClick={() => setActiveTab('primary')}
              className={cn(
                'px-2.5 py-1 rounded-md text-xs font-medium transition-colors flex items-center gap-1.5 tabular-nums',
                activeTab === 'primary'
                  ? 'bg-card text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <span>Utama</span>
              <span className="text-[11px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                {primaryRowCount.toLocaleString()}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('secondary')}
              disabled={secondaryDataHeaders.length === 0}
              className={cn(
                'px-2.5 py-1 rounded-md text-xs font-medium transition-colors flex items-center gap-1.5 tabular-nums disabled:opacity-45 disabled:cursor-not-allowed',
                activeTab === 'secondary'
                  ? 'bg-card text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <span>Sekunder</span>
              <span className="text-[11px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                {secondaryRowCount.toLocaleString()}
              </span>
            </button>
          </div>

          {isLinkingEnabled && primaryLinkColumn && secondaryLinkColumn && (
            <span className="hidden lg:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-primary/15 text-primary text-xs font-medium shrink-0">
              <Link2 className="w-3 h-3" />
              {primaryLinkColumn} ↔ {secondaryLinkColumn}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => setIsInfoDialogOpen(true)} aria-label="Tentang Aplikasi">
            <Info className="h-4 w-4" />
          </Button>
          <ThemeSwitcher />
          <Button
            variant="outline"
            size="sm"
            className="h-8 ml-1 gap-1.5 text-xs"
            onClick={() => setIsResetConfirmOpen(true)}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Mulai Ulang</span>
          </Button>
        </div>
      </header>

      {/* Split-Pane Desktop Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Control Rail */}
        {isSidebarOpen && (
          <aside className="w-full sm:w-[360px] lg:w-[390px] xl:w-[420px] shrink-0 border-r bg-card/50 flex flex-col min-h-0">
            {/* Rail Section Switcher */}
            <div className="p-2.5 border-b bg-card shrink-0">
              <div className="grid grid-cols-2 gap-1 bg-muted p-1 rounded-lg">
                <button
                  type="button"
                  onClick={() => setRailSection('query')}
                  className={cn(
                    'flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-xs font-medium transition-colors',
                    railSection === 'query'
                      ? 'bg-card text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Filter & Kolom</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRailSection('sources')}
                  className={cn(
                    'flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-xs font-medium transition-colors',
                    railSection === 'sources'
                      ? 'bg-card text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <Database className="w-3.5 h-3.5" />
                  <span>Sumber Data</span>
                </button>
              </div>
            </div>

            {/* Scrollable Rail Content */}
            <div className="flex-1 overflow-y-auto p-3 space-y-3">
              <div className={railSection === 'query' ? 'block' : 'hidden'}>
                <QueryBuilder
                  activeTab={activeTab}
                  setActiveTab={setActiveTab}
                  primaryDataHeaders={primaryDataHeaders}
                  secondaryDataHeaders={secondaryDataHeaders}
                  searchColumns={searchColumns}
                  secondarySearchColumns={secondarySearchColumns}
                  displayColumns={primaryDisplayColumns}
                  secondaryDisplayColumns={secondaryDisplayColumns}
                  columnTypes={columnTypes}
                  columnColors={columnColors}
                  primaryDisplayTemplates={primaryDisplayTemplates}
                  secondaryDisplayTemplates={secondaryDisplayTemplates}
                  newPrimaryTemplateName={newPrimaryTemplateName}
                  newSecondaryTemplateName={newSecondaryTemplateName}
                  searchCriteria={searchCriteria}
                  secondarySearchCriteria={secondarySearchCriteria}
                  isProcessing={isProcessing}
                  currentTheme={currentTheme}
                  includeEmptyRowsInResults={includeEmptyRowsInResults}
                  handleIncludeEmptyRowsToggle={handleIncludeEmptyRowsToggle}
                  handleSearchColumnToggle={handleSearchColumnToggle}
                  handleSecondarySearchColumnToggle={handleSecondarySearchColumnToggle}
                  handleSelectAllDisplayColumns={handleSelectAllDisplayColumns}
                  handleSelectAllSecondaryDisplayColumns={handleSelectAllSecondaryDisplayColumns}
                  handleDisplayColumnToggle={handleDisplayColumnToggle}
                  handleSecondaryDisplayColumnToggle={handleSecondaryDisplayColumnToggle}
                  moveDisplayColumn={moveDisplayColumn}
                  moveSecondaryDisplayColumn={moveSecondaryDisplayColumn}
                  handleColumnTypeChange={handleColumnTypeChange}
                  handleColumnColorChange={handleColumnColorChange}
                  setNewPrimaryTemplateName={setNewPrimaryTemplateName}
                  setNewSecondaryTemplateName={setNewSecondaryTemplateName}
                  handleSaveTemplate={handleSaveTemplate}
                  handleLoadTemplate={handleLoadTemplate}
                  handleDeleteTemplate={handleDeleteTemplate}
                  handleSearchCriteriaChange={handleSearchCriteriaChange}
                  handleSearchOperatorChange={handleSearchOperatorChange}
                  handleClearSearchCriteria={handleClearSearchCriteria}
                />
              </div>

              <div className={railSection === 'sources' ? 'block' : 'hidden'}>
                <DataSourceManager
                  primaryDataHeaders={primaryDataHeaders}
                  primaryFileName={primaryFileName}
                  primaryFileList={primaryFileList}
                  secondaryDataHeaders={secondaryDataHeaders}
                  secondaryFileName={secondaryFileName}
                  secondaryFileList={secondaryFileList}
                  primaryRowCount={primaryRowCount}
                  secondaryRowCount={secondaryRowCount}
                  primaryAppendIdColumn={primaryAppendIdColumn}
                  setPrimaryAppendIdColumn={setPrimaryAppendIdColumn}
                  secondaryAppendIdColumn={secondaryAppendIdColumn}
                  setSecondaryAppendIdColumn={setSecondaryAppendIdColumn}
                  isLoadingFile={isLoadingFile}
                  uploadProgress={uploadProgress}
                  backupProgress={backupProgress}
                  swapProgress={swapProgress}
                  primaryFileInputRef={primaryFileInputRef}
                  secondaryFileInputRef={secondaryFileInputRef}
                  handleFileChange={handleFileChange}
                  handleUploadClick={handleUploadClick}
                  handleSwapFiles={handleSwapFiles}
                  isLinkingEnabled={isLinkingEnabled}
                  primaryLinkColumn={primaryLinkColumn}
                  setPrimaryLinkColumn={setPrimaryLinkColumn}
                  secondaryLinkColumn={secondaryLinkColumn}
                  setSecondaryLinkColumn={setSecondaryLinkColumn}
                  currentTheme={currentTheme}
                  openConvertDialog={() => setIsConvertDialogOpen(true)}
                  handleConvertAllScientific={handleConvertAllScientific}
                  handleExportBackup={handleExportBackup}
                  handleImportBackup={handleImportBackup}
                  storageEstimate={storageEstimate}
                />
              </div>
            </div>
          </aside>
        )}

        {/* Main Right Results Canvas */}
        <main className="flex-1 min-w-0 flex flex-col min-h-0 p-3 sm:p-4 overflow-hidden">
          <ResultsDisplay
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            filteredResults={filteredResults}
            secondaryFilteredResults={secondaryFilteredResults}
            displayColumns={primaryDisplayColumns}
            secondaryDisplayColumns={secondaryDisplayColumns}
            columnTypes={columnTypes}
            columnColors={columnColors}
            isLinkingEnabled={isLinkingEnabled}
            primaryLinkColumn={primaryLinkColumn}
            secondaryLinkColumn={secondaryLinkColumn}
            handleCopyResults={handleCopyResults}
            handleExportExcel={handleExportExcel}
            handleRowClick={handleRowClick}
            handleSecondaryRowClick={handleSecondaryRowClick}
            isProcessing={isProcessing}
            formatCell={formatCell}
            secondaryDataHeaders={secondaryDataHeaders}
          />
        </main>
      </div>

      <SecondaryDataDialog
        isOpen={isSecondarySheetOpen}
        onOpenChange={setIsSecondarySheetOpen}
        currentLookupValue={currentLookupValue}
        secondaryDataHeaders={secondaryDataHeaders}
        secondaryResults={secondaryResults}
        secondaryDisplayColumns={secondaryDisplayColumns}
        secondaryDisplayTemplates={secondaryDisplayTemplates}
        newSecondaryTemplateName={newSecondaryTemplateName}
        currentTheme={currentTheme}
        handleSecondaryDisplayColumnToggle={handleSecondaryDisplayColumnToggle}
        handleSelectAllSecondaryDisplayColumns={handleSelectAllSecondaryDisplayColumns}
        setNewSecondaryTemplateName={setNewSecondaryTemplateName}
        handleSaveTemplate={handleSaveTemplate}
        handleLoadTemplate={handleLoadTemplate}
        handleDeleteTemplate={handleDeleteTemplate}
        handleCopyResults={handleCopyResults}
        formatCell={formatCell}
        columnTypes={columnTypes}
      />

      <PrimaryDataDialog
        isOpen={isPrimarySheetOpen}
        onOpenChange={setIsPrimarySheetOpen}
        currentLookupValue={currentLookupValue}
        primaryDataHeaders={primaryDataHeaders}
        primaryResults={primaryResults}
        primaryDisplayColumns={primaryDisplayColumns}
        primaryDisplayTemplates={primaryDisplayTemplates}
        newPrimaryTemplateName={newPrimaryTemplateName}
        currentTheme={currentTheme}
        handlePrimaryDisplayColumnToggle={handlePrimaryDisplayColumnToggle}
        handleSelectAllPrimaryDisplayColumns={handleSelectAllPrimaryDisplayColumns}
        setNewPrimaryTemplateName={setNewPrimaryTemplateName}
        handleSaveTemplate={handleSaveTemplate}
        handleLoadTemplate={handleLoadTemplate}
        handleDeleteTemplate={handleDeleteTemplate}
        handleCopyResults={handleCopyResults}
        formatCell={formatCell}
        columnTypes={columnTypes}
      />

      <ScientificNotationConverterDialog
        isOpen={isConvertDialogOpen}
        onOpenChange={setIsConvertDialogOpen}
        isProcessing={isProcessing}
        primaryDataHeaders={primaryDataHeaders}
        secondaryDataHeaders={secondaryDataHeaders}
        columnsToConvert={columnsToConvert}
        fileTypeToConvert={fileTypeToConvert}
        setFileTypeToConvert={setFileTypeToConvert}
        handleColumnToConvertToggle={handleColumnToConvertToggle}
        handleConvertScientific={handleConvertScientific}
      />

      <AppInfoDialog isOpen={isInfoDialogOpen} onOpenChange={setIsInfoDialogOpen} />

      <UploadValidationDialog
        isOpen={isValidationDialogOpen}
        onOpenChange={setIsValidationDialogOpen}
        mismatchInfo={validationMismatchInfo}
        onConfirm={handleConfirmUpload}
        onCancel={handleCancelUpload}
      />

      <AlertDialog open={isResetConfirmOpen} onOpenChange={setIsResetConfirmOpen}>
        <AlertDialogContent className="max-w-md">
          <AlertDialogHeader>
            <div className="flex items-center gap-2 text-destructive mb-1">
              <AlertTriangle className="h-5 w-5" />
              <AlertDialogTitle>Hapus Semua Data & Mulai Ulang?</AlertDialogTitle>
            </div>
            <AlertDialogDescription className="text-sm">
              Tindakan ini akan menghapus <strong>seluruh data Excel utama, data sekunder, riwayat pencarian, dan penataan kolom</strong> dari penyimpanan lokal Anda. Tindakan ini tidak dapat dibatalkan.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="mt-4">
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setIsResetConfirmOpen(false);
                handleReset();
              }}
              className="bg-destructive hover:bg-destructive/90 text-destructive-foreground"
            >
              Hapus & Mulai Ulang
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Toaster />
    </div>
  );
}
