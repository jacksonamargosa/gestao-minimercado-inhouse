import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Camera,
  CheckCircle2,
  CreditCard,
  Image as ImageIcon,
  Loader2,
  Lock,
  Mic,
  MicOff,
  Paperclip,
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
  computeCardFirstCompetencia,
  computeCardInstallmentImpactPreview,
  createCardPurchaseTransactions,
  getActiveCards,
  getCardCycle,
  getCategories,
  inferCategoryAndSubcategory,
  isCycleLocked,
} from '../storage/localDb';
import { formatCompetenciaShort, formatMoney, getTodayISO, parseBRL } from '../utils/format';
import {
  extractReceiptFromImage,
  parseVoicePurchaseTranscript,
} from '../utils/quickCaptureParser';
import type { QuickCaptureMode } from './QuickActionFab';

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

interface QuickCaptureModalProps {
  open: boolean;
  initialMode: QuickCaptureMode;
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

export function QuickCaptureModal({
  open,
  initialMode,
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
    // Keep the 3 operational cards upfront (Atacadão, Inter, Evandro)
    return all.length > 0 ? all : [];
  }, [db]);
  const categories = useMemo(() => getCategories(db), [db]);

  const resolvedInitialMode: QuickCaptureMode =
    isOperationalUser && initialMode === 'audio' ? 'manual' : initialMode;
  const [mode, setMode] = useState<QuickCaptureMode>(resolvedInitialMode);

