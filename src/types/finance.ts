export const MAIN_CARD_OPTIONS = ['Cartão Atacadão', 'Banco Inter'] as const;
export const CARD_OPTIONS = ['Cartão Atacadão', 'Banco Inter', 'Cartão Evandro'] as const;
export type CardName = string;

export const IMPORT_CARD_OPTIONS = ['Cartão Atacadão', 'Banco Inter', 'Cartão Evandro'] as const;
export type ImportCardName = string;

export const CARD_BRAND_OPTIONS = [
  'Mastercard',
  'Visa',
  'Elo',
  'Hipercard',
  'Amex',
  'Outra',
] as const;
export type CardBrand = (typeof CARD_BRAND_OPTIONS)[number];

export type CardBillingMode = 'consolidado' | 'separado';

export interface CreditCardConfig {
  id: string;
  name: string;
  shortLabel?: string;
  brand: CardBrand;
  closingDay: number; // 1..31
  dueDay: number; // 1..31
  limit: number; // Limite (R$)
  mode: CardBillingMode; // Consolidado nos cartões principais ou Subtotal separado (ex.: Cartão Evandro)
  archived?: boolean;
  color?: string;
}

export type BillPaymentMethod = 'Boleto' | 'Pix' | 'Débito' | 'Dinheiro';
export type FuelPaymentMethod = 'Pix' | 'Dinheiro' | 'Débito' | 'Cartão';
export type PaymentMethod = 'Crédito' | BillPaymentMethod;

export type SheetExpenseType = 'Cartão' | 'Boleto' | 'Fixo' | 'Combustível' | 'Variável';
export type EvandroCardSubType = 'combustivel' | 'esporadica' | 'adiantamento';
export type ZeuRecoveryStatus = 'recuperado' | 'pendente';
export type ZeuSaidaLineType = 'comissao_20' | 'fixo_mensal';

export const OFFICIAL_PAYMENT_FILTERS = [
  'Todos',
  'Cartão Atacadão',
  'Banco Inter',
  'Cartão Evandro',
  'Boletos e Pix',
] as const;
export type OfficialPaymentFilter = (typeof OFFICIAL_PAYMENT_FILTERS)[number];

export const EXPENSE_CATEGORIES = [
  'Compras de Reposição',
  'Combustível e Deslocamento',
  'Serviços e Infraestrutura',
  'Impostos, Taxas e Bancos',
  'Retiradas e Acertos',
] as const;
export type ExpenseCategory = string;

export interface CategoryConfig {
  id: string;
  name: string;
  subcategories: string[];
  consumesRestockCeiling?: boolean;
  isSystem?: boolean;
  note?: string;
}

export interface CashflowCheckpoint {
  id: string;
  competencia: string; // YYYY-MM
  recordedAt: string; // ISO datetime
  grossSalesShoppbud: number; // Venda Bruta (Shoppbud)
  availableShoppbud: number; // Disponível para saque (Shoppbud)
  pagbankBalance: number; // Saldo PagBank (Pix + cartão PWA)
  totalNetCycle: number; // availableShoppbud + pagbankBalance
  retentionAmount: number; // Retenção Shoppbud R$ = max(0, grossSalesShoppbud - availableShoppbud)
  retentionPct: number; // Retenção Shoppbud % = (1 - availableShoppbud / grossSalesShoppbud) * 100 (sem PagBank/Zeu)
  recordedBy?: string;
}

export const INTER_TRANSFER_ORIGINS = [
  'PWA InHouse -> Inter',
  'PagBank -> Inter',
  'Shoppbud -> Inter',
  'Zeu -> Inter',
] as const;
export type InterTransferOrigin = (typeof INTER_TRANSFER_ORIGINS)[number];

export type InterTransferStatus = 'pendente' | 'confirmada';

export interface InterTransferEntry {
  id: string;
  competencia: string; // YYYY-MM (ciclo de competência)
  date: string; // YYYY-MM-DD
  origin: InterTransferOrigin;
  grossAmount: number; // Valor bruto da transferência
  status?: InterTransferStatus; // 'pendente' = aguardando conferência; ausente/'confirmada' = conciliada no caixa do Inter
  confirmedAt?: string;
  confirmedBy?: string;
  note?: string;
  createdBy?: string;
  updatedAt?: string;
}

export interface InterTransferDuplicatePair {
  id: string;
  incoming: InterTransferEntry;
  existing: InterTransferEntry;
  reasons: string[];
}

export interface EvandroReportCyclePoint {
  competencia: string;
  label: string;
  grossSales: number;
  shoppbudRetentionPct: number;
  hasCheckpoint?: boolean;
  netProfit: number;
  masterShare70: number;
  evandroShare30: number;
  status: 'Prévia' | 'Consolidado';
}

