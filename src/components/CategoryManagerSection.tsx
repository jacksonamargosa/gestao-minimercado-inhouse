import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  Download,
  Edit3,
  FolderTree,
  Plus,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import type { CategoryConfig, LocalFinanceDB } from '../types/finance';
import {
  createDatedBackupSnapshot,
  getCategories,
  getCategoryImpact,
  getTransactionCategory,
  getTransactionSubcategory,
} from '../storage/localDb';
import { formatCompetenciaShort, formatISOToBR, formatMoney, generateId } from '../utils/format';

interface PendingMigration {
  mode: 'rename_category' | 'delete_category' | 'rename_subcategory' | 'delete_subcategory';
  sourceCategory: string;
  sourceSubcategory?: string;
  proposedNewName?: string;
  nextCategories: CategoryConfig[];
}

interface CategoryManagerSectionProps {
  db: LocalFinanceDB;
  hideValues: boolean;
  onSaveCategories: (categories: CategoryConfig[]) => void;
  onMigrateAndSaveCategories: (params: {
    sourceCategory: string;
    sourceSubcategory?: string;
    targetCategory: string;
    targetSubcategory: string;
    nextCategories: CategoryConfig[];
  }) => void;
  onNotify: (msg: string, tone?: 'success' | 'warning') => void;
}

