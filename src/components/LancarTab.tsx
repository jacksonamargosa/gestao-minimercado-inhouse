import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  CheckSquare,
  Clock,
  CreditCard,
  FileSpreadsheet,
  FileText,
  Fuel,
  Info,
  Loader2,
  Plus,
  Receipt,
  Repeat,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  EXPENSE_CATEGORIES,
  type BillPaymentMethod,
  type CardName,
  type CustomerRecoveryEntry,
  type DuplicateReason,
  type ExpenseCategory,
  type FinanceTransaction,
  type FuelPaymentMethod,
  type ImportCardName,
  type InvoiceItemCategory,
  type InvoiceParseResult,
  type LocalFinanceDB,
  type ParsedInvoiceItem,
  type RecurringExpenseRule,
  type UserRole,
  type ZeuRecoveryStatus,
} from '../types/finance';
import {
  formatCompetenciaShort,
  formatISOToBR,
  formatMoney,
  getTodayISO,
  parseBRL,
} from '../utils/format';
import {
  buildTransactionsFromImportedInvoice,
  computeCardFirstCompetencia,
  computeShoppbudProjection,
  computeZeuRecoverySplit,
  createBillOrPixTransactions,
  createCardPurchaseTransactions,
  createFuelTransaction,
  getActiveCards,
  getCardCycle,
  getCardShortLabel,
  getEffectiveZeuRecoveries,
  getPendingZeuRecoveries,
  inferExpenseCategory,
  isFuelText,
} from '../storage/localDb';
import { extractTextFromInvoiceFile, parseInvoiceStatement } from '../utils/invoiceParser';
import { extractBoletoFromFile, type BoletoOcrResult } from '../utils/boletoOcr';

type LaunchSubMode = 'cartao' | 'combustivel' | 'fixo' | 'recuperacao' | 'importar';
type PreviewCategoryFilter = InvoiceItemCategory | 'todos';

const DUPLICATE_BADGE_LABEL: Record<DuplicateReason, string> = {
  exact: 'Duplicada exata',
  projected_conflict: 'Parcela k/n já projetada',
  period_conflict: 'Conflito de fechamento/período',
  fuzzy: 'Similar (±1 dia / centavos)',
  batch: 'Repetida no lote',
};

interface LancarTabProps {
  db: LocalFinanceDB;
  effectiveRole: UserRole;
  currentUserEmail: string;
  selectedCompetencia: string;
  hideValues: boolean;
  onAddTransactions: (txs: FinanceTransaction[], recurringRule?: RecurringExpenseRule) => void;
  onAddZeuRecovery: (entry: CustomerRecoveryEntry) => void;
  onDeleteZeuRecovery: (id: string) => void;
  onToggleZeuRecoveryStatus: (id: string, targetCompetencia?: string) => void;
  onUpdateSuggestions: (suggestions: string[]) => void;
  onNotify: (msg: string) => void;
}

const INPUT_CLASS =
  'w-full px-3.5 py-2.5 min-h-[46px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-base sm:text-sm text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-[#475569]/70 dark:placeholder:text-[#94A3B8]/60 focus:outline-none focus:ring-2 focus:ring-[#0057B8]/40 dark:focus:ring-[#3B82F6]/40';

const LABEL_CLASS = 'block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1.5';