export interface EvandroReportSnapshot {
  competencia: string;
  salesCompetencia?: string;
  status: 'Prévia' | 'Consolidado';
  emittedAt: string;
  emittedBy?: string;
  grossSalesShoppbud: number;
  shoppbudRetentionPct: number;
  pwaInhouseEntry?: number;
  shoppbudEntry: number;
  pagbankEntry: number;
  interShoppbudPlusPagbank: number;
  zeuGross: number;
  zeuRestock50: number;
  zeuCommission20: number;
  zeuSurplus30: number;
  totalEntradasCiclo?: number;
  totalCommitments: number;
  totalPaid: number;
  totalPending: number;
  netProfit: number;
  semDistribuicaoDeficit?: boolean;
  masterShare70: number;
  evandroShare30: number;
  evandroAdvances: number;
  evandroFinalToReceive: number;
  restockCeilingActive: number;
  restockUsed: number;
  restockAvailable: number;
  restockPctUsed: number;
  evandroCardTotal: number;
  evandroCardFuel: number;
  evandroCardSporadic: number;
  includeEvolution3Cycles: boolean;
  last3Cycles: EvandroReportCyclePoint[];
  balanceAuditBlocked?: boolean;
  balanceAuditDivergenceBRL?: number;
  balanceAuditReason?: string;
  whatsappText: string;
}

export interface CycleBalanceAuditResult {
  liquidoCalculado: number;
  saldoReferencia: number | null;
  divergenciaBRL: number;
  isBlocked: boolean;
  reason?: string;
}

export interface CycleZeuReconciliation {
  competencia: string;
  zeuGrossEntradas: number;
  suggestedCommission20: number;
  restock50Ref: number;
  surplus30Ref: number;
  confirmedCommissionTx?: FinanceTransaction;
  confirmedCommissionAmount: number;
  confirmedFixedTx?: FinanceTransaction;
  confirmedFixedAmount: number;
  hasManualOverride: boolean;
  hasManualOverrideDivergence: boolean;
  commissionDivergenceBRL: number;
}

export interface InvoiceReconciliationRecord {
  cardName: string;
  competencia: string;
  resumoTotalBRL: number;
  lancamentosTotalBRL: number;
  diffBRL: number;
  adjustmentLineAdded: boolean;
  adjustmentConfirmed: boolean;
  updatedAt: string;
}

export type DueDateAlertStatus =
  | 'pago'
  | 'vencido'
  | 'hoje'
  | 'proximos_3_dias'
  | 'futuro'
  | 'sem_vencimento';

export type DuplicateConflictType = 'installment_block' | 'invoice_overlap' | 'similarity';

export type DuplicateResolutionAction =
  | 'ignore_duplicate'
  | 'link'
  | 'save_with_reason'
  | 'discard';

export interface DuplicateResolutionDecision {
  incomingId: string;
  existingId: string;
  action: DuplicateResolutionAction;
  resolvedAction?: DuplicateResolutionAction;
  reason?: string;
}

export interface InvoiceOverlapSummary {
  invoiceTotal: number;
  linkedItemsSum: number;
  difference: number;
  cardName: string;
  competencia: string;
}

export interface DuplicateConflictPair {
  id: string;
  incomingTx: FinanceTransaction;
  existingTx: FinanceTransaction;
  reasons: string[];
  conflictType?: DuplicateConflictType;
  severity?: 'hard_block' | 'conflict' | 'soft_warning';
  hardBlock?: boolean;
  invoiceOverlapSummary?: InvoiceOverlapSummary;
}

export type MainTab =
  | 'projecao'
  | 'balanco'
  | 'lancamento_rapido'
  | 'entradas'
  | 'compras_custos'
  | 'extrato'
  | 'fechamento';
export type DisplayMode = 'auto' | 'compact' | 'wide';

export type LancamentoOrigem =
  | 'manual'
  | 'voz'
  | 'foto'
  | 'sms'
  | 'planilha'
  | 'operador_evandro'
  | 'importado_fatura';

export type EvandroNatureza =
  | 'custo_operacional_evandro'
  | 'pro_labore_evandro'
  | 'liquidacao_pix_evandro';

export type EvandroConferenciaStatus =
  | 'pendente_conferencia'
  | 'aprovado_pix'
  | 'ajuste_solicitado';

export type ConferenceFilter = string;

// Two clear permission roles: Master (Admin / Jackson) and Secundario (Operacional / Evandro)
export type UserRole = 'master' | 'secundario';

export interface AuthUserSession {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  authMethod: 'gis' | 'firebase';
  signedInAt: string;
}

export interface AuthorizedUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  active?: boolean; // defaults to true; allows Master to deactivate/reactivate without losing audit trail
  addedAt: string;
}

export interface CardCycleSettings {
  closingDay: number; // 1..31
  dueDay: number; // 1..31
}

