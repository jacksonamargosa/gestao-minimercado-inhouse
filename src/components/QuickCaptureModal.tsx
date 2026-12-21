import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  CreditCard,
  Image as ImageIcon,
  Landmark,
  Loader2,
  Lock,
  Mic,
  MicOff,
  Paperclip,
  Repeat,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  FinanceTransaction,
  LocalFinanceDB,
  RecurringExpenseRule,
  UserRole,
} from '../types/finance';
import {
  buildExactAntiDuplicateKey,
  computeCardFirstCompetencia,
  computeCardInstallmentImpactPreview,
  computeRestockCeilingSummary,
  computeThreeMonthInstallmentImpact,
  createBillOrPixTransactions,
  createCardPurchaseTransactions,
  getActiveCards,
  getCardCycle,
  getCategories,
  getTransactionAntiDuplicateKey,
  inferCategoryAndSubcategory,
  isCycleLocked,
} from '../storage/localDb';
import {
  addMonthsToCompetencia,
  formatCompetenciaShort,
  formatMoney,
  getTodayISO,
  parseBRL,
} from '../utils/format';
import {
  extractReceiptFromImage,
  parseVoicePurchaseTranscript,
} from '../utils/quickCaptureParser';
import type { QuickCaptureMode } from './QuickActionFab';

type UnifiedPaymentChannel =
  | { type: 'card'; cardName: string; label: string }
  | { type: 'pix'; label: 'Pix' }
  | { type: 'debito_inter'; label: 'Débito Inter' };

type RecurrenceMode = 'avista' | 'parcelado' | 'fixo';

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

export type QuickCapturePreset = 'default' | 'fixed_debit' | 'card_installment';

interface QuickCaptureModalProps {
  open: boolean;
  initialMode: QuickCaptureMode;
  initialPreset?: QuickCapturePreset;
  db: LocalFinanceDB;
  effectiveRole?: UserRole;
  currentUserEmail: string;
  selectedCompetencia: string;
  onClose: () => void;
  onRequestAddTransactions: (
    txs: FinanceTransaction[],
    recurringRule?: RecurringExpenseRule,
    successMessage?: string
  ) => void;
  onNotify: (msg: string, tone?: 'success' | 'warning') => void;
}

function getPreferredCardLabel(name: string, shortLabel?: string): string {
  if (name === 'Cartão Atacadão') return 'Cartão Atacadão';
  if (name === 'Banco Inter') return 'Cartão Inter';
  if (name === 'Cartão Evandro') return 'Cartão Evandro';
  return shortLabel || name;
}