function downloadJson(filename: string, content: string) {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function CategoryManagerSection({
  db,
  hideValues,
  onSaveCategories,
  onMigrateAndSaveCategories,
  onNotify,
}: CategoryManagerSectionProps) {
  const categories = useMemo(() => getCategories(db), [db]);

  const [newCatName, setNewCatName] = useState('');
  const [newCatFirstSub, setNewCatFirstSub] = useState('');
  const [newCatConsumesCeiling, setNewCatConsumesCeiling] = useState(false);

  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editCatName, setEditCatName] = useState('');

  const [addingSubToCatId, setAddingSubToCatId] = useState<string | null>(null);
  const [newSubName, setNewSubName] = useState('');

  const [editingSubKey, setEditingSubKey] = useState<string | null>(null);
  const [editSubName, setEditSubName] = useState('');

  const [pendingMigration, setPendingMigration] = useState<PendingMigration | null>(null);
  const [targetCategory, setTargetCategory] = useState<string>('');
  const [targetSubcategory, setTargetSubcategory] = useState<string>('');

  const impact = useMemo(() => {
    if (!pendingMigration) return null;
    return getCategoryImpact(
      db,
      pendingMigration.sourceCategory,
      pendingMigration.sourceSubcategory
    );
  }, [db, pendingMigration]);

  const targetCategoryOptions = useMemo(() => {
    if (!pendingMigration) return categories;
    return pendingMigration.nextCategories;
  }, [pendingMigration, categories]);

  const activeTargetCatObj = useMemo(
    () =>
      targetCategoryOptions.find((c) => c.name === targetCategory) || targetCategoryOptions[0],
    [targetCategoryOptions, targetCategory]
  );

  const openSafeMigration = (migration: PendingMigration, defaultTargetCat?: string, defaultTargetSub?: string) => {
    const impactCheck = getCategoryImpact(
      db,
      migration.sourceCategory,
      migration.sourceSubcategory
    );
    if (impactCheck.totalCount === 0) {
      onSaveCategories(migration.nextCategories);
      onNotify('Categorias atualizadas sem registros afetados.');
      return;
    }

    const fallbackCat =
      defaultTargetCat &&
      migration.nextCategories.some((c) => c.name === defaultTargetCat)
        ? defaultTargetCat
        : migration.nextCategories[0]?.name || 'Compras de Reposição';

    const catObj = migration.nextCategories.find((c) => c.name === fallbackCat);
    const fallbackSub =
      defaultTargetSub && catObj?.subcategories.includes(defaultTargetSub)
        ? defaultTargetSub
        : catObj?.subcategories[0] || 'Outros';

    setTargetCategory(fallbackCat);
    setTargetSubcategory(fallbackSub);
    setPendingMigration(migration);
  };

  const handleAddCategory = () => {
    const cleanName = newCatName.trim();
    if (!cleanName) return;
    if (categories.some((c) => c.name.toLowerCase() === cleanName.toLowerCase())) {
      onNotify('Já existe uma categoria com este nome.', 'warning');
      return;
    }
    const firstSub = newCatFirstSub.trim() || 'Geral';
    const next: CategoryConfig[] = [
      ...categories,
      {
        id: generateId('CAT'),
        name: cleanName,
        subcategories: [firstSub],
        consumesRestockCeiling: newCatConsumesCeiling,
      },
    ];
    onSaveCategories(next);
    setNewCatName('');
    setNewCatFirstSub('');
    setNewCatConsumesCeiling(false);
    onNotify(`Categoria "${cleanName}" criada.`);
  };

  const handleConfirmRenameCategory = (cat: CategoryConfig) => {
    const clean = editCatName.trim();
    setEditingCatId(null);
    if (!clean || clean === cat.name) return;
    if (
      categories.some(
        (c) => c.id !== cat.id && c.name.toLowerCase() === clean.toLowerCase()
      )
    ) {
      onNotify('Já existe outra categoria com este nome.', 'warning');
      return;
    }
    const nextCategories = categories.map((c) =>
      c.id === cat.id ? { ...c, name: clean } : c
    );
    openSafeMigration(
      {
        mode: 'rename_category',
        sourceCategory: cat.name,
        proposedNewName: clean,
        nextCategories,
      },
      clean,
      cat.subcategories[0] || 'Outros'
    );
  };

  const handleRequestDeleteCategory = (cat: CategoryConfig) => {
    if (categories.length <= 1) {
      onNotify('É necessário manter ao menos uma categoria ativa.', 'warning');
      return;
    }
    const nextCategories = categories.filter((c) => c.id !== cat.id);
    openSafeMigration({
      mode: 'delete_category',
      sourceCategory: cat.name,
      nextCategories,
    });
  };

  const handleToggleCeiling = (cat: CategoryConfig) => {
    const next = categories.map((c) =>
      c.id === cat.id
        ? { ...c, consumesRestockCeiling: !c.consumesRestockCeiling }
        : c
    );
    onSaveCategories(next);
    onNotify(
      !cat.consumesRestockCeiling
        ? `"${cat.name}" agora consome o Teto de Reposição.`
        : `"${cat.name}" não consome mais o Teto de Reposição.`
    );
  };

  const handleAddSubcategory = (cat: CategoryConfig) => {
    const clean = newSubName.trim();
    if (!clean) return;
    if (cat.subcategories.some((s) => s.toLowerCase() === clean.toLowerCase())) {
      onNotify('Esta subcategoria já existe nesta categoria.', 'warning');
      return;
    }
    const next = categories.map((c) =>
      c.id === cat.id ? { ...c, subcategories: [...c.subcategories, clean] } : c
    );
    onSaveCategories(next);
    setAddingSubToCatId(null);
    setNewSubName('');
    onNotify(`Subcategoria "${clean}" adicionada em ${cat.name}.`);
  };

  const handleConfirmRenameSub = (cat: CategoryConfig, oldSub: string) => {
    const clean = editSubName.trim();
    setEditingSubKey(null);
    if (!clean || clean === oldSub) return;
    if (cat.subcategories.some((s) => s.toLowerCase() === clean.toLowerCase())) {
      onNotify('Já existe uma subcategoria com este nome.', 'warning');
      return;
    }
    const nextCategories = categories.map((c) =>
      c.id === cat.id
        ? { ...c, subcategories: c.subcategories.map((s) => (s === oldSub ? clean : s)) }
        : c
    );
    openSafeMigration(
      {
        mode: 'rename_subcategory',
        sourceCategory: cat.name,
        sourceSubcategory: oldSub,
        proposedNewName: clean,
        nextCategories,
      },
      cat.name,
      clean
    );
  };

  const handleRequestDeleteSub = (cat: CategoryConfig, sub: string) => {
    if (cat.subcategories.length <= 1) {
      onNotify('Mantenha pelo menos 1 subcategoria dentro da categoria.', 'warning');
      return;
    }
    const remainingSubs = cat.subcategories.filter((s) => s !== sub);
    const nextCategories = categories.map((c) =>
      c.id === cat.id ? { ...c, subcategories: remainingSubs } : c
    );
    openSafeMigration(
      {
        mode: 'delete_subcategory',
        sourceCategory: cat.name,
        sourceSubcategory: sub,
        nextCategories,
      },
      cat.name,
      remainingSubs[0]
    );
  };

  const handleExecuteMigration = () => {
    if (!pendingMigration) return;
    const resolvedCat = targetCategory || activeTargetCatObj?.name || categories[0].name;
    const resolvedSub =
      targetSubcategory || activeTargetCatObj?.subcategories[0] || 'Outros';
    onMigrateAndSaveCategories({
      sourceCategory: pendingMigration.sourceCategory,
      sourceSubcategory: pendingMigration.sourceSubcategory,
      targetCategory: resolvedCat,
      targetSubcategory: resolvedSub,
      nextCategories: pendingMigration.nextCategories,
    });
    setPendingMigration(null);
  };

  const handleBackupBeforeMigrate = () => {
    const snap = createDatedBackupSnapshot(db);
    downloadJson(snap.filename, snap.json);
    onNotify(`Backup "${snap.filename}" baixado com segurança.`);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-2">
            <FolderTree className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
            <span>Categorias e Subcategorias (com Migração Segura)</span>
          </h3>
          <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-1 leading-relaxed">
            Apenas categorias marcadas como <strong>Teto de Reposição</strong> consomem o teto de
            compras. Ao renomear ou excluir itens com lançamentos já consolidados, o app migra os
            registros com prévia antes de gravar na planilha.
          </p>
        </div>
      </div>

      {/* Safe Migration Confirmation Panel */}
      {pendingMigration && impact && (
        <div className="rounded-2xl border-2 border-[#B45309]/50 dark:border-[#F59E0B]/50 bg-[#FEF3C7]/45 dark:bg-[#F59E0B]/10 p-4 space-y-3.5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-5 h-5 text-[#B45309] dark:text-[#F59E0B] shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Migração Segura — {impact.totalCount} registro(s) afetado(s)
                </p>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
                  Origem:{' '}
                  <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                    {pendingMigration.sourceCategory}
                    {pendingMigration.sourceSubcategory
                      ? ` › ${pendingMigration.sourceSubcategory}`
                      : ''}
                  </strong>{' '}
                  ({impact.transactions.length} lançamento(s)
                  {impact.recurringRules.length > 0
                    ? ` + ${impact.recurringRules.length} regra(s) recorrente(s)`
                    : ''}
                  ).
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPendingMigration(null)}
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#475569] dark:text-[#94A3B8]"
              aria-label="Cancelar migração"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Preview table of affected spreadsheet rows */}
          {impact.transactions.length > 0 && (
            <div className="rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] overflow-hidden">
              <div className="px-3 py-2 border-b border-[#E2E8F0] dark:border-[#243044] text-[11px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
                Prévia dos registros na planilha / App (até 8 itens)
              </div>
              <div className="max-h-44 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-[#243044]">
                {impact.transactions.slice(0, 8).map((tx) => (
                  <div
                    key={tx.id}
                    className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                        {tx.description}
                      </p>
                      <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                        {formatISOToBR(tx.purchaseDate)} · {formatCompetenciaShort(tx.competencia)} ·{' '}
                        {getTransactionCategory(tx)} / {getTransactionSubcategory(tx)}
                      </p>
                    </div>
                    <span className="font-bold num-value text-[#0F172A] dark:text-[#F8FAFC] shrink-0">
                      {formatMoney(tx.amount, hideValues)}
                    </span>
                  </div>
                ))}
                {impact.transactions.length > 8 && (
                  <p className="px-3 py-1.5 text-[11px] text-[#475569] dark:text-[#94A3B8]">
                    + {impact.transactions.length - 8} lançamento(s) adicional(is) serão migrados em
                    lote.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Target selector */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="space-y-1">
              <span className="text-[11px] font-bold text-[#475569] dark:text-[#94A3B8]">
                Migrar todos para a Categoria
              </span>
              <select
                value={targetCategory}
                onChange={(e) => {
                  const nextCat = e.target.value;
                  setTargetCategory(nextCat);
                  const found = targetCategoryOptions.find((c) => c.name === nextCat);
                  setTargetSubcategory(found?.subcategories[0] || 'Outros');
                }}
                className="w-full min-h-[44px] px-3 rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]"
              >
                {targetCategoryOptions.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] font-bold text-[#475569] dark:text-[#94A3B8]">
                Subcategoria de destino
              </span>
              <select
                value={targetSubcategory}
                onChange={(e) => setTargetSubcategory(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]"
              >
                {(activeTargetCatObj?.subcategories || ['Outros']).map((sub) => (
                  <option key={sub} value={sub}>
                    {sub}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={handleBackupBeforeMigrate}
              className="min-h-[42px] px-3.5 rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC] inline-flex items-center justify-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Baixar backup antes</span>
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPendingMigration(null)}
                className="flex-1 sm:flex-initial min-h-[42px] px-3.5 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#475569] dark:text-[#94A3B8]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleExecuteMigration}
                className="flex-1 sm:flex-initial min-h-[44px] px-4 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                <span>Migrar {impact.totalCount} e aplicar</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Existing Categories List */}
      <div className="space-y-3">
        {categories.map((cat) => {
          const catImpact = getCategoryImpact(db, cat.name);
          const isEditingCat = editingCatId === cat.id;

          return (
            <div
              key={cat.id}
              className="rounded-2xl border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] p-3.5 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                {isEditingCat ? (
                  <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
                    <input
                      type="text"
                      value={editCatName}
                      onChange={(e) => setEditCatName(e.target.value)}
                      className="flex-1 min-h-[38px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#0057B8] text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                    />
                    <button
                      type="button"
                      onClick={() => handleConfirmRenameCategory(cat)}
                      className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl bg-[#047857] text-white"
                      aria-label="Salvar nome da categoria"
                    >
                      <Check className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingCatId(null)}
                      className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8]"
                      aria-label="Cancelar edição"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                      {cat.name}
                    </p>
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                      {catImpact.totalCount} lançamento(s)
                      {cat.consumesRestockCeiling
                        ? ' · Consome Teto de Reposição'
                        : ' · Não consome Teto'}
                    </p>
                  </div>
                )}

                {!isEditingCat && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleCeiling(cat)}
                      className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                        cat.consumesRestockCeiling
                          ? 'bg-[#047857]/12 dark:bg-[#10B981]/15 border-[#047857]/35 dark:border-[#10B981]/35 text-[#047857] dark:text-[#10B981]'
                          : 'border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8]'
                      }`}
                      title="Define se esta categoria entra no cálculo do Teto de Compras de Reposição"
                    >
                      {cat.consumesRestockCeiling ? 'Teto: Sim' : 'Teto: Não'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCatId(cat.id);
                        setEditCatName(cat.name);
                      }}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
                      title="Renomear categoria"
                      aria-label={`Renomear ${cat.name}`}
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRequestDeleteCategory(cat)}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#B91C1C] dark:text-[#EF4444] hover:bg-[#B91C1C]/10"
                      title="Excluir categoria (com migração segura)"
                      aria-label={`Excluir ${cat.name}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>

              {cat.note && (
                <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-[#B45309] dark:text-[#F59E0B] shrink-0 mt-0.5" />
                  <span>{cat.note}</span>
                </p>
              )}

              {/* Subcategories list */}
              <div className="divide-y divide-[#E2E8F0] dark:divide-[#243044] border-t border-[#E2E8F0] dark:border-[#243044] pt-1">
                {cat.subcategories.map((sub) => {
                  const subKey = `${cat.id}::${sub}`;
                  const isEditingSub = editingSubKey === subKey;
                  const subImpact = getCategoryImpact(db, cat.name, sub);

                  return (
                    <div
                      key={sub}
                      className="py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      {isEditingSub ? (
                        <div className="flex items-center gap-1.5 flex-1">
                          <input
                            type="text"
                            value={editSubName}
                            onChange={(e) => setEditSubName(e.target.value)}
                            className="flex-1 min-h-[34px] px-2.5 rounded-lg bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#0057B8] text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC]"
                          />
                          <button
                            type="button"
                            onClick={() => handleConfirmRenameSub(cat, sub)}
                            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg bg-[#047857] text-white"
                            aria-label="Salvar subcategoria"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingSubKey(null)}
                            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8]"
                            aria-label="Cancelar"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <span className="text-[#0F172A] dark:text-[#F8FAFC] font-medium truncate">
                            {sub}{' '}
                            <span className="text-[#475569] dark:text-[#94A3B8] font-normal">
                              ({subImpact.totalCount})
                            </span>
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSubKey(subKey);
                                setEditSubName(sub);
                              }}
                              className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
                              aria-label={`Renomear ${sub}`}
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRequestDeleteSub(cat, sub)}
                              className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-[#B91C1C] dark:text-[#EF4444] hover:bg-[#B91C1C]/10"
                              aria-label={`Excluir ${sub}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Add subcategory row */}
              {addingSubToCatId === cat.id ? (
                <div className="flex items-center gap-1.5 pt-1">
                  <input
                    type="text"
                    value={newSubName}
                    onChange={(e) => setNewSubName(e.target.value)}
                    placeholder="Nome da nova subcategoria"
                    className="flex-1 min-h-[38px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                  <button
                    type="button"
                    onClick={() => handleAddSubcategory(cat)}
                    className="min-h-[38px] px-3 rounded-xl bg-[#0057B8] dark:bg-[#3B82F6] text-white text-xs font-semibold"
                  >
                    Adicionar
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddingSubToCatId(null);
                      setNewSubName('');
                    }}
                    className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setAddingSubToCatId(cat.id);
                    setNewSubName('');
                  }}
                  className="text-xs font-semibold text-[#0057B8] dark:text-[#3B82F6] inline-flex items-center gap-1 pt-1 hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Nova subcategoria</span>
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Create New Category Form */}
      <div className="rounded-2xl border border-dashed border-[#CBD5E1] dark:border-[#334155] p-3.5 space-y-2.5 bg-[#F4F6F8]/60 dark:bg-[#0B0F17]/40">
        <p className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
          Adicionar nova categoria
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <input
            type="text"
            value={newCatName}
            onChange={(e) => setNewCatName(e.target.value)}
            placeholder="Nome da categoria"
            className="min-h-[42px] px-3 rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] text-sm text-[#0F172A] dark:text-[#F8FAFC]"
          />
          <input
            type="text"
            value={newCatFirstSub}
            onChange={(e) => setNewCatFirstSub(e.target.value)}
            placeholder="Subcategoria inicial (ex.: Geral)"
            className="min-h-[42px] px-3 rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] text-sm text-[#0F172A] dark:text-[#F8FAFC]"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex items-center gap-2 text-xs text-[#475569] dark:text-[#94A3B8] cursor-pointer">
            <input
              type="checkbox"
              checked={newCatConsumesCeiling}
              onChange={(e) => setNewCatConsumesCeiling(e.target.checked)}
              className="w-4 h-4 rounded accent-[#0057B8]"
            />
            <span>Consome o Teto de Compras de Reposição</span>
          </label>
          <button
            type="button"
            onClick={handleAddCategory}
            disabled={!newCatName.trim()}
            className="min-h-[42px] px-4 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            <span>Criar categoria</span>
          </button>
        </div>
      </div>
    </div>
  );
}