export interface RevenueEntry {
  id: string;
  label: string;
  amount: number;
  date: string; // YYYY-MM-DD
}

export interface FinanceTransaction {
  id: string;
  groupId: string;
  grupoParcelamentoId?: string;
  linkedTransactionIds?: string[];
  linkedInvoiceId?: string; // ID da Fatura Fechada à qual esta parcela/item foi conciliado (evita soma dupla)
  isClosedInvoice?: boolean; // Marca explícita de Fatura Fechada paga no ciclo
  originalAmount?: number; // Valor original herdado/projetado antes de ajuste manual ("Original vs. Editado")
  kind: 'cartao' | 'combustivel' | 'fixo';
  sheetType?: SheetExpenseType;
  category?: ExpenseCategory;
  subcategory?: string;
  cardName?: CardName;
  paymentMethod: PaymentMethod;
  boletoPixType?: 'Boleto' | 'Pix';
  dueDate?: string; // YYYY-MM-DD (obrigatório para Boletos)
  description: string;
  originalDescriptionAudit?: string; // Texto original preservado em auditoria (ex.: normalização Lene -> Zeu)
  note?: string;
  attachmentNote?: string; // Comprovante / referência rápida (ex.: número da nota ou recibo)
  purchaseDate: string; // YYYY-MM-DD
  competencia: string; // YYYY-MM
  amount: number; // Valor Previsto (2-decimal BRL)
  paidAmount?: number; // Valor Pago
  totalPurchaseAmount: number;
  installmentNumber: number; // 1..24
  totalInstallments: number; // 1..24
  isRecurring: boolean;
  recurringRuleId?: string;
  serieRecorrenciaId?: string; // Vínculo explícito à série de recorrência (retrocompatível com recurringRuleId)
  excecaoManual?: boolean; // Ajustado somente neste mês ("Ajustado neste mês")
  excludedFromMonthCost?: boolean; // Toggle rápido "No custo do mês" (ativo/inativo)
  origemLancamento?: 'manual' | 'fatura_importada' | 'recorrente';
  repasseZeuId?: string; // Chave de ligação do bloco Zeu (comissão 20% / fixo mensal)
  tipoLinhaZeu?: ZeuSaidaLineType; // 'comissao_20' | 'fixo_mensal'
  overrideManual?: boolean; // Trava contra sobrescrita automática quando editado manualmente (ex.: Comissão Zeu)
  isPartnerAdvance?: boolean; // Marca explícita de adiantamento/retirada de sócio (fora do Custo Operacional)
  isInvoiceAdjustment?: boolean; // Linha explícita de Ajuste/Encargos (Resumo vs. Lançamentos)
  checked: boolean; // Pago / Conferido
  checkedAt?: string; // YYYY-MM-DD or ISO payment date
  urgentRestock?: boolean; // Reposição urgente / Ruptura
  projectedStatus?: 'Previsto' | 'Realizado'; // Parcelas futuras k+1..n projetadas
  createdBy?: string; // Gmail of who inserted
  source: 'manual' | 'import' | 'recurring' | 'sheets';
  importOrigin?: 'Manual' | 'PDF' | 'XLSX' | 'CSV' | 'Recorrente';
  statementType?: 'Debito' | 'Credito/Pagamento' | 'Saldo_Anterior' | 'Encargo';
  invoiceDueDate?: string; // YYYY-MM-DD (Vencimento_Fatura)
  antiDuplicateKey?: string; // Cartao|Data|Valor|Parcela
  antiDupOverride?: boolean; // Liberado explicitamente pelo usuário após aviso de duplicidade
  linkedToId?: string; // ID do lançamento vinculado (conciliação / agrupamento)
  flowClassification?: 'saida' | 'nao_saida'; // Classificação contábil: Saída real vs. Não saída (informativo/crédito/conciliado)
  importedAt?: string; // ISO datetime
  captureOrigin?: 'manual' | 'foto' | 'audio';
  origem?: LancamentoOrigem; // Origem detalhada do lançamento (manual, voz, foto, sms, planilha, operador_evandro, importado_fatura)
  chaveNormalizada?: string; // ciclo|meio_ou_final_cartao|data_janela|valor_centavos|parcela_k_N|loja_normalizada
  cardMask?: string; // Ex.: ****2042
  evandroNatureza?: EvandroNatureza; // Separação explícita: custo_operacional_evandro | pro_labore_evandro | liquidacao_pix_evandro
  evandroConferenciaStatus?: EvandroConferenciaStatus; // pendente_conferencia | aprovado_pix | ajuste_solicitado
  evandroConferenciaNote?: string;
  evandroConferidoPor?: string;
  evandroConferidoEm?: string;
  linkedSettlementTxId?: string; // ID do Pix de liquidação Evandro vinculado a este lançamento
  settledTransactionIds?: string[]; // IDs de compras/pró-labore liquidados por este Pix (sem duplicar custo)
  fingerprint?: string;
  updatedAt?: string; // ISO datetime da última atualização/merge para comparação com tombstones
}