export function QuickCaptureModal({
  open,
  initialMode,
  initialPreset = 'default',
  db,
  effectiveRole = 'master',
  currentUserEmail,
  selectedCompetencia,
  onClose,
  onRequestAddTransactions,
  onNotify,
}: QuickCaptureModalProps) {
  const isOperationalUser = effectiveRole !== 'master';
  const activeCards = useMemo(() => {
    const all = getActiveCards(db);
    // Keep preferred cards upfront in order: Cartão Atacadão, Banco Inter (Cartão Inter), Cartão Evandro
    const priority = ['Cartão Atacadão', 'Banco Inter', 'Cartão Evandro'];
    return [...all].sort((a, b) => {
      const ia = priority.indexOf(a.name);
      const ib = priority.indexOf(b.name);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.name.localeCompare(b.name);
    });
  }, [db]);
  const categories = useMemo(() => getCategories(db), [db]);

  const resolvedInitialMode: QuickCaptureMode =
    isOperationalUser && initialMode === 'audio' ? 'manual' : initialMode;
  const [mode, setMode] = useState<QuickCaptureMode>(resolvedInitialMode);

  // Unified payment method state (cards preferred at top + Pix + Débito Inter for Master)
  const [paymentChoice, setPaymentChoice] = useState<string>(
    `card:${activeCards[0]?.name || 'Cartão Atacadão'}`
  );
  const [recurrenceMode, setRecurrenceMode] = useState<RecurrenceMode>('avista');

  // Editable review fields (NEVER auto-saved without user confirmation)
  const [description, setDescription] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [amountMode, setAmountMode] = useState<'total' | 'parcela'>('total');
  const [installments, setInstallments] = useState(2);
  const [isClosedInvoiceChoice, setIsClosedInvoiceChoice] = useState(false);
  const [purchaseDate, setPurchaseDate] = useState(getTodayISO);
  const [attachmentNote, setAttachmentNote] = useState('');
  const [categoryOverride, setCategoryOverride] = useState('');
  const [subcategoryOverride, setSubcategoryOverride] = useState('');
  const [captureOrigin, setCaptureOrigin] = useState<'manual' | 'foto' | 'audio'>(initialMode);

  // Photo OCR state
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [isReadingPhoto, setIsReadingPhoto] = useState(false);
  const [ocrProgress, setOcrProgress] = useState(0);
  const [ocrRawText, setOcrRawText] = useState('');
  const [showRawOcr, setShowRawOcr] = useState(false);
  const [extractionHints, setExtractionHints] = useState<string[]>([]);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  // Voice dictation state
  const [isListening, setIsListening] = useState(false);
  const [voiceTranscript, setVoiceTranscript] = useState('');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const selectedChannel = useMemo<UnifiedPaymentChannel>(() => {
    if (!isOperationalUser && paymentChoice === 'pix') {
      return { type: 'pix', label: 'Pix' };
    }
    if (!isOperationalUser && paymentChoice === 'debito_inter') {
      return { type: 'debito_inter', label: 'Débito Inter' };
    }
    const rawCard = paymentChoice.startsWith('card:')
      ? paymentChoice.slice(5)
      : activeCards[0]?.name || 'Cartão Atacadão';
    const cardObj = activeCards.find((c) => c.name === rawCard) || activeCards[0];
    const resolvedName = cardObj?.name || 'Cartão Atacadão';
    return {
      type: 'card',
      cardName: resolvedName,
      label: getPreferredCardLabel(resolvedName, cardObj?.shortLabel),
    };
  }, [paymentChoice, activeCards, isOperationalUser]);

  const isCardChannel = selectedChannel.type === 'card';
  const cardName = selectedChannel.type === 'card' ? selectedChannel.cardName : 'Cartão Atacadão';
  const effectiveInstallments = recurrenceMode === 'parcelado' ? Math.max(2, installments) : 1;

  // Reset cleanly whenever modal opens
  useEffect(() => {
    if (!open) {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
        recognitionRef.current = null;
      }
      setIsListening(false);
      return;
    }
    const nextMode: QuickCaptureMode =
      isOperationalUser && initialMode === 'audio' ? 'manual' : initialMode;
    setMode(nextMode);
    setCaptureOrigin(nextMode);

    const todayISO = getTodayISO();
    const defaultDateForCycle =
      selectedCompetencia && selectedCompetencia !== todayISO.slice(0, 7)
        ? `${selectedCompetencia}-10`
        : todayISO;

    if (!isOperationalUser && initialPreset === 'fixed_debit') {
      setPaymentChoice('pix');
      setRecurrenceMode('fixo');
      setPurchaseDate(defaultDateForCycle);
    } else if (initialPreset === 'card_installment') {
      setPaymentChoice(`card:${activeCards[0]?.name || 'Cartão Atacadão'}`);
      setRecurrenceMode('parcelado');
      setInstallments(2);
      setPurchaseDate(defaultDateForCycle);
    } else {
      setPaymentChoice(`card:${activeCards[0]?.name || 'Cartão Atacadão'}`);
      setRecurrenceMode('avista');
      setInstallments(2);
      setPurchaseDate(todayISO);
    }

    setDescription('');
    setAmountInput('');
    setAmountMode('total');
    setIsClosedInvoiceChoice(false);
    setAttachmentNote('');
    setCategoryOverride('');
    setSubcategoryOverride('');
    setOcrRawText('');
    setShowRawOcr(false);
    setExtractionHints([]);
    setVoiceTranscript('');
    setVoiceError(null);
    setIsReadingPhoto(false);
    setOcrProgress(0);
    setPhotoPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, [open, initialMode, initialPreset, selectedCompetencia, activeCards, isOperationalUser]);

  // Revoke object URL on unmount
  useEffect(() => {
    return () => {
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    };
  }, [photoPreviewUrl]);

  const inferredTaxonomy = useMemo(
    () =>
      inferCategoryAndSubcategory(
        description,
        isCardChannel ? 'cartao' : 'fixo',
        undefined,
        categories
      ),
    [description, isCardChannel, categories]
  );

  const effectiveCategory = categoryOverride || inferredTaxonomy.category;
  const activeCatObj = useMemo(
    () => categories.find((c) => c.name === effectiveCategory) || categories[0],
    [categories, effectiveCategory]
  );
  const effectiveSubcategory =
    subcategoryOverride && activeCatObj?.subcategories.includes(subcategoryOverride)
      ? subcategoryOverride
      : activeCatObj?.subcategories.includes(inferredTaxonomy.subcategory)
        ? inferredTaxonomy.subcategory
        : activeCatObj?.subcategories[0] || 'Outros';

  const cardCycle = useMemo(() => getCardCycle(db, cardName), [db, cardName]);
  const previewFirstComp = useMemo(() => {
    if (isCardChannel) {
      return computeCardFirstCompetencia(purchaseDate, cardCycle.closingDay);
    }
    return purchaseDate.slice(0, 7) || selectedCompetencia;
  }, [isCardChannel, purchaseDate, cardCycle.closingDay, selectedCompetencia]);

  const parsedAmount = parseBRL(amountInput);

  const installmentPreview = useMemo(
    () =>
      computeCardInstallmentImpactPreview({
        purchaseDate,
        closingDay: isCardChannel ? cardCycle.closingDay : 31,
        totalInstallments: effectiveInstallments,
        inputAmount: parsedAmount,
        amountMode,
        currentCompetencia: selectedCompetencia,
      }),
    [
      purchaseDate,
      isCardChannel,
      cardCycle.closingDay,
      effectiveInstallments,
      parsedAmount,
      amountMode,
      selectedCompetencia,
    ]
  );

  const threeMonthImpact = useMemo(
    () =>
      computeThreeMonthInstallmentImpact(db, selectedCompetencia, {
        purchaseDate,
        closingDay: isCardChannel ? cardCycle.closingDay : 31,
        totalInstallments: effectiveInstallments,
        inputAmount: parsedAmount,
        amountMode,
      }),
    [
      db,
      selectedCompetencia,
      purchaseDate,
      isCardChannel,
      cardCycle.closingDay,
      effectiveInstallments,
      parsedAmount,
      amountMode,
    ]
  );

  // Check how many future installments in the 1/N series are already created so we only propagate missing ones
  const existingSeriesCount = useMemo(() => {
    if (!isCardChannel || recurrenceMode !== 'parcelado' || parsedAmount <= 0) return 0;
    const perParcela =
      amountMode === 'parcela' ? parsedAmount : Number((parsedAmount / effectiveInstallments).toFixed(2));
    const existingKeys = new Set(db.transactions.map((t) => getTransactionAntiDuplicateKey(t)));
    let alreadyInDb = 0;
    for (let k = 2; k <= effectiveInstallments; k += 1) {
      const key = buildExactAntiDuplicateKey({
        cardName,
        purchaseDate,
        amount: perParcela,
        installmentNumber: k,
        totalInstallments: effectiveInstallments,
      });
      if (existingKeys.has(key)) alreadyInDb += 1;
    }
    return alreadyInDb;
  }, [
    isCardChannel,
    recurrenceMode,
    parsedAmount,
    amountMode,
    effectiveInstallments,
    db.transactions,
    cardName,
    purchaseDate,
  ]);

  // Immediate Teto de Compras impact (calculated from cycle gross sales / checkpoint, separate from cash)
  const restockSummary = useMemo(
    () => computeRestockCeilingSummary(db, selectedCompetencia),
    [db, selectedCompetencia]
  );
  const consumesCeiling = Boolean(activeCatObj?.consumesRestockCeiling);

  const immediateCeilingImpactBRL = useMemo(() => {
    if (!consumesCeiling || parsedAmount <= 0) return 0;
    if (recurrenceMode === 'fixo') {
      return previewFirstComp === selectedCompetencia ? parsedAmount : 0;
    }
    return installmentPreview.inCurrentCycleTotal;
  }, [
    consumesCeiling,
    parsedAmount,
    recurrenceMode,
    previewFirstComp,
    selectedCompetencia,
    installmentPreview.inCurrentCycleTotal,
  ]);

  const projectedAvailableAfterPurchase = Number(
    (restockSummary.disponivelReposicao - immediateCeilingImpactBRL).toFixed(2)
  );
  const projectedPctAfterPurchase =
    restockSummary.hasActiveCeiling && restockSummary.tetoAtivo > 0
      ? Math.round(
          ((restockSummary.consumidoReposicao + immediateCeilingImpactBRL) /
            restockSummary.tetoAtivo) *
            100
        )
      : 0;

  const targetCycleLocked = useMemo(
    () => isCycleLocked(db, previewFirstComp),
    [db, previewFirstComp]
  );

  const speechApiSupported = useMemo(() => {
    if (typeof window === 'undefined') return false;
    const w = window as unknown as {
      SpeechRecognition?: unknown;
      webkitSpeechRecognition?: unknown;
    };
    return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
  }, []);

  if (!open) return null;

  const applyVoiceText = (text: string) => {
    if (!text.trim()) return;
    const parsed = parseVoicePurchaseTranscript(text, activeCards, categories);
    setPaymentChoice(`card:${parsed.cardName}`);
    setDescription(parsed.description);
    if (parsed.amount !== null) {
      setAmountInput(parsed.amount.toFixed(2).replace('.', ','));
    }
    if (parsed.installments > 1) {
      setRecurrenceMode('parcelado');
      setInstallments(parsed.installments);
    } else {
      setRecurrenceMode('avista');
    }
    setPurchaseDate(parsed.purchaseDate);
    setCategoryOverride(parsed.category);
    setSubcategoryOverride(parsed.subcategory);
    setCaptureOrigin('audio');
    setExtractionHints(parsed.confidenceNotes);
  };

  const handleToggleVoiceRecording = () => {
    setVoiceError(null);
    if (isListening && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      setIsListening(false);
      return;
    }

    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechCtor) {
      setVoiceError(
        'Ditado nativo não suportado neste navegador. Digite ou use o microfone do teclado abaixo e toque em "Interpretar".'
      );
      return;
    }

    try {
      const rec = new SpeechCtor();
      rec.lang = 'pt-BR';
      rec.continuous = false;
      rec.interimResults = true;
      recognitionRef.current = rec;

      let latestText = '';
      rec.onresult = (event) => {
        const parts: string[] = [];
        for (let i = 0; i < event.results.length; i += 1) {
          parts.push(event.results[i][0].transcript);
        }
        latestText = parts.join(' ').trim();
        setVoiceTranscript(latestText);
      };

      rec.onerror = (ev) => {
        setIsListening(false);
        const code = ev.error || '';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setVoiceError(
            'Permissão de microfone bloqueada. Libere o microfone ou digite a frase curta abaixo.'
          );
        } else if (code !== 'no-speech' && code !== 'aborted') {
          setVoiceError('Não foi possível transcrever o áudio. Tente falar novamente ou digite abaixo.');
        }
      };

      rec.onend = () => {
        setIsListening(false);
        if (latestText.trim()) {
          applyVoiceText(latestText);
        }
      };

      setIsListening(true);
      rec.start();
    } catch {
      setIsListening(false);
      setVoiceError('Não foi possível iniciar o microfone agora. Digite a frase curta abaixo.');
    }
  };

  const handlePhotoSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    const nextUrl = URL.createObjectURL(file);
    setPhotoPreviewUrl(nextUrl);
    setIsReadingPhoto(true);
    setOcrProgress(8);
    setCaptureOrigin('foto');
    setExtractionHints([]);

    try {
      const extracted = await extractReceiptFromImage(file, activeCards, categories, (pct) => {
        setOcrProgress(Math.max(10, pct));
      });
      setPaymentChoice(`card:${extracted.cardName}`);
      setDescription(extracted.description);
      if (extracted.amount !== null) {
        setAmountInput(extracted.amount.toFixed(2).replace('.', ','));
      }
      if (extracted.installments > 1) {
        setRecurrenceMode('parcelado');
        setInstallments(extracted.installments);
      } else {
        setRecurrenceMode('avista');
      }
      setPurchaseDate(extracted.purchaseDate);
      setAttachmentNote(extracted.attachmentNote);
      setCategoryOverride(extracted.category);
      setSubcategoryOverride(extracted.subcategory);
      setOcrRawText(extracted.rawText);
      setExtractionHints(extracted.confidenceNotes);
      onNotify('Cupom lido! Confira os campos abaixo antes de salvar.');
    } catch {
      setAttachmentNote(`Foto: ${file.name.slice(0, 28)}`);
      setExtractionHints(['Não foi possível ler o texto automaticamente — preencha os campos abaixo.']);
      onNotify('Leitura automática indisponível para esta foto. Preencha os campos manualmente.', 'warning');
    } finally {
      setIsReadingPhoto(false);
      setOcrProgress(100);
      if (cameraInputRef.current) cameraInputRef.current.value = '';
      if (galleryInputRef.current) galleryInputRef.current.value = '';
    }
  };

  const handleSubmitReview = (e: FormEvent) => {
    e.preventDefault();
    if (isCycleLocked(db, previewFirstComp)) {
      onNotify(
        `O ciclo ${formatCompetenciaShort(previewFirstComp)} está travado. Reabra na aba Fechamento (com motivo) antes de lançar.`,
        'warning'
      );
      return;
    }

    const val = parseBRL(amountInput);
    const desc = description.trim();
    if (!desc || val <= 0) {
      onNotify('Informe descrição e valor válido para confirmar o lançamento.', 'warning');
      return;
    }

    const originLabel =
      captureOrigin === 'foto' ? ' (Foto)' : captureOrigin === 'audio' ? ' (Áudio)' : '';

    // 1. Fixo mensal (Master only) -> creates monthly recurring rule (Pix / Débito Inter / Cartão)
    if (!isOperationalUser && recurrenceMode === 'fixo') {
      const paymentMethod =
        selectedChannel.type === 'debito_inter' ? 'Débito' : 'Pix';
      const noteText =
        selectedChannel.type === 'card'
          ? [
              `Fixo mensal (${selectedChannel.label})`,
              attachmentNote.trim(),
            ]
              .filter(Boolean)
              .join(' · ')
          : attachmentNote.trim() || undefined;

      const built = createBillOrPixTransactions({
        description: desc,
        paymentMethod,
        amount: val,
        dueDate: purchaseDate,
        totalInstallments: 1,
        isRecurring: true,
        category: effectiveCategory,
        subcategory: effectiveSubcategory,
        note: noteText,
        createdBy: currentUserEmail,
      });

      onClose();
      onRequestAddTransactions(
        built.transactions,
        built.recurringRule,
        `Fixo mensal "${desc}" criado a partir de ${formatCompetenciaShort(previewFirstComp)}.`
      );
      return;
    }

    // 2. Pix or Débito Inter (À vista or Parcelado 1/N)
    if (!isCardChannel) {
      const paymentMethod = selectedChannel.type === 'debito_inter' ? 'Débito' : 'Pix';
      const count = recurrenceMode === 'parcelado' ? Math.max(2, installments) : 1;
      const perInstallment =
        recurrenceMode === 'parcelado' && amountMode === 'total'
          ? Number((val / count).toFixed(2))
          : val;
      const built = createBillOrPixTransactions({
        description: desc,
        paymentMethod,
        amount: perInstallment,
        dueDate: purchaseDate,
        totalInstallments: count,
        isRecurring: false,
        category: effectiveCategory,
        subcategory: effectiveSubcategory,
        note: attachmentNote.trim() || (selectedChannel.type === 'debito_inter' ? 'Débito Inter' : undefined),
        createdBy: currentUserEmail,
      });

      onClose();
      onRequestAddTransactions(
        built.transactions,
        undefined,
        count > 1
          ? `Lançamento ${selectedChannel.label} parcelado em ${count}x salvo.`
          : `Lançamento ${selectedChannel.label} salvo em ${formatCompetenciaShort(previewFirstComp)}.`
      );
      return;
    }

    // 3. Card purchase (À vista or Parcelado 1/N — propagating ONLY uncreated future months!)
    const baseTxs = createCardPurchaseTransactions({
      cardName,
      description: desc,
      purchaseDate,
      amountMode,
      inputAmount: val,
      totalInstallments: effectiveInstallments,
      closingDay: cardCycle.closingDay,
      dueDay: cardCycle.dueDay,
      category: effectiveCategory,
      subcategory: effectiveSubcategory,
      attachmentNote,
      captureOrigin,
      createdBy: currentUserEmail,
      existingTransactions: db.transactions,
    });

    const txs =
      !isOperationalUser && recurrenceMode === 'avista' && isClosedInvoiceChoice
        ? baseTxs.map((t) => ({
            ...t,
            isClosedInvoice: true,
            projectedStatus: 'Realizado' as const,
          }))
        : baseTxs;

    const skippedFuture = Math.max(0, effectiveInstallments - txs.length);
    const futureSuffix =
      skippedFuture > 0
        ? ` (${skippedFuture} parcela(s) futura(s) já existente(s) preservada(s))`
        : '';

    onClose();
    onRequestAddTransactions(
      txs,
      undefined,
      effectiveInstallments > 1
        ? `Compra${originLabel} ${effectiveInstallments}x lançada no ${selectedChannel.label}${futureSuffix}.`
        : isClosedInvoiceChoice
          ? `Fatura fechada lançada no ${selectedChannel.label} (${formatCompetenciaShort(previewFirstComp)}).`
          : `Compra${originLabel} lançada no ${selectedChannel.label} (${formatCompetenciaShort(previewFirstComp)}).`
    );
  };

  return (
    <div
      className="print:hidden fixed inset-0 z-[75] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-capture-title"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[92vh] bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header + Mode Switcher */}
        <div className="px-5 py-4 border-b border-[#E2E8F0] dark:border-[#243044] space-y-3 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2
                id="quick-capture-title"
                className="text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]"
              >
                {isOperationalUser ? 'Lançamento Rápido no Cartão' : 'Entrada Rápida Unificada'}
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                {isOperationalUser
                  ? 'Revise os campos antes de salvar · impacto imediato no teto'
                  : 'Cartões, Pix ou Débito Inter · À vista, 1/N ou Fixo mensal'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F4F6F8] dark:hover:bg-[#1D273B]"
              aria-label="Fechar"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div
            className={`grid ${isOperationalUser ? 'grid-cols-2' : 'grid-cols-3'} gap-1.5 p-1 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044]`}
          >
            {(
              isOperationalUser
                ? ([
                    { id: 'manual', label: 'Compra no cartão', icon: CreditCard },
                    { id: 'foto', label: 'Comprovante / foto', icon: Camera },
                  ] as const)
                : ([
                    { id: 'manual', label: 'Manual', icon: CreditCard },
                    { id: 'foto', label: 'Por foto', icon: Camera },
                    { id: 'audio', label: 'Por áudio', icon: Mic },
                  ] as const)
            ).map((opt) => {
              const Icon = opt.icon;
              const active = mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setMode(opt.id);
                    if (opt.id === 'manual') setCaptureOrigin('manual');
                  }}
                  className={`min-h-[38px] px-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors ${
                    active
                      ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white'
                      : 'text-[#475569] dark:text-[#94A3B8]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Content */}
        <form onSubmit={handleSubmitReview} className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* PHOTO CAPTURE PANEL */}
          {mode === 'foto' && (
            <div className="rounded-2xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3.5 space-y-3">
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={(e) => void handlePhotoSelected(e)}
                className="hidden"
              />
              <input
                ref={galleryInputRef}
                type="file"
                accept="image/*"
                onChange={(e) => void handlePhotoSelected(e)}
                className="hidden"
              />

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isReadingPhoto}
                  onClick={() => cameraInputRef.current?.click()}
                  className="min-h-[44px] px-3 rounded-xl bg-[#047857] hover:bg-[#065F46] dark:bg-[#10B981] text-white dark:text-[#0B0F17] text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Camera className="w-4 h-4 shrink-0" />
                  <span>Tirar foto</span>
                </button>
                <button
                  type="button"
                  disabled={isReadingPhoto}
                  onClick={() => galleryInputRef.current?.click()}
                  className="min-h-[44px] px-3 rounded-xl border border-[#E2E8F0] dark:border-[#243044] bg-white dark:bg-[#141B29] text-[#0F172A] dark:text-[#F8FAFC] text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <ImageIcon className="w-4 h-4 shrink-0" />
                  <span>Galeria</span>
                </button>
              </div>

              {isReadingPhoto && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-[#0057B8] dark:text-[#3B82F6]">
                    <span className="inline-flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Lendo cupom / nota...</span>
                    </span>
                    <span className="num-value">{ocrProgress}%</span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-[#E2E8F0] dark:bg-[#243044] overflow-hidden">
                    <div
                      className="h-full bg-[#0057B8] dark:bg-[#3B82F6] transition-all duration-200"
                      style={{ width: `${ocrProgress}%` }}
                    />
                  </div>
                </div>
              )}

              {photoPreviewUrl && (
                <div className="flex items-start gap-3">
                  <img
                    src={photoPreviewUrl}
                    alt="Prévia do comprovante"
                    className="w-16 h-20 object-cover rounded-xl border border-[#E2E8F0] dark:border-[#243044] shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-1 text-xs">
                    <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                      Comprovante carregado
                    </p>
                    {extractionHints.length > 0 && (
                      <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                        {extractionHints.join(' · ')}
                      </p>
                    )}
                    {ocrRawText && (
                      <button
                        type="button"
                        onClick={() => setShowRawOcr((v) => !v)}
                        className="text-[11px] font-semibold text-[#0057B8] dark:text-[#3B82F6] hover:underline"
                      >
                        {showRawOcr ? 'Ocultar texto lido' : 'Ver texto lido da foto'}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {showRawOcr && ocrRawText && (
                <pre className="p-2.5 rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] text-[10px] text-[#475569] dark:text-[#94A3B8] max-h-28 overflow-y-auto whitespace-pre-wrap">
                  {ocrRawText}
                </pre>
              )}
            </div>
          )}

          {/* AUDIO DICTATION PANEL */}
          {mode === 'audio' && (
            <div className="rounded-2xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs">
                  <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Ditado rápido de lançamento
                  </p>
                  <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                    Ex.: "Atacadão, 184 e 50, 2x, hoje" ou "Inter, posto, 150 reais, ontem"
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleToggleVoiceRecording}
                  className={`min-h-[44px] px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-colors ${
                    isListening
                      ? 'bg-[#B91C1C] dark:bg-[#EF4444] text-white animate-pulse'
                      : 'bg-[#0284C7] hover:bg-[#0369A1] dark:bg-[#38BDF8] text-white dark:text-[#0B0F17]'
                  }`}
                >
                  {isListening ? (
                    <>
                      <MicOff className="w-4 h-4" />
                      <span>Parar</span>
                    </>
                  ) : (
                    <>
                      <Mic className="w-4 h-4" />
                      <span>{speechApiSupported ? 'Gravar voz' : 'Tentar mic'}</span>
                    </>
                  )}
                </button>
              </div>

              {voiceError && (
                <p className="text-[11px] font-semibold text-[#B45309] dark:text-[#F59E0B]">
                  {voiceError}
                </p>
              )}

              <div className="flex gap-2">
                <input
                  type="text"
                  value={voiceTranscript}
                  onChange={(e) => setVoiceTranscript(e.target.value)}
                  placeholder="Transcrição do áudio (ou digite a frase curta)..."
                  className="flex-1 min-h-[42px] px-3 rounded-xl bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] text-xs text-[#0F172A] dark:text-[#F8FAFC]"
                />
                <button
                  type="button"
                  onClick={() => applyVoiceText(voiceTranscript)}
                  disabled={!voiceTranscript.trim()}
                  className="min-h-[42px] px-3 rounded-xl bg-[#0F172A] dark:bg-[#F8FAFC] text-white dark:text-[#0F172A] text-xs font-bold inline-flex items-center gap-1 disabled:opacity-40 shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Interpretar</span>
                </button>
              </div>

              {extractionHints.length > 0 && (
                <p className="text-[11px] font-semibold text-[#047857] dark:text-[#10B981]">
                  {extractionHints.join(' · ')}
                </p>
              )}
            </div>
          )}

          {targetCycleLocked && (
            <div className="p-3 rounded-xl bg-[#FEF3C7]/75 dark:bg-[#F59E0B]/15 text-xs font-semibold text-[#B45309] dark:text-[#FCD34D] flex items-center gap-2">
              <Lock className="w-4 h-4 shrink-0" />
              <span>
                {isOperationalUser
                  ? `O ciclo ${formatCompetenciaShort(previewFirstComp)} está fechado pelo Master.`
                  : `O ciclo ${formatCompetenciaShort(previewFirstComp)} está travado. Use "Reabrir para ajuste" no Fechamento (com motivo) para lançar.`}
              </span>
            </div>
          )}

          {/* UNIFIED FORM: Forma de Pagamento, Data, Descrição, Valor, Recorrência */}
          <div className="space-y-3">
            {/* Forma de Pagamento — Preferred Cards at top + Pix & Débito Inter */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Forma de Pagamento
                </span>
                {captureOrigin !== 'manual' && (
                  <span className="text-[11px] font-semibold text-[#0057B8] dark:text-[#3B82F6]">
                    Origem: {captureOrigin === 'foto' ? 'Foto' : 'Áudio'}
                  </span>
                )}
              </div>

              {/* Row 1: Preferred cards upfront */}
              <div className="grid grid-cols-3 gap-1.5">
                {activeCards.slice(0, 3).map((c) => {
                  const key = `card:${c.name}`;
                  const selected = paymentChoice === key;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setPaymentChoice(key)}
                      className={`min-h-[42px] px-2 rounded-xl text-xs font-bold border transition-colors ${
                        selected
                          ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                          : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                      }`}
                    >
                      {getPreferredCardLabel(c.name, c.shortLabel)}
                    </button>
                  );
                })}
              </div>

              {/* Row 2 (Master): Pix & Débito Inter */}
              {!isOperationalUser && (
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPaymentChoice('pix')}
                    className={`min-h-[38px] px-3 rounded-xl text-xs font-bold border inline-flex items-center justify-center gap-1.5 transition-colors ${
                      paymentChoice === 'pix'
                        ? 'bg-[#047857] dark:bg-[#10B981] text-white dark:text-[#0B0F17] border-transparent'
                        : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                    }`}
                  >
                    <Landmark className="w-3.5 h-3.5" />
                    <span>Pix</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentChoice('debito_inter')}
                    className={`min-h-[38px] px-3 rounded-xl text-xs font-bold border inline-flex items-center justify-center gap-1.5 transition-colors ${
                      paymentChoice === 'debito_inter'
                        ? 'bg-[#EA580C] dark:bg-[#FB923C] text-white dark:text-[#0B0F17] border-transparent'
                        : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                    }`}
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    <span>Débito Inter</span>
                  </button>
                </div>
              )}
            </div>

            {/* Data + Valor */}
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Data
                </span>
                <input
                  type="date"
                  required
                  value={purchaseDate}
                  onChange={(e) => setPurchaseDate(e.target.value)}
                  className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </label>

              <label className="space-y-1">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Valor{' '}
                  {recurrenceMode === 'parcelado'
                    ? amountMode === 'total'
                      ? '(Total)'
                      : '(da Parcela)'
                    : '(R$)'}
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  placeholder="R$ 0,00"
                  className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-bold num-value text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </label>
            </div>

            {/* Description */}
            <label className="block space-y-1">
              <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Descrição
              </span>
              <input
                type="text"
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Ex.: Atacadão, Picolé, Internet, Posto Ipiranga..."
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]"
              />
            </label>

            {/* Recorrência: À vista | Parcelado 1/N | Fixo mensal */}
            <div className="space-y-1.5">
              <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Recorrência
              </span>
              <div
                className={`grid ${isOperationalUser ? 'grid-cols-2' : 'grid-cols-3'} gap-1.5`}
              >
                <button
                  type="button"
                  onClick={() => setRecurrenceMode('avista')}
                  className={`min-h-[40px] px-2 rounded-xl text-xs font-bold border transition-colors ${
                    recurrenceMode === 'avista'
                      ? 'bg-[#0F172A] dark:bg-[#F8FAFC] text-white dark:text-[#0F172A] border-transparent'
                      : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                  }`}
                >
                  À vista
                </button>
                <button
                  type="button"
                  onClick={() => setRecurrenceMode('parcelado')}
                  className={`min-h-[40px] px-2 rounded-xl text-xs font-bold border transition-colors ${
                    recurrenceMode === 'parcelado'
                      ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                      : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                  }`}
                >
                  Parcelado 1/N
                </button>
                {!isOperationalUser && (
                  <button
                    type="button"
                    onClick={() => setRecurrenceMode('fixo')}
                    className={`min-h-[40px] px-2 rounded-xl text-xs font-bold border inline-flex items-center justify-center gap-1 transition-colors ${
                      recurrenceMode === 'fixo'
                        ? 'bg-[#6D28D9] dark:bg-[#A78BFA] text-white dark:text-[#0B0F17] border-transparent'
                        : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                    }`}
                  >
                    <Repeat className="w-3.5 h-3.5" />
                    <span>Fixo mensal</span>
                  </button>
                )}
              </div>
            </div>

            {!isOperationalUser && isCardChannel && recurrenceMode === 'avista' && (
              <label className="flex items-center gap-2 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] px-3 py-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={isClosedInvoiceChoice}
                  onChange={(e) => setIsClosedInvoiceChoice(e.target.checked)}
                  className="w-4 h-4 rounded accent-[#047857]"
                />
                <span className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  Marcar como Fatura Fechada paga no ciclo (concilia parcelas sem duplicar)
                </span>
              </label>
            )}

            {recurrenceMode === 'parcelado' && (
              <div className="space-y-2 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3">
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[11px] font-bold text-[#475569] dark:text-[#94A3B8]">
                      Número de parcelas (N)
                    </span>
                    <select
                      value={installments}
                      onChange={(e) => setInstallments(Number(e.target.value))}
                      className="w-full min-h-[40px] px-2.5 rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                    >
                      {Array.from({ length: 23 }, (_, idx) => idx + 2).map((n) => (
                        <option key={n} value={n}>
                          {n}x (1/{n} até {n}/{n})
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="space-y-1">
                    <span className="text-[11px] font-bold text-[#475569] dark:text-[#94A3B8]">
                      Valor informado
                    </span>
                    <div className="grid grid-cols-2 gap-1">
                      <button
                        type="button"
                        onClick={() => setAmountMode('total')}
                        className={`min-h-[40px] rounded-lg border text-[11px] font-bold ${
                          amountMode === 'total'
                            ? 'bg-[#0057B8]/12 border-[#0057B8]/40 text-[#0057B8] dark:text-[#3B82F6]'
                            : 'bg-white dark:bg-[#141B29] border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8]'
                        }`}
                      >
                        Total
                      </button>
                      <button
                        type="button"
                        onClick={() => setAmountMode('parcela')}
                        className={`min-h-[40px] rounded-lg border text-[11px] font-bold ${
                          amountMode === 'parcela'
                            ? 'bg-[#0057B8]/12 border-[#0057B8]/40 text-[#0057B8] dark:text-[#3B82F6]'
                            : 'bg-white dark:bg-[#141B29] border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8]'
                        }`}
                      >
                        Parcela
                      </button>
                    </div>
                  </div>
                </div>
                {existingSeriesCount > 0 && (
                  <p className="text-[11px] font-semibold text-[#047857] dark:text-[#10B981]">
                    {existingSeriesCount} parcela(s) futura(s) já existe(m) na série e não serão
                    duplicadas (propagando apenas meses pendentes).
                  </p>
                )}
              </div>
            )}

            {/* Receipt Note + Auto Category/Subcategory */}
            <label className="block space-y-1">
              <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] inline-flex items-center gap-1">
                <Paperclip className="w-3.5 h-3.5" />
                <span>Nota / Comprovante (opcional)</span>
              </span>
              <input
                type="text"
                value={attachmentNote}
                onChange={(e) => setAttachmentNote(e.target.value)}
                placeholder="Ex.: NF 482, recibo ou observação"
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs text-[#0F172A] dark:text-[#F8FAFC]"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Categoria (automática)
                </span>
                <select
                  value={effectiveCategory}
                  onChange={(e) => {
                    const nextCat = e.target.value;
                    setCategoryOverride(nextCat);
                    const obj = categories.find((c) => c.name === nextCat);
                    setSubcategoryOverride(obj?.subcategories[0] || '');
                  }}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-xs font-semibold text-[#475569] dark:text-[#94A3B8]">
                  Subcategoria
                </span>
                <select
                  value={effectiveSubcategory}
                  onChange={(e) => setSubcategoryOverride(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  {(activeCatObj?.subcategories || ['Outros']).map((sub) => (
                    <option key={sub} value={sub}>
                      {sub}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Prévia de impacto 1/N + Impacto Imediato no Teto de Compras */}
            <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3 space-y-2 text-[11px]">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  {recurrenceMode === 'fixo'
                    ? `Fixo mensal · início ${formatCompetenciaShort(previewFirstComp)}`
                    : isCardChannel
                      ? `1ª fatura ${formatCompetenciaShort(previewFirstComp)} (fecha dia ${cardCycle.closingDay}) · ${effectiveInstallments}x`
                      : `${selectedChannel.label} · ciclo ${formatCompetenciaShort(previewFirstComp)} (${effectiveInstallments}x)`}
                </span>
                <span
                  className={
                    consumesCeiling
                      ? 'font-bold text-[#0057B8] dark:text-[#3B82F6]'
                      : 'text-[#475569] dark:text-[#94A3B8]'
                  }
                >
                  {consumesCeiling ? 'Abate do Teto' : 'Fora do Teto'}
                </span>
              </div>

              {recurrenceMode !== 'fixo' && (
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] px-2.5 py-1.5">
                    <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">
                      Ciclo atual ({formatCompetenciaShort(installmentPreview.currentCompetencia)})
                    </p>
                    <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC] num-value">
                      {installmentPreview.inCurrentCycleCount} parcela(s)
                      {installmentPreview.inCurrentCycleTotal > 0
                        ? ` · ${formatMoney(installmentPreview.inCurrentCycleTotal, false)}`
                        : ''}
                    </p>
                  </div>
                  <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] px-2.5 py-1.5">
                    <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">
                      Próximo ciclo ({formatCompetenciaShort(installmentPreview.nextCompetencia)})
                    </p>
                    <p className="font-bold text-[#0057B8] dark:text-[#3B82F6] num-value">
                      {installmentPreview.inNextCycleCount} parcela(s)
                      {installmentPreview.inNextCycleTotal > 0
                        ? ` · ${formatMoney(installmentPreview.inNextCycleTotal, false)}`
                        : ''}
                    </p>
                  </div>
                </div>
              )}

              {/* Immediate Teto de Compras impact bar (separate from cash) */}
              <div className="rounded-lg bg-white dark:bg-[#141B29] border border-[#E2E8F0] dark:border-[#243044] px-2.5 py-2 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#475569] dark:text-[#94A3B8]">
                    Impacto no Teto de Compras ({formatCompetenciaShort(selectedCompetencia)})
                  </span>
                  {restockSummary.hasActiveCeiling ? (
                    <span
                      className={`font-extrabold num-value ${
                        projectedAvailableAfterPurchase < 0
                          ? 'text-[#B91C1C] dark:text-[#EF4444]'
                          : projectedPctAfterPurchase >= 80
                            ? 'text-[#B45309] dark:text-[#F59E0B]'
                            : 'text-[#047857] dark:text-[#10B981]'
                      }`}
                    >
                      {projectedPctAfterPurchase}% usado
                    </span>
                  ) : (
                    <span className="font-semibold text-[#475569] dark:text-[#94A3B8]">
                      {isOperationalUser
                        ? 'Aguardando definição do Master'
                        : 'Sem teto/checkpoint ativo'}
                    </span>
                  )}
                </div>

                {restockSummary.hasActiveCeiling ? (
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-[#475569] dark:text-[#94A3B8]">
                    <span>
                      Disponível atual:{' '}
                      <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                        {formatMoney(restockSummary.disponivelReposicao, false)}
                      </strong>
                    </span>
                    <span>
                      Após salvar:{' '}
                      <strong
                        className={`num-value ${
                          projectedAvailableAfterPurchase < 0
                            ? 'text-[#B91C1C] dark:text-[#EF4444]'
                            : 'text-[#047857] dark:text-[#10B981]'
                        }`}
                      >
                        {formatMoney(projectedAvailableAfterPurchase, false)}
                      </strong>
                    </span>
                  </div>
                ) : (
                  <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">
                    Usado em reposição no ciclo:{' '}
                    <strong className="num-value text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatMoney(restockSummary.consumidoReposicao + immediateCeilingImpactBRL, false)}
                    </strong>{' '}
                    (Teto calculado sobre o Faturamento Bruto do ciclo, separado do caixa).
                  </p>
                )}
              </div>

              {/* Real-time 3-month commitment impact preview for new installment purchases */}
              {isCardChannel && recurrenceMode === 'parcelado' && parsedAmount > 0 && (
                <div
                  className={`rounded-lg px-2.5 py-2 border space-y-1 ${
                    threeMonthImpact.hasAnyExceeding
                      ? 'bg-[#FEE2E2]/80 dark:bg-[#EF4444]/15 border-[#B91C1C]/40 text-[#991B1B] dark:text-[#FCA5A5]'
                      : 'bg-white dark:bg-[#141B29] border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#CBD5E1]'
                  }`}
                >
                  <p className="font-bold flex items-center gap-1.5 text-[11px]">
                    {threeMonthImpact.hasAnyExceeding && (
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>
                      {threeMonthImpact.hasAnyExceeding
                        ? 'Alerta: esta compra parcelada ultrapassa o teto nos próximos meses'
                        : 'Impacto nos próximos 3 meses (comprometimento de cartões)'}
                    </span>
                  </p>
                  <div className="space-y-0.5 text-[10px] num-value">
                    {threeMonthImpact.slots
                      .filter((s) => s.addedAmount > 0)
                      .map((s) => (
                        <p key={s.competencia}>
                          <strong>{s.monthName}</strong> sobe de{' '}
                          {formatMoney(s.beforeTotal, false)} para{' '}
                          <strong>{formatMoney(s.afterTotal, false)}</strong>
                          {s.exceedsCeiling
                            ? ` (acima do ${threeMonthImpact.baselineLabel}: ${formatMoney(s.ceilingBaseline, false)})`
                            : ''}
                        </p>
                      ))}
                  </div>
                </div>
              )}

              {recurrenceMode === 'parcelado' && installmentPreview.inLaterCyclesCount > 0 && (
                <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">
                  + {installmentPreview.inLaterCyclesCount} parcela(s) em ciclos posteriores (
                  {formatMoney(installmentPreview.inLaterCyclesTotal, false)}) até{' '}
                  {formatCompetenciaShort(
                    addMonthsToCompetencia(previewFirstComp, effectiveInstallments - 1)
                  )}
                  .
                </p>
              )}
            </div>
          </div>

          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[46px] px-4 rounded-xl border border-[#E2E8F0] dark:border-[#243044] text-sm font-semibold text-[#475569] dark:text-[#94A3B8]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isReadingPhoto || targetCycleLocked}
              className="flex-1 sm:flex-initial min-h-[46px] px-5 rounded-xl bg-[#0057B8] hover:bg-[#004694] dark:bg-[#3B82F6] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Conferir e Salvar</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
