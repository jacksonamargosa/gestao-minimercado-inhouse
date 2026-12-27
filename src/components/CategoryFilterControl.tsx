import { Filter, X } from 'lucide-react';
import type { CategoryConfig, FinanceTransaction } from '../types/finance';
import { getTransactionCategory, getTransactionSubcategory } from '../storage/localDb';

export type CategoryFilterMode = 'single' | 'combined';
export type CategoryCombineOperator = 'OR' | 'AND';

export interface CategoryFilterState {
  mode: CategoryFilterMode;
  singleCategory: string;
  singleSubcategory: string;
  combinedCategories: string[];
  combinedSubcategories: string[];
  operator: CategoryCombineOperator;
}

export const INITIAL_CATEGORY_FILTER_STATE: CategoryFilterState = {
  mode: 'single',
  singleCategory: '',
  singleSubcategory: '',
  combinedCategories: [],
  combinedSubcategories: [],
  operator: 'OR',
};

export function hasActiveCategoryFilter(state: CategoryFilterState): boolean {
  if (state.mode === 'single') {
    return Boolean(state.singleCategory || state.singleSubcategory);
  }
  return state.combinedCategories.length > 0 || state.combinedSubcategories.length > 0;
}

export function matchesCategoryFilter(
  tx: FinanceTransaction,
  state: CategoryFilterState
): boolean {
  const cat = getTransactionCategory(tx);
  const sub = getTransactionSubcategory(tx);

  if (state.mode === 'single') {
    if (state.singleCategory && cat !== state.singleCategory) return false;
    if (state.singleSubcategory && sub !== state.singleSubcategory) return false;
    return true;
  }

  const hasCats = state.combinedCategories.length > 0;
  const hasSubs = state.combinedSubcategories.length > 0;
  if (!hasCats && !hasSubs) return true;

  if (state.operator === 'OR') {
    const catMatch = hasCats && state.combinedCategories.includes(cat);
    const subMatch = hasSubs && state.combinedSubcategories.includes(sub);
    return catMatch || subMatch;
  }

  // AND mode: every selected criterion must hold simultaneously
  if (hasCats && !state.combinedCategories.every((c) => c === cat)) {
    return false;
  }
  if (hasSubs && !state.combinedSubcategories.every((s) => s === sub)) {
    return false;
  }
  return true;
}

interface CategoryFilterControlProps {
  categories: CategoryConfig[];
  value: CategoryFilterState;
  onChange: (next: CategoryFilterState) => void;
}