export interface TrashItem {
  id: string;
  deletedAt: string;
  deletedBy: string;
  original: FinanceTransaction;
}

export interface RecurringExpenseRule {
  id: string;
  description: string;
  paymentMethod: BillPaymentMethod;
  category?: ExpenseCategory;
  subcategory?: string;
  note?: string;
  amount: number;
  valorPadrao?: number; // Valor de costume / padrão da série
  dayOfMonth: number; // 1..31
  diaVencimentoPadrao?: number; // Dia habitual de vencimento
  startCompetencia: string; // YYYY-MM
  endCompetencia?: string; // YYYY-MM (inclusive, used when splitting future edits)
  active: boolean;
  inMonthCostDefault?: boolean; // Toggle padrão "No custo do mês"
  skippedCompetencias?: string[];
}

export type BillEditScope = 'single' | 'future' | 'all';

export interface BillOrPixEditPayload {
  description: string;
  boletoPixType: 'Boleto' | 'Pix';
  amount: number;
  dueDate: string; // YYYY-MM-DD
  category: ExpenseCategory;
  subcategory: string;
  note?: string;
  isRecurring: boolean;
}

export type MonthlyPaymentAutoSource =
  | 'manual'
  | 'cartao_atacadao'
  | 'cartao_inter'
  | 'cartao_evandro'
  | 'custom_card'
  | 'combustivel';

export interface MonthlyPaymentTemplateItem {
  id: string;
  name: string;
  defaultExpected: number;
  autoSource: MonthlyPaymentAutoSource;
  cardName?: string;
  isZeuProLabore?: boolean;
  category: 'cartao' | 'combustivel' | 'fixo';
}

export interface MonthlyPaymentOverride {
  templateId: string;
  name?: string;
  expectedAmount?: number;
  paidAmount?: number;
  paid: boolean;
  paidAt?: string;
}

export interface CustomerRecoveryEntry {
  id: string;
  competencia: string; // YYYY-MM
  date: string; // YYYY-MM-DD
  amount: number;
  status?: ZeuRecoveryStatus; // defaults to 'recuperado'
  customerName?: string;
  note?: string;
  recoveredAt?: string; // YYYY-MM-DD when settled
}

export type ClosingStatus = 'Aberto' | 'Conferido' | 'Fechado';

export interface CycleOtherReceipt {
  id: string;
  label: string;
  amount: number;
  date: string; // YYYY-MM-DD
}

export interface ShoppbudTracker {
  competencia: string; // YYYY-MM (closing cycle competencia)
  accumulatedSales: number; // Vendas acumuladas no Shoppbud (R$)
  updatedUntilDay: number; // Atualizado até o dia (1..31)
  manualBudgetLimit?: number | null; // Teto manual de compras do mês (null/undefined = usar sugestão automática)
  safetyMarginPct?: number; // Margem de segurança (%) padrão 10
  updatedAt: string;
}

export type CycleConsolidationOrigin =
  | 'checkpoint_inter'
  | 'inter_only'
  | 'checkpoint_only'
  | 'manual_retroactive'
  | 'empty';

export interface CycleReopenAuditEntry {
  reopenedAt: string;
  reopenedBy: string;
  reason: string;
}

