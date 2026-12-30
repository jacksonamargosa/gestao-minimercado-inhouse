import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  CheckCircle2,
  ClipboardPaste,
  CloudOff,
  CreditCard,
  FileSpreadsheet,
  Loader2,
  Lock,
  Mic,
  MicOff,
  PenLine,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Store,
  Trash2,
  Upload,
  Wallet,
  Zap,
} from 'lucide-react';
import type {
  EvandroNatureza,
  FinanceTransaction,
  LancamentoOrigem,
  LocalFinanceDB,
  MainTab,
  RecurringExpenseRule,
  UserRole,
} from '../types/finance';
import {
  computeEvandroAccountSummary,
  createBillOrPixTransactions,
  createCardPurchaseTransactions,
  createEvandroPixSettlementTransaction,
  getActiveCards,
  getCardCycle,
  getCategories,
  getEffectiveTransactionsForCompetencia,
  isCycleLocked,
} from '../storage/localDb';
import {
  addMonthsToCompetencia,
  formatCompetenciaLong,
  formatCompetenciaShort,
  formatISOToBR,
  formatMoney,
  getTodayISO,
  parseBRL,
} from '../utils/format';
import {
  BATCH_PAYMENT_OPTIONS,
  buildChaveNormalizada,
  buildInstallmentProjectionPreview,
  isNonCardPaymentOption,
  parseBankSmsText,
  parsePastedSpreadsheetQuickEntries,
  parseReceiptTextQuickEntry,
  parseSpreadsheetFileQuickEntries,
  parseVoiceQuickEntry,
  QUICK_PAYMENT_OPTIONS,
  recognizeWholesaleMerchant,
  RECURRING_PURCHASE_SHORTCUTS,
  WHOLESALE_SHORTCUTS,
  type QuickEntryDraft,
  type QuickEntryMode,
  type QuickPaymentOption,
  type RecognitionConfidence,
} from '../utils/quickEntryEngine';
import { buildCsvIdempotencyKey } from '../utils/invoiceParser';
import { getTransactionOriginDisplayBadge } from '../utils/rolePermissions';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike extends Event {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: Event & { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface OfflineQuickDraftItem {
  id: string;
  createdAt: string;
  description: string;
  totalAmount: number;
  competencia: string;
  transactions: FinanceTransaction[];
  successMessage: string;
}

const OFFLINE_DRAFTS_STORAGE_KEY = 'inhouse_offline_quick_drafts_v1';

function readOfflineQuickDrafts(): OfflineQuickDraftItem[] {
  try {
    const raw = window.localStorage.getItem(OFFLINE_DRAFTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineQuickDraftItem[]) : [];
  } catch {
    return [];
  }
}

function writeOfflineQuickDrafts(items: OfflineQuickDraftItem[]): void {
  try {
    window.localStorage.setItem(OFFLINE_DRAFTS_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // ignore quota errors
  }
}

function isoDayDistance(a: string, b: string): number {
  const ma = /^(\d{4})-(\d{2})-(\d{2})$/.exec(a || '');
  const mb = /^(\d{4})-(\d{2})-(\d{2})$/.exec(b || '');
  if (!ma || !mb) return 999;
  const ta = Date.UTC(Number(ma[1]), Number(ma[2]) - 1, Number(ma[3]));
  const tb = Date.UTC(Number(mb[1]), Number(mb[2]) - 1, Number(mb[3]));
  return Math.abs(Math.round((ta - tb) / 86400000));
}

interface LancamentoRapidoTabProps {
  db: LocalFinanceDB;
  effectiveRole: UserRole;
  currentUserEmail: string;
  selectedCompetencia: string;
  onChangeCompetencia: (comp: string) => void;
  hideValues: boolean;
  isOnline?: boolean;
  onRequestAddTransactions: (
    txs: FinanceTransaction[],
    recurringRule?: RecurringExpenseRule,
    successMessage?: string,
    replaceTransactionIds?: string[]
  ) => void;
  onNavigateTab: (tab: MainTab) => void;
  onNotify: (msg: string, tone?: 'success' | 'warning') => void;
}

const INPUT_MODES: Array<{
  id: QuickEntryMode;
  label: string;
  shortLabel: string;
  icon: typeof PenLine;
  hint: string;
}> = [
  {
    id: 'voz',
    label: 'Voz (PT-BR)',
    shortLabel: 'Voz',
    icon: Mic,
    hint: 'Fale naturalmente: "Atacadão 450 reais em 3 vezes no cartão Atacadão hoje"',
  },
  {
    id: 'manual',
    label: 'Manual',
    shortLabel: 'Manual',
    icon: PenLine,
    hint: 'Toque no atacado, informe valor, parcelas e meio de pagamento',
  },
  {
    id: 'sms',
    label: 'Colar SMS',
    shortLabel: 'SMS',
    icon: ClipboardPaste,
    hint: 'Cole o alerta SMS/push do banco ou cartão para preencher automaticamente',
  },
  {
    id: 'foto',
    label: 'Foto (Cupom/Nota)',
    shortLabel: 'Foto',
    icon: Camera,
    hint: 'Anexe foto do cupom fiscal e cole/ajuste os dados para conferência rápida',
  },
  {
    id: 'planilha',
    label: 'Planilha',
    shortLabel: 'Planilha',
    icon: FileSpreadsheet,
    hint: 'Cole linhas do Excel/Google Sheets ou envie arquivo CSV/XLSX em lote',
  },
];


function getConfidenceStyle(confidence: RecognitionConfidence): {
  label: string;
  classes: string;
} {
  if (confidence === 'alta') {
    return {
      label: 'Confiança alta',
      classes:
        'bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399] border-[#047857]/25',
    };
  }
  if (confidence === 'media') {
    return {
      label: 'Confiança média — confirmar',
      classes:
        'bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FCD34D] border-[#B45309]/30',
    };
  }
  return {
    label: 'Confiança baixa — conferir tudo',
    classes:
      'bg-[#FEE2E2] dark:bg-[#EF4444]/15 text-[#B91C1C] dark:text-[#FCA5A5] border-[#DC2626]/30',
  };
}

export function LancamentoRapidoTab({
  db,
  effectiveRole,
  currentUserEmail,
  selectedCompetencia,
  onChangeCompetencia,
  hideValues,
  isOnline: isOnlineProp,
  onRequestAddTransactions,
  onNavigateTab,
  onNotify,
}: LancamentoRapidoTabProps) {
  const isOnline =
    typeof isOnlineProp === 'boolean'
      ? isOnlineProp
      : typeof navigator !== 'undefined'
        ? navigator.onLine
        : true;
  const isMaster = effectiveRole === 'master';
  const activeCards = useMemo(() => getActiveCards(db), [db]);
  const categories = useMemo(() => getCategories(db), [db]);
  const cycleLocked = useMemo(
    () => isCycleLocked(db, selectedCompetencia),
    [db, selectedCompetencia]
  );
  const nextOpenCompetencia = useMemo(() => {
    for (let i = 0; i <= 24; i += 1) {
      const candidate = addMonthsToCompetencia(selectedCompetencia, i);
      if (!isCycleLocked(db, candidate)) return candidate;
    }
    return addMonthsToCompetencia(selectedCompetencia, 1);
  }, [db, selectedCompetencia]);

  const evandroSummary = useMemo(
    () => computeEvandroAccountSummary(db, selectedCompetencia),
    [db, selectedCompetencia]
  );

  // Mode state
  const [mode, setMode] = useState<QuickEntryMode>('manual');

  // Core form fields
  const [description, setDescription] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [amountMode, setAmountMode] = useState<'total' | 'parcela'>('total');
  const [totalInstallments, setTotalInstallments] = useState(1);
  const [purchaseDate, setPurchaseDate] = useState(() => {
    const today = getTodayISO();
    return today.startsWith(selectedCompetencia) ? today : `${selectedCompetencia}-05`;
  });
  const [paymentChannel, setPaymentChannel] = useState<QuickPaymentOption>(() =>
    isMaster ? 'Banco Inter' : 'Cartão Evandro'
  );
  const [cardMask, setCardMask] = useState('');
  const [category, setCategory] = useState('Compras de Reposição');
  const [subcategory, setSubcategory] = useState('Atacado / Reposição');
  const [note, setNote] = useState('');
  const [evandroNatureza, setEvandroNatureza] = useState<EvandroNatureza>(
    'custo_operacional_evandro'
  );
  const [pixReembolsoInput, setPixReembolsoInput] = useState('');
  const [pixProLaboreInput, setPixProLaboreInput] = useState('');

  // Mandatory 3-essential-fields visual confirmation state
  const [antiShockConfirmed, setAntiShockConfirmed] = useState(false);

  // Voice mode state
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceTranscript, setVoiceTranscript] = useState('');
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  // SMS mode state
  const [smsRawText, setSmsRawText] = useState('');

  // Photo / receipt mode state (with optional client-side OCR via tesseract.js)
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [photoFileName, setPhotoFileName] = useState('');
  const [photoFileObj, setPhotoFileObj] = useState<File | null>(null);
  const [receiptRawText, setReceiptRawText] = useState('');
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrProgress, setOcrProgress] = useState(0);

  // Offline drafts queue (localStorage)
  const [offlineDrafts, setOfflineDrafts] = useState<OfflineQuickDraftItem[]>(() =>
    readOfflineQuickDrafts()
  );

  // Spreadsheet batch mode state
  const [sheetPasteText, setSheetPasteText] = useState('');
  const [sheetDrafts, setSheetDrafts] = useState<QuickEntryDraft[]>([]);
  const [sheetSelectedIdx, setSheetSelectedIdx] = useState<Record<number, boolean>>({});
  const [sheetConfirmed, setSheetConfirmed] = useState(false);
  const [sheetFallbackPayment, setSheetFallbackPayment] = useState<QuickPaymentOption>(() =>
    isMaster ? 'Cartão Atacadão' : 'Cartão Evandro'
  );
  const [sheetBulkPayment, setSheetBulkPayment] = useState<QuickPaymentOption>('Cartão Atacadão');

  const existingBatchIdempotencyKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const tx of db.transactions) {
      keys.add(
        buildCsvIdempotencyKey({
          purchaseDate: tx.purchaseDate,
          description: tx.description,
          installmentNumber: tx.installmentNumber || 1,
          totalInstallments: tx.totalInstallments || 1,
          amount: tx.amount,
          cycleRef: tx.competencia,
        })
      );
      if (tx.antiDuplicateKey) keys.add(tx.antiDuplicateKey);
    }
    return keys;
  }, [db.transactions]);

  const sheetDuplicateMeta = useMemo(() => {
    const seenInBatch = new Set<string>();
    return sheetDrafts.map((row) => {
      const k = Math.max(1, row.currentInstallment || 1);
      const n = Math.max(k, row.totalInstallments || 1);
      const cycleRef = row.cycleRef || selectedCompetencia || row.purchaseDate.slice(0, 7);
      const key =
        row.idempotencyKey ||
        buildCsvIdempotencyKey({
          purchaseDate: row.purchaseDate,
          description: row.rawMerchant || row.description,
          installmentNumber: k,
          totalInstallments: n,
          amount: row.amount || 0,
          cycleRef,
        });
      const canonicalKey = buildCsvIdempotencyKey({
        purchaseDate: row.purchaseDate,
        description: row.description,
        installmentNumber: k,
        totalInstallments: n,
        amount: row.amount || 0,
        cycleRef,
      });
      if (existingBatchIdempotencyKeys.has(key) || existingBatchIdempotencyKeys.has(canonicalKey)) {
        return { isDuplicate: true, reason: 'Já lançado no ciclo', key };
      }
      if (seenInBatch.has(key) || seenInBatch.has(canonicalKey)) {
        return { isDuplicate: true, reason: 'Repetido no lote', key };
      }
      seenInBatch.add(key);
      seenInBatch.add(canonicalKey);
      return { isDuplicate: false, reason: '', key };
    });
  }, [sheetDrafts, existingBatchIdempotencyKeys, selectedCompetencia]);

  const sheetDuplicateCount = useMemo(
    () => sheetDuplicateMeta.filter((m) => m.isDuplicate).length,
    [sheetDuplicateMeta]
  );

  // Enforce Evandro limited role defaults cleanly
  useEffect(() => {
    if (!isMaster) {
      setPaymentChannel('Cartão Evandro');
      setEvandroNatureza('custo_operacional_evandro');
    }
  }, [isMaster]);

  // Sync default date when switching cycle
  useEffect(() => {
    const today = getTodayISO();
    setPurchaseDate((prev) =>
      prev.startsWith(selectedCompetencia)
        ? prev
        : today.startsWith(selectedCompetencia)
          ? today
          : `${selectedCompetencia}-05`
    );
  }, [selectedCompetencia]);

  // Pre-fill Pix settlement fields when switching to Liquidação Pix Evandro
  useEffect(() => {
    if (evandroNatureza === 'liquidacao_pix_evandro' && paymentChannel === 'Pix') {
      if (!pixReembolsoInput && evandroSummary.reembolsoCartaoOperacional > 0) {
        setPixReembolsoInput(
          evandroSummary.reembolsoCartaoOperacional.toFixed(2).replace('.', ',')
        );
      }
      if (!pixProLaboreInput && evandroSummary.proLaboreReferenciaCiclo > 0) {
        setPixProLaboreInput(
          evandroSummary.proLaboreReferenciaCiclo.toFixed(2).replace('.', ',')
        );
      }
    }
  }, [
    evandroNatureza,
    paymentChannel,
    evandroSummary.reembolsoCartaoOperacional,
    evandroSummary.proLaboreReferenciaCiclo,
    pixReembolsoInput,
    pixProLaboreInput,
  ]);

  // Clean up object URL on unmount
  useEffect(() => {
    return () => {
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
    };
  }, [photoPreviewUrl]);

  const recognition = useMemo(
    () => recognizeWholesaleMerchant(description),
    [description]
  );

  const isCardPayment = paymentChannel !== 'Pix';
  const isEvandroSettlementMode =
    isMaster && paymentChannel === 'Pix' && evandroNatureza === 'liquidacao_pix_evandro';
  const isEvandroProLaboreMode =
    isMaster && evandroNatureza === 'pro_labore_evandro';

  const parsedAmount = useMemo(() => {
    if (isEvandroSettlementMode) {
      const reemb = parseBRL(pixReembolsoInput);
      const pro = parseBRL(pixProLaboreInput);
      return Number((reemb + pro).toFixed(2));
    }
    return parseBRL(amountInput);
  }, [amountInput, isEvandroSettlementMode, pixReembolsoInput, pixProLaboreInput]);

  const activeCardCycle = useMemo(() => {
    if (!isCardPayment) return { closingDay: 10, dueDay: 20 };
    return getCardCycle(db, paymentChannel);
  }, [db, isCardPayment, paymentChannel]);

  const projectionPreview = useMemo(
    () =>
      buildInstallmentProjectionPreview({
        amountMode,
        inputAmount: parsedAmount,
        totalInstallments: isCardPayment ? totalInstallments : 1,
        purchaseDate,
        closingDay: activeCardCycle.closingDay,
        activeCompetencia: selectedCompetencia,
        isCard: isCardPayment,
      }),
    [
      amountMode,
      parsedAmount,
      isCardPayment,
      totalInstallments,
      purchaseDate,
      activeCardCycle.closingDay,
      selectedCompetencia,
    ]
  );

  const targetFirstCycleLocked = useMemo(
    () => isCycleLocked(db, projectionPreview.firstCompetencia),
    [db, projectionPreview.firstCompetencia]
  );

  // Auto-flush offline drafts when connection returns
  const flushOfflineDrafts = (manualTrigger = false) => {
    const current = readOfflineQuickDrafts();
    if (current.length === 0) return;
    const readyTxs: FinanceTransaction[] = [];
    const remaining: OfflineQuickDraftItem[] = [];

    for (const draft of current) {
      const allowed = draft.transactions.filter((tx) => !isCycleLocked(db, tx.competencia));
      if (allowed.length > 0) {
        readyTxs.push(...allowed);
      } else {
        remaining.push(draft);
      }
    }

    if (readyTxs.length > 0) {
      writeOfflineQuickDrafts(remaining);
      setOfflineDrafts(remaining);
      onRequestAddTransactions(
        readyTxs,
        undefined,
        `${readyTxs.length} rascunho(s) offline sincronizado(s) automaticamente.`
      );
    } else if (manualTrigger && remaining.length > 0) {
      onNotify(
        'Os rascunhos pendentes apontam para ciclos Travados. Selecione um ciclo aberto.',
        'warning'
      );
    }
  };

  useEffect(() => {
    if (isOnline && offlineDrafts.length > 0) {
      flushOfflineDrafts(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline]);

  const handleRemoveOfflineDraft = (draftId: string) => {
    const next = offlineDrafts.filter((d) => d.id !== draftId);
    writeOfflineQuickDrafts(next);
    setOfflineDrafts(next);
    onNotify('Rascunho offline removido.');
  };

  const handleJumpToNextOpenCycle = () => {
    onChangeCompetencia(nextOpenCompetencia);
    const today = getTodayISO();
    setPurchaseDate(
      today.startsWith(nextOpenCompetencia) ? today : `${nextOpenCompetencia}-05`
    );
    onNotify(`Ciclo alterado para ${formatCompetenciaShort(nextOpenCompetencia)} (Aberto).`);
  };

  // Discreet live check for similar entries (same cycle, similar amount ±R$ 0,50 & date ±2d)
  const similarCycleDuplicates = useMemo(() => {
    if (isEvandroSettlementMode || parsedAmount <= 0) return [];
    const targetComp = projectionPreview.firstCompetencia || selectedCompetencia;
    const expectedParcelAmount =
      projectionPreview.rows[0]?.amount && projectionPreview.rows[0].amount > 0
        ? projectionPreview.rows[0].amount
        : parsedAmount;

    return getEffectiveTransactionsForCompetencia(db, targetComp)
      .filter((tx) => {
        if (tx.flowClassification === 'nao_saida' || tx.isPartnerAdvance) return false;
        const amountDiffParcel = Math.abs(Math.abs(tx.amount) - expectedParcelAmount);
        const amountDiffTotal = Math.abs(Math.abs(tx.amount) - parsedAmount);
        const closeAmount = amountDiffParcel <= 0.5 || amountDiffTotal <= 0.5;
        if (!closeAmount) return false;
        const dayDiff = isoDayDistance(tx.purchaseDate, purchaseDate);
        return dayDiff <= 2;
      })
      .slice(0, 3);
  }, [
    db,
    isEvandroSettlementMode,
    parsedAmount,
    projectionPreview.firstCompetencia,
    projectionPreview.rows,
    purchaseDate,
    selectedCompetencia,
  ]);

  // Mandatory visual confirmation of the 3 essential fields (Estabelecimento, Valor, Data)
  const needsAntiShockConfirmation = useMemo(() => {
    if (isEvandroSettlementMode) return false;
    return description.trim().length > 0 && parsedAmount > 0;
  }, [isEvandroSettlementMode, description, parsedAmount]);

  // Reset confirmation whenever key values change
  useEffect(() => {
    setAntiShockConfirmed(false);
  }, [description, amountInput, amountMode, totalInstallments, purchaseDate, paymentChannel]);

  const applyDraftToForm = (draft: QuickEntryDraft) => {
    setDescription(draft.description);
    if (draft.amount !== null && draft.amount > 0) {
      setAmountInput(draft.amount.toFixed(2).replace('.', ','));
    }
    setAmountMode(draft.amountMode);
    setTotalInstallments(draft.totalInstallments);
    setPurchaseDate(draft.purchaseDate);
    if (isMaster) {
      setPaymentChannel(draft.paymentChannel);
      if (draft.evandroNatureza) {
        setEvandroNatureza(draft.evandroNatureza);
      }
    } else {
      setPaymentChannel('Cartão Evandro');
      setEvandroNatureza('custo_operacional_evandro');
    }
    if (draft.cardMask) setCardMask(draft.cardMask);
    setCategory(draft.category);
    setSubcategory(draft.subcategory);
    if (draft.note) setNote(draft.note);
  };

  const handleWholesaleChipClick = (shortcutId: string) => {
    const found =
      WHOLESALE_SHORTCUTS.find((s) => s.id === shortcutId) ||
      RECURRING_PURCHASE_SHORTCUTS.find((s) => s.id === shortcutId);
    if (!found) return;
    setDescription(found.canonicalSupplier);
    setCategory(found.defaultCategory);
    setSubcategory(found.defaultSubcategory);
    if (isMaster && found.defaultPaymentHint && !isEvandroSettlementMode && !isEvandroProLaboreMode) {
      setPaymentChannel(found.defaultPaymentHint);
    }
  };

  const handlePaymentChipClick = (opt: QuickPaymentOption) => {
    if (!isMaster && opt !== 'Cartão Evandro') {
      onNotify(
        'No perfil Evandro, os lançamentos são registrados no Cartão Evandro como Pendente conferência.',
        'warning'
      );
      return;
    }
    setPaymentChannel(opt);
    if (opt === 'Pix') {
      setTotalInstallments(1);
      setAmountMode('total');
      if (evandroNatureza === 'custo_operacional_evandro') {
        setEvandroNatureza('custo_operacional_evandro');
      }
    } else if (opt === 'Cartão Evandro') {
      setEvandroNatureza('custo_operacional_evandro');
    } else {
      setEvandroNatureza('custo_operacional_evandro');
    }
  };

  // Web Speech API (PT-BR)
  const toggleVoiceCapture = () => {
    if (voiceListening) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      setVoiceListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechCtor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechCtor) {
      onNotify(
        'Seu navegador não suporta ditado direto. Digite ou cole a frase no campo de voz abaixo e clique em Interpretar.',
        'warning'
      );
      return;
    }

    try {
      const rec = new SpeechCtor();
      rec.lang = 'pt-BR';
      rec.continuous = false;
      rec.interimResults = true;
      rec.onresult = (event) => {
        let full = '';
        for (let i = 0; i < event.results.length; i += 1) {
          full += event.results[i]?.[0]?.transcript || '';
        }
        setVoiceTranscript(full.trim());
        const last = event.results[event.results.length - 1];
        if (last?.isFinal && full.trim()) {
          const parsed = parseVoiceQuickEntry(
            full.trim(),
            activeCards,
            categories,
            isMaster ? paymentChannel : 'Cartão Evandro'
          );
          applyDraftToForm(parsed);
        }
      };
      rec.onerror = () => {
        setVoiceListening(false);
        onNotify('Não foi possível capturar áudio. Você pode digitar a frase abaixo.', 'warning');
      };
      rec.onend = () => {
        setVoiceListening(false);
      };
      recognitionRef.current = rec;
      rec.start();
      setVoiceListening(true);
    } catch {
      setVoiceListening(false);
      onNotify('Erro ao iniciar microfone. Use o campo de texto de voz abaixo.', 'warning');
    }
  };

  const handleInterpretVoiceText = () => {
    if (!voiceTranscript.trim()) {
      onNotify('Digite ou dite uma frase para interpretar.', 'warning');
      return;
    }
    const parsed = parseVoiceQuickEntry(
      voiceTranscript,
      activeCards,
      categories,
      isMaster ? paymentChannel : 'Cartão Evandro'
    );
    applyDraftToForm(parsed);
    onNotify(
      `Voz interpretada: ${parsed.description} · ${parsed.amount ? formatMoney(parsed.amount, hideValues) : 'informe valor'} (${parsed.totalInstallments}x).`
    );
  };

  const handleInterpretSms = () => {
    if (!smsRawText.trim()) {
      onNotify('Cole o texto do SMS bancário para extrair os campos.', 'warning');
      return;
    }
    const parsed = parseBankSmsText(
      smsRawText,
      isMaster ? paymentChannel : 'Cartão Evandro'
    );
    applyDraftToForm(parsed);
    onNotify(
      `SMS lido: ${parsed.description} · ${parsed.amount ? formatMoney(parsed.amount, hideValues) : 'confirme valor'} (${parsed.paymentChannel}).`
    );
  };

  const runLocalReceiptOcr = async (file: File) => {
    setOcrLoading(true);
    setOcrProgress(10);
    try {
      const tesseractMod = await import('tesseract.js');
      const recognizeFn =
        tesseractMod.recognize ||
        (tesseractMod.default as { recognize?: typeof tesseractMod.recognize } | undefined)?.recognize;
      if (!recognizeFn) {
        throw new Error('OCR indisponível neste navegador.');
      }
      const res = await recognizeFn(file, 'por', {
        logger: (m: { status?: string; progress?: number }) => {
          if (m.status === 'recognizing text' && typeof m.progress === 'number') {
            setOcrProgress(Math.max(15, Math.min(98, Math.round(m.progress * 100))));
          }
        },
      });
      const extractedText = (res?.data?.text || '').trim();
      if (!extractedText) {
        onNotify(
          'Não foi possível ler o texto da foto. Preencha estabelecimento, valor e data manualmente.',
          'warning'
        );
        return;
      }
      setReceiptRawText(extractedText);
      const parsed = parseReceiptTextQuickEntry(
        extractedText,
        file.name,
        isMaster ? paymentChannel : 'Cartão Evandro'
      );
      applyDraftToForm(parsed);
      onNotify(
        `Leitura da nota concluída: ${parsed.description}${parsed.amount ? ` · ${formatMoney(parsed.amount, hideValues)}` : ''}. Confira os 3 campos essenciais antes de salvar.`
      );
    } catch {
      onNotify(
        'Leitura automática não conseguiu extrair a nota. Edite estabelecimento, valor e data manualmente.',
        'warning'
      );
    } finally {
      setOcrLoading(false);
      setOcrProgress(0);
    }
  };

  const handlePhotoUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    const url = URL.createObjectURL(file);
    setPhotoPreviewUrl(url);
    setPhotoFileName(file.name);
    setPhotoFileObj(file);
    const parsed = parseReceiptTextQuickEntry(
      receiptRawText,
      file.name,
      isMaster ? paymentChannel : 'Cartão Evandro'
    );
    applyDraftToForm(parsed);
    onNotify(
      `Foto "${file.name}" carregada. Toque em "Ler nota automaticamente" ou ajuste os campos manualmente.`
    );
  };

  const handleInterpretReceiptText = () => {
    const parsed = parseReceiptTextQuickEntry(
      receiptRawText,
      photoFileName,
      isMaster ? paymentChannel : 'Cartão Evandro'
    );
    applyDraftToForm(parsed);
    onNotify(`Cupom interpretado: ${parsed.description}. Confira valor e data antes de salvar.`);
  };

  const applyParsedBatchDrafts = (drafts: QuickEntryDraft[], sourceLabel: string) => {
    setSheetDrafts(drafts);
    const seen = new Set<string>();
    const sel: Record<number, boolean> = {};
    let dupCount = 0;
    drafts.forEach((d, idx) => {
      const k = Math.max(1, d.currentInstallment || 1);
      const n = Math.max(k, d.totalInstallments || 1);
      const cycleRef = d.cycleRef || selectedCompetencia || d.purchaseDate.slice(0, 7);
      const rawKey =
        d.idempotencyKey ||
        buildCsvIdempotencyKey({
          purchaseDate: d.purchaseDate,
          description: d.rawMerchant || d.description,
          installmentNumber: k,
          totalInstallments: n,
          amount: d.amount || 0,
          cycleRef,
        });
      const canonKey = buildCsvIdempotencyKey({
        purchaseDate: d.purchaseDate,
        description: d.description,
        installmentNumber: k,
        totalInstallments: n,
        amount: d.amount || 0,
        cycleRef,
      });
      const isDup =
        existingBatchIdempotencyKeys.has(rawKey) ||
        existingBatchIdempotencyKeys.has(canonKey) ||
        seen.has(rawKey) ||
        seen.has(canonKey);
      if (isDup) {
        dupCount += 1;
        sel[idx] = false;
      } else {
        seen.add(rawKey);
        seen.add(canonKey);
        sel[idx] = Boolean(d.amount && d.amount > 0);
      }
    });
    setSheetSelectedIdx(sel);
    setSheetConfirmed(false);
    onNotify(
      `${drafts.length} linha(s) lida(s) de ${sourceLabel}${
        dupCount > 0 ? ` (${dupCount} duplicata(s) bloqueada(s) por idempotência)` : ''
      }.`
    );
  };

  const handleParsePastedSheet = () => {
    const drafts = parsePastedSpreadsheetQuickEntries(
      sheetPasteText,
      isMaster ? sheetFallbackPayment : 'Cartão Evandro',
      getTodayISO(),
      selectedCompetencia
    );
    if (drafts.length === 0) {
      onNotify(
        'Nenhuma linha válida encontrada. Use formato: Data; Estabelecimento; Valor; Parcela (k/N); Meio.',
        'warning'
      );
      return;
    }
    applyParsedBatchDrafts(drafts, 'texto colado');
  };

  const handleSheetFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const drafts = parseSpreadsheetFileQuickEntries(
        buffer,
        isMaster ? sheetFallbackPayment : 'Cartão Evandro',
        getTodayISO(),
        file.name,
        selectedCompetencia
      );
      if (drafts.length === 0) {
        onNotify('Arquivo sem linhas reconhecíveis.', 'warning');
        return;
      }
      applyParsedBatchDrafts(drafts, file.name);
    } catch {
      onNotify('Não foi possível ler a planilha. Use CSV ou XLSX padrão.', 'warning');
    } finally {
      e.target.value = '';
    }
  };

  const handleUpdateSheetRowPayment = (idx: number, nextChannel: QuickPaymentOption) => {
    setSheetDrafts((prev) =>
      prev.map((row, rowIdx) =>
        rowIdx === idx
          ? {
              ...row,
              paymentChannel: nextChannel,
              paymentDetected: true,
              evandroNatureza:
                nextChannel === 'Cartão Evandro' ? 'custo_operacional_evandro' : undefined,
            }
          : row
      )
    );
  };

  const handleApplyFallbackToUndetected = (nextFallback: QuickPaymentOption) => {
    setSheetFallbackPayment(nextFallback);
    setSheetDrafts((prev) =>
      prev.map((row) =>
        row.paymentDetected === false
          ? {
              ...row,
              paymentChannel: nextFallback,
              evandroNatureza:
                nextFallback === 'Cartão Evandro' ? 'custo_operacional_evandro' : undefined,
            }
          : row
      )
    );
  };

  const handleApplyBulkPaymentToAll = () => {
    if (!isMaster || sheetDrafts.length === 0) return;
    setSheetDrafts((prev) =>
      prev.map((row) => ({
        ...row,
        paymentChannel: sheetBulkPayment,
        paymentDetected: true,
        evandroNatureza:
          sheetBulkPayment === 'Cartão Evandro' ? 'custo_operacional_evandro' : undefined,
      }))
    );
    const label =
      BATCH_PAYMENT_OPTIONS.find((o) => o.id === sheetBulkPayment)?.label || sheetBulkPayment;
    onNotify(`Meio "${label}" aplicado a todas as ${sheetDrafts.length} linha(s) da prévia.`);
  };

  const handleSaveSheetBatch = () => {
    if (cycleLocked) {
      onNotify(
        `Ciclo ${formatCompetenciaShort(selectedCompetencia)} está Travado. Nenhuma inclusão permitida.`,
        'warning'
      );
      return;
    }
    const chosenWithMeta = sheetDrafts
      .map((draft, idx) => ({ draft, idx, dup: sheetDuplicateMeta[idx] }))
      .filter(
        ({ draft, idx, dup }) =>
          sheetSelectedIdx[idx] && draft.amount && draft.amount > 0 && !dup?.isDuplicate
      );
    if (chosenWithMeta.length === 0) {
      onNotify(
        'Selecione ao menos uma linha válida e não duplicada para gravar.',
        'warning'
      );
      return;
    }
    if (!sheetConfirmed) {
      onNotify(
        'Confirme os valores, datas, meios e parcelas (k/N) do lote no checkbox anti-choque antes de salvar.',
        'warning'
      );
      return;
    }

    const toAdd: FinanceTransaction[] = [];
    const batchSeenKeys = new Set<string>(existingBatchIdempotencyKeys);
    let skippedDuplicates = 0;

    for (const { draft: item, dup } of chosenWithMeta) {
      const channel: QuickPaymentOption = isMaster ? item.paymentChannel : 'Cartão Evandro';
      const resolvedOrigem: LancamentoOrigem = isMaster ? 'planilha' : 'operador_evandro';
      const evStatus = !isMaster ? 'pendente_conferencia' : undefined;
      const startInst = Math.max(1, item.currentInstallment || 1);
      const totalInst = Math.max(startInst, item.totalInstallments || 1);
      const idempKey = dup?.key || item.idempotencyKey;

      if (idempKey && batchSeenKeys.has(idempKey)) {
        skippedDuplicates += 1;
        continue;
      }
      if (idempKey) batchSeenKeys.add(idempKey);

      if (isNonCardPaymentOption(channel)) {
        const comp = item.cycleRef || item.purchaseDate.slice(0, 7);
        if (isCycleLocked(db, comp)) continue;
        const { transactions } = createBillOrPixTransactions({
          description: item.description,
          paymentMethod: channel as 'Pix' | 'Dinheiro' | 'Débito',
          amount: item.amount || 0,
          dueDate: item.purchaseDate,
          purchaseDate: item.purchaseDate,
          totalInstallments: 1,
          forcedCompetencia: comp,
          category: item.category,
          subcategory: item.subcategory,
          note: item.note,
          isRecurring: false,
          createdBy: currentUserEmail,
        });
        transactions.forEach((tx) => {
          toAdd.push({
            ...tx,
            origem: resolvedOrigem,
            antiDuplicateKey: idempKey || tx.antiDuplicateKey,
            chaveNormalizada: buildChaveNormalizada({
              competencia: tx.competencia,
              paymentOrCard: channel,
              purchaseDate: tx.purchaseDate,
              amount: tx.amount,
              installmentNumber: 1,
              totalInstallments: 1,
              description: tx.description,
            }),
          });
        });
      } else {
        const cycle = getCardCycle(db, channel);
        const targetComp =
          item.cycleRef && /^\d{4}-\d{2}$/.test(item.cycleRef)
            ? item.cycleRef
            : buildInstallmentProjectionPreview({
                amountMode: item.amountMode,
                inputAmount: item.amount || 0,
                totalInstallments: totalInst,
                purchaseDate: item.purchaseDate,
                closingDay: cycle.closingDay,
                activeCompetencia: selectedCompetencia,
                isCard: true,
              }).firstCompetencia;
        if (isCycleLocked(db, targetComp)) continue;

        const created = createCardPurchaseTransactions({
          cardName: channel,
          description: item.description,
          purchaseDate: item.purchaseDate,
          amountMode: item.amountMode,
          inputAmount: item.amount || 0,
          totalInstallments: totalInst,
          startInstallment: startInst,
          forcedCompetencia: targetComp,
          closingDay: cycle.closingDay,
          dueDay: cycle.dueDay,
          category: item.category,
          subcategory: item.subcategory,
          attachmentNote: item.note,
          origem: resolvedOrigem,
          cardMask: item.cardMask,
          evandroNatureza:
            channel === 'Cartão Evandro' ? 'custo_operacional_evandro' : undefined,
          evandroConferenciaStatus: evStatus,
          chaveNormalizadaBuilder: (args) => buildChaveNormalizada(args),
          createdBy: currentUserEmail,
          existingTransactions: [...db.transactions, ...toAdd],
        });
        created.forEach((tx, txIdx) => {
          toAdd.push({
            ...tx,
            antiDuplicateKey: txIdx === 0 && idempKey ? idempKey : tx.antiDuplicateKey,
          });
        });
      }
    }

    if (toAdd.length === 0) {
      onNotify(
        skippedDuplicates > 0
          ? `Nenhum lançamento gravado: ${skippedDuplicates} duplicata(s) bloqueada(s) por idempotência.`
          : 'Nenhum lançamento criado (verifique se o ciclo de destino está Travado).',
        'warning'
      );
      return;
    }

    onRequestAddTransactions(
      toAdd,
      undefined,
      `${toAdd.length} lançamento(s) gravado(s) via Planilha${!isMaster ? ' como Pendente conferência' : ''}${
        skippedDuplicates > 0 ? ` · ${skippedDuplicates} duplicata(s) bloqueada(s)` : ''
      }.`
    );
    setSheetDrafts([]);
    setSheetPasteText('');
    setSheetConfirmed(false);
  };

  const handleSubmitSingle = (e: FormEvent) => {
    e.preventDefault();

    if (cycleLocked || targetFirstCycleLocked) {
      onNotify(
        `Ciclo ${formatCompetenciaShort(targetFirstCycleLocked ? projectionPreview.firstCompetencia : selectedCompetencia)} está Travado — edição e novos lançamentos bloqueados.`,
        'warning'
      );
      return;
    }

    // Special case: Master Liquidação Pix Evandro (links operational reimbursement + pró-labore without duplicating!)
    if (isEvandroSettlementMode) {
      const reemb = parseBRL(pixReembolsoInput);
      const pro = parseBRL(pixProLaboreInput);
      const totalPix = Number((reemb + pro).toFixed(2));
      if (totalPix <= 0) {
        onNotify('Informe o valor de Reembolso Cartão e/ou Pró-labore para registrar o Pix.', 'warning');
        return;
      }
      const settledIds = [
        ...evandroSummary.conferidoMasterItems.map((t) => t.id),
        ...evandroSummary.proLaboreItems.map((t) => t.id),
      ];
      const pixTx = createEvandroPixSettlementTransaction({
        competencia: selectedCompetencia,
        date: purchaseDate,
        reembolsoCartaoOperacional: reemb,
        proLaboreAmount: pro,
        totalPixAmount: totalPix,
        settledTransactionIds: settledIds,
        note: note.trim() || undefined,
        createdBy: currentUserEmail,
        origem: mode === 'manual' ? 'manual' : mode,
      });

      onRequestAddTransactions(
        [pixTx],
        undefined,
        `Liquidação Pix Evandro (${formatMoney(totalPix, hideValues)}) vinculada sem duplicar compras ou custos.`
      );
      setPixReembolsoInput('');
      setPixProLaboreInput('');
      setNote('');
      return;
    }

    const cleanDesc = description.trim();
    if (!cleanDesc) {
      onNotify('Informe ou selecione o estabelecimento/descrição.', 'warning');
      return;
    }
    if (parsedAmount <= 0) {
      onNotify('Informe um valor válido maior que R$ 0,00.', 'warning');
      return;
    }
    if (needsAntiShockConfirmation && !antiShockConfirmed) {
      onNotify(
        'Confirme Estabelecimento, Valor e Data no quadro de conferência antes de salvar.',
        'warning'
      );
      return;
    }

    // Preserve voz / foto / sms / planilha origins even for Sócio entries!
    const resolvedOrigem: LancamentoOrigem =
      mode === 'voz'
        ? 'voz'
        : mode === 'foto'
          ? 'foto'
          : mode === 'sms'
            ? 'sms'
            : mode === 'planilha'
              ? 'planilha'
              : !isMaster
                ? 'operador_evandro'
                : 'manual';

    const resolvedEvandroNatureza: EvandroNatureza | undefined =
      paymentChannel === 'Cartão Evandro'
        ? isMaster
          ? evandroNatureza
          : 'custo_operacional_evandro'
        : isEvandroProLaboreMode
          ? 'pro_labore_evandro'
          : undefined;

    const resolvedEvandroStatus = !isMaster
      ? 'pendente_conferencia'
      : paymentChannel === 'Cartão Evandro' && resolvedEvandroNatureza === 'custo_operacional_evandro'
        ? 'aprovado_pix'
        : undefined;

    const dispatchOrQueueOffline = (
      txsToSave: FinanceTransaction[],
      successMsg: string,
      compLabel: string,
      totalAmt: number
    ) => {
      if (!isOnline) {
        const draftItem: OfflineQuickDraftItem = {
          id: `offline_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          createdAt: new Date().toISOString(),
          description: cleanDesc,
          totalAmount: totalAmt,
          competencia: compLabel,
          transactions: txsToSave,
          successMessage: successMsg,
        };
        const next = [draftItem, ...offlineDrafts];
        writeOfflineQuickDrafts(next);
        setOfflineDrafts(next);
        onNotify(
          `Sem internet: salvo como rascunho offline (${formatMoney(totalAmt, hideValues)}). Será sincronizado automaticamente ao reconectar.`,
          'warning'
        );
        return;
      }
      onRequestAddTransactions(txsToSave, undefined, successMsg);
    };

    if (!isCardPayment) {
      const targetComp = purchaseDate.slice(0, 7);
      if (isCycleLocked(db, targetComp)) {
        onNotify(`Ciclo ${formatCompetenciaShort(targetComp)} está Travado.`, 'warning');
        return;
      }

      const { transactions } = createBillOrPixTransactions({
        description:
          resolvedEvandroNatureza === 'pro_labore_evandro' && !/pr[oó][\s-]?labore/i.test(cleanDesc)
            ? `Pró-labore Evandro — ${cleanDesc}`
            : cleanDesc,
        paymentMethod: 'Pix',
        amount: parsedAmount,
        dueDate: purchaseDate,
        purchaseDate,
        totalInstallments: 1,
        forcedCompetencia: targetComp,
        category:
          resolvedEvandroNatureza === 'pro_labore_evandro' ? 'Retiradas e Acertos' : category,
        subcategory:
          resolvedEvandroNatureza === 'pro_labore_evandro'
            ? 'Pró-labore / Lucro (70/30)'
            : subcategory,
        note: note.trim() || undefined,
        isRecurring: false,
        isPartnerAdvance: resolvedEvandroNatureza === 'pro_labore_evandro',
        createdBy: currentUserEmail,
      });

      const enriched = transactions.map((tx) => ({
        ...tx,
        origem: resolvedOrigem,
        evandroNatureza: resolvedEvandroNatureza,
        isPartnerAdvance: resolvedEvandroNatureza === 'pro_labore_evandro' ? true : undefined,
        chaveNormalizada: buildChaveNormalizada({
          competencia: tx.competencia,
          paymentOrCard: 'Pix',
          purchaseDate: tx.purchaseDate,
          amount: tx.amount,
          installmentNumber: 1,
          totalInstallments: 1,
          description: tx.description,
        }),
      }));

      dispatchOrQueueOffline(
        enriched,
        resolvedEvandroNatureza === 'pro_labore_evandro'
          ? `Pró-labore Evandro (${formatMoney(parsedAmount, hideValues)}) registrado em Distribuição (fora do custo operacional e do Teto).`
          : `Lançamento Pix (${formatMoney(parsedAmount, hideValues)}) salvo com sucesso.`,
        targetComp,
        parsedAmount
      );
    } else {
      const created = createCardPurchaseTransactions({
        cardName: paymentChannel,
        description: cleanDesc,
        purchaseDate,
        amountMode,
        inputAmount: parsedAmount,
        totalInstallments,
        closingDay: activeCardCycle.closingDay,
        dueDay: activeCardCycle.dueDay,
        category:
          resolvedEvandroNatureza === 'pro_labore_evandro' ? 'Retiradas e Acertos' : category,
        subcategory:
          resolvedEvandroNatureza === 'pro_labore_evandro'
            ? 'Pró-labore / Lucro (70/30)'
            : subcategory,
        attachmentNote: note.trim() || (photoFileName ? `Cupom: ${photoFileName}` : undefined),
        captureOrigin: mode === 'voz' ? 'audio' : mode === 'foto' ? 'foto' : 'manual',
        origem: resolvedOrigem,
        cardMask: cardMask.trim() || undefined,
        evandroNatureza: resolvedEvandroNatureza,
        evandroConferenciaStatus: resolvedEvandroStatus,
        isPartnerAdvance: resolvedEvandroNatureza === 'pro_labore_evandro',
        chaveNormalizadaBuilder: (args) => buildChaveNormalizada(args),
        createdBy: currentUserEmail,
        existingTransactions: db.transactions,
      });

      const blockedFuture = created.filter((t) => isCycleLocked(db, t.competencia));
      const allowed = created.filter((t) => !isCycleLocked(db, t.competencia));

      if (allowed.length === 0) {
        onNotify('Nenhum lançamento gravado porque o ciclo de destino está Travado.', 'warning');
        return;
      }

      dispatchOrQueueOffline(
        allowed,
        !isMaster
          ? `Lançado no Cartão Evandro (${formatMoney(projectionPreview.totalAmount, hideValues)}) como "Pendente conferência" para validação do Master.`
          : `${allowed.length} parcela(s) registrada(s) em ${paymentChannel} (${formatMoney(projectionPreview.totalAmount, hideValues)})${blockedFuture.length > 0 ? ` · ${blockedFuture.length} parcela(s) em ciclo travado ignorada(s)` : ''}.`,
        projectionPreview.firstCompetencia,
        projectionPreview.totalAmount
      );
    }

    // Reset fields for fast next entry
    setDescription('');
    setAmountInput('');
    setTotalInstallments(1);
    setAmountMode('total');
    setNote('');
    setCardMask('');
    setVoiceTranscript('');
    setSmsRawText('');
    setReceiptRawText('');
    setPhotoFileName('');
    setPhotoFileObj(null);
    if (photoPreviewUrl) {
      URL.revokeObjectURL(photoPreviewUrl);
      setPhotoPreviewUrl(null);
    }
    setAntiShockConfirmed(false);
  };

  // Recent quick entries in selected cycle
  const recentCycleQuickEntries = useMemo(() => {
    const cycleTxs = getEffectiveTransactionsForCompetencia(db, selectedCompetencia);
    return cycleTxs
      .filter((tx) => {
        if (!isMaster) {
          return tx.cardName === 'Cartão Evandro' || tx.origem === 'operador_evandro';
        }
        return tx.origem !== 'importado_fatura' && tx.source === 'manual';
      })
      .sort((a, b) => (b.importedAt || b.purchaseDate).localeCompare(a.importedAt || a.purchaseDate))
      .slice(0, 8);
  }, [db, selectedCompetencia, isMaster]);

  const confidenceBadge = getConfidenceStyle(recognition.confidence);

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <section className="rounded-2xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#60A5FA]">
                <Zap className="w-3.5 h-3.5" />
                Lançamento Rápido
              </span>
              <span className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border border-[#E2E8F0] dark:border-[#243044]">
                Ciclo {formatCompetenciaLong(selectedCompetencia)}
              </span>
              {!isMaster && (
                <span className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FCD34D] border border-[#B45309]/30">
                  Perfil Evandro · Salva como Pendente conferência
                </span>
              )}
              {cycleLocked && (
                <span className="inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-lg bg-[#FEE2E2] dark:bg-[#EF4444]/15 text-[#B91C1C] dark:text-[#FCA5A5] border border-[#DC2626]/30">
                  <Lock className="w-3.5 h-3.5" />
                  Ciclo Travado
                </span>
              )}
            </div>
            <h2 className="text-lg font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
              Registre compras em segundos sem duplicar na fatura
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
              Use Voz, Manual, SMS, Foto ou Planilha. Cada lançamento gera chave normalizada para
              conciliação automática com as faturas Atacadão e Inter.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigateTab('compras_custos')}
              className="min-h-[40px] px-3.5 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#334155] dark:text-[#CBD5E1] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B] transition-colors"
            >
              Ver Saídas do Ciclo
            </button>
            {isMaster && (
              <button
                type="button"
                onClick={() => onNavigateTab('fechamento')}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#0057B8]/10 dark:bg-[#3B82F6]/15 text-[#0057B8] dark:text-[#60A5FA] text-xs font-bold hover:bg-[#0057B8]/15 transition-colors"
              >
                Conferência Evandro ({evandroSummary.pendenteConferenciaItems.length} pend.)
              </button>
            )}
          </div>
        </div>

        {/* 5 Input Modes Selector */}
        <div className="mt-4 grid grid-cols-2 sm:grid-cols-5 gap-2">
          {INPUT_MODES.map((item) => {
            const Icon = item.icon;
            const active = mode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setMode(item.id)}
                className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition-colors ${
                  active
                    ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-[#0057B8] dark:border-[#3B82F6] shadow-sm'
                    : 'bg-[#F8FAFC] dark:bg-[#0B0F17] text-[#334155] dark:text-[#CBD5E1] border-[#E2E8F0] dark:border-[#243044] hover:bg-[#F1F5F9] dark:hover:bg-[#1D273B]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {(cycleLocked || targetFirstCycleLocked) && (
        <div className="rounded-xl bg-[#FEE2E2] dark:bg-[#EF4444]/15 border border-[#DC2626]/35 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[#991B1B] dark:text-[#FCA5A5]">
          <div className="flex items-start gap-2.5">
            <Lock className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              <strong>
                Ciclo{' '}
                {formatCompetenciaShort(
                  targetFirstCycleLocked ? projectionPreview.firstCompetencia : selectedCompetencia
                )}{' '}
                está Travado.
              </strong>{' '}
              Inclusões, edições e alterações retroativas ficam bloqueadas. Use um ciclo aberto para
              registrar compras.
            </span>
          </div>
          <button
            type="button"
            onClick={handleJumpToNextOpenCycle}
            className="min-h-[38px] px-3.5 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-colors"
          >
            <span>Ir para ciclo aberto ({formatCompetenciaShort(nextOpenCompetencia)})</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {(!isOnline || offlineDrafts.length > 0) && (
        <section className="rounded-2xl bg-[#FEF3C7]/85 dark:bg-[#F59E0B]/12 border border-[#B45309]/35 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-[#92400E] dark:text-[#FCD34D]">
              <CloudOff className="w-4 h-4 shrink-0" />
              <span>
                {!isOnline
                  ? 'Modo Offline ativo — novos lançamentos serão salvos como rascunho local (não sincronizado).'
                  : `${offlineDrafts.length} rascunho(s) offline aguardando sincronização.`}
              </span>
            </div>
            {isOnline && offlineDrafts.length > 0 && (
              <button
                type="button"
                onClick={() => flushOfflineDrafts(true)}
                className="min-h-[36px] px-3 rounded-xl bg-[#B45309] hover:bg-[#92400E] text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Sincronizar rascunhos agora</span>
              </button>
            )}
          </div>
          {offlineDrafts.length > 0 && (
            <div className="space-y-1.5">
              {offlineDrafts.map((draft) => (
                <div
                  key={draft.id}
                  className="rounded-xl bg-white/85 dark:bg-[#0B0F17]/75 border border-[#B45309]/25 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                        {draft.description}
                      </span>
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#FEF3C7] dark:bg-[#F59E0B]/20 text-[#92400E] dark:text-[#FCD34D]">
                        Rascunho offline · não sincronizado
                      </span>
                    </div>
                    <p className="text-[11px] text-[#64748B]">
                      Ciclo {formatCompetenciaShort(draft.competencia)} · {draft.transactions.length}{' '}
                      item(ns)
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(draft.totalAmount, hideValues)}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveOfflineDraft(draft.id)}
                      className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#B91C1C]"
                      title="Descartar rascunho offline"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Mode-Specific Capture Helper Panel */}
      {mode === 'voz' && (
        <section className="rounded-2xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Captura por Voz (PT-BR)
              </h3>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                Exemplo: &quot;Atacadão 450 reais em 3 vezes no cartão Atacadão hoje&quot; ou
                &quot;Combustível 120 reais no cartão Evandro ontem&quot;.
              </p>
            </div>
            <button
              type="button"
              onClick={toggleVoiceCapture}
              className={`min-h-[42px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition-colors ${
                voiceListening
                  ? 'bg-[#B91C1C] text-white animate-pulse'
                  : 'bg-[#0057B8] dark:bg-[#3B82F6] text-white hover:bg-[#004694]'
              }`}
            >
              {voiceListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              <span>{voiceListening ? 'Parar gravação' : 'Falar agora'}</span>
            </button>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={voiceTranscript}
              onChange={(e) => setVoiceTranscript(e.target.value)}
              placeholder='Ex.: "Assaí 320,50 em 2x no Inter hoje"'
              className="flex-1 min-h-[42px] px-3.5 rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#2D3B52] text-sm text-[#0F172A] dark:text-[#F8FAFC]"
            />
            <button
              type="button"
              onClick={handleInterpretVoiceText}
              className="min-h-[42px] px-4 rounded-xl bg-[#047857] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-xs font-bold shrink-0"
            >
              Interpretar frase
            </button>
          </div>
        </section>
      )}

      {mode === 'sms' && (
        <section className="rounded-2xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-4 space-y-3">
          <div>
            <h3 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Colar SMS / Notificação Bancária
            </h3>
            <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
              Cole a mensagem do Banco Inter, Cartão Atacadão, Cartão Evandro ou Pix para preencher
              estabelecimento, valor, data e parcelas automaticamente.
            </p>
          </div>
          <textarea
            rows={3}
            value={smsRawText}
            onChange={(e) => setSmsRawText(e.target.value)}
            placeholder="Ex.: Cartão Atacadão final 2042: Compra aprovada no valor de R$ 459,90 em 3x em ATACADAO LJ309 PITUBA SALVADOR em 14/11/2026."
            className="w-full p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#2D3B52] text-sm text-[#0F172A] dark:text-[#F8FAFC]"
          />
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleInterpretSms}
              className="min-h-[40px] px-4 rounded-xl bg-[#0057B8] dark:bg-[#3B82F6] text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Sparkles className="w-4 h-4" />
              <span>Extrair dados do SMS</span>
            </button>
          </div>
        </section>
      )}

      {mode === 'foto' && (
        <section className="rounded-2xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Foto do Cupom / Nota Fiscal
              </h3>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                Carregue a imagem do cupom para consulta lado a lado e, se quiser, cole o texto da
                NFC-e/cupom para extração instantânea.
              </p>
            </div>
            <label className="min-h-[40px] px-4 rounded-xl bg-[#0057B8] dark:bg-[#3B82F6] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer">
              <Upload className="w-4 h-4" />
              <span>Selecionar foto</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handlePhotoUpload}
                className="hidden"
              />
            </label>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-xl border border-dashed border-[#CBD5E1] dark:border-[#2D3B52] bg-[#F8FAFC] dark:bg-[#0B0F17] p-3 flex items-center justify-center min-h-[140px]">
              {photoPreviewUrl ? (
                <div className="space-y-2 text-center">
                  <img
                    src={photoPreviewUrl}
                    alt="Prévia do cupom"
                    className="max-h-48 rounded-lg mx-auto object-contain"
                  />
                  <p className="text-[11px] text-[#475569] dark:text-[#94A3B8] truncate max-w-[260px]">
                    {photoFileName}
                  </p>
                </div>
              ) : (
                <p className="text-xs text-[#64748B] text-center">
                  Nenhuma foto carregada. Selecione uma foto do cupom para conferir os valores.
                </p>
              )}
            </div>
            <div className="space-y-2">
              <textarea
                rows={4}
                value={receiptRawText}
                onChange={(e) => setReceiptRawText(e.target.value)}
                placeholder="Opcional: cole texto copiado do cupom/NFC-e ou clique em Ler nota automaticamente (OCR local)"
                className="w-full p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#2D3B52] text-xs text-[#0F172A] dark:text-[#F8FAFC]"
              />
              <div className="flex flex-wrap items-center gap-2">
                {photoFileObj && (
                  <button
                    type="button"
                    disabled={ocrLoading}
                    onClick={() => void runLocalReceiptOcr(photoFileObj)}
                    className="min-h-[38px] px-3.5 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    {ocrLoading ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Lendo nota ({ocrProgress}%)...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Ler nota automaticamente (OCR)</span>
                      </>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleInterpretReceiptText}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#047857] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-xs font-bold"
                >
                  Extrair do texto do cupom
                </button>
              </div>
              <p className="text-[11px] text-[#64748B]">
                Leitura assistida local (sem envio externo de chaves): preenche estabelecimento,
                data e valor total para sua conferência manual.
              </p>
            </div>
          </div>
        </section>
      )}

      {mode === 'planilha' ? (
        <section className="rounded-2xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Lançamento em Lote via Planilha (CSV / XLSX / Colar)
              </h3>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                Colunas aceitas: Data; Estabelecimento; Valor; Parcelas; Meio (ou apenas
                Estabelecimento; Valor).
              </p>
            </div>
            <label className="min-h-[40px] px-4 rounded-xl bg-[#0057B8] dark:bg-[#3B82F6] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer">
              <FileSpreadsheet className="w-4 h-4" />
              <span>Enviar CSV / XLSX</span>
              <input
                type="file"
                accept=".csv,.xlsx,.xls,.txt"
                onChange={handleSheetFileUpload}
                className="hidden"
              />
            </label>
          </div>

          <textarea
            rows={4}
            value={sheetPasteText}
            onChange={(e) => setSheetPasteText(e.target.value)}
            placeholder={`data;estabelecimento;valor;parcela;meio;ciclo_ref\n2026-12-01;ATACADAO LJ309 PITUBA SALVADOR;450,00;1/3;Cartão Atacadão;2026-12\n2026-12-04;ASSAI 696 SALVADOR;289,90;1/1;Banco Inter;2026-12`}
            className="w-full p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#2D3B52] text-xs font-mono text-[#0F172A] dark:text-[#F8FAFC]"
          />

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {isMaster ? (
              <label className="flex flex-wrap items-center gap-2 text-xs text-[#475569] dark:text-[#94A3B8]">
                <span className="font-semibold">Meio padrão (se não identificado):</span>
                <select
                  value={sheetFallbackPayment}
                  onChange={(e) =>
                    handleApplyFallbackToUndetected(e.target.value as QuickPaymentOption)
                  }
                  className="min-h-[36px] px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#2D3B52] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  {BATCH_PAYMENT_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <span className="text-xs text-[#64748B]">
                Meio fixo operacional: <strong>Cartão Evandro</strong>
              </span>
            )}
            <button
              type="button"
              onClick={handleParsePastedSheet}
              className="min-h-[40px] px-4 rounded-xl bg-[#0F172A] dark:bg-[#E2E8F0] text-white dark:text-[#0F172A] text-xs font-bold"
            >
              Preparar prévia do lote
            </button>
          </div>

          {sheetDrafts.length > 0 && (
            <div className="space-y-3 pt-3 border-t border-[#E2E8F0] dark:border-[#243044]">
              {/* Bulk MEIO selector + Duplicate summary */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]">
                {isMaster ? (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                      Aplicar meio a todos:
                    </span>
                    <select
                      value={sheetBulkPayment}
                      onChange={(e) => setSheetBulkPayment(e.target.value as QuickPaymentOption)}
                      className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-[#141B29] border border-[#CBD5E1] dark:border-[#2D3B52] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                    >
                      {BATCH_PAYMENT_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleApplyBulkPaymentToAll}
                      className="min-h-[34px] px-3 rounded-lg bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-xs font-bold"
                    >
                      Aplicar meio a todos
                    </button>
                  </div>
                ) : (
                  <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                    Prévia do lote ({sheetDrafts.length} linha(s))
                  </span>
                )}

                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="font-semibold text-[#475569] dark:text-[#94A3B8]">
                    {sheetDrafts.filter((_, i) => sheetSelectedIdx[i] && !sheetDuplicateMeta[i]?.isDuplicate).length}{' '}
                    pronta(s) para gravar
                  </span>
                  {sheetDuplicateCount > 0 && (
                    <span className="px-2 py-0.5 rounded-md bg-[#FEF3C7] dark:bg-[#F59E0B]/20 text-[#92400E] dark:text-[#FCD34D] font-bold">
                      {sheetDuplicateCount} duplicata(s) bloqueada(s)
                    </span>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wider text-[#64748B] border-b border-[#E2E8F0] dark:border-[#243044]">
                      <th className="py-2 pr-2">Usar</th>
                      <th className="py-2 pr-2">Data</th>
                      <th className="py-2 pr-2">Fornecedor reconhecido</th>
                      <th className="py-2 pr-2">Meio</th>
                      <th className="py-2 pr-2">Parcelas (k/N)</th>
                      <th className="py-2 text-right">Valor</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]/70 dark:divide-[#243044]/70">
                    {sheetDrafts.map((row, idx) => {
                      const dupInfo = sheetDuplicateMeta[idx];
                      const parcelaStr =
                        row.installmentLabel ||
                        `${row.currentInstallment || 1}/${row.totalInstallments || 1}`;
                      return (
                        <tr
                          key={`${row.description}-${idx}`}
                          className={
                            dupInfo?.isDuplicate
                              ? 'bg-[#FEF3C7]/40 dark:bg-[#F59E0B]/10 opacity-75'
                              : ''
                          }
                        >
                          <td className="py-2 pr-2">
                            <input
                              type="checkbox"
                              disabled={Boolean(dupInfo?.isDuplicate)}
                              checked={Boolean(sheetSelectedIdx[idx]) && !dupInfo?.isDuplicate}
                              onChange={(e) =>
                                setSheetSelectedIdx((prev) => ({
                                  ...prev,
                                  [idx]: e.target.checked,
                                }))
                              }
                            />
                          </td>
                          <td className="py-2 pr-2 whitespace-nowrap num-value">
                            {formatISOToBR(row.purchaseDate)}
                          </td>
                          <td className="py-2 pr-2">
                            <div className="font-semibold text-[#0F172A] dark:text-[#F8FAFC] flex flex-wrap items-center gap-1.5">
                              <span>{row.description}</span>
                              {dupInfo?.isDuplicate && (
                                <span className="px-1.5 py-0.5 rounded bg-[#B45309]/15 text-[#92400E] dark:text-[#FCD34D] text-[10px] font-bold">
                                  Bloqueada: {dupInfo.reason}
                                </span>
                              )}
                            </div>
                            {row.rawMerchant && row.rawMerchant !== row.description && (
                              <div className="text-[11px] text-[#64748B]">
                                Original: {row.rawMerchant}
                              </div>
                            )}
                          </td>
                          <td className="py-2 pr-2 whitespace-nowrap">
                            {isMaster ? (
                              <div className="flex flex-col gap-0.5">
                                <select
                                  aria-label={`Meio da linha ${idx + 1}`}
                                  value={row.paymentChannel}
                                  disabled={Boolean(dupInfo?.isDuplicate)}
                                  onChange={(e) =>
                                    handleUpdateSheetRowPayment(
                                      idx,
                                      e.target.value as QuickPaymentOption
                                    )
                                  }
                                  className="min-h-[30px] px-2 rounded-lg bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#2D3B52] text-[11px] font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                                >
                                  {BATCH_PAYMENT_OPTIONS.map((opt) => (
                                    <option key={opt.id} value={opt.id}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                                {row.paymentDetected === false && (
                                  <span className="text-[10px] text-[#B45309] dark:text-[#FCD34D]">
                                    padrão aplicado
                                  </span>
                                )}
                              </div>
                            ) : (
                              'Cartão Evandro'
                            )}
                          </td>
                          <td className="py-2 pr-2 whitespace-nowrap font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                            {parcelaStr}
                          </td>
                          <td className="py-2 text-right font-bold num-value whitespace-nowrap">
                            {row.amount ? formatMoney(row.amount, hideValues) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[#FEF3C7]/70 dark:bg-[#F59E0B]/10 border border-[#B45309]/30 text-xs text-[#92400E] dark:text-[#FCD34D] cursor-pointer">
                <input
                  type="checkbox"
                  checked={sheetConfirmed}
                  onChange={(e) => setSheetConfirmed(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  Confirmo os valores, datas, meios e parcelas (k/N) das linhas selecionadas acima.
                  Parcelas futuras serão salvas como <strong>Projetado</strong> fora do custo
                  efetivo do ciclo atual, e duplicatas já existentes são bloqueadas automaticamente.
                </span>
              </label>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={cycleLocked || !sheetConfirmed}
                  onClick={handleSaveSheetBatch}
                  className="min-h-[44px] px-5 rounded-xl bg-[#047857] hover:bg-[#065F46] disabled:opacity-50 text-white text-xs font-bold"
                >
                  Gravar lote selecionado
                </button>
              </div>
            </div>
          )}
        </section>
      ) : (
        /* Main Single Entry Form + Live Anti-Shock Projection */
        <form
          onSubmit={handleSubmitSingle}
          className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start"
        >
          {/* Left Column: Shortcuts + Inputs */}
          <div className="xl:col-span-7 rounded-2xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-4 sm:p-5 space-y-4">
            {/* Wholesale + Recurring 1-Tap Shortcuts */}
            <div className="space-y-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8] inline-flex items-center gap-1.5">
                    <Store className="w-3.5 h-3.5" />
                    Atalhos de Atacado Frequentes
                  </span>
                  <span className="text-[11px] text-[#64748B]">1 toque para preencher</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {WHOLESALE_SHORTCUTS.map((chip) => {
                    const selected =
                      recognition.canonicalSupplier.toLowerCase() ===
                      chip.canonicalSupplier.toLowerCase();
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        onClick={() => handleWholesaleChipClick(chip.id)}
                        className={`min-h-[38px] px-3.5 rounded-xl text-xs font-bold border transition-colors ${
                          selected
                            ? 'bg-[#0057B8]/12 dark:bg-[#3B82F6]/20 text-[#0057B8] dark:text-[#93C5FD] border-[#0057B8]/40'
                            : 'bg-[#F8FAFC] dark:bg-[#0B0F17] text-[#334155] dark:text-[#CBD5E1] border-[#E2E8F0] dark:border-[#243044] hover:border-[#0057B8]/40'
                        }`}
                      >
                        {chip.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8] inline-flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5 text-[#047857] dark:text-[#34D399]" />
                  Compras Recorrentes (1 toque)
                </span>
                <div className="flex flex-wrap gap-2">
                  {RECURRING_PURCHASE_SHORTCUTS.map((chip) => {
                    const selected =
                      recognition.canonicalSupplier.toLowerCase() ===
                      chip.canonicalSupplier.toLowerCase();
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        onClick={() => handleWholesaleChipClick(chip.id)}
                        className={`min-h-[36px] px-3 rounded-xl text-xs font-bold border transition-colors ${
                          selected
                            ? 'bg-[#047857]/12 dark:bg-[#10B981]/20 text-[#047857] dark:text-[#34D399] border-[#047857]/40'
                            : 'bg-[#F8FAFC] dark:bg-[#0B0F17] text-[#334155] dark:text-[#CBD5E1] border-[#E2E8F0] dark:border-[#243044] hover:border-[#047857]/40'
                        }`}
                      >
                        {chip.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Payment Channels */}
            <div className="space-y-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8] inline-flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5" />
                Meio de Pagamento
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {QUICK_PAYMENT_OPTIONS.map((opt) => {
                  const active = paymentChannel === opt.id;
                  const disabled = !isMaster && opt.id !== 'Cartão Evandro';
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => handlePaymentChipClick(opt.id)}
                      className={`min-h-[42px] px-3 rounded-xl text-xs font-bold border transition-colors ${
                        active
                          ? 'bg-[#0F172A] dark:bg-[#F8FAFC] text-white dark:text-[#0F172A] border-[#0F172A] dark:border-[#F8FAFC]'
                          : 'bg-[#F8FAFC] dark:bg-[#0B0F17] text-[#334155] dark:text-[#CBD5E1] border-[#E2E8F0] dark:border-[#243044] hover:border-[#94A3B8]'
                      } ${disabled ? 'opacity-45 cursor-not-allowed' : ''}`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Evandro Nature Separation (when Cartão Evandro or Pix selected by Master) */}
            {(paymentChannel === 'Cartão Evandro' || (isMaster && paymentChannel === 'Pix')) && (
              <div className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3 space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
                  Classificação Evandro / Natureza do Lançamento
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setEvandroNatureza('custo_operacional_evandro')}
                    className={`p-2.5 rounded-xl border text-left text-xs transition-colors ${
                      evandroNatureza === 'custo_operacional_evandro'
                        ? 'bg-white dark:bg-[#141B29] border-[#0057B8] text-[#0F172A] dark:text-[#F8FAFC]'
                        : 'border-[#E2E8F0] dark:border-[#243044] text-[#64748B]'
                    }`}
                  >
                    <div className="font-bold">
                      {paymentChannel === 'Cartão Evandro'
                        ? 'Cartão Evandro — Custo Operacional'
                        : 'Compra / Custo via Pix'}
                    </div>
                    <div className="text-[11px] text-[#64748B] mt-0.5">
                      Combustível e compras operacionais (reembolso do ciclo).
                    </div>
                  </button>

                  {isMaster && (
                    <button
                      type="button"
                      onClick={() => setEvandroNatureza('pro_labore_evandro')}
                      className={`p-2.5 rounded-xl border text-left text-xs transition-colors ${
                        evandroNatureza === 'pro_labore_evandro'
                          ? 'bg-white dark:bg-[#141B29] border-[#7C3AED] text-[#0F172A] dark:text-[#F8FAFC]'
                          : 'border-[#E2E8F0] dark:border-[#243044] text-[#64748B]'
                      }`}
                    >
                      <div className="font-bold">Pró-labore Evandro</div>
                      <div className="text-[11px] text-[#64748B] mt-0.5">
                        Bloco Distribuição (fora do custo operacional e do Teto).
                      </div>
                    </button>
                  )}

                  {isMaster && paymentChannel === 'Pix' && (
                    <button
                      type="button"
                      onClick={() => setEvandroNatureza('liquidacao_pix_evandro')}
                      className={`p-2.5 rounded-xl border text-left text-xs transition-colors ${
                        evandroNatureza === 'liquidacao_pix_evandro'
                          ? 'bg-white dark:bg-[#141B29] border-[#047857] text-[#0F172A] dark:text-[#F8FAFC]'
                          : 'border-[#E2E8F0] dark:border-[#243044] text-[#64748B]'
                      }`}
                    >
                      <div className="font-bold">Liquidação Pix Evandro</div>
                      <div className="text-[11px] text-[#64748B] mt-0.5">
                        Vincula Reembolso + Pró-labore sem duplicar compras.
                      </div>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Conditional fields: Liquidação Pix Evandro vs Normal Purchase */}
            {isEvandroSettlementMode ? (
              <div className="rounded-xl bg-[#ECFDF5]/60 dark:bg-[#10B981]/10 border border-[#047857]/25 p-4 space-y-3">
                <div className="flex items-center gap-2 text-xs font-bold text-[#047857] dark:text-[#34D399]">
                  <Wallet className="w-4 h-4 shrink-0" />
                  <span>
                    Liquidação Pix Evandro — Reembolso Cartão (Operacional) + Pró-labore = Total Pix
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                      Reembolso Cartão (Operacional)
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={pixReembolsoInput}
                      onChange={(e) => setPixReembolsoInput(e.target.value)}
                      placeholder="0,00"
                      className="w-full min-h-[42px] px-3 rounded-xl bg-white dark:bg-[#141B29] border border-[#CBD5E1] dark:border-[#2D3B52] text-sm font-bold num-value"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                      Pró-labore Evandro
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={pixProLaboreInput}
                      onChange={(e) => setPixProLaboreInput(e.target.value)}
                      placeholder="0,00"
                      className="w-full min-h-[42px] px-3 rounded-xl bg-white dark:bg-[#141B29] border border-[#CBD5E1] dark:border-[#2D3B52] text-sm font-bold num-value"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8]">
                      Data do Pix
                    </span>
                    <input
                      type="date"
                      value={purchaseDate}
                      onChange={(e) => setPurchaseDate(e.target.value)}
                      className="w-full min-h-[42px] px-3 rounded-xl bg-white dark:bg-[#141B29] border border-[#CBD5E1] dark:border-[#2D3B52] text-sm"
                    />
                  </label>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#047857]/20 text-xs">
                  <span className="text-[#065F46] dark:text-[#A7F3D0]">
                    Total Transferido via Pix (vinculado como Não saída — zero duplicação):
                  </span>
                  <strong className="text-base font-extrabold num-value text-[#047857] dark:text-[#34D399]">
                    {formatMoney(parsedAmount, hideValues)}
                  </strong>
                </div>
              </div>
            ) : (
              <>
                {/* Establishment + Wholesale Auto-Recognition */}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="qr-description"
                      className="text-xs font-bold text-[#334155] dark:text-[#CBD5E1]"
                    >
                      Estabelecimento / Descrição
                    </label>
                    {description.trim().length > 0 && (
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded-md border ${confidenceBadge.classes}`}
                      >
                        {confidenceBadge.label}
                      </span>
                    )}
                  </div>
                  <input
                    id="qr-description"
                    type="text"
                    value={description}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDescription(val);
                      const rec = recognizeWholesaleMerchant(val);
                      if (rec.matchedAlias && !isEvandroProLaboreMode) {
                        setCategory(rec.suggestedCategory);
                        setSubcategory(rec.suggestedSubcategory);
                      }
                    }}
                    placeholder="Ex.: ATACADAO LJ309 PITUBA SALVADOR, Assaí 696, Posto Shell..."
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#2D3B52] text-sm text-[#0F172A] dark:text-[#F8FAFC]"
                  />
                  {description.trim().length > 0 &&
                    recognition.matchedAlias &&
                    recognition.canonicalSupplier !== description.trim() && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#0057B8]/8 dark:bg-[#3B82F6]/12 px-3 py-1.5 text-xs">
                        <span className="text-[#0F172A] dark:text-[#E2E8F0]">
                          Fornecedor sugerido:{' '}
                          <strong>{recognition.canonicalSupplier}</strong> ({recognition.suggestedCategory})
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setDescription(recognition.canonicalSupplier);
                            setCategory(recognition.suggestedCategory);
                            setSubcategory(recognition.suggestedSubcategory);
                          }}
                          className="text-xs font-bold text-[#0057B8] dark:text-[#60A5FA] hover:underline"
                        >
                          Aplicar nome limpo
                        </button>
                      </div>
                    )}
                </div>

                {/* Explicit TOTAL vs PARCELA Toggle */}
                {isCardPayment && (
                  <div className="space-y-1.5">
                    <span className="text-xs font-bold text-[#334155] dark:text-[#CBD5E1]">
                      Como o valor está sendo informado?
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setAmountMode('total')}
                        className={`min-h-[40px] px-3 rounded-xl text-xs font-bold border transition-colors ${
                          amountMode === 'total'
                            ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-[#0057B8]'
                            : 'bg-[#F8FAFC] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                        }`}
                      >
                        Valor informado é o TOTAL
                      </button>
                      <button
                        type="button"
                        onClick={() => setAmountMode('parcela')}
                        className={`min-h-[40px] px-3 rounded-xl text-xs font-bold border transition-colors ${
                          amountMode === 'parcela'
                            ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-[#0057B8]'
                            : 'bg-[#F8FAFC] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                        }`}
                      >
                        Valor informado é a PARCELA
                      </button>
                    </div>
                  </div>
                )}

                {/* Amount + Date + Installments */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="block space-y-1">
                    <span className="text-xs font-bold text-[#334155] dark:text-[#CBD5E1]">
                      {amountMode === 'parcela' && isCardPayment
                        ? 'Valor da Parcela (R$)'
                        : 'Valor Total (R$)'}
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={amountInput}
                      onChange={(e) => setAmountInput(e.target.value)}
                      placeholder="0,00"
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#2D3B52] text-sm font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-bold text-[#334155] dark:text-[#CBD5E1]">
                      Data da Compra
                    </span>
                    <input
                      type="date"
                      value={purchaseDate}
                      onChange={(e) => setPurchaseDate(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#2D3B52] text-sm text-[#0F172A] dark:text-[#F8FAFC]"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-bold text-[#334155] dark:text-[#CBD5E1]">
                      Parcelas (N)
                    </span>
                    <select
                      disabled={!isCardPayment}
                      value={isCardPayment ? totalInstallments : 1}
                      onChange={(e) => setTotalInstallments(Number(e.target.value) || 1)}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#2D3B52] text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-50"
                    >
                      {Array.from({ length: 12 }, (_, idx) => idx + 1).map((n) => (
                        <option key={n} value={n}>
                          {n === 1 ? '1x (À vista)' : `${n}x parcelado`}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {/* Category + Optional Note */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block space-y-1">
                    <span className="text-xs font-bold text-[#334155] dark:text-[#CBD5E1]">
                      Categoria
                    </span>
                    <select
                      value={isEvandroProLaboreMode ? 'Retiradas e Acertos' : category}
                      disabled={isEvandroProLaboreMode}
                      onChange={(e) => setCategory(e.target.value)}
                      className="w-full min-h-[42px] px-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#2D3B52] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                    >
                      {categories.map((c) => (
                        <option key={c.id} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-bold text-[#334155] dark:text-[#CBD5E1]">
                      Observação / Comprovante (opcional)
                    </span>
                    <input
                      type="text"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Ex.: NF 4412, reposição bebidas..."
                      className="w-full min-h-[42px] px-3 rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#CBD5E1] dark:border-[#2D3B52] text-xs text-[#0F172A] dark:text-[#F8FAFC]"
                    />
                  </label>
                </div>
              </>
            )}

            {/* Discreet Possible-Duplicate Warning */}
            {similarCycleDuplicates.length > 0 && (
              <div className="rounded-xl bg-[#FFFBEB] dark:bg-[#F59E0B]/10 border border-[#D97706]/35 p-3 space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-bold text-[#92400E] dark:text-[#FCD34D]">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    Possível duplicidade detectada ({similarCycleDuplicates.length} lançamento(s)
                    parecido(s) no ciclo)
                  </span>
                </div>
                <div className="space-y-1">
                  {similarCycleDuplicates.map((dup) => (
                    <div
                      key={dup.id}
                      className="flex items-center justify-between gap-2 text-[11px] text-[#78350F] dark:text-[#FDE68A] bg-white/70 dark:bg-[#0B0F17]/60 rounded-lg px-2.5 py-1"
                    >
                      <span className="truncate">
                        {formatISOToBR(dup.purchaseDate)} · <strong>{dup.description}</strong> (
                        {dup.cardName || dup.paymentMethod})
                      </span>
                      <span className="font-bold num-value shrink-0">
                        {formatMoney(dup.amount, hideValues)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Mandatory Visual Confirmation of the 3 Essential Fields */}
            {needsAntiShockConfirmation && (
              <div className="rounded-xl bg-[#FEF3C7]/80 dark:bg-[#F59E0B]/12 border border-[#B45309]/35 p-3.5 space-y-2.5">
                <div className="flex items-start gap-2 text-xs text-[#92400E] dark:text-[#FCD34D]">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="space-y-1 w-full">
                    <p className="font-bold">
                      Conferência visual obrigatória (3 campos essenciais)
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-0.5">
                      <div className="rounded-lg bg-white/80 dark:bg-[#0B0F17]/70 px-2.5 py-1.5 border border-[#B45309]/20">
                        <div className="text-[10px] uppercase tracking-wider text-[#92400E] dark:text-[#FCD34D]">
                          Estabelecimento
                        </div>
                        <div className="font-extrabold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                          {description.trim()}
                        </div>
                      </div>
                      <div className="rounded-lg bg-white/80 dark:bg-[#0B0F17]/70 px-2.5 py-1.5 border border-[#B45309]/20">
                        <div className="text-[10px] uppercase tracking-wider text-[#92400E] dark:text-[#FCD34D]">
                          Valor {isCardPayment && totalInstallments > 1 ? `(${totalInstallments}x)` : '(1x)'}
                        </div>
                        <div className="font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                          {formatMoney(projectionPreview.totalAmount, hideValues)}
                        </div>
                      </div>
                      <div className="rounded-lg bg-white/80 dark:bg-[#0B0F17]/70 px-2.5 py-1.5 border border-[#B45309]/20">
                        <div className="text-[10px] uppercase tracking-wider text-[#92400E] dark:text-[#FCD34D]">
                          Data da compra
                        </div>
                        <div className="font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
                          {formatISOToBR(purchaseDate)}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
                <label className="flex items-center gap-2 text-xs font-bold text-[#78350F] dark:text-[#FDE68A] cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={antiShockConfirmed}
                    onChange={(e) => setAntiShockConfirmed(e.target.checked)}
                  />
                  <span>
                    Confirmo estabelecimento, valor (
                    {formatMoney(projectionPreview.totalAmount, hideValues)}) e data (
                    {formatISOToBR(purchaseDate)}) antes de salvar
                  </span>
                </label>
              </div>
            )}

            {/* Submit Button */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E2E8F0] dark:border-[#243044]">
              <div className="text-xs text-[#475569] dark:text-[#94A3B8]">
                {!isMaster ? (
                  <span>
                    Será salvo em <strong>Cartão Evandro</strong> como{' '}
                    <strong>Pendente conferência</strong>.
                  </span>
                ) : isEvandroSettlementMode ? (
                  <span>Vinculado como Não saída (sem duplicar faturas/compras).</span>
                ) : (
                  <span>
                    1º ciclo:{' '}
                    <strong>{formatCompetenciaShort(projectionPreview.firstCompetencia)}</strong> ·
                    Chave normalizada automática.
                  </span>
                )}
              </div>

              <button
                type="submit"
                disabled={
                  cycleLocked ||
                  targetFirstCycleLocked ||
                  (needsAntiShockConfirmation && !antiShockConfirmed)
                }
                className="min-h-[44px] px-5 rounded-xl bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17] disabled:opacity-50 text-xs font-extrabold inline-flex items-center gap-2 transition-colors"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {isEvandroSettlementMode
                    ? 'Registrar Liquidação Pix'
                    : !isMaster
                      ? 'Enviar p/ Conferência do Master'
                      : 'Salvar Lançamento'}
                </span>
              </button>
            </div>
          </div>

          {/* Right Column: Live k/N Projection Preview + Recent Quick Entries */}
          <div className="xl:col-span-5 space-y-4">
            {/* Live k/N Projection Card */}
            {!isEvandroSettlementMode && (
              <section className="rounded-2xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
                    Prévia das Parcelas (k/N) & Impacto no Ciclo
                  </h3>
                  <span className="text-xs font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]">
                    Total: {formatMoney(projectionPreview.totalAmount, hideValues)}
                  </span>
                </div>

                {parsedAmount <= 0 ? (
                  <p className="text-xs text-[#64748B] py-2">
                    Informe o valor para visualizar o desdobramento k/N nos próximos ciclos.
                  </p>
                ) : (
                  <div className="space-y-1.5 max-h-[260px] overflow-y-auto pr-1">
                    {projectionPreview.rows.map((row) => (
                      <div
                        key={row.label}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-extrabold text-[#0057B8] dark:text-[#60A5FA] shrink-0">
                            {row.label}
                          </span>
                          <span className="font-semibold text-[#0F172A] dark:text-[#F8FAFC] whitespace-nowrap">
                            {formatCompetenciaShort(row.competencia)}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-md whitespace-nowrap ${
                              row.status === 'Previsto'
                                ? 'bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FCD34D]'
                                : 'bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[#047857] dark:text-[#34D399]'
                            }`}
                          >
                            {row.status === 'Previsto' ? 'Projetado' : 'Ciclo atual'}
                          </span>
                        </div>
                        <span className="font-bold num-value text-[#0F172A] dark:text-[#F8FAFC] shrink-0">
                          {formatMoney(row.amount, hideValues)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {projectionPreview.futureProjectedCount > 0 && (
                  <div className="rounded-lg bg-[#0057B8]/8 dark:bg-[#3B82F6]/12 px-3 py-2 text-[11px] text-[#334155] dark:text-[#CBD5E1] flex items-start gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 text-[#0057B8] dark:text-[#60A5FA] shrink-0 mt-0.5" />
                    <span>
                      <strong>{projectionPreview.futureProjectedCount} parcela(s) futura(s)</strong>{' '}
                      ({formatMoney(projectionPreview.futureProjectedTotal, hideValues)}) marcadas
                      como <strong>Projetado</strong> — ficam fora do custo efetivo atual até o
                      fechamento dos respectivos ciclos.
                    </span>
                  </div>
                )}
              </section>
            )}

            {/* Recent Quick Entries in Cycle */}
            <section className="rounded-2xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#475569] dark:text-[#94A3B8]">
                  Últimos Lançamentos do Ciclo
                </h3>
                <span className="text-[11px] text-[#64748B]">
                  {recentCycleQuickEntries.length} exibido(s)
                </span>
              </div>

              {recentCycleQuickEntries.length === 0 ? (
                <p className="text-xs text-[#64748B] py-2">
                  Nenhum lançamento rápido registrado neste ciclo ainda.
                </p>
              ) : (
                <div className="space-y-2">
                  {recentCycleQuickEntries.map((tx) => (
                    <div
                      key={tx.id}
                      className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                          {tx.description}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#64748B]">
                          <span>{formatISOToBR(tx.purchaseDate)}</span>
                          <span>·</span>
                          <span>{tx.cardName || tx.paymentMethod}</span>
                          {tx.totalInstallments > 1 && (
                            <>
                              <span>·</span>
                              <span className="font-semibold">
                                {tx.installmentNumber}/{tx.totalInstallments}
                              </span>
                            </>
                          )}
                          <span className="px-1.5 py-0.5 rounded bg-[#E2E8F0]/70 dark:bg-[#243044] text-[10px] font-semibold text-[#334155] dark:text-[#CBD5E1]">
                            {getTransactionOriginDisplayBadge(tx)}
                          </span>
                          {tx.evandroConferenciaStatus === 'pendente_conferencia' && (
                            <span className="px-1.5 py-0.5 rounded bg-[#FEF3C7] dark:bg-[#F59E0B]/15 text-[10px] font-bold text-[#B45309] dark:text-[#FCD34D]">
                              Pendente conferência
                            </span>
                          )}
                          {tx.evandroConferenciaStatus === 'aprovado_pix' && (
                            <span className="px-1.5 py-0.5 rounded bg-[#ECFDF5] dark:bg-[#10B981]/15 text-[10px] font-bold text-[#047857] dark:text-[#34D399]">
                              Aprovado p/ Pix
                            </span>
                          )}
                          {tx.evandroConferenciaStatus === 'ajuste_solicitado' && (
                            <span className="px-1.5 py-0.5 rounded bg-[#FEE2E2] dark:bg-[#EF4444]/15 text-[10px] font-bold text-[#B91C1C] dark:text-[#FCA5A5]">
                              Ajuste solicitado
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="text-xs font-extrabold num-value text-[#0F172A] dark:text-[#F8FAFC] whitespace-nowrap">
                          {formatMoney(tx.amount, hideValues)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </form>
      )}
    </div>
  );
}