export function CategoryFilterControl({
  categories,
  value,
  onChange,
}: CategoryFilterControlProps) {
  const active = hasActiveCategoryFilter(value);

  const selectedSingleCatObj = categories.find((c) => c.name === value.singleCategory);
  const allSubcategories = Array.from(
    new Set(categories.flatMap((c) => c.subcategories || []))
  );
  const singleSubOptions = selectedSingleCatObj
    ? selectedSingleCatObj.subcategories
    : allSubcategories;

  const toggleCombinedCategory = (catName: string) => {
    const exists = value.combinedCategories.includes(catName);
    const nextCats = exists
      ? value.combinedCategories.filter((c) => c !== catName)
      : [...value.combinedCategories, catName];
    onChange({ ...value, combinedCategories: nextCats });
  };

  const toggleCombinedSubcategory = (subName: string) => {
    const exists = value.combinedSubcategories.includes(subName);
    const nextSubs = exists
      ? value.combinedSubcategories.filter((s) => s !== subName)
      : [...value.combinedSubcategories, subName];
    onChange({ ...value, combinedSubcategories: nextSubs });
  };

  const combinedCount = value.combinedCategories.length + value.combinedSubcategories.length;

  return (
    <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0F172A] border border-[#E2E8F0] dark:border-[#2A384C] p-2.5 space-y-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#475569] dark:text-[#94A3B8]">
            <Filter className="w-3.5 h-3.5" />
            <span>Categoria / Subcategoria</span>
          </span>

          {/* Mode Toggle: Única | Combinada */}
          <div
            className="inline-flex items-center rounded-lg bg-white dark:bg-[#1E293B] border border-[#E2E8F0] dark:border-[#2A384C] p-0.5"
            role="group"
            aria-label="Modo de filtro por categoria"
          >
            <button
              type="button"
              onClick={() => onChange({ ...value, mode: 'single' })}
              className={`min-h-[26px] px-2 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                value.mode === 'single'
                  ? 'bg-[#0F172A] dark:bg-[#F8FAFC] text-white dark:text-[#0F172A]'
                  : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
              }`}
            >
              Única
            </button>
            <button
              type="button"
              onClick={() => onChange({ ...value, mode: 'combined' })}
              className={`min-h-[26px] px-2 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                value.mode === 'combined'
                  ? 'bg-[#0F172A] dark:bg-[#F8FAFC] text-white dark:text-[#0F172A]'
                  : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
              }`}
            >
              Combinada{combinedCount > 0 ? ` (${combinedCount})` : ''}
            </button>
          </div>

          {/* Operator Toggle (OU / E) in Combined mode */}
          {value.mode === 'combined' && (
            <div
              className="inline-flex items-center rounded-lg bg-white dark:bg-[#1E293B] border border-[#E2E8F0] dark:border-[#2A384C] p-0.5"
              role="group"
              aria-label="Operador lógico do filtro combinado"
            >
              {(
                [
                  { id: 'OR', label: 'OU' },
                  { id: 'AND', label: 'E' },
                ] as const
              ).map((op) => (
                <button
                  key={op.id}
                  type="button"
                  onClick={() => onChange({ ...value, operator: op.id })}
                  className={`min-h-[26px] px-2 rounded-md text-[11px] font-bold transition-colors whitespace-nowrap ${
                    value.operator === op.id
                      ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white'
                      : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
                  }`}
                >
                  {op.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {active && (
          <button
            type="button"
            onClick={() => onChange({ ...INITIAL_CATEGORY_FILTER_STATE, mode: value.mode })}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#B91C1C] dark:text-[#F87171] hover:underline whitespace-nowrap"
          >
            <X className="w-3 h-3" />
            <span>Limpar</span>
          </button>
        )}
      </div>

      {value.mode === 'single' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <select
            aria-label="Filtrar por categoria"
            value={value.singleCategory}
            onChange={(e) =>
              onChange({
                ...value,
                singleCategory: e.target.value,
                singleSubcategory: '',
              })
            }
            className="w-full min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-[#1E293B] border border-[#E2E8F0] dark:border-[#2A384C] text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC]"
          >
            <option value="">Todas as categorias</option>
            {categories.map((c) => (
              <option key={c.id} value={c.name}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por subcategoria"
            value={value.singleSubcategory}
            onChange={(e) => onChange({ ...value, singleSubcategory: e.target.value })}
            className="w-full min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-[#1E293B] border border-[#E2E8F0] dark:border-[#2A384C] text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC]"
          >
            <option value="">Todas as subcategorias</option>
            {singleSubOptions.map((sub) => (
              <option key={sub} value={sub}>
                {sub}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="space-y-1">
            <p className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8]">
              Categorias ({value.operator === 'OR' ? 'qualquer marcada' : 'todas combinadas'}):
            </p>
            <div className="flex flex-wrap gap-1.5">
              {categories.map((c) => {
                const selected = value.combinedCategories.includes(c.name);
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleCombinedCategory(c.name)}
                    className={`min-h-[28px] px-2.5 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                      selected
                        ? 'bg-[#0057B8]/12 dark:bg-[#3B82F6]/20 border-[#0057B8]/50 dark:border-[#60A5FA]/60 text-[#0057B8] dark:text-[#DBEAFE]'
                        : 'bg-white dark:bg-[#1E293B] border-[#E2E8F0] dark:border-[#2A384C] text-[#475569] dark:text-[#CBD5E1] hover:border-[#94A3B8]'
                    }`}
                  >
                    {c.name}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1">
            <p className="text-[10px] font-semibold text-[#64748B] dark:text-[#94A3B8]">
              Subcategorias:
            </p>
            <div className="flex flex-wrap gap-1.5">
              {allSubcategories.map((sub) => {
                const selected = value.combinedSubcategories.includes(sub);
                return (
                  <button
                    key={sub}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleCombinedSubcategory(sub)}
                    className={`min-h-[26px] px-2 rounded-lg text-[11px] font-medium border transition-colors whitespace-nowrap ${
                      selected
                        ? 'bg-[#0F766E]/12 dark:bg-[#14B8A6]/20 border-[#0F766E]/50 dark:border-[#2DD4BF]/60 text-[#0F766E] dark:text-[#CCFBF1]'
                        : 'bg-white dark:bg-[#1E293B] border-[#E2E8F0] dark:border-[#2A384C] text-[#475569] dark:text-[#CBD5E1] hover:border-[#94A3B8]'
                    }`}
                  >
                    {sub}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