export interface MonthlyClosingRecord {
  competencia: string; // Mês de vencimento/fechamento (ex.: 2026-12)
  salesCompetencia?: string; // Mês de referência das vendas (ex.: 2026-11)
  grossSales: number; // Vendas Brutas
  netReceived: number; // Líquido Recebido no extrato (Transferência InHouse)
  franchiseCostBRL: number; // Custo Franquia R$ (Bruto - Líquido)
  franchiseCostPct: number; // Custo Franquia %
  expectedRetentionPct?: number; // Referência de retenção esperada (%)
  otherReceipts?: CycleOtherReceipt[]; // Outros recebimentos / transferências de cartões / acertos
  otherReceiptsTotal?: number; // Soma de otherReceipts (mantido separado do repasse principal)
  extraRecoveredByZeu: number;
  zeuManualAdjustmentReason?: string;
  totalRecoveredByZeu: number;
  zeuCommission20: number;
  restock50: number;
  surplus30: number;
  zeuMonitoringAmount: number; // Pró-labore Zeu Fixo
  totalBillsFixed: number;
  totalCards: number;
  evandroCardFuel?: number;
  evandroCardSporadic?: number;
  fuelTotal: number;
  netProfit: number; // Lucro Líquido
  masterShare70?: number; // 70% Loja / Master
  evandroProLabore30: number; // Pró-labore Evandro 30%
  evandroAdvances?: number; // Adiantamentos / acertos já pagos ao Evandro no ciclo
  evandroFinalToReceive?: number; // Valor final a receber pelo Evandro (>= 0)
  shoppbudAvailable?: number; // Disponível Shoppbud no fechamento
  pagbankBalance?: number; // Saldo PagBank no fechamento
  interPwaInhouseTotal?: number; // Total transferido PWA InHouse (dia 01) -> Inter
  interShoppbudTotal?: number; // Total transferido Shoppbud -> Inter
  interPagBankTotal?: number; // Total transferido PagBank -> Inter
  interZeuGrossTotal?: number; // Total bruto transferido Zeu -> Inter
  semDistribuicaoDeficit?: boolean; // Sim quando Liquido_Total <= 0
  balanceAuditBlocked?: boolean;
  balanceAuditDivergenceBRL?: number;
  invoiceSummaryDiffBRL?: number;
  invoiceAdjustmentConfirmed?: boolean;
  sheetDivergenceJustification?: string; // Justificativa obrigatória ao fechar com divergência App x Planilha
  consolidationOrigin?: CycleConsolidationOrigin; // Origem do saldo (Checkpoint + Inter × Carga manual retroativa)
  reopenHistory?: CycleReopenAuditEntry[]; // Auditoria de reaberturas para ajuste com motivo
  cycleLocked?: boolean; // Trava do ciclo (a partir do dia 30/dia 1º)
  lockedAt?: string;
  lockedBy?: string;
  status: ClosingStatus;
  notes?: string;
  closedAt: string;
}

export interface SheetConflictItem {
  id: string;
  appTx: FinanceTransaction;
  sheetTx: FinanceTransaction;
  differences: string[];
}

export interface SheetDuplicateItem {
  tx: FinanceTransaction;
  duplicateOfId: string;
  reason: string;
}

export interface HistoricalClosingSummary {
  ciclo: string; // YYYY-MM
  dataFechamento?: string;
  status: string; // 'Travado' | 'Fechado' | 'Aberto'
  vendaBrutaRefMesAnt: number; // Venda_Bruta_Ref_Mes_Ant
  retencaoShoppbudPct: number; // Retencao_Shoppbud_Pct
  entradaShoppbudInter: number; // Entrada_Shoppbud_Inter
  entradaPagBankInter: number; // Entrada_PagBank_Inter
  entradaZeuConfirmada: number; // Entrada_Zeu_Confirmada
  totalEntradasInter: number; // Total_Entradas_Inter
  totalCompromissos: number; // Total_Compromissos
  pagoNoCiclo: number; // Pago_No_Ciclo
  pendenteNoCiclo: number; // Pendente_No_Ciclo
  liquidoTotal: number; // Liquido_Total
  retidoLoja70: number; // Retido_Loja_70
  repasseEvandro30: number; // Repasse_Evandro_30
  adiantamentosEvandro: number; // Adiantamentos_Evandro
  semDistribuicaoDeficit: boolean; // Sem_Distribuicao_Deficit
  observacoes?: string;
  retiradaInvestimentoCrystian?: number; // Retirada_Investimento_Crystian
  source?: 'sheets_historico' | 'monthly_closing' | 'manual_history_edit';
}

export type HistoricalCashViewMode = 'caixa_real' | 'operacional_limpa';

export interface CycleHistoricoComparison {
  competencia: string;
  isConsolidatedMode: boolean;
  hasHistoricoRow: boolean;
  historicoStatus?: string;
  appEntradas: number;
  sheetHistoricoEntradas: number;
  appSaidas: number;
  sheetHistoricoSaidas: number;
  appLiquido: number;
  sheetHistoricoLiquido: number;
  appVendaBrutaRef?: number;
  sheetHistoricoVendaBrutaRef?: number;
  vendaBrutaRefDiff?: number;
  entradasDiff: number;
  saidasDiff: number;
  liquidoDiff: number;
  matchesWithinTolerance: boolean;
  summaryMessage: string;
}

export type PurchaseOriginFilter =
  | 'todos'
  | 'faturas_fechadas'
  | 'recorrentes'
  | 'avulsos_pix'
  | 'manuais'
  | 'parcelas'
  | 'saidas'
  | 'nao_saida'
  | 'adiantamento_socio';

export interface BulkTransactionEditPayload {
  category?: ExpenseCategory;
  subcategory?: string;
  paymentTarget?:
    | { kind: 'cartao'; cardName: CardName }
    | { kind: 'fixo'; boletoPixType: 'Boleto' | 'Pix' };
  status?: 'aberto' | 'pago';
  flowClassification?: 'saida' | 'nao_saida' | 'adiantamento_socio';
}

