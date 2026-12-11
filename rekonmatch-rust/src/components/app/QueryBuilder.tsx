import { useState } from 'react';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  Search,
  ArrowUp,
  ArrowDown,
  Save,
  Trash2,
  Loader2,
  RotateCcw,
  Columns,
  Bookmark,
} from 'lucide-react';
import {
  type ColumnType,
  type SearchOperator,
  type SearchCriterion,
  type DisplayTemplate,
} from '@/hooks/useExcelMatcher';
import { cn } from '@/lib/utils';

interface QueryBuilderProps {
  activeTab: 'primary' | 'secondary';
  setActiveTab: (tab: 'primary' | 'secondary') => void;
  primaryDataHeaders: string[];
  secondaryDataHeaders: string[];
  searchColumns: Set<string>;
  secondarySearchColumns: Set<string>;
  displayColumns: string[];
  secondaryDisplayColumns: string[];
  columnTypes: Record<string, ColumnType>;
  columnColors: Record<string, string>;
  primaryDisplayTemplates: Record<string, DisplayTemplate>;
  secondaryDisplayTemplates: Record<string, DisplayTemplate>;
  newPrimaryTemplateName: string;
  newSecondaryTemplateName: string;
  searchCriteria: Record<string, SearchCriterion>;
  secondarySearchCriteria: Record<string, SearchCriterion>;
  isProcessing: boolean;
  currentTheme: string;
  includeEmptyRowsInResults: boolean;
  handleIncludeEmptyRowsToggle: (checked: boolean) => void;
  handleSearchColumnToggle: (column: string, checked: boolean) => void;
  handleSecondarySearchColumnToggle: (column: string, checked: boolean) => void;
  handleSelectAllDisplayColumns: (checked: boolean) => void;
  handleSelectAllSecondaryDisplayColumns: (checked: boolean) => void;
  handleDisplayColumnToggle: (column: string, checked: boolean) => void;
  handleSecondaryDisplayColumnToggle: (column: string, checked: boolean) => void;
  moveDisplayColumn: (startIndex: number, endIndex: number) => void;
  moveSecondaryDisplayColumn: (startIndex: number, endIndex: number) => void;
  handleColumnTypeChange: (column: string, type: ColumnType) => void;
  handleColumnColorChange: (column: string, color: string) => void;
  setNewPrimaryTemplateName: (name: string) => void;
  setNewSecondaryTemplateName: (name: string) => void;
  handleSaveTemplate: (type: 'primary' | 'secondary') => void;
  handleLoadTemplate: (name: string, type: 'primary' | 'secondary') => void;
  handleDeleteTemplate: (name: string, type: 'primary' | 'secondary') => void;
  handleSearchCriteriaChange: (column: string, value: string, isSecondary: boolean) => void;
  handleSearchOperatorChange: (column: string, operator: SearchOperator, isSecondary: boolean) => void;
  handleClearSearchCriteria: (type: 'primary' | 'secondary') => void;
}

const COLOR_SWATCHES = ['', '#22c55e', '#3b82f6', '#eab308', '#ef4444', '#a855f7'];