export function LancarTab({
  db,
  effectiveRole,
  currentUserEmail,
  selectedCompetencia,
  hideValues,
  onAddTransactions,
  onAddZeuRecovery,
  onDeleteZeuRecovery,
  onToggleZeuRecoveryStatus,
  onUpdateSuggestions,
  onNotify,
}: LancarTabProps) {
  const isMasterView = effectiveRole === 'master';
  const [mode, setMode] = useState<LaunchSubMode>('cartao');

  // If Master switches preview to Secundário while on Master-only Zeu recovery sub-mode, return cleanly to 'cartao'
  useEffect(() => {
    if (!isMasterView && mode === 'recuperacao') {
      setMode('cartao');
    }
  }, [isMasterView, mode]);

  const activeCards = useMemo(() => getActiveCards(db), [db]);

  // --- Mode A: Compra no Cartão (dinâmico com cartões ativos) ---
  const [cardName, setCardName] = useState<CardName>(() => activeCards[0]?.name || 'Cartão Atacadão');
  const [cardDesc, setCardDesc] = useState('');
  const [cardCategory, setCardCategory] = useState<ExpenseCategory>('Atacado/Estoque');
  const [cardCategoryTouched, setCardCategoryTouched] = useState(false);
  const [amountMode, setAmountMode] = useState<'total' | 'parcela'>('total');
  const [cardAmountInput, setCardAmountInput] = useState('');
  const [cardInstallments, setCardInstallments] = useState(1);
  const [cardDate, setCardDate] = useState(getTodayISO());
  const [cardUrgentRestock, setCardUrgentRestock] = useState(false);
  const [cardError, setCardError] = useState<string | null>(null);

  useEffect(() => {
    if (activeCards.length > 0 && !activeCards.some((c) => c.name === cardName)) {
      setCardName(activeCards[0].name);
    }
  }, [activeCards, cardName]);

  const selectedCardCycle = useMemo(() => getCardCycle(db, cardName), [db, cardName]);

  const firstClosingComp = useMemo(
    () => computeCardFirstCompetencia(cardDate || getTodayISO(), selectedCardCycle.closingDay),
    [cardDate, selectedCardCycle.closingDay]
  );

  const cardPreview = useMemo(() => {
    const val = parseBRL(cardAmountInput);
    if (val <= 0 || !cardDate) return [];
    return createCardPurchaseTransactions({
      cardName,
      description: cardDesc || 'Compra',
      purchaseDate: cardDate,
      amountMode,
      inputAmount: val,
      totalInstallments: cardInstallments,
      closingDay: selectedCardCycle.closingDay,
      category: cardCategory,
      urgentRestock: cardUrgentRestock,
      createdBy: currentUserEmail,
    });
  }, [
    cardAmountInput,
    cardDate,
    cardName,
    cardDesc,
    cardCategory,
    amountMode,
    cardInstallments,
    selectedCardCycle.closingDay,
    cardUrgentRestock,
    currentUserEmail,
  ]);

  const liveBudgetInfo = useMemo(() => {
    const proj = computeShoppbudProjection(db, firstClosingComp);
    const firstInstallmentAmt = cardPreview[0]?.amount ?? 0;
    const afterRemaining = Number((proj.remainingToBuy - firstInstallmentAmt).toFixed(2));
    return {
      hasCeiling: proj.effectiveCeiling > 0,
      effectiveCeiling: proj.effectiveCeiling,
      currentRemaining: proj.remainingToBuy,
      afterRemaining,
      firstInstallmentAmt,
    };
  }, [db, firstClosingComp, cardPreview]);

  const handleSaveCard = (e: FormEvent) => {
    e.preventDefault();
    setCardError(null);
    const val = parseBRL(cardAmountInput);
    if (!cardDesc.trim() || val <= 0) {
      setCardError('Informe a descrição/fornecedor e um valor maior que R$ 0,00.');
      return;
    }
    const created = createCardPurchaseTransactions({
      cardName,
      description: cardDesc.trim(),
      purchaseDate: cardDate,
      amountMode,
      inputAmount: val,
      totalInstallments: cardInstallments,
      closingDay: selectedCardCycle.closingDay,
      category: cardCategory,
      urgentRestock: cardUrgentRestock,
      createdBy: currentUserEmail,
    });
    onAddTransactions(created);
    setCardDesc('');
    setCardAmountInput('');
    setCardInstallments(1);
    setCardUrgentRestock(false);
    setCardCategory('Atacado/Estoque');
    setCardCategoryTouched(false);
    onNotify(
      created.length > 1
        ? `Compra lançada em ${created.length}x no ${cardName}.`
        : `Compra lançada no ${cardName}.`
    );
  };

  // --- Mode B: Combustível ---
  const [fuelAmountInput, setFuelAmountInput] = useState('');
  const [fuelDate, setFuelDate] = useState(getTodayISO());
  const [fuelMethod, setFuelMethod] = useState<FuelPaymentMethod>('Pix');
  const [fuelCardName, setFuelCardName] = useState<CardName>('Cartão Evandro');
  const [fuelCategory, setFuelCategory] = useState<ExpenseCategory>('Combustível');
  const [fuelNote, setFuelNote] = useState('');
  const [fuelError, setFuelError] = useState<string | null>(null);

  const handleSaveFuel = (e: FormEvent) => {
    e.preventDefault();
    setFuelError(null);
    const val = parseBRL(fuelAmountInput);
    if (val <= 0) {
      setFuelError('Informe o valor do combustível maior que R$ 0,00.');
      return;
    }

    const tx = createFuelTransaction({
      amount: val,
      date: fuelDate,
      paymentMethod: fuelMethod === 'Cartão' ? 'Crédito' : fuelMethod,
      cardName: fuelMethod === 'Cartão' ? fuelCardName : undefined,
      closingDay: fuelMethod === 'Cartão' ? getCardCycle(db, fuelCardName).closingDay : undefined,
      note: fuelNote,
      category: fuelCategory,
      createdBy: currentUserEmail,
    });

    onAddTransactions([tx]);
    setFuelAmountInput('');
    setFuelNote('');
    setFuelCategory('Combustível');
    onNotify('Combustível lançado e somado à expectativa do mês.');
  };

  // --- Mode C: Pagamento Mensal / Boleto / Pix / Fixo ---
  const [billDesc, setBillDesc] = useState('');
  const [billCategory, setBillCategory] = useState<ExpenseCategory>('Outros');
  const [billCategoryTouched, setBillCategoryTouched] = useState(false);
  const [billMethod, setBillMethod] = useState<BillPaymentMethod>('Pix');
  const [billAmountInput, setBillAmountInput] = useState('');
  const [billDueDate, setBillDueDate] = useState(getTodayISO());
  const [billRecurring, setBillRecurring] = useState(false);
  const [billInstallments, setBillInstallments] = useState(1);
  const [billError, setBillError] = useState<string | null>(null);
  const [newSuggestion, setNewSuggestion] = useState('');
  const [editingSuggestions, setEditingSuggestions] = useState(false);

  // Local OCR Boleto / Conta reader state (zero AI credits)
  const boletoFileInputRef = useRef<HTMLInputElement | null>(null);
  const [isReadingBoleto, setIsReadingBoleto] = useState(false);
  const [boletoOcrProgress, setBoletoOcrProgress] = useState(0);
  const [boletoOcrStage, setBoletoOcrStage] = useState('');
  const [boletoOcrResult, setBoletoOcrResult] = useState<BoletoOcrResult | null>(null);
  const [showRawBoletoText, setShowRawBoletoText] = useState(false);

  const handleBoletoFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBillError(null);
    setIsReadingBoleto(true);
    setBoletoOcrProgress(10);
    setBoletoOcrStage('Preparando leitura local...');
    setBoletoOcrResult(null);
    try {
      const result = await extractBoletoFromFile(file, (pct, stage) => {
        setBoletoOcrProgress(pct);
        setBoletoOcrStage(stage);
      });
      setBoletoOcrResult(result);
      setBillDesc(result.description);
      setBillCategory(result.category);
      setBillCategoryTouched(false);
      setBillMethod(result.paymentMethod);
      if (result.amount && result.amount > 0) {
        setBillAmountInput(result.amount.toFixed(2).replace('.', ','));
      }
      if (result.dueDate) {
        setBillDueDate(result.dueDate);
      }
      onNotify('Boleto/conta lido localmente. Revise os campos editáveis e confirme o lançamento.');
    } catch (err) {
      setBillError(
        err instanceof Error
          ? err.message
          : 'Não foi possível ler a imagem/PDF do boleto. Preencha os campos manualmente.'
      );
    } finally {
      setIsReadingBoleto(false);
      if (boletoFileInputRef.current) boletoFileInputRef.current.value = '';
    }
  };

  const handleSaveBill = (e: FormEvent) => {
    e.preventDefault();
    setBillError(null);
    const val = parseBRL(billAmountInput);
    if (!billDesc.trim() || val <= 0) {
      setBillError('Informe a descrição e um valor maior que R$ 0,00.');
      return;
    }
    const { transactions, recurringRule } = createBillOrPixTransactions({
      description: billDesc.trim(),
      paymentMethod: billMethod,
      amount: val,
      dueDate: billDueDate,
      totalInstallments: billRecurring ? 1 : billInstallments,
      isRecurring: billRecurring,
      category: billCategory,
      createdBy: currentUserEmail,
    });
    onAddTransactions(transactions, recurringRule);
    setBillDesc('');
    setBillAmountInput('');
    setBillInstallments(1);
    setBillCategory('Outros');
    setBillCategoryTouched(false);
    onNotify(
      billRecurring
        ? `Despesa recorrente "${billDesc.trim()}" ativada todo mês.`
        : transactions.length > 1
          ? `${transactions.length} parcelas de ${billMethod} cadastradas.`
          : `${billMethod} "${billDesc.trim()}" lançado.`
    );
  };

  const handleAddSuggestion = () => {
    const clean = newSuggestion.trim();
    if (!clean) return;
    if (!db.quickSuggestions.includes(clean)) {
      onUpdateSuggestions([...db.quickSuggestions, clean]);
    }
    setNewSuggestion('');
  };

  const handleRemoveSuggestion = (item: string) => {
    onUpdateSuggestions(db.quickSuggestions.filter((s) => s !== item));
  };

  // --- Mode D: Carteira e Recuperação de Cliente (Zeu) [Master] ---
  const [recStatus, setRecStatus] = useState<ZeuRecoveryStatus>('recuperado');
  const [recCustomerName, setRecCustomerName] = useState('');
  const [recAmountInput, setRecAmountInput] = useState('');
  const [recDate, setRecDate] = useState(getTodayISO());
  const [recNote, setRecNote] = useState('');
  const [recError, setRecError] = useState<string | null>(null);

  const recPreview = useMemo(() => {
    const val = parseBRL(recAmountInput);
    return val > 0 ? computeZeuRecoverySplit(val) : null;
  }, [recAmountInput]);

  const effectiveMonthRecoveries = useMemo(
    () => getEffectiveZeuRecoveries(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  const pendingZeuPortfolio = useMemo(() => getPendingZeuRecoveries(db), [db]);

  const effectiveMonthSum = useMemo(
    () => Number(effectiveMonthRecoveries.reduce((acc, r) => acc + r.amount, 0).toFixed(2)),
    [effectiveMonthRecoveries]
  );
  const pendingPortfolioSum = useMemo(
    () => Number(pendingZeuPortfolio.reduce((acc, r) => acc + r.amount, 0).toFixed(2)),
    [pendingZeuPortfolio]
  );

  const handleSaveRecovery = (e: FormEvent) => {
    e.preventDefault();
    setRecError(null);
    const val = parseBRL(recAmountInput);
    if (val <= 0) {
      setRecError('Informe o valor maior que R$ 0,00.');
      return;
    }
    const comp = recDate ? recDate.slice(0, 7) : selectedCompetencia;
    onAddZeuRecovery({
      id: `REC-ZEU-${Date.now().toString(36).toUpperCase()}`,
      competencia: comp,
      date: recDate || getTodayISO(),
      amount: Number(val.toFixed(2)),
      status: recStatus,
      customerName: recCustomerName.trim() || undefined,
      note: recNote.trim() || undefined,
      recoveredAt: recStatus === 'recuperado' ? recDate || getTodayISO() : undefined,
    });
    setRecAmountInput('');
    setRecCustomerName('');
    setRecNote('');
    onNotify(
      recStatus === 'recuperado'
        ? 'Recuperação efetiva registrada para o rateio do fechamento.'
        : 'Pendência adicionada à carteira de cobrança do Zeu (fora do rateio até ser recebida).'
    );
  };

  // --- Mode E: Importar Fatura Inicial (Atacadão / Inter) [Master] ---
  const [importCard, setImportCard] = useState<ImportCardName>('Cartão Atacadão');
  const [importCompetencia, setImportCompetencia] = useState(selectedCompetencia);
  const [rawImportText, setRawImportText] = useState('');
  const [includeCurrentLine, setIncludeCurrentLine] = useState(true);
  const [isReadingFiles, setIsReadingFiles] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [parseMeta, setParseMeta] = useState<Omit<InvoiceParseResult, 'items'> | null>(null);
  const [parsedPreview, setParsedPreview] = useState<ParsedInvoiceItem[]>([]);
  const [previewCategoryFilter, setPreviewCategoryFilter] =
    useState<PreviewCategoryFilter>('compra');
  const [statementTotalInput, setStatementTotalInput] = useState('');
  const [confirmForceDuplicates, setConfirmForceDuplicates] = useState(false);
  const [showNextInvoiceRef, setShowNextInvoiceRef] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const runInvoiceAnalysis = (textToParse: string) => {
    const result = parseInvoiceStatement(
      textToParse,
      importCard,
      importCompetencia,
      db.transactions
    );
    setParsedPreview(result.items);
    setParseMeta({
      nextInvoiceReference: result.nextInvoiceReference,
      statementTotalBRL: result.statementTotalBRL,
      sectionUsed: result.sectionUsed,
      discardedLinesCount: result.discardedLinesCount,
    });
    setStatementTotalInput(
      result.statementTotalBRL !== null
        ? result.statementTotalBRL.toFixed(2).replace('.', ',')
        : ''
    );
    setConfirmForceDuplicates(false);
    setShowNextInvoiceRef(false);
    const hasCompras = result.items.some((i) => i.category === 'compra');
    setPreviewCategoryFilter(hasCompras ? 'compra' : 'todos');

    if (result.items.length === 0) {
      setImportError(
        importCard === 'Cartão Atacadão'
          ? 'Nenhum lançamento válido encontrado em "LANÇAMENTOS NO BRASIL". Verifique se o cartão e a competência correspondem ao arquivo ou cole os lançamentos abaixo.'
          : 'Nenhum lançamento válido encontrado em "Despesas da fatura". Verifique se o cartão e a competência correspondem ao arquivo ou cole os lançamentos abaixo.'
      );
    }
  };

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setIsReadingFiles(true);
    setImportError(null);
    try {
      const texts: string[] = [];
      for (const file of Array.from(files)) {
        const extracted = await extractTextFromInvoiceFile(file);
        if (extracted.trim()) {
          texts.push(extracted);
        }
      }
      const combined = [rawImportText.trim(), ...texts].filter(Boolean).join('\n');
      setRawImportText(combined);
      runInvoiceAnalysis(combined);
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Não foi possível ler o arquivo da fatura.'
      );
    } finally {
      setIsReadingFiles(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleAnalyzeText = () => {
    setImportError(null);
    if (!rawImportText.trim()) {
      setImportError('Cole o texto da fatura ou envie um arquivo CSV, Excel ou PDF primeiro.');
      return;
    }
    runInvoiceAnalysis(rawImportText);
  };

  const toggleParsedItem = (tempId: string) => {
    setParsedPreview((prev) =>
      prev.map((item) => (item.tempId === tempId ? { ...item, selected: !item.selected } : item))
    );
    setConfirmForceDuplicates(false);
  };

  const updateParsedItemCategory = (tempId: string, expenseCategory: ExpenseCategory) => {
    setParsedPreview((prev) =>
      prev.map((item) => (item.tempId === tempId ? { ...item, expenseCategory } : item))
    );
  };

  const importAudit = useMemo(() => {
    const compras = parsedPreview.filter((i) => i.category === 'compra');
    const creditos = parsedPreview.filter((i) => i.category === 'credito_pagamento');
    const tarifas = parsedPreview.filter((i) => i.category === 'tarifa_anuidade');
    const encargos = parsedPreview.filter((i) => i.category === 'encargo');

    const selectedItems = parsedPreview.filter((i) => i.selected);
    const selectedCompras = selectedItems.filter((i) => i.category === 'compra');
    const selectedFeesOrCharges = selectedItems.filter(
      (i) => i.category === 'tarifa_anuidade' || i.category === 'encargo'
    );
    const selectedDuplicates = selectedItems.filter((i) => i.isDuplicate);

    const selectedPurchasesSum = Number(
      selectedCompras.reduce((acc, i) => acc + i.installmentAmount, 0).toFixed(2)
    );
    const selectedFeesSum = Number(
      selectedFeesOrCharges.reduce((acc, i) => acc + i.installmentAmount, 0).toFixed(2)
    );
    const totalSelectedStatementSum = Number(
      (selectedPurchasesSum + selectedFeesSum).toFixed(2)
    );

    const ignoredCredits = creditos.filter((i) => !i.selected);
    const ignoredCreditsSum = Number(
      ignoredCredits.reduce((acc, i) => acc + i.installmentAmount, 0).toFixed(2)
    );

    const futureInstallmentsCount = selectedItems.reduce(
      (acc, i) => acc + i.futureInstallmentsToCreate,
      0
    );
    const futureInstallmentsSum = Number(
      selectedItems
        .reduce((acc, i) => acc + i.futureInstallmentsToCreate * i.installmentAmount, 0)
        .toFixed(2)
    );
    const existingFutureSkippedCount = selectedItems.reduce(
      (acc, i) => acc + i.existingFutureCount,
      0
    );
    const nextInvoiceConfirmedCount = selectedItems.filter((i) => i.nextInvoiceConfirmed).length;

    const estimatedGeneratedRows = selectedItems.reduce(
      (sum, item) => sum + item.futureInstallmentsToCreate + (includeCurrentLine ? 1 : 0),
      0
    );

    const pdfTotal = parseBRL(statementTotalInput);
    const hasPdfTotal = pdfTotal > 0;
    const diffVsPdf = hasPdfTotal
      ? Number((pdfTotal - totalSelectedStatementSum).toFixed(2))
      : null;

    return {
      comprasCount: compras.length,
      creditosCount: creditos.length,
      tarifasCount: tarifas.length,
      encargosCount: encargos.length,
      duplicatesCount: parsedPreview.filter((i) => i.isDuplicate).length,
      selectedCount: selectedItems.length,
      selectedDuplicatesCount: selectedDuplicates.length,
      selectedDuplicateIds: new Set(selectedDuplicates.map((i) => i.tempId)),
      selectedPurchasesSum,
      selectedFeesSum,
      totalSelectedStatementSum,
      ignoredCreditsCount: ignoredCredits.length,
      ignoredCreditsSum,
      futureInstallmentsCount,
      futureInstallmentsSum,
      existingFutureSkippedCount,
      nextInvoiceConfirmedCount,
      estimatedGeneratedRows,
      pdfTotal,
      hasPdfTotal,
      diffVsPdf,
    };
  }, [parsedPreview, includeCurrentLine, statementTotalInput]);

  const visiblePreviewItems = useMemo(() => {
    if (previewCategoryFilter === 'todos') return parsedPreview;
    return parsedPreview.filter((i) => i.category === previewCategoryFilter);
  }, [parsedPreview, previewCategoryFilter]);

  const handleConfirmImport = () => {
    setImportError(null);
    if (importAudit.selectedCount === 0) {
      setImportError('Selecione ao menos um item para importar.');
      return;
    }
    if (importAudit.selectedDuplicatesCount > 0 && !confirmForceDuplicates) {
      setImportError(
        'Marque a confirmação explícita de Master para forçar a importação dos itens sinalizados como duplicados.'
      );
      return;
    }

    const { transactions, skippedDuplicates, projectedFutureCount } =
      buildTransactionsFromImportedInvoice(
        parsedPreview,
        db.transactions,
        includeCurrentLine,
        currentUserEmail,
        confirmForceDuplicates ? importAudit.selectedDuplicateIds : undefined
      );

    if (transactions.length === 0) {
      setImportError(
        'Nenhum lançamento novo foi gravado (todos os itens selecionados já existiam em Lancamentos_Contas).'
      );
      return;
    }

    onAddTransactions(transactions);
    setParsedPreview([]);
    setParseMeta(null);
    setRawImportText('');
    setStatementTotalInput('');
    setConfirmForceDuplicates(false);
    onNotify(
      `Importação concluída: ${transactions.length} lançamento(s) no ${importCard} (${projectedFutureCount} parcela(s) futura(s) projetada(s)${skippedDuplicates > 0 ? `, ${skippedDuplicates} duplicata(s) bloqueada(s)` : ''}).`
    );
  };

  const modes: Array<{
    id: LaunchSubMode;
    label: string;
    icon: typeof CreditCard;
  }> = [
    { id: 'cartao', label: 'Cartão', icon: CreditCard },
    { id: 'combustivel', label: 'Combustível', icon: Fuel },
    { id: 'fixo', label: 'Fixo / Pix', icon: Receipt },
    ...(isMasterView
      ? ([{ id: 'recuperacao', label: 'Zeu (Recup.)', icon: ShieldCheck }] as const)
      : []),
    { id: 'importar', label: 'Importar', icon: FileSpreadsheet },
  ];

  return (
    <div className="space-y-5">
      {/* Top Mode Quick Selector — Horizontal snap strip that scrolls cleanly inside its own container */}
      <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto snap-x scroll-strip p-1.5 bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl">
        {modes.map((item) => {
          const Icon = item.icon;
          const active = mode === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setMode(item.id)}
              className={`snap-start shrink-0 md:flex-1 min-w-[108px] min-h-[44px] flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white'
                  : 'text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* MODE A: COMPRA NO CARTÃO — FORMULÁRIO COMPACTO E RÁPIDO (CABE SEM ROLAGEM) */}
      {mode === 'cartao' && (
        <form
          onSubmit={handleSaveCard}
          className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 sm:p-5 space-y-3.5"
        >
          {cardError && (
            <div className="p-3 rounded-xl bg-[#B91C1C]/10 border border-[#B91C1C]/30 text-xs font-medium text-[#B91C1C] dark:text-[#EF4444]">
              {cardError}
            </div>
          )}

          {/* LINHA 1: Valor (R$) ~60% + Parcelas (1x a 24x) ~40% */}
          <div className="space-y-1.5">
            <div className="grid grid-cols-12 gap-2.5 items-end">
              <div className="col-span-7">
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                    {amountMode === 'total' ? 'Valor (R$)' : 'Parcela (R$)'}
                  </label>
                  <button
                    type="button"
                    onClick={() => setAmountMode((m) => (m === 'total' ? 'parcela' : 'total'))}
                    className="text-[11px] font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:underline"
                  >
                    {amountMode === 'total' ? 'Por parcela' : 'Valor total'}
                  </button>
                </div>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  placeholder="0,00"
                  value={cardAmountInput}
                  onChange={(e) => setCardAmountInput(e.target.value)}
                  className="w-full px-3.5 py-2 min-h-[46px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-lg font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-[#475569]/60 focus:outline-none focus:ring-2 focus:ring-[#0057B8]/40 dark:focus:ring-[#3B82F6]/40"
                />
              </div>

              <div className="col-span-5">
                <label className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1">
                  Parcelas
                </label>
                <select
                  value={cardInstallments}
                  onChange={(e) => setCardInstallments(Number.parseInt(e.target.value, 10))}
                  className="w-full px-3 py-2 min-h-[46px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-base sm:text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#0057B8]/40"
                >
                  {Array.from({ length: 24 }, (_, idx) => idx + 1).map((n) => (
                    <option key={n} value={n}>
                      {n === 1 ? '1x (À vista)' : `${n}x`}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Linha discreta abaixo do Valor: Disponível no mês após este lançamento */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] px-0.5">
              {liveBudgetInfo.hasCeiling ? (
                <span className="text-[#475569] dark:text-[#94A3B8]">
                  Disponível em {formatCompetenciaShort(firstClosingComp)} após este lançamento:{' '}
                  <strong
                    className={`num-value font-semibold ${
                      liveBudgetInfo.afterRemaining >= 0
                        ? 'text-[#047857] dark:text-[#10B981]'
                        : 'text-[#B91C1C] dark:text-[#EF4444]'
                    }`}
                  >
                    {formatMoney(liveBudgetInfo.afterRemaining, hideValues)}
                  </strong>
                </span>
              ) : (
                <span className="text-[#475569] dark:text-[#94A3B8]">
                  {cardPreview.length > 0
                    ? `1ª parcela em ${formatCompetenciaShort(firstClosingComp)}: ${formatMoney(cardPreview[0].amount, hideValues)}`
                    : `Fecha dia ${selectedCardCycle.closingDay} · Vence dia ${selectedCardCycle.dueDay}`}
                </span>
              )}
              {cardPreview.length > 1 && (
                <span className="num-value font-semibold text-[#0057B8] dark:text-[#3B82F6]">
                  Total: {formatMoney(cardPreview[0].totalPurchaseAmount, hideValues)}
                </span>
              )}
            </div>
          </div>

          {/* LINHA 2: Seletor segmentado compacto em linha única + badge do mês de fechamento */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                Cartão
              </label>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] num-value">
                1/{cardInstallments} em {formatCompetenciaShort(firstClosingComp)}
              </span>
            </div>
            <div className="flex flex-nowrap items-center gap-1 overflow-x-auto scroll-strip p-1 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]">
              {activeCards.map((card) => {
                const active = cardName === card.name;
                const label = getCardShortLabel(card);
                const activeClass =
                  card.name === 'Cartão Atacadão'
                    ? 'bg-[#059669] dark:bg-[#10B981] text-white dark:text-[#0B0F17]'
                    : card.name === 'Banco Inter'
                      ? 'bg-[#EA580C] dark:bg-[#FB923C] text-white dark:text-[#0B0F17]'
                      : card.name === 'Cartão Evandro'
                        ? 'bg-[#0284C7] dark:bg-[#38BDF8] text-white dark:text-[#0B0F17]'
                        : 'bg-[#0057B8] dark:bg-[#3B82F6] text-white';

                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => setCardName(card.name)}
                    className={`flex-1 min-w-[84px] min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
                      active
                        ? activeClass
                        : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* LINHA 3: Descrição / Fornecedor + chips rápidos + toggle Reposição urgente */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
              Descrição / Fornecedor
            </label>
            <input
              type="text"
              required
              placeholder="Ex: Atacadão, Picolé, Posto gasolina..."
              value={cardDesc}
              onChange={(e) => {
                const next = e.target.value;
                setCardDesc(next);
                if (!cardCategoryTouched && next.trim()) {
                  setCardCategory(
                    isFuelText(next) ? 'Combustível' : inferExpenseCategory(next, 'cartao')
                  );
                }
              }}
              className="w-full px-3.5 py-2 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-base sm:text-sm text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-[#475569]/70 focus:outline-none focus:ring-2 focus:ring-[#0057B8]/40"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {db.cardQuickSuggestions.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => {
                      setCardDesc(chip);
                      if (!cardCategoryTouched) {
                        setCardCategory(
                          isFuelText(chip) ? 'Combustível' : inferExpenseCategory(chip, 'cartao')
                        );
                      }
                    }}
                    className={`px-2.5 py-1 min-h-[32px] text-xs font-semibold rounded-lg border transition-colors ${
                      cardDesc === chip
                        ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                        : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044] hover:border-[#0057B8]'
                    }`}
                  >
                    {chip}
                  </button>
                ))}
              </div>
              <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#B45309] dark:text-[#F59E0B] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={cardUrgentRestock}
                  onChange={(e) => setCardUrgentRestock(e.target.checked)}
                  className="w-4 h-4 rounded accent-[#B45309]"
                />
                <span>Reposição urgente / Ruptura</span>
              </label>
            </div>
          </div>

          {/* LINHA 4: Categoria + Data da compra */}
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1">
                Categoria
              </label>
              <select
                value={cardCategory}
                onChange={(e) => {
                  setCardCategory(e.target.value as ExpenseCategory);
                  setCardCategoryTouched(true);
                }}
                className="w-full px-3 py-2 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-base sm:text-sm text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#0057B8]/40"
              >
                {EXPENSE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#475569] dark:text-[#94A3B8] mb-1">
                Data da compra
              </label>
              <input
                type="date"
                required
                value={cardDate}
                onChange={(e) => setCardDate(e.target.value)}
                className="w-full px-3 py-2 min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-base sm:text-sm num-value text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#0057B8]/40"
              />
            </div>
          </div>

          {/* Compact Multi-Installment Preview (only shown when > 1x) */}
          {cardPreview.length > 1 && (
            <div className="px-3 py-2 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] flex flex-wrap items-center justify-between gap-2 text-[11px] num-value text-[#475569] dark:text-[#94A3B8]">
              <span>
                Parcelas: {formatCompetenciaShort(cardPreview[0].competencia)} até{' '}
                {formatCompetenciaShort(cardPreview[cardPreview.length - 1].competencia)}
              </span>
              <span className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                {cardPreview.length}x de {formatMoney(cardPreview[0].amount, hideValues)}
              </span>
            </div>
          )}

          {/* CTA Principal Grande e Visível */}
          <button
            type="submit"
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-sm font-bold transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Salvar lançamento</span>
          </button>
        </form>
      )}

      {/* MODE B: COMBUSTÍVEL */}
      {mode === 'combustivel' && (
        <form
          onSubmit={handleSaveFuel}
          className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5 sm:p-6 space-y-5"
        >
          <div>
            <h2 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Lançar combustível
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
              Registra abastecimento do minimercado e atualiza a conta de combustível do mês
            </p>
          </div>

          {fuelError && (
            <div className="p-3.5 rounded-xl bg-[#B91C1C]/10 border border-[#B91C1C]/30 text-xs font-medium text-[#B91C1C] dark:text-[#EF4444]">
              {fuelError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={LABEL_CLASS}>Valor do combustível (R$)</label>
              <input
                type="text"
                inputMode="decimal"
                required
                placeholder="Ex: 150,00"
                value={fuelAmountInput}
                onChange={(e) => setFuelAmountInput(e.target.value)}
                className={`${INPUT_CLASS} num-value font-semibold`}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Data</label>
              <input
                type="date"
                required
                value={fuelDate}
                onChange={(e) => setFuelDate(e.target.value)}
                className={`${INPUT_CLASS} num-value`}
              />
            </div>
          </div>

          {/* Fuel Payment Method */}
          <div>
            <label className={LABEL_CLASS}>Meio de pagamento</label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {(['Pix', 'Dinheiro', 'Débito', 'Cartão'] as FuelPaymentMethod[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setFuelMethod(m)}
                  className={`min-h-[44px] rounded-xl border text-xs sm:text-sm font-semibold transition-colors ${
                    fuelMethod === m
                      ? 'bg-[#6D28D9] dark:bg-[#A78BFA] text-white dark:text-[#0B0F17] border-transparent'
                      : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          {fuelMethod === 'Cartão' && (
            <div>
              <label className={LABEL_CLASS}>Qual cartão foi usado?</label>
              <div className="flex flex-wrap gap-2">
                {activeCards.map((card) => (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => setFuelCardName(card.name)}
                    className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold transition-colors ${
                      fuelCardName === card.name
                        ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                        : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                    }`}
                  >
                    {card.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={LABEL_CLASS}>Categoria</label>
              <select
                value={fuelCategory}
                onChange={(e) => setFuelCategory(e.target.value as ExpenseCategory)}
                className={INPUT_CLASS}
              >
                {EXPENSE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={LABEL_CLASS}>Observação (opcional)</label>
              <input
                type="text"
                placeholder="Ex: Posto Shell · Compra Atacadão"
                value={fuelNote}
                onChange={(e) => setFuelNote(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <button
            type="submit"
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-sm font-semibold transition-colors"
          >
            <Fuel className="w-4 h-4" />
            <span>Registrar combustível</span>
          </button>
        </form>
      )}

      {/* MODE C: PAGAMENTO MENSAL / BOLETO / PIX / FIXO */}
      {mode === 'fixo' && (
        <form
          onSubmit={handleSaveBill}
          className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5 sm:p-6 space-y-5"
        >
          <div>
            <h2 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Pagamento mensal, boleto, Pix ou fixo
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5">
              Lance contas avulsas, despesas recorrentes mensais ou boletos parcelados
            </p>
          </div>

          {billError && (
            <div className="p-3.5 rounded-xl bg-[#B91C1C]/10 border border-[#B91C1C]/30 text-xs font-medium text-[#B91C1C] dark:text-[#EF4444]">
              {billError}
            </div>
          )}

          {/* Local OCR Reader for Boleto / Conta (Photo or PDF, editable, zero AI credits) */}
          <div className="p-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] space-y-2.5">
            <input
              ref={boletoFileInputRef}
              type="file"
              accept="image/*,.pdf"
              onChange={handleBoletoFileChange}
              className="hidden"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Importar boleto / conta por foto ou PDF (OCR local)
                </p>
                <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                  Lê valor, vencimento e linha digitável no aparelho e preenche os campos abaixo para edição
                </p>
              </div>
              <button
                type="button"
                disabled={isReadingBoleto}
                onClick={() => boletoFileInputRef.current?.click()}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white dark:bg-[#141B29] border border-[#0057B8] dark:border-[#3B82F6] text-[#0057B8] dark:text-[#3B82F6] text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 hover:bg-[#0057B8]/5 disabled:opacity-60"
              >
                {isReadingBoleto ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Camera className="w-4 h-4" />
                )}
                <span>{isReadingBoleto ? `Lendo (${boletoOcrProgress}%)` : 'Ler foto / PDF'}</span>
              </button>
            </div>

            {isReadingBoleto && (
              <div className="space-y-1">
                <div className="h-1.5 w-full rounded-full bg-[#E2E8F0] dark:bg-[#243044] overflow-hidden">
                  <div
                    className="h-full bg-[#0057B8] dark:bg-[#3B82F6] transition-all duration-200"
                    style={{ width: `${boletoOcrProgress}%` }}
                  />
                </div>
                <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">{boletoOcrStage}</p>
              </div>
            )}

            {boletoOcrResult && !isReadingBoleto && (
              <div className="p-2.5 rounded-lg bg-[#047857]/10 dark:bg-[#10B981]/12 border border-[#047857]/25 dark:border-[#10B981]/25 space-y-1.5 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#047857] dark:text-[#10B981] inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    {boletoOcrResult.confidenceNote}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowRawBoletoText((v) => !v)}
                    className="font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:underline shrink-0 inline-flex items-center gap-1"
                  >
                    <FileText className="w-3 h-3" />
                    <span>{showRawBoletoText ? 'Ocultar texto' : 'Ver texto OCR'}</span>
                  </button>
                </div>
                {boletoOcrResult.linhaDigitavel && (
                  <p className="text-[#0F172A] dark:text-[#F8FAFC] num-value break-all">
                    Linha digitável: {boletoOcrResult.linhaDigitavel}
                  </p>
                )}
                {showRawBoletoText && (
                  <pre className="mt-1 p-2 rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] text-[10px] text-[#475569] dark:text-[#94A3B8] max-h-28 overflow-y-auto whitespace-pre-wrap">
                    {boletoOcrResult.rawText || '(Sem texto detectado)'}
                  </pre>
                )}
              </div>
            )}
          </div>

          {/* Description + editable quick suggestions */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                Descrição da despesa
              </label>
              <button
                type="button"
                onClick={() => setEditingSuggestions((v) => !v)}
                className="text-[11px] font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:underline"
              >
                {editingSuggestions ? 'Concluir atalhos' : 'Editar atalhos'}
              </button>
            </div>
            <input
              type="text"
              required
              placeholder="Ex: Inhouse, Palm, Internet, Zeu, Picolé..."
              value={billDesc}
              onChange={(e) => {
                const next = e.target.value;
                setBillDesc(next);
                if (!billCategoryTouched && next.trim()) {
                  setBillCategory(inferExpenseCategory(next, 'fixo'));
                }
              }}
              className={INPUT_CLASS}
            />

            <div className="flex flex-wrap gap-2">
              {db.quickSuggestions.map((sug) => (
                <div key={sug} className="inline-flex items-center">
                  <button
                    type="button"
                    onClick={() => {
                      setBillDesc(sug);
                      if (!billCategoryTouched) {
                        setBillCategory(inferExpenseCategory(sug, 'fixo'));
                      }
                    }}
                    className={`px-3 py-1.5 min-h-[34px] text-xs font-semibold rounded-lg border transition-colors ${
                      billDesc === sug
                        ? 'bg-[#6D28D9] dark:bg-[#A78BFA] text-white dark:text-[#0B0F17] border-transparent'
                        : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044] hover:border-[#6D28D9]'
                    }`}
                  >
                    {sug}
                  </button>
                  {editingSuggestions && (
                    <button
                      type="button"
                      onClick={() => handleRemoveSuggestion(sug)}
                      className="ml-1 p-1 text-[#B91C1C] dark:text-[#EF4444]"
                      aria-label={`Remover atalho ${sug}`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            {editingSuggestions && (
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  placeholder="Novo atalho rápido..."
                  value={newSuggestion}
                  onChange={(e) => setNewSuggestion(e.target.value)}
                  className="flex-1 px-3 py-2 min-h-[40px] rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-xs text-[#0F172A] dark:text-[#F8FAFC]"
                />
                <button
                  type="button"
                  onClick={handleAddSuggestion}
                  className="px-3.5 py-2 min-h-[40px] rounded-xl bg-[#0057B8] dark:bg-[#3B82F6] text-white text-xs font-semibold"
                >
                  Adicionar
                </button>
              </div>
            )}
          </div>

          {/* Categoria */}
          <div>
            <label className={LABEL_CLASS}>Categoria</label>
            <select
              value={billCategory}
              onChange={(e) => {
                setBillCategory(e.target.value as ExpenseCategory);
                setBillCategoryTouched(true);
              }}
              className={INPUT_CLASS}
            >
              {EXPENSE_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          {/* Payment Method: Boleto | Pix | Débito | Dinheiro */}
          <div>
            <label className={LABEL_CLASS}>Meio de pagamento</label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {(['Boleto', 'Pix', 'Débito', 'Dinheiro'] as BillPaymentMethod[]).map((method) => (
                <button
                  key={method}
                  type="button"
                  onClick={() => setBillMethod(method)}
                  className={`min-h-[44px] rounded-xl border text-xs sm:text-sm font-semibold transition-colors ${
                    billMethod === method
                      ? 'bg-[#6D28D9] dark:bg-[#A78BFA] text-white dark:text-[#0B0F17] border-transparent'
                      : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                  }`}
                >
                  {method}
                </button>
              ))}
            </div>
          </div>

          {/* Value + Due Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={LABEL_CLASS}>Valor (R$)</label>
              <input
                type="text"
                inputMode="decimal"
                required
                placeholder="Ex: 210,00"
                value={billAmountInput}
                onChange={(e) => setBillAmountInput(e.target.value)}
                className={`${INPUT_CLASS} num-value font-semibold`}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Vencimento</label>
              <input
                type="date"
                required
                value={billDueDate}
                onChange={(e) => setBillDueDate(e.target.value)}
                className={`${INPUT_CLASS} num-value`}
              />
            </div>
          </div>

          {/* Recurring toggle OR Installment bills */}
          <div className="p-4 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] space-y-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div className="flex items-center gap-2.5">
                <Repeat className="w-4 h-4 text-[#6D28D9] dark:text-[#A78BFA] shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                    Repetir todo mês
                  </p>
                  <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                    Inclui automaticamente na projeção e na conferência mensal
                  </p>
                </div>
              </div>
              <input
                type="checkbox"
                checked={billRecurring}
                onChange={(e) => setBillRecurring(e.target.checked)}
                className="w-5 h-5 rounded accent-[#6D28D9] shrink-0"
              />
            </label>

            {!billRecurring && (
              <div className="pt-3 border-t border-[#E2E8F0] dark:border-[#243044]">
                <label className={LABEL_CLASS}>Parcelamento de boleto (opcional)</label>
                <select
                  value={billInstallments}
                  onChange={(e) => setBillInstallments(Number.parseInt(e.target.value, 10))}
                  className={`${INPUT_CLASS} num-value`}
                >
                  {Array.from({ length: 24 }, (_, idx) => idx + 1).map((n) => (
                    <option key={n} value={n}>
                      {n === 1 ? '1x (Conta única)' : `${n}x (Mensal por ${n} meses)`}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <button
            type="submit"
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-sm font-semibold transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>
              {billRecurring ? 'Cadastrar despesa recorrente' : `Lançar ${billMethod}`}
            </span>
          </button>
        </form>
      )}

      {/* MODE D: CARTEIRA & RECUPERAÇÃO DE CLIENTE (ZEU) — MASTER ONLY */}
      {mode === 'recuperacao' && isMasterView && (
        <div className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-5 sm:p-6 space-y-5">
          <div>
            <h2 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Carteira de Pendências & Recuperação (Zeu)
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5 leading-relaxed">
              Separe o que já foi <strong>efetivamente recuperado</strong> (alimenta o rateio 20%
              Zeu / 50% Reposição / 30% Sobra) do <strong>saldo pendente em cobrança</strong>.
            </p>
          </div>

          {/* 2 Portfolio Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3.5 rounded-xl bg-[#047857]/8 dark:bg-[#10B981]/10 border border-[#047857]/25 dark:border-[#10B981]/25">
              <p className="text-[11px] font-semibold text-[#047857] dark:text-[#10B981]">
                Efetivamente recuperado ({formatCompetenciaShort(selectedCompetencia)})
              </p>
              <p className="mt-1 text-xl font-semibold num-value text-[#047857] dark:text-[#10B981]">
                {formatMoney(effectiveMonthSum, hideValues)}
              </p>
              <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
                {effectiveMonthRecoveries.length} registro(s) · Entra no fechamento
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-[#B45309]/8 dark:bg-[#F59E0B]/10 border border-[#B45309]/25 dark:border-[#F59E0B]/25">
              <p className="text-[11px] font-semibold text-[#B45309] dark:text-[#F59E0B]">
                Saldo pendente de cobrança (Carteira)
              </p>
              <p className="mt-1 text-xl font-semibold num-value text-[#B45309] dark:text-[#F59E0B]">
                {formatMoney(pendingPortfolioSum, hideValues)}
              </p>
              <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-0.5">
                {pendingZeuPortfolio.length} pendência(s) · Fora do rateio até receber
              </p>
            </div>
          </div>

          {recError && (
            <div className="p-3.5 rounded-xl bg-[#B91C1C]/10 border border-[#B91C1C]/30 text-xs font-medium text-[#B91C1C] dark:text-[#EF4444]">
              {recError}
            </div>
          )}

          <form onSubmit={handleSaveRecovery} className="space-y-4">
            {/* Status Selector */}
            <div>
              <label className={LABEL_CLASS}>Situação do registro</label>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setRecStatus('recuperado')}
                  className={`min-h-[44px] px-3 rounded-xl border text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                    recStatus === 'recuperado'
                      ? 'bg-[#047857] dark:bg-[#10B981] text-white dark:text-[#0B0F17] border-transparent'
                      : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Já recuperado</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRecStatus('pendente')}
                  className={`min-h-[44px] px-3 rounded-xl border text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                    recStatus === 'pendente'
                      ? 'bg-[#B45309] dark:bg-[#F59E0B] text-white dark:text-[#0B0F17] border-transparent'
                      : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                  }`}
                >
                  <Clock className="w-4 h-4 shrink-0" />
                  <span>Pendente (Carteira)</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={LABEL_CLASS}>
                  {recStatus === 'recuperado' ? 'Valor recuperado (R$)' : 'Valor pendente (R$)'}
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  placeholder="Ex: 1.024,00"
                  value={recAmountInput}
                  onChange={(e) => setRecAmountInput(e.target.value)}
                  className={`${INPUT_CLASS} num-value font-semibold`}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>
                  {recStatus === 'recuperado' ? 'Data do recebimento' : 'Data da ocorrência'}
                </label>
                <input
                  type="date"
                  required
                  value={recDate}
                  onChange={(e) => setRecDate(e.target.value)}
                  className={`${INPUT_CLASS} num-value`}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={LABEL_CLASS}>Cliente / Apto (opcional)</label>
                <input
                  type="text"
                  placeholder="Ex: Apto 302 · Bloco B"
                  value={recCustomerName}
                  onChange={(e) => setRecCustomerName(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Observação (opcional)</label>
                <input
                  type="text"
                  placeholder="Ex: Acerto Pix / em negociação"
                  value={recNote}
                  onChange={(e) => setRecNote(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            {recPreview && recStatus === 'recuperado' && (
              <div className="p-4 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] space-y-2.5">
                <p className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  Divisão determinística no fechamento
                </p>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="p-2.5 rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044]">
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">20% Zeu</p>
                    <p className="mt-0.5 text-sm font-semibold num-value text-[#6D28D9] dark:text-[#A78BFA]">
                      {formatMoney(recPreview.zeuCommission20, hideValues)}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044]">
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">50% Reposição</p>
                    <p className="mt-0.5 text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(recPreview.restock50, hideValues)}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044]">
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">30% Sobra</p>
                    <p className="mt-0.5 text-sm font-semibold num-value text-[#047857] dark:text-[#10B981]">
                      {formatMoney(recPreview.surplus30, hideValues)}
                    </p>
                  </div>
                </div>
              </div>
            )}

            <button
              type="submit"
              className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] text-white text-sm font-semibold transition-colors"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>
                {recStatus === 'recuperado'
                  ? 'Registrar recuperação efetiva'
                  : 'Adicionar à carteira de pendências'}
              </span>
            </button>
          </form>

          {/* Pending Portfolio List with 1-tap Settlement */}
          {pendingZeuPortfolio.length > 0 && (
            <div className="pt-4 border-t border-[#E2E8F0] dark:border-[#243044] space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wide text-[#B45309] dark:text-[#F59E0B]">
                Pendências em cobrança ({pendingZeuPortfolio.length})
              </h3>
              <ul className="divide-y divide-[#E2E8F0] dark:divide-[#243044] border border-[#B45309]/30 dark:border-[#F59E0B]/30 rounded-xl overflow-hidden">
                {pendingZeuPortfolio.map((entry) => (
                  <li
                    key={entry.id}
                    className="px-3.5 py-3 flex flex-wrap items-center justify-between gap-2.5 bg-[#B45309]/5 dark:bg-[#F59E0B]/8"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                        {entry.customerName || entry.note || 'Cliente pendente'}
                      </p>
                      <p className="text-xs text-[#475569] dark:text-[#94A3B8] num-value mt-0.5">
                        {formatISOToBR(entry.date)}
                        {entry.customerName && entry.note ? ` · ${entry.note}` : ''} · Pendente
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-sm font-semibold num-value text-[#B45309] dark:text-[#F59E0B]">
                        {formatMoney(entry.amount, hideValues)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onToggleZeuRecoveryStatus(entry.id, selectedCompetencia)}
                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-[11px] font-semibold"
                      >
                        Marcar recuperado
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteZeuRecovery(entry.id)}
                        className="p-2 rounded-lg text-[#475569] hover:text-[#B91C1C] dark:text-[#94A3B8] dark:hover:text-[#EF4444]"
                        aria-label="Excluir pendência"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Effective Recoveries List */}
          {effectiveMonthRecoveries.length > 0 && (
            <div className="pt-4 border-t border-[#E2E8F0] dark:border-[#243044] space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wide text-[#047857] dark:text-[#10B981]">
                Efetivamente recuperados em {formatCompetenciaShort(selectedCompetencia)}
              </h3>
              <ul className="divide-y divide-[#E2E8F0] dark:divide-[#243044] border border-[#E2E8F0] dark:border-[#243044] rounded-xl overflow-hidden">
                {effectiveMonthRecoveries.map((entry) => {
                  const split = computeZeuRecoverySplit(entry.amount);
                  return (
                    <li
                      key={entry.id}
                      className="px-3.5 py-3 flex items-center justify-between gap-3 bg-[#F4F6F8]/50 dark:bg-[#0B0F17]/40"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                          {entry.customerName || entry.note || 'Recuperação de mercadoria'}
                        </p>
                        <p className="text-xs text-[#475569] dark:text-[#94A3B8] num-value mt-0.5">
                          {formatISOToBR(entry.date)}
                          {entry.customerName && entry.note ? ` · ${entry.note}` : ''} · 20% Zeu:{' '}
                          {formatMoney(split.zeuCommission20, hideValues)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-sm font-semibold num-value text-[#047857] dark:text-[#10B981]">
                          {formatMoney(entry.amount, hideValues)}
                        </span>
                        <button
                          type="button"
                          onClick={() => onToggleZeuRecoveryStatus(entry.id)}
                          className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] hover:underline"
                          title="Mover de volta para pendente"
                        >
                          Pend.
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteZeuRecovery(entry.id)}
                          className="p-2 rounded-lg text-[#475569] hover:text-[#B91C1C] dark:text-[#94A3B8] dark:hover:text-[#EF4444]"
                          aria-label="Excluir recuperação"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* MODE E: IMPORTAR FATURA (ATACADÃO / BANCO INTER / EVANDRO / CARTÕES ATIVOS) */}
      {mode === 'importar' && (
        <div className="bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-2xl p-4 sm:p-6 space-y-4">
          <div>
            <h2 className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Importar fatura em lote
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5 leading-relaxed">
              Extrai compras válidas já marcadas, gera parcelas futuras (k+1 até n) como Previsto e
              destaca apenas conflitos/duplicidades.
            </p>
          </div>

          {importError && (
            <div className="p-3.5 rounded-xl bg-[#B91C1C]/10 border border-[#B91C1C]/30 text-xs font-medium text-[#B91C1C] dark:text-[#EF4444]">
              {importError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={LABEL_CLASS}>Emissor / Cartão da fatura</label>
              <div className="flex flex-wrap gap-2">
                {activeCards.map((card) => {
                  const active = importCard === card.name;
                  const activeCls =
                    card.name === 'Banco Inter'
                      ? 'border-[#EA580C] bg-[#EA580C]/10 text-[#EA580C] dark:text-[#FB923C]'
                      : card.name === 'Cartão Atacadão'
                        ? 'border-[#059669] bg-[#059669]/10 text-[#059669] dark:text-[#34D399]'
                        : 'border-[#0284C7] bg-[#0284C7]/10 text-[#0284C7] dark:text-[#38BDF8]';
                  return (
                    <button
                      key={card.id}
                      type="button"
                      onClick={() => {
                        setImportCard(card.name);
                        setParsedPreview([]);
                        setParseMeta(null);
                        setImportError(null);
                      }}
                      className={`flex-1 min-w-[100px] min-h-[48px] px-3 py-2 rounded-xl border text-left transition-colors ${
                        active
                          ? activeCls
                          : 'border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8]'
                      }`}
                    >
                      <span className="block text-xs font-bold truncate">
                        {getCardShortLabel(card)}
                      </span>
                      <span className="block text-[10px] num-value opacity-85 mt-0.5">
                        Fecha {card.closingDay} · Vence {card.dueDay}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className={LABEL_CLASS}>Competência da fatura importada</label>
              <input
                type="month"
                value={importCompetencia}
                onChange={(e) => {
                  if (e.target.value) setImportCompetencia(e.target.value);
                }}
                className={`${INPUT_CLASS} num-value`}
              />
              <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] mt-1">
                {importCard === 'Banco Inter'
                  ? 'Lê "Despesas da fatura" (DD de mmm. AAAA + Parcela 03 de 06)'
                  : 'Lê lançamentos de compras (DD/MM + sufixos de parcela e valores)'}
              </p>
            </div>
          </div>

          {/* File Upload */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.txt,.xlsx,.xls,.pdf"
              multiple
              onChange={handleFileUpload}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isReadingFiles}
              className="flex-1 min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl border-2 border-dashed border-[#CBD5E1] dark:border-[#334155] bg-[#F4F6F8] dark:bg-[#0B0F17] text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC] hover:border-[#0057B8] dark:hover:border-[#3B82F6] transition-colors"
            >
              {isReadingFiles ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Upload className="w-4 h-4 text-[#0057B8] dark:text-[#3B82F6]" />
              )}
              <span>
                {isReadingFiles ? 'Lendo arquivo(s)...' : 'Subir fatura (PDF, CSV ou Excel)'}
              </span>
            </button>
          </div>

          {/* Paste Statement Text */}
          <div>
            <label className={LABEL_CLASS}>Ou cole o texto copiado da fatura</label>
            <textarea
              rows={5}
              value={rawImportText}
              onChange={(e) => setRawImportText(e.target.value)}
              placeholder={
                importCard === 'Cartão Atacadão'
                  ? 'Exemplo Atacadão (LANÇAMENTOS NO BRASIL):\n12/12 ATACADAO DISTRIBUIDORA - 3/3 345,90\n14/12 DISTRIBUIDORA BEBIDAS 1-/3 210,00\n15/12 ANUIDADE DIFERENCIADA 15,99'
                  : 'Exemplo Banco Inter (Despesas da fatura · Cartão 5497****2042):\n05 de dez. 2025 ATACADAO SA (Parcela 03 de 06) R$ 420,50\n10 de dez. 2025 DISTRIBUIDORA (Parcela 01 de 04) R$ 180,00'
              }
              className="w-full p-3.5 rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-[#F4F6F8] dark:bg-[#0B0F17] text-xs num-value text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-[#475569]/60 dark:placeholder:text-[#94A3B8]/50 focus:outline-none focus:ring-2 focus:ring-[#0057B8]/40"
            />
          </div>

          <label className="flex items-center gap-2.5 text-xs text-[#475569] dark:text-[#94A3B8] cursor-pointer">
            <input
              type="checkbox"
              checked={includeCurrentLine}
              onChange={(e) => setIncludeCurrentLine(e.target.checked)}
              className="w-4 h-4 rounded accent-[#0057B8]"
            />
            <span>
              Incluir a parcela de {formatCompetenciaShort(importCompetencia)} além das parcelas
              restantes (k+1 até n)
            </span>
          </label>

          <button
            type="button"
            onClick={handleAnalyzeText}
            className="w-full min-h-[46px] px-4 py-2.5 rounded-xl border border-[#0057B8] dark:border-[#3B82F6] text-[#0057B8] dark:text-[#3B82F6] text-sm font-semibold hover:bg-[#0057B8]/5 transition-colors"
          >
            Ler e conferir fatura ({importCard})
          </button>

          {parsedPreview.length > 0 && (
            <div className="pt-4 border-t border-[#E2E8F0] dark:border-[#243044] space-y-4">
              {/* Issuer Section & Noise Filter Summary */}
              {parseMeta && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#475569] dark:text-[#94A3B8] px-3 py-2 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                    <Info className="w-3.5 h-3.5 text-[#0057B8] dark:text-[#3B82F6]" />
                    {parseMeta.sectionUsed
                      ? `Seção extraída: ${parseMeta.sectionUsed}`
                      : `Extração por regras ${importCard}`}
                  </span>
                  <span className="num-value">
                    {parseMeta.discardedLinesCount} linha(s) de resumo/boleto/Parcele Fácil
                    descartada(s)
                  </span>
                </div>
              )}

              {/* Category Filter Tabs (Compras default; Créditos/Tarifas/Encargos separated) */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {(
                  [
                    { id: 'compra', label: `Compras (${importAudit.comprasCount})` },
                    {
                      id: 'tarifa_anuidade',
                      label: `Tarifa/Anuidade (${importAudit.tarifasCount})`,
                    },
                    { id: 'encargo', label: `Encargos/IOF (${importAudit.encargosCount})` },
                    {
                      id: 'credito_pagamento',
                      label: `Créditos/Pagtos (${importAudit.creditosCount})`,
                    },
                    { id: 'todos', label: `Todos (${parsedPreview.length})` },
                  ] as Array<{ id: PreviewCategoryFilter; label: string }>
                ).map((cat) => {
                  const active = previewCategoryFilter === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setPreviewCategoryFilter(cat.id)}
                      className={`px-3 py-1.5 min-h-[34px] rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                        active
                          ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                          : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                      }`}
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>

              {/* Items List */}
              <ul className="divide-y divide-[#E2E8F0] dark:divide-[#243044] max-h-80 overflow-y-auto border border-[#E2E8F0] dark:border-[#243044] rounded-xl">
                {visiblePreviewItems.length === 0 ? (
                  <li className="p-4 text-center text-xs text-[#475569] dark:text-[#94A3B8]">
                    Nenhum item nesta categoria.
                  </li>
                ) : (
                  visiblePreviewItems.map((item) => {
                    const catLabel =
                      item.category === 'credito_pagamento'
                        ? 'Crédito / Pagamento'
                        : item.category === 'tarifa_anuidade'
                          ? 'Tarifa / Anuidade'
                          : item.category === 'encargo'
                            ? 'Encargo / IOF'
                            : null;

                    return (
                      <li
                        key={item.tempId}
                        className={`p-3 flex items-start gap-2.5 ${
                          item.isDuplicate
                            ? 'bg-[#B45309]/8 dark:bg-[#F59E0B]/10'
                            : item.category !== 'compra'
                              ? 'bg-[#F4F6F8]/70 dark:bg-[#0B0F17]/60'
                              : ''
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleParsedItem(item.tempId)}
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center text-[#0057B8] dark:text-[#3B82F6] shrink-0"
                          aria-label={`Selecionar ${item.description}`}
                        >
                          {item.selected ? (
                            <CheckSquare className="w-5 h-5" />
                          ) : (
                            <Square className="w-5 h-5 text-[#94A3B8]" />
                          )}
                        </button>

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="text-xs sm:text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                              {item.description}
                            </p>
                            {catLabel && (
                              <span
                                className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold ${
                                  item.category === 'credito_pagamento'
                                    ? 'bg-[#047857]/12 dark:bg-[#10B981]/20 text-[#047857] dark:text-[#10B981]'
                                    : 'bg-[#6D28D9]/12 dark:bg-[#A78BFA]/20 text-[#6D28D9] dark:text-[#A78BFA]'
                                }`}
                              >
                                {catLabel}
                              </span>
                            )}
                            {item.isDuplicate && (
                              <span className="px-1.5 py-0.5 rounded-md bg-[#B91C1C]/12 dark:bg-[#EF4444]/20 text-[10px] font-bold text-[#B91C1C] dark:text-[#EF4444]">
                                {item.duplicateReason
                                  ? DUPLICATE_BADGE_LABEL[item.duplicateReason]
                                  : 'Duplicada / Já existe'}
                              </span>
                            )}
                          </div>

                          <p className="text-[11px] num-value text-[#475569] dark:text-[#94A3B8] flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                            <span>{formatISOToBR(item.purchaseDate)}</span>
                            {item.cardMask && <span>· Cartão {item.cardMask}</span>}
                            <span>
                              · Parcela {item.currentInstallment}/{item.totalInstallments}
                            </span>
                            {item.isLastInstallment && (
                              <span className="text-[#047857] dark:text-[#10B981] font-semibold">
                                · Última parcela (sem futuras)
                              </span>
                            )}
                            {item.futureInstallmentsToCreate > 0 && (
                              <span className="text-[#0057B8] dark:text-[#3B82F6] font-semibold">
                                · +{item.futureInstallmentsToCreate} futura(s)
                              </span>
                            )}
                            {item.existingFutureCount > 0 && (
                              <span className="text-[#B45309] dark:text-[#F59E0B] font-semibold">
                                · {item.existingFutureCount} futura(s) já existe(m)
                              </span>
                            )}
                            {item.nextInvoiceConfirmed && (
                              <span className="text-[#047857] dark:text-[#10B981] font-semibold">
                                · Confirmada na Próxima fatura
                              </span>
                            )}
                          </p>

                          {item.isDuplicate && item.duplicateMatchSummary && (
                            <p className="text-[11px] text-[#B45309] dark:text-[#F59E0B]">
                              {item.duplicateMatchSummary}
                            </p>
                          )}

                          <div className="pt-1 flex items-center gap-2">
                            <span className="text-[10px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                              Categoria:
                            </span>
                            <select
                              value={item.expenseCategory}
                              onChange={(e) =>
                                updateParsedItemCategory(
                                  item.tempId,
                                  e.target.value as ExpenseCategory
                                )
                              }
                              aria-label={`Categoria de ${item.description}`}
                              className="px-2 py-1 rounded-lg border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-[11px] font-semibold text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:ring-1 focus:ring-[#0057B8]"
                            >
                              {EXPENSE_CATEGORIES.map((cat) => (
                                <option key={cat} value={cat}>
                                  {cat}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <span className="text-xs sm:text-sm num-value font-semibold text-[#0F172A] dark:text-[#F8FAFC] shrink-0 pt-1">
                          {item.category === 'credito_pagamento' ? '−' : ''}
                          {formatMoney(item.installmentAmount, hideValues)}
                        </span>
                      </li>
                    );
                  })
                )}
              </ul>

              {/* Banco Inter "Próxima fatura" Reference-Only Audit Box */}
              {parseMeta && parseMeta.nextInvoiceReference.length > 0 && (
                <div className="p-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                      Seção &ldquo;Próxima fatura&rdquo; ({parseMeta.nextInvoiceReference.length}{' '}
                      item(ns) — apenas conferência)
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowNextInvoiceRef((v) => !v)}
                      className="text-[11px] font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:underline"
                    >
                      {showNextInvoiceRef ? 'Ocultar' : 'Ver itens'}
                    </button>
                  </div>
                  <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                    Usada somente para validar parcelas futuras sem importar como compra do mês
                    atual. {importAudit.nextInvoiceConfirmedCount} parcela(s) futura(s)
                    confirmada(s).
                  </p>
                  {showNextInvoiceRef && (
                    <ul className="pt-2 border-t border-[#E2E8F0] dark:border-[#243044] space-y-1 max-h-36 overflow-y-auto text-[11px] num-value text-[#475569] dark:text-[#94A3B8]">
                      {parseMeta.nextInvoiceReference.map((ref, idx) => (
                        <li key={`${ref.normalizedDescription}-${idx}`} className="flex justify-between gap-2">
                          <span className="truncate">
                            {ref.description} ({ref.installmentNumber}/{ref.totalInstallments})
                          </span>
                          <span className="font-semibold text-[#0F172A] dark:text-[#F8FAFC] shrink-0">
                            {formatMoney(ref.amount, hideValues)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {/* PRE-SAVE AUDIT PANEL (PAINEL DE CONFERÊNCIA ANTES DE SALVAR) */}
              <div className="p-4 rounded-2xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#334155] space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-[#0F172A] dark:text-[#F8FAFC]">
                    Painel de conferência antes de gravar
                  </h3>
                  <span className="text-xs num-value font-semibold text-[#0057B8] dark:text-[#3B82F6]">
                    {importAudit.estimatedGeneratedRows} linha(s) em Lancamentos_Contas
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="p-3 rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044]">
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                      Compras selecionadas
                    </p>
                    <p className="mt-1 text-sm font-semibold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(importAudit.selectedPurchasesSum, hideValues)}
                    </p>
                    {importAudit.selectedFeesSum > 0 && (
                      <p className="text-[10px] num-value text-[#6D28D9] dark:text-[#A78BFA] mt-0.5">
                        + {formatMoney(importAudit.selectedFeesSum, hideValues)} tarifas
                      </p>
                    )}
                  </div>

                  <div className="p-3 rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044]">
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                      Créditos/Pagtos ignorados
                    </p>
                    <p className="mt-1 text-sm font-semibold num-value text-[#047857] dark:text-[#10B981]">
                      {formatMoney(importAudit.ignoredCreditsSum, hideValues)}
                    </p>
                    <p className="text-[10px] num-value text-[#475569] dark:text-[#94A3B8] mt-0.5">
                      {importAudit.ignoredCreditsCount} item(ns) fora das compras
                    </p>
                  </div>

                  <div className="p-3 rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044]">
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                      Parcelas futuras novas
                    </p>
                    <p className="mt-1 text-sm font-semibold num-value text-[#0057B8] dark:text-[#3B82F6]">
                      {importAudit.futureInstallmentsCount} parc. (
                      {formatMoney(importAudit.futureInstallmentsSum, hideValues)})
                    </p>
                    {importAudit.existingFutureSkippedCount > 0 && (
                      <p className="text-[10px] num-value text-[#B45309] dark:text-[#F59E0B] mt-0.5">
                        {importAudit.existingFutureSkippedCount} já existente(s) pulada(s)
                      </p>
                    )}
                  </div>

                  <div className="p-3 rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044]">
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                      Diferença vs. Total PDF
                    </p>
                    {importAudit.diffVsPdf !== null ? (
                      <>
                        <p
                          className={`mt-1 text-sm font-semibold num-value ${
                            Math.abs(importAudit.diffVsPdf) <= 0.05
                              ? 'text-[#047857] dark:text-[#10B981]'
                              : 'text-[#B45309] dark:text-[#F59E0B]'
                          }`}
                        >
                          {Math.abs(importAudit.diffVsPdf) <= 0.05 ? (
                            <span className="inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Bate exato
                            </span>
                          ) : (
                            `${importAudit.diffVsPdf > 0 ? '+' : ''}${formatMoney(importAudit.diffVsPdf, hideValues)}`
                          )}
                        </p>
                        <p className="text-[10px] num-value text-[#475569] dark:text-[#94A3B8] mt-0.5">
                          PDF: {formatMoney(importAudit.pdfTotal, hideValues)}
                        </p>
                      </>
                    ) : (
                      <p className="mt-1 text-xs text-[#475569] dark:text-[#94A3B8]">
                        Informe abaixo p/ conferir
                      </p>
                    )}
                  </div>
                </div>

                {/* Editable PDF Total reference input */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E8F0] dark:border-[#243044]">
                  <label className="text-xs font-medium text-[#475569] dark:text-[#94A3B8]">
                    Total da fatura no PDF (R$) para conferência:
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="Ex: 3.420,50"
                    value={statementTotalInput}
                    onChange={(e) => setStatementTotalInput(e.target.value)}
                    className="w-36 px-3 py-1.5 min-h-[36px] rounded-lg border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-xs font-semibold num-value text-right text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                </div>
              </div>

              {/* Explicit Master Confirmation if user manually checked any Duplicate row */}
              {importAudit.selectedDuplicatesCount > 0 && (
                <div className="p-3.5 rounded-xl bg-[#B91C1C]/10 dark:bg-[#EF4444]/12 border border-[#B91C1C]/35 dark:border-[#EF4444]/35 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-[#B91C1C] dark:text-[#EF4444]">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      Atenção: {importAudit.selectedDuplicatesCount} item(ns) selecionado(s) já
                      existe(m) em Lancamentos_Contas
                    </span>
                  </div>
                  <label className="flex items-start gap-2.5 text-xs text-[#0F172A] dark:text-[#F8FAFC] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmForceDuplicates}
                      onChange={(e) => setConfirmForceDuplicates(e.target.checked)}
                      className="w-4 h-4 mt-0.5 rounded accent-[#B91C1C] shrink-0"
                    />
                    <span>
                      Confirmo como Master que revisei a duplicidade e desejo forçar a importação
                      dessas linhas marcadas.
                    </span>
                  </label>
                </div>
              )}

              {/* STICKY COMPACT DYNAMIC SUM BAR (conferência de soma em tempo real) */}
              <div className="sticky bottom-2 z-20 p-3 rounded-2xl bg-[#0F172A] dark:bg-[#1E293B] text-white shadow-lg border border-[#334155] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-bold num-value">
                      {importAudit.selectedCount} item(ns) •{' '}
                      {formatMoney(
                        importAudit.selectedPurchasesSum + importAudit.selectedFeesSum,
                        hideValues
                      )}
                    </span>
                    {importAudit.futureInstallmentsCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-white/15 text-[10px] font-semibold num-value">
                        +{importAudit.futureInstallmentsCount} futura(s)
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <label className="text-[11px] text-slate-300 shrink-0">Total fatura:</label>
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder="0,00"
                      value={statementTotalInput}
                      onChange={(e) => setStatementTotalInput(e.target.value)}
                      className="w-28 px-2 py-1 min-h-[32px] rounded-lg bg-white/10 border border-white/20 text-xs font-semibold num-value text-right text-white placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-white/50"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/15">
                  <div className="text-[11px] num-value">
                    {importAudit.diffVsPdf !== null ? (
                      <span
                        className={`inline-flex items-center gap-1 font-bold ${
                          Math.abs(importAudit.diffVsPdf) <= 0.05
                            ? 'text-[#34D399]'
                            : Math.abs(importAudit.diffVsPdf) <= 25
                              ? 'text-[#FBBF24]'
                              : 'text-[#F87171]'
                        }`}
                      >
                        {Math.abs(importAudit.diffVsPdf) <= 0.05 ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Diferença: R$ 0,00 (bate exato)
                          </>
                        ) : (
                          <>
                            Diferença: {importAudit.diffVsPdf > 0 ? '+' : ''}
                            {formatMoney(importAudit.diffVsPdf, hideValues)}
                          </>
                        )}
                      </span>
                    ) : (
                      <span className="text-slate-300">
                        Informe o total da fatura para conferir diferença
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleConfirmImport}
                    disabled={
                      importAudit.selectedCount === 0 ||
                      (importAudit.selectedDuplicatesCount > 0 && !confirmForceDuplicates)
                    }
                    className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#10B981] hover:bg-[#059669] text-[#0B0F17] text-xs font-bold transition-colors disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      Confirmar importação completa ({importAudit.estimatedGeneratedRows})
                    </span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