export type TransactionOriginBadge =
  | 'Fatura Fechada'
  | 'Recorrente Herdado'
  | 'Parcela k/N'
  | 'Manual';

export interface CardOrProjectionEditPayload {
  description: string;
  amount: number;
  purchaseDate: string; // YYYY-MM-DD
  competencia: string; // YYYY-MM
  category: ExpenseCategory;
  subcategory: string;
  note?: string;
  attachmentNote?: string;
  isClosedInvoice?: boolean;
  promoteToPaid?: boolean;
}

export interface CycleTxDiffEntry {
  id: string;
  date: string;
  description: string;
  amount: number;
  channel: string;
  installmentLabel: string;
  originLabel: string;
  canonicalKey: string;
  checked: boolean;
  side: 'only_in_app' | 'only_in_sheet';
  classification: 'duplicata_local' | 'ausente_na_planilha' | 'ausente_no_app';
  duplicateOfId?: string;
  duplicateReason?: string;
  recommendedNextStep: string;
  tx: FinanceTransaction;
}

export interface CycleSideBySideDiff {
  competencia: string;
  cycleLocked: boolean;
  appCount: number;
  sheetCount: number;
  appTotalBRL: number;
  sheetTotalBRL: number;
  countDiff: number;
  amountDiffBRL: number;
  onlyInAppEntries: CycleTxDiffEntry[];
  onlyInSheetEntries: CycleTxDiffEntry[];
  onlyInAppSumBRL: number;
  onlyInSheetSumBRL: number;
  explainsDivergence: boolean;
  nextStepBanner: string;
}

export interface SheetComparisonReport {
  comparedAt: string;
  spreadsheetName: string;
  appTxCount: number;
  sheetTxCount: number;
  appTxTotal: number;
  sheetTxTotal: number;
  totalDiffBRL?: number;
  toleranceBRL?: number;
  withinTolerance?: boolean;
  absorbedRoundingCount?: number;
  onlyInAppCount: number;
  onlyInSheetCount: number;
  conflictsCount: number;
  duplicateInAppCount: number;
  appClosingsCount: number;
  sheetClosingsCount: number;
  sheetHistoricoCount?: number;
  cycleComparison?: CycleHistoricoComparison;
  cycleDiffDetails?: CycleSideBySideDiff;
  onlyInAppSamples: string[];
  onlyInSheetSamples: string[];
  onlyInAppItems: FinanceTransaction[];
  onlyInSheetItems: FinanceTransaction[];
  conflictingItems: SheetConflictItem[];
  duplicateAppItems: SheetDuplicateItem[];
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  userEmail: string;
  action: string;
  detail: string;
}

export interface CloudWriteQueueStatus {
  status: 'idle' | 'pending' | 'syncing' | 'synced' | 'error';
  label: string;
  context?: string;
  errorMessage?: string;
  updatedAt: string;
  pendingCount?: number;
}

export interface PendingSyncChange {
  id: string;
  timestamp: string;
  kind:
    | 'tx'
    | 'payment'
    | 'closing'
    | 'cards'
    | 'users'
    | 'shoppbud'
    | 'categories'
    | 'checkpoint'
    | 'transfer'
    | 'report'
    | 'other';
  summary: string;
}

export type SpreadsheetLinkStatus = 'linked' | 'not_found' | 'no_permission' | 'unverified';

export interface SyncTombstone {
  id: string;
  canonicalKey: string;
  cycleKey: string; // YYYY-MM
  deletedAt: string; // ISO-8601
  deviceId: string;
  entityType?: 'transaction' | 'transfer';
}

export interface RemoteSyncVersionMeta {
  appVersion: string;
  schemaVersion: number;
  updatedAt: string;
  deviceId?: string;
  etag?: string;
}

export interface SheetsSyncMetadata {
  folderId?: string;
  spreadsheetId?: string;
  spreadsheetName?: string;
  spreadsheetUrl?: string;
  lastSyncedAt?: string;
  linkStatus?: SpreadsheetLinkStatus;
  lastCheckedAt?: string;
  lastCheckMessage?: string;
  remoteSyncVersion?: RemoteSyncVersionMeta;
}

export interface ImportConflictModifiedRow {
  rowKey: string;
  local: FinanceTransaction;
  remote: FinanceTransaction;
  reasons: string[];
}

export interface LockedCycleImportConflict {
  competencia: string;
  isLockedLocally?: boolean;
  localTransactionsCount: number;
  localTransfersCount: number;
  localEntradasInter: number;
  localSaidasTotal: number;
  localLiquido: number;
  sheetTransactionsCount: number;
  sheetTransfersCount: number;
  sheetEntradasInter: number;
  sheetSaidasTotal: number;
  sheetLiquido: number;
  sheetHistoricoStatus?: string;
  reason: string;
  diff?: CycleSideBySideDiff;
  modifiedRows?: ImportConflictModifiedRow[];
  localCycleTransactions?: FinanceTransaction[];
  sheetCycleTransactions?: FinanceTransaction[];
  localCycleTransfers?: InterTransferEntry[];
  sheetCycleTransfers?: InterTransferEntry[];
  sheetCycleClosing?: MonthlyClosingRecord;
  sheetCycleHistorico?: HistoricalClosingSummary;
}