  // Editable review fields (NEVER auto-saved without user confirmation)
  const [cardName, setCardName] = useState<string>(activeCards[0]?.name || 'Cartão Atacadão');
  const [description, setDescription] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [amountMode, setAmountMode] = useState<'total' | 'parcela'>('total');
  const [installments, setInstallments] = useState(1);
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
    setCardName(activeCards[0]?.name || 'Cartão Atacadão');
    setDescription('');
    setAmountInput('');
    setAmountMode('total');
    setInstallments(1);
    setPurchaseDate(getTodayISO());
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
  }, [open, initialMode, activeCards]);

  // Revoke object URL on unmount
  useEffect(() => {
    return () => {
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    };
  }, [photoPreviewUrl]);

  const inferredTaxonomy = useMemo(
    () => inferCategoryAndSubcategory(description, 'cartao', undefined, categories),
    [description, categories]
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
  const previewFirstComp = useMemo(
    () => computeCardFirstCompetencia(purchaseDate, cardCycle.closingDay),
    [purchaseDate, cardCycle.closingDay]
  );
  const installmentPreview = useMemo(
    () =>
      computeCardInstallmentImpactPreview({
        purchaseDate,
        closingDay: cardCycle.closingDay,
        totalInstallments: installments,
        inputAmount: parseBRL(amountInput),
        amountMode,
        currentCompetencia: selectedCompetencia,
      }),
    [purchaseDate, cardCycle.closingDay, installments, amountInput, amountMode, selectedCompetencia]
  );

  const targetCycleLocked = useMemo(
    () => isCycleLocked(db, previewFirstComp) || isCycleLocked(db, selectedCompetencia),
    [db, previewFirstComp, selectedCompetencia]
  );

  const consumesCeiling = Boolean(activeCatObj?.consumesRestockCeiling);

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
    setCardName(parsed.cardName);
    setDescription(parsed.description);
    if (parsed.amount !== null) {
      setAmountInput(parsed.amount.toFixed(2).replace('.', ','));
    }
    setInstallments(parsed.installments);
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
        'Ditado nativo não suportado neste navegador. Digite ou use o microfone do teclado abaixo e toque em "Interpretar frase".'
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
      setCardName(extracted.cardName);
      setDescription(extracted.description);
      if (extracted.amount !== null) {
        setAmountInput(extracted.amount.toFixed(2).replace('.', ','));
      }
      setInstallments(extracted.installments);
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
        `A fatura de ${formatCompetenciaShort(previewFirstComp)} está travada. Destrave na aba Fechamento para lançar.`,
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

    const txs = createCardPurchaseTransactions({
      cardName,
      description: desc,
      purchaseDate,
      amountMode,
      inputAmount: val,
      totalInstallments: installments,
      closingDay: cardCycle.closingDay,
      category: effectiveCategory,
      subcategory: effectiveSubcategory,
      attachmentNote,
      captureOrigin,
      createdBy: currentUserEmail,
    });

    onClose();
    onRequestAddTransactions(
      txs,
      undefined,
      txs.length > 1
        ? `Compra${originLabel} parcelada em ${txs.length}x lançada no ${cardName}.`
        : `Compra${originLabel} lançada no ${cardName} (${formatCompetenciaShort(previewFirstComp)}).`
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
                Lançamento Rápido no Cartão
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                Revise os campos antes de salvar · conferência anti-duplicidade ativa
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
                    Ditado rápido de compra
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
                  ? `A fatura de ${formatCompetenciaShort(previewFirstComp)} está fechada pelo Master.`
                  : `O ciclo ${formatCompetenciaShort(previewFirstComp)} está fechado. Use "Reabrir para ajuste" no Fechamento (com motivo) para lançar.`}
              </span>
            </div>
          )}

          {/* MANDATORY EDITABLE REVIEW FORM */}
          <div className="space-y-3">
            {/* Card Selection */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">Cartão</span>
                {captureOrigin !== 'manual' && (
                  <span className="text-[11px] font-semibold text-[#0057B8] dark:text-[#3B82F6]">
                    Origem: {captureOrigin === 'foto' ? 'Foto' : 'Áudio'}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {activeCards.slice(0, 3).map((c) => {
                  const selected = cardName === c.name;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setCardName(c.name)}
                      className={`min-h-[42px] px-2 rounded-xl text-xs font-bold border transition-colors ${
                        selected
                          ? 'bg-[#0057B8] dark:bg-[#3B82F6] text-white border-transparent'
                          : 'bg-[#F4F6F8] dark:bg-[#0B0F17] text-[#475569] dark:text-[#94A3B8] border-[#E2E8F0] dark:border-[#243044]'
                      }`}
                    >
                      {c.shortLabel || c.name}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Description */}
            <label className="block space-y-1">
              <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Descrição da compra
              </span>
              <input
                type="text"
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Ex.: Atacadão, Picolé, Posto Ipiranga..."
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]"
              />
            </label>

            {/* Amount + Installments */}
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Valor ({amountMode === 'total' ? 'Total' : 'da Parcela'})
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

              <label className="space-y-1">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Parcelas
                </span>
                <select
                  value={installments}
                  onChange={(e) => setInstallments(Number(e.target.value))}
                  className="w-full min-h-[46px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]"
                >
                  {Array.from({ length: 12 }, (_, idx) => idx + 1).map((n) => (
                    <option key={n} value={n}>
                      {n === 1 ? 'À vista (1x)' : `${n}x`}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {installments > 1 && (
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setAmountMode('total')}
                  className={`flex-1 min-h-[34px] rounded-lg border font-semibold ${
                    amountMode === 'total'
                      ? 'bg-[#0057B8]/12 border-[#0057B8]/40 text-[#0057B8] dark:text-[#3B82F6]'
                      : 'border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8]'
                  }`}
                >
                  Valor é Total
                </button>
                <button
                  type="button"
                  onClick={() => setAmountMode('parcela')}
                  className={`flex-1 min-h-[34px] rounded-lg border font-semibold ${
                    amountMode === 'parcela'
                      ? 'bg-[#0057B8]/12 border-[#0057B8]/40 text-[#0057B8] dark:text-[#3B82F6]'
                      : 'border-[#E2E8F0] dark:border-[#243044] text-[#475569] dark:text-[#94A3B8]'
                  }`}
                >
                  Valor é Parcela
                </button>
              </div>
            )}

            {/* Date + Receipt Note */}
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Data da compra
                </span>
                <input
                  type="date"
                  required
                  value={purchaseDate}
                  onChange={(e) => setPurchaseDate(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </label>

              <label className="space-y-1">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC] inline-flex items-center gap-1">
                  <Paperclip className="w-3.5 h-3.5" />
                  <span>Nota / Comprovante</span>
                </span>
                <input
                  type="text"
                  value={attachmentNote}
                  onChange={(e) => setAttachmentNote(e.target.value)}
                  placeholder="Opcional (NF / cupom)"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] text-xs text-[#0F172A] dark:text-[#F8FAFC]"
                />
              </label>
            </div>

            {/* Auto-classified Category + Subcategory */}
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

            {/* Prévia de impacto 1/N (ciclo atual vs. próximo ciclo) */}
            <div className="rounded-xl bg-[#F4F6F8] dark:bg-[#0B0F17] border border-[#E2E8F0] dark:border-[#243044] p-3 space-y-1.5 text-[11px]">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Prévia de impacto ({installmentPreview.totalInstallments}x) · 1ª fatura{' '}
                  {formatCompetenciaShort(previewFirstComp)} (fecha dia {cardCycle.closingDay})
                </span>
                <span
                  className={
                    consumesCeiling
                      ? 'font-semibold text-[#0057B8] dark:text-[#3B82F6]'
                      : 'text-[#475569] dark:text-[#94A3B8]'
                  }
                >
                  {consumesCeiling ? 'Abate do Teto' : 'Fora do Teto'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-0.5">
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
              {(installmentPreview.inLaterCyclesCount > 0 ||
                installmentPreview.inEarlierCyclesCount > 0) && (
                <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">
                  {installmentPreview.inLaterCyclesCount > 0
                    ? `+ ${installmentPreview.inLaterCyclesCount} parcela(s) em ciclos posteriores (${formatMoney(installmentPreview.inLaterCyclesTotal, false)})`
                    : ''}
                  {installmentPreview.inLaterCyclesCount > 0 &&
                  installmentPreview.inEarlierCyclesCount > 0
                    ? ' · '
                    : ''}
                  {installmentPreview.inEarlierCyclesCount > 0
                    ? `${installmentPreview.inEarlierCyclesCount} parcela(s) em ciclo anterior`
                    : ''}
                </p>
              )}
              <p className="text-[10px] text-[#475569] dark:text-[#94A3B8]">
                {isOperationalUser
                  ? 'Parcelas 1/N seguem a data de fechamento de cada cartão.'
                  : 'Parcelas 1/N seguem o fechamento/vencimento do cartão sem alterar a competência do Checkpoint.'}
              </p>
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
              disabled={isReadingPhoto}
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