export default function QueryBuilder({
  activeTab,
  primaryDataHeaders,
  secondaryDataHeaders,
  searchColumns = new Set(),
  secondarySearchColumns = new Set(),
  displayColumns,
  secondaryDisplayColumns,
  columnTypes,
  columnColors,
  primaryDisplayTemplates,
  secondaryDisplayTemplates,
  newPrimaryTemplateName,
  newSecondaryTemplateName,
  searchCriteria,
  secondarySearchCriteria = {},
  isProcessing,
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
  setNewPrimaryTemplateName,
  setNewSecondaryTemplateName,
  handleSaveTemplate,
  handleLoadTemplate,
  handleDeleteTemplate,
  handleSearchCriteriaChange,
  handleSearchOperatorChange,
  handleClearSearchCriteria,
}: QueryBuilderProps) {
  const [colFilter, setColFilter] = useState('');

  const isSecondary = activeTab === 'secondary';
  const headers = isSecondary ? secondaryDataHeaders : primaryDataHeaders;
  const activeSearchCols = isSecondary ? secondarySearchColumns : searchColumns;
  const activeDisplayCols = isSecondary ? secondaryDisplayColumns : displayColumns;
  const activeCriteria = isSecondary ? secondarySearchCriteria : searchCriteria;
  const activeTemplates = isSecondary ? secondaryDisplayTemplates : primaryDisplayTemplates;
  const newTplName = isSecondary ? newSecondaryTemplateName : newPrimaryTemplateName;
  const setNewTplName = isSecondary ? setNewSecondaryTemplateName : setNewPrimaryTemplateName;

  const toggleSearchCol = isSecondary ? handleSecondarySearchColumnToggle : handleSearchColumnToggle;
  const toggleDisplayCol = isSecondary ? handleSecondaryDisplayColumnToggle : handleDisplayColumnToggle;
  const selectAllDisplay = isSecondary ? handleSelectAllSecondaryDisplayColumns : handleSelectAllDisplayColumns;
  const moveDisplay = isSecondary ? moveSecondaryDisplayColumn : moveDisplayColumn;

  const filteredHeaders = colFilter.trim()
    ? headers.filter((h) => h.toLowerCase().includes(colFilter.trim().toLowerCase()))
    : headers;

  const selectedSearchList = headers.filter((h) => activeSearchCols.has(h));
  const templateNames = Object.keys(activeTemplates);
  const allDisplayed = headers.length > 0 && activeDisplayCols.length === headers.length;

  return (
    <div className="space-y-3">
      {/* Search Criteria Section */}
      <section className="rounded-xl border bg-card p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Search className="w-4 h-4 text-primary" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Kriteria Pencarian ({isSecondary ? 'Sekunder' : 'Utama'})
            </h3>
          </div>
          <div className="flex items-center gap-1.5">
            {isProcessing && <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" />}
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[11px] gap-1 text-muted-foreground hover:text-foreground"
              onClick={() => handleClearSearchCriteria(activeTab)}
            >
              <RotateCcw className="w-3 h-3" />
              Bersihkan
            </Button>
          </div>
        </div>

        {/* Column Pills Picker */}
        <div className="space-y-1.5">
          {headers.length > 8 && (
            <Input
              value={colFilter}
              onChange={(e) => setColFilter(e.target.value)}
              placeholder="Cari nama kolom..."
              className="h-7 text-xs"
            />
          )}
          <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pr-1">
            {filteredHeaders.map((col) => {
              const active = activeSearchCols.has(col);
              return (
                <button
                  key={`pill-${activeTab}-${col}`}
                  type="button"
                  onClick={() => toggleSearchCol(col, !active)}
                  className={cn(
                    'px-2 py-1 rounded-md text-xs font-medium border transition-colors text-left truncate max-w-full',
                    active
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-background text-muted-foreground border-border hover:text-foreground hover:bg-muted/60'
                  )}
                >
                  {col}
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Search Inputs */}
        {selectedSearchList.length === 0 ? (
          <div className="rounded-lg border border-dashed p-3 text-center text-xs text-muted-foreground">
            Klik satu atau lebih nama kolom di atas untuk mulai memfilter data.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 pt-1">
            {selectedSearchList.map((col) => {
              const crit = activeCriteria[col] || { value: '', operator: 'equals' as SearchOperator };
              const lineCount = crit.value
                ? crit.value.split(/\r\n|\n|\r/).filter((l) => l.trim() !== '').length
                : 0;
              return (
                <div key={`crit-${activeTab}-${col}`} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-xs font-medium truncate" title={col}>
                      {col}
                    </Label>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {lineCount > 0 && (
                        <span className="text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                          {lineCount} baris
                        </span>
                      )}
                      <Select
                        value={crit.operator}
                        onValueChange={(val) =>
                          handleSearchOperatorChange(col, val as SearchOperator, isSecondary)
                        }
                      >
                        <SelectTrigger className="h-6 w-[104px] text-[11px] px-2">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="equals">Persis (=)</SelectItem>
                          <SelectItem value="contains">Mengandung</SelectItem>
                          <SelectItem value="startsWith">Diawali</SelectItem>
                          <SelectItem value="endsWith">Diakhiri</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <Textarea
                    value={crit.value}
                    onChange={(e) => handleSearchCriteriaChange(col, e.target.value, isSecondary)}
                    placeholder={`Tempel daftar nilai ${col} (1 nilai per baris)...`}
                    className="min-h-[92px] text-xs font-mono leading-relaxed resize-y"
                  />
                </div>
              );
            })}
          </div>
        )}

        <div className="flex items-center space-x-2 pt-1 border-t">
          <Checkbox
            id="include-empty-rows"
            checked={includeEmptyRowsInResults}
            onCheckedChange={(checked) => handleIncludeEmptyRowsToggle(!!checked)}
          />
          <Label htmlFor="include-empty-rows" className="text-xs text-muted-foreground cursor-pointer">
            Sertakan baris kosong & penanda duplikat
          </Label>
        </div>
      </section>

      {/* Display Columns & Templates Accordion */}
      <Accordion type="multiple" className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
        <AccordionItem value="columns" className="rounded-xl border bg-card px-3.5">
          <AccordionTrigger className="py-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground hover:no-underline">
            <span className="flex items-center gap-1.5">
              <Columns className="w-3.5 h-3.5 text-primary" />
              Kolom Tampilan ({activeDisplayCols.length}/{headers.length})
            </span>
          </AccordionTrigger>
          <AccordionContent className="pb-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() => selectAllDisplay(!allDisplayed)}
              >
                {allDisplayed ? 'Sembunyikan Semua' : 'Tampilkan Semua'}
              </Button>
            </div>

            <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
              {activeDisplayCols.map((col, idx) => (
                <div
                  key={`disp-${activeTab}-${col}`}
                  className="flex items-center gap-1.5 p-1.5 rounded-lg border bg-background text-xs"
                >
                  <Checkbox
                    checked
                    onCheckedChange={(checked) => toggleDisplayCol(col, !!checked)}
                  />
                  <span className="flex-1 truncate font-medium" title={col}>
                    {col}
                  </span>
                  <Select
                    value={columnTypes[col] || 'text'}
                    onValueChange={(v) => handleColumnTypeChange(col, v as ColumnType)}
                  >
                    <SelectTrigger className="h-6 w-[74px] text-[11px] px-1.5">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="text">Teks</SelectItem>
                      <SelectItem value="number">Angka</SelectItem>
                      <SelectItem value="currency">Rupiah</SelectItem>
                      <SelectItem value="date">Tanggal</SelectItem>
                    </SelectContent>
                  </Select>
                  <div className="flex items-center gap-0.5">
                    {COLOR_SWATCHES.map((hex) => (
                      <button
                        key={`c-${col}-${hex || 'none'}`}
                        type="button"
                        onClick={() => handleColumnColorChange(col, hex)}
                        className={cn(
                          'w-3 h-3 rounded-full border',
                          (columnColors[col] || '') === hex && 'ring-1 ring-primary ring-offset-1'
                        )}
                        style={{ backgroundColor: hex || 'transparent' }}
                        title={hex ? `Warna ${hex}` : 'Tanpa warna'}
                      />
                    ))}
                  </div>
                  <div className="flex items-center">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-5"
                      disabled={idx === 0}
                      onClick={() => moveDisplay(idx, idx - 1)}
                    >
                      <ArrowUp className="w-3 h-3" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-5"
                      disabled={idx === activeDisplayCols.length - 1}
                      onClick={() => moveDisplay(idx, idx + 1)}
                    >
                      <ArrowDown className="w-3 h-3" />
                    </Button>
                  </div>
                </div>
              ))}

              {/* Hidden columns available to re-enable */}
              {headers
                .filter((h) => !activeDisplayCols.includes(h))
                .map((col) => (
                  <div
                    key={`hidden-${activeTab}-${col}`}
                    className="flex items-center gap-2 p-1.5 rounded-lg border border-dashed text-xs text-muted-foreground"
                  >
                    <Checkbox
                      checked={false}
                      onCheckedChange={(checked) => toggleDisplayCol(col, !!checked)}
                    />
                    <span className="truncate">{col}</span>
                  </div>
                ))}
            </div>
          </AccordionContent>
        </AccordionItem>

        <AccordionItem value="templates" className="rounded-xl border bg-card px-3.5">
          <AccordionTrigger className="py-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground hover:no-underline">
            <span className="flex items-center gap-1.5">
              <Bookmark className="w-3.5 h-3.5 text-primary" />
              Template Tampilan ({templateNames.length})
            </span>
          </AccordionTrigger>
          <AccordionContent className="pb-3.5 space-y-2.5">
            <div className="flex items-center gap-1.5">
              <Input
                value={newTplName}
                onChange={(e) => setNewTplName(e.target.value)}
                placeholder="Nama template baru..."
                className="h-8 text-xs"
              />
              <Button
                size="sm"
                className="h-8 px-2.5 text-xs gap-1 shrink-0"
                onClick={() => handleSaveTemplate(activeTab)}
                disabled={!newTplName.trim()}
              >
                <Save className="w-3.5 h-3.5" />
                Simpan
              </Button>
            </div>

            {templateNames.length === 0 ? (
              <p className="text-xs text-muted-foreground">Belum ada template tersimpan.</p>
            ) : (
              <div className="space-y-1.5">
                {templateNames.map((name) => (
                  <div
                    key={`tpl-${activeTab}-${name}`}
                    className="flex items-center justify-between gap-2 p-1.5 rounded-lg border bg-background text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => handleLoadTemplate(name, activeTab)}
                      className="flex-1 text-left font-medium hover:text-primary truncate px-1"
                    >
                      {name}
                    </button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6 text-muted-foreground hover:text-destructive shrink-0"
                      onClick={() => handleDeleteTemplate(name, activeTab)}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </div>
  );
}