export interface CycleSimulationGrossSalesRecord {
  id: string;
  competencia: string; // YYYY-MM
  referenceDate: string; // YYYY-MM-DD
  mode: 'diaria' | 'acumulada';
  amount: number;
  source: 'manual' | 'shopbuddy_api';
  note?: string;
  updatedByName: string;
  updatedByEmail: string;
  updatedAt: string; // ISO-8601
  externalRefId?: string;
}

export interface CycleSimulationZeuItem {
  id: string;
  competencia: string; // YYYY-MM
  date: string; // YYYY-MM-DD
  amount: number;
  note?: string;
  updatedByName: string;
  updatedByEmail: string;
  updatedAt: string; // ISO-8601
}

export interface CycleSimulationState {
  cycleId: string; // YYYY-MM (ex.: 2026-12)
  grossSalesRecords: CycleSimulationGrossSalesRecord[];
  reserveTargetBRL?: number;
  zeuReceipts: CycleSimulationZeuItem[];
  includeZeuInProjection: boolean;
  includeZeuFixedBase?: boolean;
  updatedAt: string; // ISO-8601
  updatedBy?: string;
}

export interface SimulationCloudSettings {
  allowSocioEdit: boolean;
  manualPassThroughPctOverride: number | null;
  activeSource: 'manual' | 'shopbuddy_api';
  includeZeuInProjection: boolean;
  includeZeuFixedBase?: boolean;
  updatedAt: string; // ISO-8601
  updatedBy?: string;
}

export interface LocalFinanceDB {
  version: number;
  masterEmail: string;
  authorizedUsers: AuthorizedUser[];
  cards: CreditCardConfig[];
  cardCycles: Record<string, CardCycleSettings>;
  categories: CategoryConfig[];
  checkpoints: CashflowCheckpoint[];
  interTransfers: InterTransferEntry[];
  reportSnapshots: Record<string, EvandroReportSnapshot>;
  lockedCycles: Record<string, { lockedAt: string; lockedBy: string }>;
  transactions: FinanceTransaction[];
  trash: TrashItem[];
  recurringRules: RecurringExpenseRule[];
  monthlyRevenues: Record<string, RevenueEntry[]>;
  monthlyPaymentTemplates: MonthlyPaymentTemplateItem[];
  monthlyPaymentStates: Record<string, Record<string, MonthlyPaymentOverride>>;
  zeuRecoveries: CustomerRecoveryEntry[];
  monthlyClosings: Record<string, MonthlyClosingRecord>;
  historicoFechamento?: Record<string, HistoricalClosingSummary>;
  shoppbudByMonth: Record<string, ShoppbudTracker>;
  auditLog: AuditLogEntry[];
  pendingSyncQueue: PendingSyncChange[];
  quickSuggestions: string[];
  cardQuickSuggestions: string[];
  hasSeenGuideByEmail: Record<string, boolean>;
  reconciliationToleranceBRL?: number; // Tolerância configurável em centavos (padrão R$ 0,05)
  ignoredDuplicatePairs?: string[]; // Pares marcados como "Ignorar" na Conferência Anti-Duplicidade
  invoiceReconciliationByCycle?: Record<string, InvoiceReconciliationRecord[]>;
  simulationByCycle?: Record<string, CycleSimulationState>; // Venda Bruta, Recebidos de Zeu, toggle COM/SEM Zeu e reserva sincronizados na nuvem por cycleId
  simulationSettings?: SimulationCloudSettings; // Configurações globais da simulação sincronizadas na nuvem
  activeCycleId?: string; // Ciclo ativo sincronizado entre dispositivos (ex.: 2026-12)
  tombstones?: SyncTombstone[]; // Exclusões lógicas persistidas localmente e sincronizadas na aba Tombstones
  pendingDeletedTransactionIds?: string[]; // Tombstones legados pendentes para sync com Google Sheets
  pendingDeletedCanonicalKeys?: string[]; // Chaves canônicas removidas aguardando push para o Sheets
  pendingDeletedTransferIds?: string[]; // IDs de entradas removidas aguardando push para o Sheets
  sheetsMeta: SheetsSyncMetadata;
}

export type InvoiceItemCategory =
  | 'compra'
  | 'credito_pagamento'
  | 'desconto'
  | 'saldo_anterior'
  | 'tarifa_anuidade'
  | 'encargo';

export type DuplicateReason =
  | 'exact'
  | 'fuzzy'
  | 'batch'
  | 'projected_conflict'
  | 'period_conflict';

export interface NextInvoiceReferenceItem {
  cardMask?: string;
  description: string;
  normalizedDescription: string;
  purchaseDate: string;
  installmentNumber: number;
  totalInstallments: number;
  amount: number;
  rawLine: string;
}

export interface ParsedInvoiceItem {
  tempId: string;
  selected: boolean;
  cardName: ImportCardName;
  cardMask?: string; // e.g. 5497****2042 (Banco Inter)
  category: InvoiceItemCategory;
  expenseCategory: ExpenseCategory;
  description: string;
  normalizedDescription: string;
  purchaseDate: string; // YYYY-MM-DD
  dueDate?: string; // YYYY-MM-DD (Vencimento_Fatura)
  invoiceCompetencia: string; // YYYY-MM
  installmentAmount: number;
  currentInstallment: number;
  totalInstallments: number;
  isLastInstallment: boolean;
  canonicalKey: string;
  antiDuplicateKey: string; // Cartao|Data|Valor|Parcela
  isDuplicate: boolean;
  duplicateReason?: DuplicateReason;
  duplicateMatchSummary?: string;
  possiblePdfDoubleRead?: boolean; // Desconto repetido no mesmo PDF (não é compra suspeita)
  isPartialPaymentCredit?: boolean; // Pagamento parcial com "+" prefixado (ex.: DEB AUT PARCIAL +R$ 32,69)
  forceImportDuplicate?: boolean; // "Importar mesmo assim" com registro na observação
  importClassification?: 'novo' | 'ja_existe' | 'possivel_match_manual';
  manualMatchTxId?: string;
  manualMatchSummary?: string;
  manualMatchResolution?: 'vincular' | 'manter_separado' | 'ignorar';
  futureInstallmentsToCreate: number; // New remaining installments (k+1..n) NOT already in DB
  existingFutureCount: number; // Future installments already present in DB
  grupoParcelamentoId?: string; // Hash determinístico (cartao + dataCompra + descricaoNormalizada + totalParcelasN)
  projectedTargetCycles?: string[]; // Ciclos exatos cicloDaFatura + (m - k) para m = k+1..N
  replacesProjectedCount?: number; // Quantidade de projeções Previstas existentes que serão substituídas/reconciliadas
  staleFutureIdsToRemoveCount?: number; // Projeções futuras obsoletas removidas automaticamente quando k === N
  nextInvoiceConfirmed: boolean; // Cross-checked against "Próxima fatura" section
  rawLine: string;
}

export interface InvoiceSummaryBlock {
  saldoAnterior: number | null;
  creditosPagamentos: number | null;
  debitosAtuais: number | null;
  totalFaturaAtual: number | null;
  saldosFuturosBRL: number | null;
  totalSource?: 'resumo_xlsx' | 'pdf_total_fatura' | 'calculado_linhas';
  totalSourceLabel?: string;
  interPendingPreviousBRL?: number | null;
  interParcelamentoSaldoBRL?: number | null;
  partialPaymentDetected?: boolean;
  partialPaymentNote?: string;
}

export interface InvoiceParseResult {
  items: ParsedInvoiceItem[];
  nextInvoiceReference: NextInvoiceReferenceItem[];
  statementTotalBRL: number | null;
  resumoSheetTotalBRL?: number | null;
  invoiceSummary?: InvoiceSummaryBlock;
  saldosFuturosBRL?: number | null;
  detectedSheets?: string[];
  sectionUsed: string | null;
  discardedLinesCount: number;
  sourceFormat?: 'pdf' | 'xlsx' | 'csv' | 'text';
  detectedColumns?: string[];
  isScannedPdfWarning?: boolean;
  detectedDueDate?: string;
  rawLinesCount?: number;
  diagnosticsMessage?: string;
}

export const PALETTE = {
  light: {
    bg: '#F4F6F8',
    card: '#FFFFFF',
    border: '#E2E8F0',
    text: '#0F172A',
    muted: '#475569',
    accent: '#0057B8',
    positive: '#047857',
    warning: '#B45309',
    negative: '#B91C1C',
    inter: '#EA580C',
    atacadao: '#059669',
    evandro: '#0284C7',
    fixos: '#6D28D9',
  },
  dark: {
    bg: '#0B0F17',
    card: '#141B29',
    border: '#243044',
    text: '#F8FAFC',
    muted: '#94A3B8',
    accent: '#3B82F6',
    positive: '#10B981',
    warning: '#F59E0B',
    negative: '#EF4444',
    inter: '#FB923C',
    atacadao: '#34D399',
    evandro: '#38BDF8',
    fixos: '#A78BFA',
  },
} as const;
