import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import * as XLSX from 'xlsx';
import { SlidersHorizontal, Lock, Clock, X, CheckCircle2 } from 'lucide-react';
import { useSessionTimeout } from './hooks/useSessionTimeout';
import {
  Account,
  Transaction,
  ComputedTransaction,
  FilterState,
  CategoryMapping,
  AutoCategoryRule,
  CategoryBudget,
  TelegramProfile,
  AppAnnouncement,
  SavingsGoal,
  Credit,
  DashboardConfig,
  DEFAULT_DASHBOARD_CONFIG,
  CreditCardBillingRecord,
  SavingsGoalContribution,
  LegalTab,
  LegalConsentRecord
} from './types';
import {
  LEGAL_TERMS_VERSION,
  LEGAL_PRIVACY_VERSION,
  COOKIE_NOTICE_STORAGE_KEY,
  PENDING_LEGAL_CONSENT_KEY
} from './constants/legal';
import { INITIAL_ACCOUNTS, INITIAL_TRANSACTIONS, DEMO_ACCOUNTS, DEMO_TRANSACTIONS, isDemoAccount } from './utils/demoData';
import { DEFAULT_CATEGORY_MAPPINGS, DEFAULT_AUTO_RULES, getParentCategory, autoCategorize, applyAutoRulesToTransaction } from './utils/categorizer';
import { computeTransactions, autoAllocatePayments, addPaymentAllocation, removePaymentAllocation, removeAllAllocationsFromPurchase, removeAllocationsByPayment, isPaymentOrIncomeTransaction } from './utils/paymentAllocation';
import { supabase } from './utils/supabaseClient';
import {
  fetchUserData,
  syncLocalDataToCloud,
  signOutUser,
  deleteCloudAccount,
  saveCloudTransaction,
  saveCloudTransactionsBatch,
  deleteCloudTransaction,
  deleteCloudTransactionsBatch,
  saveCloudCategory,
  deleteCloudCategory,
  saveCloudRule,
  deleteCloudRule,
  saveCloudBudget,
  deleteCloudBudget,
  getTelegramProfile,
  saveCloudAccount,
  updateAccountTransactionsPeriod,
  fetchSavingsGoals,
  saveSavingsGoalsToCloud,
  saveSavingsGoalToCloud,
  deleteSavingsGoalFromCloud,
  fetchCredits,
  saveCreditsToCloud,
  saveCreditToCloud,
  deleteCreditFromCloud,
  fetchDashboardConfig,
  saveDashboardConfigToCloud,
  fetchCreditCardBillings,
  saveCreditCardBilling,
  deleteCreditCardBilling,
  fetchGoalContributions,
  saveGoalContribution,
  deleteGoalContribution,
  fetchLatestLegalConsent,
  recordLegalConsent,
  deleteUserAccountCompletely,
  fetchUnreadAnnouncements,
  markAnnouncementAsRead
} from './services/supabaseService';
import { calculateTransactionPeriod } from './utils/dateUtils';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { MetricCards } from './components/MetricCards';
import { Filters } from './components/Filters';
import { ChartsDashboard } from './components/ChartsDashboard';
import { TransactionTable } from './components/TransactionTable';
import { PaymentModal } from './components/PaymentModal';
import { ImportModal } from './components/ImportModal';
import { AddTransactionModal } from './components/AddTransactionModal';
import { AccountsManagementView } from './components/AccountsManagementView';
import { CategoryManagementView } from './components/CategoryManagementView';
import { BudgetAndGoalsView } from './components/BudgetAndGoalsView';
import { CreditsManagementView } from './components/CreditsManagementView';
import { BudgetAndRulesModal } from './components/BudgetAndRulesModal';
import { TelegramModal } from './components/TelegramModal';
import { CustomizeDashboardModal } from './components/CustomizeDashboardModal';
import { AuthModal } from './components/AuthModal';
import { CreditCardBillingModal } from './components/CreditCardBillingModal';
import { PayCreditCardModal, ConfirmBillingPaymentData, LinkExistingPaymentData } from './components/PayCreditCardModal';
import { LandingPage } from './components/LandingPage';
import { BottomNavBar } from './components/BottomNavBar';
import { DuplicateAlertBanner } from './components/DuplicateAlertBanner';
import { WakingMascotWidget } from './components/WakingMascotWidget';
import { MobileDashboardView } from './components/MobileDashboardView';
import { AnnouncementsModal } from './components/AnnouncementsModal';
import { LegalModal } from './components/LegalModal';
import { ConsentGateModal } from './components/ConsentGateModal';
import { AccountPrivacyModal } from './components/AccountPrivacyModal';
import { CookieNoticeBanner } from './components/CookieNoticeBanner';

const STORAGE_KEY_ACCOUNTS = 'finanzapp_accounts_v1';
const STORAGE_KEY_TRANSACTIONS = 'finanzapp_transactions_v1';
const STORAGE_KEY_CATEGORY_MAPPINGS = 'finanzapp_category_mappings_v1';
const STORAGE_KEY_AUTO_RULES = 'finanzapp_auto_rules_v1';
const STORAGE_KEY_BUDGETS = 'finanzapp_budgets_v1';
const STORAGE_KEY_SAVINGS_GOALS = 'finanzapp_savings_goals_v1';
const STORAGE_KEY_CREDITS = 'finanzapp_credits';
const STORAGE_KEY_CREDIT_BILLINGS = 'finanzapp_credit_billings';
const STORAGE_KEY_GOAL_CONTRIBUTIONS = 'finanzapp_goal_contributions';

export function App() {
  // 1. State for Accounts: default empty array; populated on login by Supabase or on "Modo Demo" (Issue #49)
  const [accounts, setAccounts] = useState<Account[]>([]);

  // 2. State for Category & Subcategory Mappings
  const [categoryMappings, setCategoryMappings] = useState<CategoryMapping[]>(DEFAULT_CATEGORY_MAPPINGS);

  // 3. State for Transactions: default empty array; populated on login by Supabase or on "Modo Demo" (Issue #49)
  const [transactions, setTransactions] = useState<Transaction[]>([]);

  // 4. State for Auto-Categorization Rules
  const [autoRules, setAutoRules] = useState<AutoCategoryRule[]>(DEFAULT_AUTO_RULES);

  // 5. State for Category Budgets
  const [budgets, setBudgets] = useState<CategoryBudget[]>([
    { id: 'b-1', categoryName: 'Alimentación y Gastronomía', monthlyLimit: 350000 },
    { id: 'b-2', categoryName: 'Transporte y Movilidad', monthlyLimit: 120000 },
    { id: 'b-3', categoryName: 'Compras y Estilo de Vida', monthlyLimit: 200000 }
  ]);

  // 6. State for Savings Goals: strictly empty array by default
  const [savingsGoals, setSavingsGoals] = useState<SavingsGoal[]>([]);

  // 7. State for Credits & Loans: strictly empty array by default
  const [credits, setCredits] = useState<Credit[]>([]);

  // 8. State for Credit Card Billings Conciliation (Issue #57)
  const [creditBillings, setCreditBillings] = useState<CreditCardBillingRecord[]>([]);

  // 9. State for Savings Goal Contributions & Traceability (Issue #60)
  const [goalContributions, setGoalContributions] = useState<SavingsGoalContribution[]>([]);

  // Auth & Cloud State
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'landing' | 'app'>('landing');
  const [isCloudLoading, setIsCloudLoading] = useState(false);
  const [sessionExpiredMessage, setSessionExpiredMessage] = useState<string | null>(null);

  // Legal Compliance, Consent Gate & Account Deletion State (Issue #72)
  const [legalModalTab, setLegalModalTab] = useState<LegalTab | null>(null);
  const [isAccountPrivacyOpen, setIsAccountPrivacyOpen] = useState(false);
  const [latestLegalConsent, setLatestLegalConsent] = useState<LegalConsentRecord | null>(null);
  const [requiresLegalConsent, setRequiresLegalConsent] = useState(false);
  const [isSavingLegalConsent, setIsSavingLegalConsent] = useState(false);
  const [legalConsentError, setLegalConsentError] = useState<string | null>(null);
  const [accountDeletedMessage, setAccountDeletedMessage] = useState<string | null>(null);

  // Security: Clean up legacy un-isolated keys from localStorage on startup to prevent contamination
  useEffect(() => {
    try {
      localStorage.removeItem(STORAGE_KEY_ACCOUNTS);
      localStorage.removeItem(STORAGE_KEY_TRANSACTIONS);
      localStorage.removeItem(STORAGE_KEY_CATEGORY_MAPPINGS);
      localStorage.removeItem(STORAGE_KEY_AUTO_RULES);
      localStorage.removeItem(STORAGE_KEY_BUDGETS);
      localStorage.removeItem(STORAGE_KEY_SAVINGS_GOALS);
      localStorage.removeItem(STORAGE_KEY_CREDITS);
      localStorage.removeItem(`${STORAGE_KEY_SAVINGS_GOALS}_demo`);
    } catch (e) {
      console.warn('Error purging legacy un-isolated keys', e);
    }
  }, []);

  // Save to localStorage ONLY when currentUser is authenticated and cloud data is NOT loading, strictly isolated by user ID
  useEffect(() => {
    if (!currentUser?.id || isCloudLoading) return;
    localStorage.setItem(`${STORAGE_KEY_ACCOUNTS}_${currentUser.id}`, JSON.stringify(accounts));
  }, [accounts, currentUser?.id, isCloudLoading]);

  useEffect(() => {
    if (!currentUser?.id || isCloudLoading) return;
    localStorage.setItem(`${STORAGE_KEY_TRANSACTIONS}_${currentUser.id}`, JSON.stringify(transactions));
  }, [transactions, currentUser?.id, isCloudLoading]);

  useEffect(() => {
    if (!currentUser?.id || isCloudLoading) return;
    localStorage.setItem(`${STORAGE_KEY_CATEGORY_MAPPINGS}_${currentUser.id}`, JSON.stringify(categoryMappings));
  }, [categoryMappings, currentUser?.id, isCloudLoading]);

  useEffect(() => {
    if (!currentUser?.id || isCloudLoading) return;
    localStorage.setItem(`${STORAGE_KEY_AUTO_RULES}_${currentUser.id}`, JSON.stringify(autoRules));
  }, [autoRules, currentUser?.id, isCloudLoading]);

  useEffect(() => {
    if (!currentUser?.id || isCloudLoading) return;
    localStorage.setItem(`${STORAGE_KEY_BUDGETS}_${currentUser.id}`, JSON.stringify(budgets));
  }, [budgets, currentUser?.id, isCloudLoading]);

  useEffect(() => {
    if (!currentUser?.id || isCloudLoading) return;
    try {
      localStorage.setItem(`${STORAGE_KEY_SAVINGS_GOALS}_${currentUser.id}`, JSON.stringify(savingsGoals));
    } catch {}
  }, [savingsGoals, currentUser?.id, isCloudLoading]);

  useEffect(() => {
    if (!currentUser?.id || isCloudLoading) return;
    try {
      localStorage.setItem(`${STORAGE_KEY_CREDITS}_${currentUser.id}`, JSON.stringify(credits));
    } catch {}
  }, [credits, currentUser?.id, isCloudLoading]);

  useEffect(() => {
    if (!currentUser?.id || isCloudLoading) return;
    try {
      localStorage.setItem(`${STORAGE_KEY_CREDIT_BILLINGS}_${currentUser.id}`, JSON.stringify(creditBillings));
    } catch {}
  }, [creditBillings, currentUser?.id, isCloudLoading]);

  useEffect(() => {
    if (!currentUser?.id || isCloudLoading) return;
    try {
      localStorage.setItem(`${STORAGE_KEY_GOAL_CONTRIBUTIONS}_${currentUser.id}`, JSON.stringify(goalContributions));
    } catch {}
  }, [goalContributions, currentUser?.id, isCloudLoading]);

  // Refs for import in-flight locking and loaded user tracking
  const isImportingRef = useRef<boolean>(false);
  const lastLoadedUserIdRef = useRef<string | null>(null);

  // Auto-sync with Supabase Cloud whenever state changes for logged in user (only when cloud data has finished loading and not actively importing a batch)
  useEffect(() => {
    if (currentUser?.id && !isCloudLoading && !isImportingRef.current) {
      syncLocalDataToCloud(currentUser.id, {
        accounts,
        categoryMappings,
        autoRules,
        budgets,
        transactions,
        savingsGoals,
        credits
      });
    }
  }, [currentUser?.id, isCloudLoading, accounts, categoryMappings, autoRules, budgets, transactions, savingsGoals, credits]);

  // Active view tab & Mobile Sidebar drawer state
  const [activeTab, setActiveTab] = useState<'dashboard' | 'transactions' | 'categories' | 'budgets' | 'accounts' | 'credits'>('dashboard');
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  // Filter State
  const [filters, setFilters] = useState<FilterState>({
    month: 'ALL',
    accountId: 'ALL',
    accountType: 'ALL',
    transactionType: 'ALL',
    categories: [],
    subcategories: [],
    searchQuery: '',
    onlyPendingTC: false
  });

  // Flag to auto-select the latest period upon signing in or loading data
  const hasAutoSelectedMonth = useRef(false);

  // Modals state
  const [isAddTransactionModalOpen, setIsAddTransactionModalOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isBudgetModalOpen, setIsBudgetModalOpen] = useState(false);
  const [isTelegramModalOpen, setIsTelegramModalOpen] = useState(false);
  const [isBillingModalOpen, setIsBillingModalOpen] = useState(false);
  const [telegramProfile, setTelegramProfile] = useState<TelegramProfile | null>(null);
  const [unreadAnnouncements, setUnreadAnnouncements] = useState<AppAnnouncement[]>([]);
  const [selectedPurchaseForPayment, setSelectedPurchaseForPayment] = useState<ComputedTransaction | null>(null);

  // Cargar comunicados / novedades no leídos por el usuario (Issue #83)
  useEffect(() => {
    if (!currentUser?.id) {
      setUnreadAnnouncements([]);
      return;
    }
    let cancelled = false;
    fetchUnreadAnnouncements(currentUser.id).then((items) => {
      if (!cancelled) setUnreadAnnouncements(items);
    });
    return () => {
      cancelled = true;
    };
  }, [currentUser?.id]);

  const handleDismissAnnouncement = async (announcementId: string) => {
    setUnreadAnnouncements((prev) => prev.filter((a) => a.id !== announcementId));
    if (currentUser?.id) {
      await markAnnouncementAsRead(currentUser.id, announcementId);
    }
  };
  const [payBillingCard, setPayBillingCard] = useState<Account | null>(null);
  const [payBillingPeriod, setPayBillingPeriod] = useState<string | undefined>(undefined);
  const [accountViewTriggerCreate, setAccountViewTriggerCreate] = useState(false);

  // Helper to ensure dashboard config conforms to array format and has all system metrics available
  const normalizeDashboardConfig = (raw: any): DashboardConfig => {
    if (!raw || !Array.isArray(raw.metrics) || !Array.isArray(raw.charts)) {
      return DEFAULT_DASHBOARD_CONFIG;
    }
    const existingMetricIds = new Set(raw.metrics.map((m: any) => m.id));
    const missingSystemMetrics = DEFAULT_DASHBOARD_CONFIG.metrics.filter(
      (defaultM) => !existingMetricIds.has(defaultM.id)
    );
    return {
      metrics: [...raw.metrics, ...missingSystemMetrics],
      charts: raw.charts
    };
  };

  // Dashboard Customization State (defaults to DEFAULT_DASHBOARD_CONFIG for users without custom config)
  const [dashboardConfig, setDashboardConfig] = useState<DashboardConfig>(() => {
    try {
      // Look for user-specific cached config first so it appears instantly upon refresh
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith('finanzapp_dashboard_config_') && key !== 'finanzapp_dashboard_config_default') {
          const userSaved = localStorage.getItem(key);
          if (userSaved) return normalizeDashboardConfig(JSON.parse(userSaved));
        }
      }
      const saved = localStorage.getItem('finanzapp_dashboard_config_default');
      return saved ? normalizeDashboardConfig(JSON.parse(saved)) : DEFAULT_DASHBOARD_CONFIG;
    } catch {
      return DEFAULT_DASHBOARD_CONFIG;
    }
  });
  const [isCustomizeDashboardModalOpen, setIsCustomizeDashboardModalOpen] = useState(false);

  const handleSaveDashboardConfig = (newConfig: DashboardConfig) => {
    setDashboardConfig(newConfig);
    localStorage.setItem('finanzapp_dashboard_config_default', JSON.stringify(newConfig));
    if (currentUser?.id) {
      localStorage.setItem(`finanzapp_dashboard_config_${currentUser.id}`, JSON.stringify(newConfig));
      saveDashboardConfigToCloud(currentUser.id, newConfig);
    }
  };

  // Load cloud data from Supabase if user is logged in
  const loadCloudData = async (userId: string) => {
    setIsCloudLoading(true);
    try {
      // 1. Immediately hydrate from user-isolated local cache if available (prevents empty flash)
      const userCachedAccounts = localStorage.getItem(`${STORAGE_KEY_ACCOUNTS}_${userId}`);
      const userCachedTx = localStorage.getItem(`${STORAGE_KEY_TRANSACTIONS}_${userId}`);
      const userCachedCategories = localStorage.getItem(`${STORAGE_KEY_CATEGORY_MAPPINGS}_${userId}`);
      const userCachedRules = localStorage.getItem(`${STORAGE_KEY_AUTO_RULES}_${userId}`);
      const userCachedBudgets = localStorage.getItem(`${STORAGE_KEY_BUDGETS}_${userId}`);
      const userCachedGoals = localStorage.getItem(`${STORAGE_KEY_SAVINGS_GOALS}_${userId}`);
      const userCachedCredits = localStorage.getItem(`${STORAGE_KEY_CREDITS}_${userId}`);
      const userCachedBillings = localStorage.getItem(`${STORAGE_KEY_CREDIT_BILLINGS}_${userId}`);
      const userCachedContributions = localStorage.getItem(`${STORAGE_KEY_GOAL_CONTRIBUTIONS}_${userId}`);
      const userCachedDashboard = localStorage.getItem(`finanzapp_dashboard_config_${userId}`);

      if (userCachedDashboard) {
        try { setDashboardConfig(normalizeDashboardConfig(JSON.parse(userCachedDashboard))); } catch {}
      }

      if (userCachedAccounts) {
        try { setAccounts(JSON.parse(userCachedAccounts)); } catch {}
      }
      if (userCachedTx) {
        try { setTransactions(JSON.parse(userCachedTx)); } catch {}
      }
      if (userCachedCategories) {
        try { setCategoryMappings(JSON.parse(userCachedCategories)); } catch {}
      }
      if (userCachedRules) {
        try { setAutoRules(JSON.parse(userCachedRules)); } catch {}
      }
      if (userCachedBudgets) {
        try { setBudgets(JSON.parse(userCachedBudgets)); } catch {}
      }
      if (userCachedGoals) {
        try {
          const parsed = JSON.parse(userCachedGoals);
          const cleaned = Array.isArray(parsed)
            ? parsed.filter((g: any) => g.id !== 'goal-1' && g.id !== 'goal-2' && g.id !== 'goal-3')
            : [];
          setSavingsGoals(cleaned);
        } catch {}
      }
      if (userCachedCredits) {
        try {
          const parsedCredits = JSON.parse(userCachedCredits);
          if (Array.isArray(parsedCredits)) setCredits(parsedCredits);
        } catch {}
      }
      if (userCachedBillings) {
        try {
          const parsedBillings = JSON.parse(userCachedBillings);
          if (Array.isArray(parsedBillings)) setCreditBillings(parsedBillings);
        } catch {}
      }
      if (userCachedContributions) {
        try {
          const parsedContributions = JSON.parse(userCachedContributions);
          if (Array.isArray(parsedContributions)) setGoalContributions(parsedContributions);
        } catch {}
      }

      // 2. Fetch fresh data from Supabase Cloud
      const data = await fetchUserData(userId);
      const cloudSyncedKey = `finanzapp_cloud_synced_${userId}`;
      const isCloudSynced = localStorage.getItem(cloudSyncedKey);

      // Hydrate savings goals strictly from Supabase
      const cloudGoals = data.savingsGoals || [];
      setSavingsGoals(cloudGoals);
      localStorage.setItem(`${STORAGE_KEY_SAVINGS_GOALS}_${userId}`, JSON.stringify(cloudGoals));

      // Hydrate credits strictly from Supabase
      const cloudCredits = data.credits || [];
      setCredits(cloudCredits);
      localStorage.setItem(`${STORAGE_KEY_CREDITS}_${userId}`, JSON.stringify(cloudCredits));

      // Hydrate credit card billings strictly from Supabase (Issue #57)
      const cloudBillings = data.creditBillings || [];
      setCreditBillings(cloudBillings);
      localStorage.setItem(`${STORAGE_KEY_CREDIT_BILLINGS}_${userId}`, JSON.stringify(cloudBillings));

      // Hydrate goal contributions strictly from Supabase (Issue #60)
      const cloudContributions = data.goalContributions || [];
      setGoalContributions(cloudContributions);
      localStorage.setItem(`${STORAGE_KEY_GOAL_CONTRIBUTIONS}_${userId}`, JSON.stringify(cloudContributions));

      if (isCloudSynced || data.accounts.length > 0 || data.transactions.length > 0) {
        // If a newly registered user profile only has demo accounts and 0 transactions, purge demo accounts (Issue #44)
        const onlyDemoAccounts = data.accounts.length > 0 && data.accounts.every(isDemoAccount);
        const effectiveAccounts = (onlyDemoAccounts && data.transactions.length === 0) ? [] : data.accounts;

        setAccounts(effectiveAccounts);

        // Check if categories in cloud are obsolete mock demo categories ("Alimentación y Gastronomía")
        const hasObsoleteDemoCategories = data.categoryMappings.length > 0 &&
          data.categoryMappings.some((c) => c.name === 'Alimentación y Gastronomía' || c.name === 'Compras y Estilo de Vida');

        if (hasObsoleteDemoCategories || data.categoryMappings.length === 0) {
          setCategoryMappings(DEFAULT_CATEGORY_MAPPINGS);
          localStorage.setItem(`${STORAGE_KEY_CATEGORY_MAPPINGS}_${userId}`, JSON.stringify(DEFAULT_CATEGORY_MAPPINGS));
          (async () => {
            try {
              await supabase.from('category_mappings').delete().eq('user_id', userId);
              const categoriesPayload = DEFAULT_CATEGORY_MAPPINGS.map((c) => ({
                id: c.id,
                user_id: userId,
                name: c.name,
                subcategories: c.subcategories
              }));
              await supabase.from('category_mappings').upsert(categoriesPayload, { onConflict: 'id' });
            } catch (err) {
              console.error('Error auto-reparando categorias originales:', err);
            }
          })();
        } else {
          setCategoryMappings(data.categoryMappings);
          localStorage.setItem(`${STORAGE_KEY_CATEGORY_MAPPINGS}_${userId}`, JSON.stringify(data.categoryMappings));
        }

        setAutoRules(data.autoRules.length > 0 ? data.autoRules : DEFAULT_AUTO_RULES);
        setBudgets(data.budgets);
        setTransactions(data.transactions);
        localStorage.setItem(cloudSyncedKey, 'true');
        // Persist strictly to user-isolated keys
        localStorage.setItem(`${STORAGE_KEY_ACCOUNTS}_${userId}`, JSON.stringify(effectiveAccounts));
        localStorage.setItem(`${STORAGE_KEY_TRANSACTIONS}_${userId}`, JSON.stringify(data.transactions));
      } else {
        // First time ever logged in for this brand new user: initialize clean account & empty transactions (Issue #44)
        const initialUserAccounts: Account[] = []; // ✅ Clean 0 accounts for new registered users
        const initialUserCategories = DEFAULT_CATEGORY_MAPPINGS;
        const initialUserRules = DEFAULT_AUTO_RULES;
        const initialUserBudgets = [
          { id: 'b-1', categoryName: 'Alimentación', monthlyLimit: 350000 },
          { id: 'b-2', categoryName: 'Transporte', monthlyLimit: 120000 },
          { id: 'b-3', categoryName: 'Compras', monthlyLimit: 200000 }
        ];
        const initialUserTransactions: Transaction[] = []; // CLEAN START FOR NEW USERS!

        setAccounts(initialUserAccounts);
        setCategoryMappings(initialUserCategories);
        setAutoRules(initialUserRules);
        setBudgets(initialUserBudgets);
        setTransactions(initialUserTransactions);
        setSavingsGoals([]);
        setCredits([]);
        setCreditBillings([]);
        setGoalContributions([]);

        await syncLocalDataToCloud(userId, {
          accounts: initialUserAccounts,
          categoryMappings: initialUserCategories,
          autoRules: initialUserRules,
          budgets: initialUserBudgets,
          transactions: initialUserTransactions
        });
        localStorage.setItem(cloudSyncedKey, 'true');
        localStorage.setItem(`${STORAGE_KEY_ACCOUNTS}_${userId}`, JSON.stringify(initialUserAccounts));
        localStorage.setItem(`${STORAGE_KEY_TRANSACTIONS}_${userId}`, JSON.stringify(initialUserTransactions));
      }

      // Also load Telegram Profile & Custom Dashboard Config
      getTelegramProfile(userId).then((prof) => setTelegramProfile(prof)).catch(() => {});
      fetchDashboardConfig(userId).then((cloudConfig) => {
        if (cloudConfig) {
          const norm = normalizeDashboardConfig(cloudConfig);
          setDashboardConfig(norm);
          localStorage.setItem(`finanzapp_dashboard_config_${userId}`, JSON.stringify(norm));
          localStorage.setItem('finanzapp_dashboard_config_default', JSON.stringify(norm));
        }
      }).catch(() => {});
    } catch (err) {
      console.error('Error al cargar/sincronizar datos desde Supabase:', err);
    } finally {
      setIsCloudLoading(false);
    }
  };

  // Realtime subscription for incoming Telegram transactions & profile link updates
  useEffect(() => {
    if (!currentUser?.id) return;

    // Listen to new transactions inserted via Telegram Webhook
    const txChannel = supabase
      .channel(`realtime-tx-${currentUser.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'transactions',
          filter: `user_id=eq.${currentUser.id}`
        },
        (payload) => {
          const newDbTx: any = payload.new;
          if (!newDbTx) return;

          setTransactions((prev) => {
            if (prev.some((t) => t.id === newDbTx.id)) return prev;

            let parsedAllocations: any[] = [];
            if (newDbTx.allocations) {
              if (Array.isArray(newDbTx.allocations)) {
                parsedAllocations = newDbTx.allocations;
              } else if (typeof newDbTx.allocations === 'string') {
                try {
                  parsedAllocations = JSON.parse(newDbTx.allocations);
                } catch {
                  parsedAllocations = [];
                }
              }
            }

            const mappedTx: Transaction = {
              id: newDbTx.id,
              accountId: newDbTx.account_id,
              date: newDbTx.date,
              period: newDbTx.period || newDbTx.date.substring(0, 7),
              description: newDbTx.description,
              rawDescription: newDbTx.raw_description || newDbTx.description,
              amount: parseFloat(newDbTx.amount),
              originalTotalAmount: newDbTx.original_total_amount ? parseFloat(newDbTx.original_total_amount) : undefined,
              transactionType: newDbTx.transaction_type,
              category: newDbTx.category,
              subcategory: newDbTx.subcategory,
              installments: newDbTx.installment_current && newDbTx.installment_total ? {
                current: newDbTx.installment_current,
                total: newDbTx.installment_total
              } : undefined,
              allocations: parsedAllocations,
              created_at: newDbTx.created_at || new Date().toISOString()
            };
            return [mappedTx, ...prev];
          });
        }
      )
      .subscribe();

    // Listen to telegram profile handshake updates
    const profileChannel = supabase
      .channel(`realtime-telegram-profile-${currentUser.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'telegram_profiles',
          filter: `user_id=eq.${currentUser.id}`
        },
        (payload) => {
          const newProf: any = payload.new;
          if (newProf) {
            setTelegramProfile(newProf);
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(txChannel);
      supabase.removeChannel(profileChannel);
    };
  }, [currentUser?.id]);

  // Verify and sync legal consent record on authenticated session (Issue #72)
  const verifyAndSyncLegalConsent = useCallback(async (user: any) => {
    if (!user?.id) return;

    // 1. Check pending OAuth / signup consent captured before redirect
    try {
      const pendingRaw = sessionStorage.getItem(PENDING_LEGAL_CONSENT_KEY);
      if (pendingRaw) {
        const pending = JSON.parse(pendingRaw);
        if (
          pending?.termsVersion === LEGAL_TERMS_VERSION &&
          pending?.privacyVersion === LEGAL_PRIVACY_VERSION
        ) {
          sessionStorage.removeItem(PENDING_LEGAL_CONSENT_KEY);
          const acceptedAt = pending.acceptedAt || new Date().toISOString();
          const source = pending.source === 'google_oauth' ? 'google_oauth' : 'email_signup';
          await recordLegalConsent({
            userId: user.id,
            email: user.email,
            termsVersion: LEGAL_TERMS_VERSION,
            privacyVersion: LEGAL_PRIVACY_VERSION,
            acceptedAt,
            source
          });
          setLatestLegalConsent({
            userId: user.id,
            email: user.email || undefined,
            termsVersion: LEGAL_TERMS_VERSION,
            privacyVersion: LEGAL_PRIVACY_VERSION,
            isAdultConfirmed: true,
            acceptedAt,
            source
          });
          setRequiresLegalConsent(false);
          return;
        }
      }
    } catch {
      // Continue with cloud/metadata check
    }

    // 2. Check auditable table user_legal_consents
    const { record, tableMissing } = await fetchLatestLegalConsent(user.id);
    if (
      record &&
      record.termsVersion === LEGAL_TERMS_VERSION &&
      record.privacyVersion === LEGAL_PRIVACY_VERSION
    ) {
      setLatestLegalConsent(record);
      setRequiresLegalConsent(false);
      return;
    }

    // 3. Fallback: check Supabase auth user_metadata (e.g. email confirmation signup or pre-migration fallback)
    const meta = user.user_metadata || {};
    if (
      meta.terms_version === LEGAL_TERMS_VERSION &&
      meta.privacy_version === LEGAL_PRIVACY_VERSION
    ) {
      const acceptedAt = meta.terms_accepted_at || new Date().toISOString();
      const metaRecord: LegalConsentRecord = {
        userId: user.id,
        email: user.email || undefined,
        termsVersion: LEGAL_TERMS_VERSION,
        privacyVersion: LEGAL_PRIVACY_VERSION,
        isAdultConfirmed: Boolean(meta.is_adult_confirmed ?? true),
        acceptedAt,
        source: 'email_signup'
      };
      if (!tableMissing) {
        void recordLegalConsent({
          userId: user.id,
          email: user.email,
          termsVersion: LEGAL_TERMS_VERSION,
          privacyVersion: LEGAL_PRIVACY_VERSION,
          acceptedAt,
          source: 'email_signup'
        });
      }
      setLatestLegalConsent(metaRecord);
      setRequiresLegalConsent(false);
      return;
    }

    // 4. Existing/OAuth user without valid consent for current versions -> trigger ConsentGateModal
    setLatestLegalConsent(record);
    setRequiresLegalConsent(true);
  }, []);

  const handleAcceptLegalConsent = async () => {
    if (!currentUser?.id) return;
    setIsSavingLegalConsent(true);
    setLegalConsentError(null);
    try {
      const nowIso = new Date().toISOString();
      const result = await recordLegalConsent({
        userId: currentUser.id,
        email: currentUser.email,
        termsVersion: LEGAL_TERMS_VERSION,
        privacyVersion: LEGAL_PRIVACY_VERSION,
        acceptedAt: nowIso,
        source: 'post_login_modal'
      });

      if (!result.savedToTable && !result.savedToAuthMeta) {
        setLegalConsentError(
          'No pudimos registrar tu aceptación en la nube. Verifica tu conexión e inténtalo nuevamente.'
        );
        return;
      }

      setLatestLegalConsent({
        userId: currentUser.id,
        email: currentUser.email || undefined,
        termsVersion: LEGAL_TERMS_VERSION,
        privacyVersion: LEGAL_PRIVACY_VERSION,
        isAdultConfirmed: true,
        acceptedAt: nowIso,
        source: 'post_login_modal'
      });
      setRequiresLegalConsent(false);
    } finally {
      setIsSavingLegalConsent(false);
    }
  };

  // Auth Listener with Protection against Session Refresh Overwriting
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      const user = session?.user ?? null;
      if (user) {
        if (lastLoadedUserIdRef.current !== user.id) {
          setIsCloudLoading(true);
          setAccounts([]);
          setTransactions([]);
          setBudgets([]);
          setCredits([]);
          setSavingsGoals([]);
          setCreditBillings([]);
          setGoalContributions([]);
          setTelegramProfile(null);
          setAccountDeletedMessage(null);
          lastLoadedUserIdRef.current = user.id;
          loadCloudData(user.id);
          void verifyAndSyncLegalConsent(user);
        }
        setCurrentUser(user);
        setViewMode('app');
      } else {
        setCurrentUser(null);
      }
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      const user = session?.user ?? null;

      // Only reset local state on explicit logout
      if (event === 'SIGNED_OUT') {
        setCurrentUser(null);
        lastLoadedUserIdRef.current = null;
        setIsCloudLoading(false);
        setAccounts([]);
        setTransactions([]);
        setCategoryMappings(DEFAULT_CATEGORY_MAPPINGS);
        setAutoRules(DEFAULT_AUTO_RULES);
        setBudgets([
          { id: 'b-1', categoryName: 'Alimentación', monthlyLimit: 350000 },
          { id: 'b-2', categoryName: 'Transporte', monthlyLimit: 120000 },
          { id: 'b-3', categoryName: 'Compras', monthlyLimit: 200000 }
        ]);
        setSavingsGoals([]);
        setCredits([]);
        setCreditBillings([]);
        setGoalContributions([]);
        setTelegramProfile(null);
        setDashboardConfig(DEFAULT_DASHBOARD_CONFIG);
        setLatestLegalConsent(null);
        setRequiresLegalConsent(false);
        setIsAccountPrivacyOpen(false);
        setLegalConsentError(null);
        try {
          sessionStorage.removeItem(PENDING_LEGAL_CONSENT_KEY);
        } catch {}
        hasAutoSelectedMonth.current = false;
        setFilters({
          month: 'ALL',
          accountId: 'ALL',
          accountType: 'ALL',
          transactionType: 'ALL',
          categories: [],
          subcategories: [],
          searchQuery: '',
          onlyPendingTC: false
        });
        return;
      }

      if (user) {
        // Detect new user session or user switch: immediately and synchronously purge memory state and set isCloudLoading
        if (lastLoadedUserIdRef.current !== user.id && !isImportingRef.current) {
          setIsCloudLoading(true);
          setAccounts([]);
          setTransactions([]);
          setBudgets([]);
          setCredits([]);
          setSavingsGoals([]);
          setCreditBillings([]);
          setGoalContributions([]);
          setTelegramProfile(null);
          setAccountDeletedMessage(null);
          lastLoadedUserIdRef.current = user.id;
          loadCloudData(user.id);
          void verifyAndSyncLegalConsent(user);
        }
        setCurrentUser(user);
        setViewMode('app');
        if (event === 'SIGNED_IN') {
          setSessionExpiredMessage(null);
        }
        // TOKEN_REFRESHED, USER_UPDATED, etc. do NOT reload cloud data, preserving newly added/imported transactions!
      }
    });

    return () => subscription.unsubscribe();
  }, [verifyAndSyncLegalConsent]);

  const handleSignOut = async () => {
    const signingOutUserId = currentUser?.id;
    hasAutoSelectedMonth.current = false;
    setFilters({
      month: 'ALL',
      accountId: 'ALL',
      accountType: 'ALL',
      transactionType: 'ALL',
      categories: [],
      subcategories: [],
      searchQuery: '',
      onlyPendingTC: false
    });

    // 1. Immediately reset React state to clean empty data before any re-render or async operations
    setAccounts([]);
    setTransactions([]);
    setCategoryMappings(DEFAULT_CATEGORY_MAPPINGS);
    setAutoRules(DEFAULT_AUTO_RULES);
    setBudgets([
      { id: 'b-1', categoryName: 'Alimentación', monthlyLimit: 350000 },
      { id: 'b-2', categoryName: 'Transporte', monthlyLimit: 120000 },
      { id: 'b-3', categoryName: 'Compras', monthlyLimit: 200000 }
    ]);
    setSavingsGoals([]);
    setCredits([]);
    setCreditBillings([]);
    setGoalContributions([]);
    setDashboardConfig(DEFAULT_DASHBOARD_CONFIG);
    setCurrentUser(null);
    lastLoadedUserIdRef.current = null;
    setIsCloudLoading(false);
    setTelegramProfile(null);
    setLatestLegalConsent(null);
    setRequiresLegalConsent(false);
    setIsAccountPrivacyOpen(false);
    setLegalConsentError(null);
    setViewMode('landing');

    // 2. Comprehensive cleanup of user-specific and generic cache keys from localStorage
    try {
      sessionStorage.removeItem(PENDING_LEGAL_CONSENT_KEY);
      if (signingOutUserId) {
        localStorage.removeItem(`${STORAGE_KEY_ACCOUNTS}_${signingOutUserId}`);
        localStorage.removeItem(`${STORAGE_KEY_TRANSACTIONS}_${signingOutUserId}`);
        localStorage.removeItem(`${STORAGE_KEY_CATEGORY_MAPPINGS}_${signingOutUserId}`);
        localStorage.removeItem(`${STORAGE_KEY_AUTO_RULES}_${signingOutUserId}`);
        localStorage.removeItem(`${STORAGE_KEY_BUDGETS}_${signingOutUserId}`);
        localStorage.removeItem(`${STORAGE_KEY_SAVINGS_GOALS}_${signingOutUserId}`);
        localStorage.removeItem(`${STORAGE_KEY_CREDITS}_${signingOutUserId}`);
        localStorage.removeItem(`${STORAGE_KEY_CREDIT_BILLINGS}_${signingOutUserId}`);
        localStorage.removeItem(`${STORAGE_KEY_GOAL_CONTRIBUTIONS}_${signingOutUserId}`);
        localStorage.removeItem(`finanzapp_cloud_synced_${signingOutUserId}`);
      }

      // Purge generic legacy keys
      localStorage.removeItem(STORAGE_KEY_ACCOUNTS);
      localStorage.removeItem(STORAGE_KEY_TRANSACTIONS);
      localStorage.removeItem(STORAGE_KEY_CATEGORY_MAPPINGS);
      localStorage.removeItem(STORAGE_KEY_AUTO_RULES);
      localStorage.removeItem(STORAGE_KEY_BUDGETS);
      localStorage.removeItem(STORAGE_KEY_SAVINGS_GOALS);
      localStorage.removeItem(`${STORAGE_KEY_SAVINGS_GOALS}_demo`);

      // Collect and remove any localStorage keys containing finanzapp transactions or accounts (preserving technical cookie notice ack)
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (
          key &&
          key !== COOKIE_NOTICE_STORAGE_KEY &&
          (key.startsWith('finanzapp_') || key.includes('transactions') || key.includes('accounts'))
        ) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach((k) => localStorage.removeItem(k));
    } catch (e) {
      console.warn('Error clearing localStorage on signOut', e);
    }

    // 3. Complete Supabase signOut
    await signOutUser();
  };

  // Permanent & Complete Account + Data Deletion (Issue #72)
  const handleDeleteUserAccount = async () => {
    const res = await deleteUserAccountCompletely();
    if (!res.success) {
      throw new Error(res.error || 'No se pudo eliminar la cuenta.');
    }

    hasAutoSelectedMonth.current = false;
    setFilters({
      month: 'ALL',
      accountId: 'ALL',
      accountType: 'ALL',
      transactionType: 'ALL',
      categories: [],
      subcategories: [],
      searchQuery: '',
      onlyPendingTC: false
    });

    setAccounts([]);
    setTransactions([]);
    setCategoryMappings(DEFAULT_CATEGORY_MAPPINGS);
    setAutoRules(DEFAULT_AUTO_RULES);
    setBudgets([
      { id: 'b-1', categoryName: 'Alimentación', monthlyLimit: 350000 },
      { id: 'b-2', categoryName: 'Transporte', monthlyLimit: 120000 },
      { id: 'b-3', categoryName: 'Compras', monthlyLimit: 200000 }
    ]);
    setSavingsGoals([]);
    setCredits([]);
    setCreditBillings([]);
    setGoalContributions([]);
    setDashboardConfig(DEFAULT_DASHBOARD_CONFIG);
    setTelegramProfile(null);
    setCurrentUser(null);
    lastLoadedUserIdRef.current = null;
    setIsCloudLoading(false);
    setLatestLegalConsent(null);
    setRequiresLegalConsent(false);
    setIsAccountPrivacyOpen(false);
    setLegalConsentError(null);

    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (
          key &&
          (key.startsWith('finanzapp_') ||
            key.includes('transactions') ||
            key.includes('accounts') ||
            key.startsWith('sb-'))
        ) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach((k) => localStorage.removeItem(k));
      sessionStorage.clear();
    } catch (e) {
      console.warn('Error clearing browser storage after account deletion', e);
    }

    setViewMode('landing');
    setAccountDeletedMessage(
      'Tu cuenta y todos tus datos personales y financieros han sido eliminados permanentemente.'
    );
  };

  // Keep a stable ref to handleSignOut for inactivity auto-logout (Issue #46)
  const handleSignOutRef = useRef(handleSignOut);
  handleSignOutRef.current = handleSignOut;

  const handleAutoLogout = useCallback(async () => {
    setSessionExpiredMessage(
      '🔒 Tu sesión ha expirado por inactividad para proteger tus datos financieros. Por favor, vuelve a iniciar sesión.'
    );
    await handleSignOutRef.current();
  }, []);

  const {
    isWarningOpen: isSessionWarningOpen,
    remainingSeconds: sessionRemainingSeconds,
    extendSession: extendActiveSession
  } = useSessionTimeout({
    isAuthenticated: Boolean(currentUser),
    onTimeout: handleAutoLogout
  });

  // Normalize transactions dynamically to guarantee parent category & subcategory resolution
  const normalizedTransactions = useMemo(() => {
    return transactions.map((tx) => {
      const subcategory = tx.subcategory || tx.category || 'Otros Gastos';
      const category = getParentCategory(subcategory, categoryMappings);
      return {
        ...tx,
        category,
        subcategory
      };
    });
  }, [transactions, categoryMappings]);

  // Compute transactions with payment allocations (separating reimbursements from billing payments per Issue #70)
  const computedTransactions = useMemo(() => {
    return computeTransactions(normalizedTransactions, creditBillings);
  }, [normalizedTransactions, creditBillings]);

  // Pending potential duplicates
  const potentialDuplicates = useMemo(() => {
    return transactions.filter((t) => t.isPotentialDuplicate);
  }, [transactions]);

  // Count pending potential duplicates for badge in navigation
  const duplicateCount = potentialDuplicates.length;

  // Extract available months/periods for filter
  const availableMonths = useMemo(() => {
    const months = new Set<string>();
    computedTransactions.forEach((tx) => {
      const p = tx.period || (tx.date ? tx.date.substring(0, 7) : '');
      if (p) months.add(p);
    });
    return Array.from(months).sort().reverse();
  }, [computedTransactions]);

  // Auto-apply latest period/month filter upon signing in and completing cloud data load
  useEffect(() => {
    if (currentUser && !isCloudLoading && !hasAutoSelectedMonth.current && availableMonths.length > 0) {
      const currentCalMonth = new Date().toISOString().substring(0, 7);
      const targetMonth = availableMonths.includes(currentCalMonth) ? currentCalMonth : availableMonths[0];
      setFilters((prev) => ({ ...prev, month: targetMonth }));
      hasAutoSelectedMonth.current = true;
    }
  }, [currentUser, isCloudLoading, availableMonths]);

  // Filter transactions
  const filteredTransactions = useMemo(() => {
    return computedTransactions.filter((tx) => {
      // Month / Period Filter
      const txPeriod = tx.period || (tx.date ? tx.date.substring(0, 7) : '');
      if (filters.month !== 'ALL' && txPeriod !== filters.month) return false;

      // Account Filter
      if (filters.accountId !== 'ALL' && tx.accountId !== filters.accountId) return false;

      // Account Type Filter
      if (filters.accountType !== 'ALL') {
        const acc = accounts.find((a) => a.id === tx.accountId);
        if (acc?.type !== filters.accountType) return false;
      }

      // Transaction Type Filter
      if (filters.transactionType !== 'ALL' && tx.transactionType !== filters.transactionType) return false;

      // General Category Multi-Select Filter (Checks both direct category and resolved parent category)
      if (filters.categories && filters.categories.length > 0) {
        const parentCat = getParentCategory(tx.subcategory || tx.category, categoryMappings);
        const matchesCat = filters.categories.includes(tx.category) || filters.categories.includes(parentCat);
        if (!matchesCat) {
          return false;
        }
      }

      // Subcategories Multi-Select Filter
      if (filters.subcategories && filters.subcategories.length > 0) {
        const effectiveSub = tx.subcategory || tx.category;
        if (!filters.subcategories.includes(effectiveSub)) {
          return false;
        }
      }

      // Search Query
      if (filters.searchQuery.trim()) {
        const q = filters.searchQuery.toLowerCase();
        const matchDesc = tx.description.toLowerCase().includes(q);
        const matchRaw = tx.rawDescription.toLowerCase().includes(q);
        const matchCategory = (tx.category || '').toLowerCase().includes(q);
        const matchSubcategory = (tx.subcategory || '').toLowerCase().includes(q);
        if (!matchDesc && !matchRaw && !matchCategory && !matchSubcategory) return false;
      }

      // Only Pending TC (Credit Card purchases with pending unpaid balance)
      if (filters.onlyPendingTC) {
        const acc = accounts.find((a) => a.id === tx.accountId);
        if (acc?.type !== 'credit_card') return false;
        if (isPaymentOrIncomeTransaction(tx) || tx.netAmount <= 0) return false;
      }

      return true;
    });
  }, [computedTransactions, filters, accounts, categoryMappings]);

  // Handlers
  const handleResetDemo = () => {
    if (window.confirm('¿Restablecer todos los datos a la cartola de ejemplo original?')) {
      setAccounts(INITIAL_ACCOUNTS);
      setTransactions(INITIAL_TRANSACTIONS);
      setCategoryMappings(DEFAULT_CATEGORY_MAPPINGS);
    }
  };

  const handleImportTransactions = async (newTxs: Transaction[]) => {
    if (!newTxs || newTxs.length === 0) return;
    isImportingRef.current = true;

    // 1. Inmediatamente actualizar estado React
    setTransactions((prev) => [...newTxs, ...prev]);

    // 2. Persistir inmediatamente en caché de usuario en localStorage
    if (currentUser?.id) {
      try {
        const cached = localStorage.getItem(`${STORAGE_KEY_TRANSACTIONS}_${currentUser.id}`);
        const currentList: Transaction[] = cached ? JSON.parse(cached) : [];
        const combined = [...newTxs, ...currentList.filter((t) => !newTxs.some((n) => n.id === t.id))];
        localStorage.setItem(`${STORAGE_KEY_TRANSACTIONS}_${currentUser.id}`, JSON.stringify(combined));
      } catch (e) {
        console.error('Error guardando transacciones importadas en localStorage:', e);
      }
    }

    // 3. Persistir directamente en Supabase con fragmentos seguros y pre-validación de cuentas
    if (currentUser?.id) {
      try {
        const result = await saveCloudTransactionsBatch(currentUser.id, newTxs, accounts);
        if (!result.success) {
          console.warn(`Guardado de cartola parcial: ${result.savedCount} de ${newTxs.length} guardadas. Errores:`, result.errors);
          throw new Error(
            `Solo se pudieron guardar ${result.savedCount} de ${newTxs.length} transacciones en la nube. Verifica tu conexión o intenta nuevamente.`
          );
        }
      } catch (err) {
        console.error('Error guardando cartola importada en Supabase:', err);
        throw err;
      } finally {
        isImportingRef.current = false;
      }
    } else {
      isImportingRef.current = false;
    }
  };

  const handleAddAccount = async (newAcc: Account) => {
    if (currentUser?.id) {
      const ok = await saveCloudAccount(currentUser.id, newAcc);
      if (!ok) {
        console.error('Error guardando cuenta en Supabase:', newAcc.name);
      }
    }
    setAccounts((prev) => [...prev, newAcc]);
  };

  const handleUpdateAccount = async (updatedAcc: Account) => {
    const oldAcc = accounts.find((a) => a.id === updatedAcc.id);
    setAccounts((prev) => prev.map((a) => (a.id === updatedAcc.id ? updatedAcc : a)));

    if (currentUser) {
      await saveCloudAccount(currentUser.id, updatedAcc);
    }

    // Si el día de corte cambió, recalcular los períodos de las transacciones de esta cuenta
    if (oldAcc?.closingDay !== updatedAcc.closingDay) {
      const changedTxs: { id: string; period: string }[] = [];
      setTransactions((prev) =>
        prev.map((tx) => {
          if (tx.accountId === updatedAcc.id) {
            const newPeriod = calculateTransactionPeriod(tx.date, updatedAcc.closingDay);
            if (newPeriod !== tx.period) {
              changedTxs.push({ id: tx.id, period: newPeriod });
              return { ...tx, period: newPeriod };
            }
          }
          return tx;
        })
      );

      if (currentUser && changedTxs.length > 0) {
        await updateAccountTransactionsPeriod(currentUser.id, changedTxs);
      }
    }
  };

  const handleDeleteAccount = async (accId: string) => {
    if (currentUser) {
      await deleteCloudAccount(currentUser.id, accId);
    }
    setAccounts((prev) => prev.filter((a) => a.id !== accId));
    setTransactions((prev) => prev.filter((t) => t.accountId !== accId));
  };

  // Category & Subcategory Handlers
  const handleAddCategory = async (categoryName: string) => {
    const newCat: CategoryMapping = {
      id: `cat-${Date.now()}`,
      name: categoryName,
      subcategories: []
    };
    if (currentUser) {
      await saveCloudCategory(currentUser.id, newCat);
    }
    setCategoryMappings((prev) => [...prev, newCat]);
  };

  const handleAddSubcategory = async (parentCategoryName: string, subcategoryName: string) => {
    let targetCat: CategoryMapping | null = null;
    setCategoryMappings((prev) =>
      prev.map((cat) => {
        if (cat.name === parentCategoryName) {
          if (!cat.subcategories.includes(subcategoryName)) {
            targetCat = {
              ...cat,
              subcategories: [...cat.subcategories, subcategoryName]
            };
            return targetCat;
          }
        }
        return cat;
      })
    );

    if (currentUser) {
      const existing = categoryMappings.find((c) => c.name === parentCategoryName);
      if (existing) {
        const updatedPayload: CategoryMapping = {
          ...existing,
          subcategories: existing.subcategories.includes(subcategoryName)
            ? existing.subcategories
            : [...existing.subcategories, subcategoryName]
        };
        await saveCloudCategory(currentUser.id, updatedPayload);
      }
    }
  };

  const handleDeleteCategory = async (categoryId: string) => {
    if (currentUser) {
      await deleteCloudCategory(currentUser.id, categoryId);
    }
    setCategoryMappings((prev) => prev.filter((c) => c.id !== categoryId));
  };

  const handleDeleteSubcategory = async (parentCategoryName: string, subcategoryName: string) => {
    setCategoryMappings((prev) =>
      prev.map((cat) => {
        if (cat.name === parentCategoryName) {
          return {
            ...cat,
            subcategories: cat.subcategories.filter((s) => s !== subcategoryName)
          };
        }
        return cat;
      })
    );

    if (currentUser) {
      const existing = categoryMappings.find((c) => c.name === parentCategoryName);
      if (existing) {
        const updatedPayload: CategoryMapping = {
          ...existing,
          subcategories: existing.subcategories.filter((s) => s !== subcategoryName)
        };
        await saveCloudCategory(currentUser.id, updatedPayload);
      }
    }
  };

  const handleEditCategory = async (categoryId: string, oldName: string, newName: string) => {
    let updatedCat: CategoryMapping | null = null;
    setCategoryMappings((prev) =>
      prev.map((c) => {
        if (c.id === categoryId) {
          updatedCat = { ...c, name: newName };
          return updatedCat;
        }
        return c;
      })
    );

    // Update transactions that had this category
    setTransactions((prev) =>
      prev.map((t) => (t.category === oldName ? { ...t, category: newName } : t))
    );

    // Update autoRules and budgets
    setAutoRules((prev) =>
      prev.map((r) => (r.category === oldName ? { ...r, category: newName } : r))
    );
    setBudgets((prev) =>
      prev.map((b) => (b.categoryName === oldName ? { ...b, categoryName: newName } : b))
    );

    if (currentUser && updatedCat) {
      await saveCloudCategory(currentUser.id, updatedCat);
    }
  };

  const handleEditSubcategory = async (parentCategoryName: string, oldSubName: string, newSubName: string) => {
    let updatedCat: CategoryMapping | null = null;
    setCategoryMappings((prev) =>
      prev.map((c) => {
        if (c.name === parentCategoryName) {
          updatedCat = {
            ...c,
            subcategories: c.subcategories.map((s) => (s === oldSubName ? newSubName : s))
          };
          return updatedCat;
        }
        return c;
      })
    );

    // Update transactions that had this subcategory
    setTransactions((prev) =>
      prev.map((t) =>
        t.category === parentCategoryName && t.subcategory === oldSubName
          ? { ...t, subcategory: newSubName }
          : t
      )
    );

    if (currentUser && updatedCat) {
      await saveCloudCategory(currentUser.id, updatedCat);
    }
  };

  const handleResetToDefaultCategories = async () => {
    setCategoryMappings(DEFAULT_CATEGORY_MAPPINGS);
    localStorage.setItem(STORAGE_KEY_CATEGORY_MAPPINGS, JSON.stringify(DEFAULT_CATEGORY_MAPPINGS));
    if (currentUser?.id) {
      localStorage.setItem(`${STORAGE_KEY_CATEGORY_MAPPINGS}_${currentUser.id}`, JSON.stringify(DEFAULT_CATEGORY_MAPPINGS));
      try {
        await supabase.from('category_mappings').delete().eq('user_id', currentUser.id);
        const categoriesPayload = DEFAULT_CATEGORY_MAPPINGS.map((c) => ({
          id: c.id,
          user_id: currentUser.id,
          name: c.name,
          subcategories: c.subcategories
        }));
        await supabase.from('category_mappings').upsert(categoriesPayload, { onConflict: 'id' });
      } catch (err) {
        console.error('Error restaurando categorias originales en Supabase:', err);
      }
    }
  };

  // Auto Rules & Budgets Handlers
  const handleAddAutoRule = async (newRule: AutoCategoryRule) => {
    setAutoRules((prev) => [newRule, ...prev]);
    if (currentUser) {
      await saveCloudRule(currentUser.id, newRule);
    }
  };

  const handleDeleteAutoRule = async (ruleId: string) => {
    if (currentUser) {
      await deleteCloudRule(currentUser.id, ruleId);
    }
    setAutoRules((prev) => prev.filter((r) => r.id !== ruleId));
  };

  const handleApplyRulesToExisting = async () => {
    const updatedTxs: Transaction[] = [];
    setTransactions((prev) =>
      prev.map((tx) => {
        const matched = applyAutoRulesToTransaction(tx, categoryMappings, autoRules);
        if (matched) {
          const updated = {
            ...tx,
            category: matched.category,
            subcategory: matched.subcategory,
            transactionType: matched.transactionType
          };
          updatedTxs.push(updated);
          return updated;
        }
        // If no rule matches, preserve the transaction's existing category and subcategory
        return tx;
      })
    );

    if (currentUser && updatedTxs.length > 0) {
      for (const utx of updatedTxs) {
        await saveCloudTransaction(currentUser.id, utx);
      }
    }
  };

  const handleSaveBudget = async (
    budgetOrCategory: string | (Partial<CategoryBudget> & { name?: string; categoryName?: string; monthlyLimit: number }),
    limitParam?: number
  ) => {
    let budgetToSave: CategoryBudget;

    if (typeof budgetOrCategory === 'string') {
      const catName = budgetOrCategory;
      const limit = limitParam ?? 0;
      const existing = budgets.find((b) => b.categoryName === catName || b.name === catName);
      budgetToSave = {
        id: existing?.id || `b-${Date.now()}`,
        name: catName,
        categoryName: catName,
        monthlyLimit: limit,
        categories: existing?.categories || [catName],
        subcategories: existing?.subcategories || []
      };
    } else {
      const data = budgetOrCategory;
      const id = data.id || `b-${Date.now()}`;
      const name = (data.name || data.categoryName || 'Presupuesto').trim();
      budgetToSave = {
        id,
        name,
        categoryName: name,
        monthlyLimit: data.monthlyLimit,
        categories: data.categories || [],
        subcategories: data.subcategories || []
      };
    }

    setBudgets((prev) => {
      const idx = prev.findIndex((b) => b.id === budgetToSave.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = budgetToSave;
        return copy;
      }
      return [...prev, budgetToSave];
    });

    if (currentUser) {
      await saveCloudBudget(currentUser.id, budgetToSave);
    }
  };

  const handleDeleteBudget = async (budgetId: string) => {
    if (currentUser) {
      await deleteCloudBudget(currentUser.id, budgetId);
    }
    setBudgets((prev) => prev.filter((b) => b.id !== budgetId));
  };

  // Savings Goals Handlers
  const handleAddSavingsGoal = async (newGoal: Omit<SavingsGoal, 'id'>) => {
    const goal: SavingsGoal = {
      ...newGoal,
      id: `goal-${Date.now()}`
    };
    setSavingsGoals((prev) => [goal, ...prev]);
    if (currentUser) {
      await saveSavingsGoalToCloud(currentUser.id, goal);
    }
  };

  const handleUpdateSavingsGoal = async (updatedGoal: SavingsGoal) => {
    setSavingsGoals((prev) =>
      prev.map((g) => (g.id === updatedGoal.id ? updatedGoal : g))
    );
    if (currentUser) {
      await saveSavingsGoalToCloud(currentUser.id, updatedGoal);
    }
  };

  const handleDeleteSavingsGoal = async (goalId: string) => {
    setSavingsGoals((prev) => prev.filter((g) => g.id !== goalId));
    if (currentUser) {
      await deleteSavingsGoalFromCloud(currentUser.id, goalId);
    }
  };

  const handleContributeToGoal = async (goalId: string, amount: number) => {
    let goalToSave: SavingsGoal | null = null;
    setSavingsGoals((prev) =>
      prev.map((g) => {
        if (g.id === goalId) {
          const updated = { ...g, currentAmount: g.currentAmount + amount };
          goalToSave = updated;
          return updated;
        }
        return g;
      })
    );
    if (currentUser && goalToSave) {
      await saveSavingsGoalToCloud(currentUser.id, goalToSave);
    }
  };

  // Issue #60: Traceable Contributions Handlers
  const handleSaveGoalContribution = async (
    contribution: SavingsGoalContribution,
    updatedGoalAmount: number
  ) => {
    const enrichedContrib: SavingsGoalContribution = {
      ...contribution,
      userId: currentUser?.id || 'local'
    };

    setGoalContributions((prev) => [enrichedContrib, ...prev.filter((c) => c.id !== enrichedContrib.id)]);

    let goalToSave: SavingsGoal | null = null;
    setSavingsGoals((prev) =>
      prev.map((g) => {
        if (g.id === contribution.goalId) {
          const updated = { ...g, currentAmount: updatedGoalAmount };
          goalToSave = updated;
          return updated;
        }
        return g;
      })
    );

    if (currentUser) {
      await saveGoalContribution(currentUser.id, enrichedContrib);
      if (goalToSave) {
        await saveSavingsGoalToCloud(currentUser.id, goalToSave);
      }
    }
  };

  const handleDeleteGoalContribution = async (
    contributionId: string,
    goalId: string,
    amount: number,
    type: 'deposit' | 'withdrawal'
  ) => {
    setGoalContributions((prev) => prev.filter((c) => c.id !== contributionId));

    let goalToSave: SavingsGoal | null = null;
    setSavingsGoals((prev) =>
      prev.map((g) => {
        if (g.id === goalId) {
          // Revert: if it was a deposit, subtract it; if withdrawal, add it back
          const newAmount = type === 'deposit'
            ? Math.max(0, g.currentAmount - amount)
            : g.currentAmount + amount;
          const updated = { ...g, currentAmount: newAmount };
          goalToSave = updated;
          return updated;
        }
        return g;
      })
    );

    if (currentUser) {
      await deleteGoalContribution(currentUser.id, contributionId);
      if (goalToSave) {
        await saveSavingsGoalToCloud(currentUser.id, goalToSave);
      }
    }
  };

  // ----------------------------------------------------
  // CREDITS & DEBT MANAGEMENT HANDLERS
  // ----------------------------------------------------
  const handleSaveCredit = async (credit: Credit) => {
    setCredits((prev) => {
      const exists = prev.some((c) => c.id === credit.id);
      if (exists) {
        return prev.map((c) => (c.id === credit.id ? credit : c));
      }
      return [credit, ...prev];
    });

    if (currentUser?.id) {
      await saveCreditToCloud(currentUser.id, credit);
    }
  };

  const handleDeleteCredit = async (creditId: string) => {
    setCredits((prev) => prev.filter((c) => c.id !== creditId));

    if (currentUser?.id) {
      await deleteCreditFromCloud(currentUser.id, creditId);
    }
  };

  const handlePayInstallment = async (creditId: string, period: string) => {
    let creditToSave: Credit | null = null;
    setCredits((prev) =>
      prev.map((c) => {
        if (c.id === creditId) {
          const nextPaid = c.type === 'suscripcion' ? c.paidInstallments + 1 : Math.min(c.totalInstallments, c.paidInstallments + 1);
          creditToSave = {
            ...c,
            paidInstallments: nextPaid,
            lastPaidPeriod: period
          };
          return creditToSave;
        }
        return c;
      })
    );

    if (currentUser?.id && creditToSave) {
      await saveCreditToCloud(currentUser.id, creditToSave);
    }
  };

  const handleGenerateBillingTransactions = async (
    newTxs: Transaction[],
    paidCreditUpdates: { id: string; paidInstallments?: number; lastPaidPeriod: string }[]
  ) => {
    if (newTxs.length === 0) return;

    // 1. Add generated transactions to state
    setTransactions((prev) => [...prev, ...newTxs]);

    // 2. Update credits state
    if (paidCreditUpdates.length > 0) {
      const updateMap = new Map(paidCreditUpdates.map((u) => [u.id, u]));
      const updatedCredits: Credit[] = [];
      setCredits((prev) =>
        prev.map((c) => {
          const u = updateMap.get(c.id);
          if (u) {
            const nextCredit: Credit = {
              ...c,
              paidInstallments: u.paidInstallments !== undefined ? u.paidInstallments : c.paidInstallments,
              lastPaidPeriod: u.lastPaidPeriod
            };
            updatedCredits.push(nextCredit);
            return nextCredit;
          }
          return c;
        })
      );

      // Persist credits to cloud
      if (currentUser?.id) {
        for (const c of updatedCredits) {
          await saveCreditToCloud(currentUser.id, c);
        }
      }
    }

    // 3. Persist new transactions directly in cloud via batch
    if (currentUser?.id) {
      await saveCloudTransactionsBatch(currentUser.id, newTxs);
    }
  };

  const handleUpdateTransaction = async (id: string, updates: Partial<Transaction>) => {
    let updatedTx: Transaction | undefined;
    setTransactions((prev) =>
      prev.map((tx) => {
        if (tx.id === id) {
          updatedTx = { ...tx, ...updates };
          return updatedTx;
        }
        return tx;
      })
    );

    if (currentUser && updatedTx) {
      await saveCloudTransaction(currentUser.id, updatedTx);
    }
  };

  const handleDeleteTransaction = async (id: string) => {
    if (currentUser) {
      await deleteCloudTransaction(currentUser.id, id);
    }
    setTransactions((prev) => prev.filter((tx) => tx.id !== id));
  };

  const handleDeleteTransactionsBatch = async (ids: string[]) => {
    if (!ids || ids.length === 0) return;
    if (currentUser) {
      await deleteCloudTransactionsBatch(currentUser.id, ids);
    }
    setTransactions((prev) => prev.filter((tx) => !ids.includes(tx.id)));
  };

  const handleDismissDuplicate = async (id: string) => {
    await handleUpdateTransaction(id, {
      isPotentialDuplicate: false,
      duplicateOfDescription: undefined,
      duplicateOfId: undefined
    });
  };

  const handleDeleteDuplicate = async (id: string) => {
    await handleDeleteTransaction(id);
  };

  const handleResolveAllDuplicates = async () => {
    const dups = transactions.filter((t) => t.isPotentialDuplicate);
    for (const tx of dups) {
      await handleUpdateTransaction(tx.id, {
        isPotentialDuplicate: false,
        duplicateOfDescription: undefined,
        duplicateOfId: undefined
      });
    }
  };

  const handleAddManualTransaction = async (newTx: Transaction) => {
    const txWithCreatedAt: Transaction = {
      ...newTx,
      created_at: newTx.created_at || new Date().toISOString()
    };
    setTransactions((prev) => [txWithCreatedAt, ...prev]);
    if (currentUser) {
      await saveCloudTransaction(currentUser.id, txWithCreatedAt);
    }
  };

  const handleAddAllocation = async (purchaseId: string, paymentId: string, amount: number) => {
    const cardAcc = accounts.find((a) => a.id === selectedPurchaseForPayment?.accountId);
    const updated = addPaymentAllocation(
      transactions,
      purchaseId,
      paymentId,
      amount,
      cardAcc?.closingDay,
      'reimbursement'
    );
    setTransactions(updated);
    if (currentUser) {
      const updatedPurchase = updated.find((t) => t.id === purchaseId);
      if (updatedPurchase) {
        await saveCloudTransaction(currentUser.id, updatedPurchase);
      }
    }
  };

  const handleRemoveAllocation = async (purchaseId: string, allocationId: string) => {
    const updated = removePaymentAllocation(transactions, purchaseId, allocationId);
    setTransactions(updated);
    if (currentUser) {
      const updatedPurchase = updated.find((t) => t.id === purchaseId);
      if (updatedPurchase) {
        await saveCloudTransaction(currentUser.id, updatedPurchase);
      }
    }
  };

  const handleRemoveAllAllocationsFromPurchase = async (purchaseId: string) => {
    const updated = removeAllAllocationsFromPurchase(transactions, purchaseId);
    setTransactions(updated);
    if (currentUser) {
      const updatedPurchase = updated.find((t) => t.id === purchaseId);
      if (updatedPurchase) {
        await saveCloudTransaction(currentUser.id, updatedPurchase);
      }
    }
  };

  // Canje de puntos en compra: crea reversa/abono y la asocia automáticamente como pagada (Issue #80)
  const handleRedeemPurchase = async (
    purchase: ComputedTransaction,
    redeemedAmount: number,
    redeemDate: string
  ) => {
    const acc = accounts.find((a) => a.id === purchase.accountId);
    const isCreditCard = acc?.type === 'credit_card';
    const redeemId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `tx-canje-${Date.now()}`;
    const redeemPeriod = calculateTransactionPeriod(redeemDate, acc?.closingDay);
    const cleanDesc = purchase.description.replace(/^canje\s+/i, '').trim();
    const redeemDescription = `Canje ${cleanDesc}`;

    const redeemTx: Transaction = {
      id: redeemId,
      accountId: purchase.accountId,
      date: redeemDate,
      period: redeemPeriod,
      description: redeemDescription,
      rawDescription: redeemDescription,
      amount: Math.abs(redeemedAmount),
      transactionType: isCreditCard ? 'pago_tc' : 'ingreso_venta',
      category: 'Abonos y Pagos',
      subcategory: 'Canje de Puntos',
      allocations: [],
      notes: `Canje de puntos asociado a: ${purchase.description}`,
      created_at: new Date().toISOString()
    };

    const withRedeem = [redeemTx, ...transactions];
    const updated = addPaymentAllocation(
      withRedeem,
      purchase.id,
      redeemTx.id,
      Math.abs(redeemedAmount),
      acc?.closingDay,
      'reimbursement'
    );

    setTransactions(updated);

    if (currentUser?.id) {
      try {
        localStorage.setItem(
          `${STORAGE_KEY_TRANSACTIONS}_${currentUser.id}`,
          JSON.stringify(updated)
        );
      } catch (e) {
        console.error('Error guardando canje en localStorage:', e);
      }

      await saveCloudTransaction(currentUser.id, redeemTx);
      const updatedPurchase = updated.find((t) => t.id === purchase.id);
      if (updatedPurchase) {
        await saveCloudTransaction(currentUser.id, updatedPurchase);
      }
    }
  };

  const handleRemoveAllocationsByPayment = async (paymentId: string) => {
    const updated = removeAllocationsByPayment(transactions, paymentId);
    setTransactions(updated);
    if (currentUser) {
      const touchedPurchases = updated.filter((t) =>
        transactions.some((prev) => prev.id === t.id && prev.allocations?.some((a) => a.paymentTransactionId === paymentId))
      );
      if (touchedPurchases.length > 0) {
        await saveCloudTransactionsBatch(currentUser.id, touchedPurchases, accounts);
      }
    }
  };

  const handleConfirmBillingPayment = async (data: ConfirmBillingPaymentData) => {
    const sourceAcc = accounts.find((a) => a.id === data.sourceAccountId);
    const cardAcc = accounts.find((a) => a.id === data.cardId);
    if (!sourceAcc || !cardAcc) return;

    const sourcePeriod = calculateTransactionPeriod(data.date, sourceAcc.closingDay);
    const cardPeriod = data.period || calculateTransactionPeriod(data.date, cardAcc.closingDay);

    const paymentTypeLabel =
      data.paymentType === 'total'
        ? 'Total Facturado'
        : data.paymentType === 'min'
        ? 'Pago Mínimo'
        : 'Monto Personalizado';

    // 1. Egreso desde la cuenta bancaria de origen
    const egresoTx: Transaction = {
      id: `tx-pago-out-${Date.now()}`,
      accountId: sourceAcc.id,
      date: data.date,
      period: sourcePeriod,
      description: `Pago Facturación TC ${cardAcc.name}`,
      rawDescription: `Pago Facturación TC ${cardAcc.name} (${paymentTypeLabel})`,
      amount: Math.abs(data.amount),
      transactionType: 'pago_tc',
      category: 'Abonos y Pagos',
      subcategory: 'Pago Tarjeta',
      allocations: [],
      created_at: new Date().toISOString()
    };

    // 2. Abono en la tarjeta de crédito
    const abonoTx: Transaction = {
      id: `tx-pago-in-${Date.now() + 1}`,
      accountId: cardAcc.id,
      date: data.date,
      period: cardPeriod,
      description: `Abono Facturación desde ${sourceAcc.name}`,
      rawDescription: `Abono Facturación desde ${sourceAcc.name} (${paymentTypeLabel})`,
      amount: Math.abs(data.amount),
      transactionType: 'pago_tc',
      category: 'Abonos y Pagos',
      subcategory: 'Abono de Tarjeta',
      allocations: [],
      created_at: new Date().toISOString()
    };

    // 3. Integración de transacciones sin auto-imputación ciega ni silenciosa (Issue #63)
    const combinedTxs = [egresoTx, abonoTx, ...transactions];
    setTransactions(combinedTxs);

    // 4. Conciliación formal en credit_card_billings (Issue #57, #70)
    const computedAllocated = computeTransactions(combinedTxs, creditBillings);
    const cardCycleTxs = computedAllocated.filter((tx) => {
      if (tx.accountId !== cardAcc.id) return false;
      const txPeriod = tx.period || calculateTransactionPeriod(tx.date, cardAcc.closingDay);
      if (txPeriod !== cardPeriod) return false;
      if (isPaymentOrIncomeTransaction(tx) || tx.amount <= 0) return false;
      return true;
    });
    const totalBilled = cardCycleTxs.reduce((sum, tx) => sum + Math.abs(tx.amount), 0);
    const pendingBalance = Math.max(0, totalBilled - Math.abs(data.amount));

    const billingStatus: 'paid' | 'min_paid' | 'partial' =
      pendingBalance === 0 ? 'paid' : data.paymentType === 'min' ? 'min_paid' : 'partial';

    const newBillingRecord: CreditCardBillingRecord = {
      id: `billing-${cardAcc.id}-${cardPeriod}`,
      userId: currentUser?.id || 'local-user',
      cardId: cardAcc.id,
      period: cardPeriod,
      totalBilled,
      totalPaid: Math.abs(data.amount),
      pendingBalance,
      status: billingStatus,
      paymentTransactionId: egresoTx.id,
      sourceAccountId: sourceAcc.id,
      paidAt: new Date(data.date).toISOString(),
      createdAt: new Date().toISOString()
    };

    setCreditBillings((prev) => {
      const filtered = prev.filter((b) => b.id !== newBillingRecord.id);
      return [newBillingRecord, ...filtered];
    });

    // 5. Persistir a la nube en lote si está autenticado
    if (currentUser?.id) {
      await saveCloudTransactionsBatch(currentUser.id, [egresoTx, abonoTx], accounts);
      await saveCreditCardBilling(currentUser.id, newBillingRecord);
    }

    setPayBillingCard(null);
    setPayBillingPeriod(undefined);
  };

  // Link existing cartola/abono payment to credit card billing cycle without touching purchase net amounts (Issue #48, #70)
  const handleLinkExistingPaymentToBilling = async (data: LinkExistingPaymentData) => {
    const cardAcc = accounts.find((a) => a.id === data.cardId);
    const paymentTx = transactions.find((t) => t.id === data.paymentTransactionId);
    if (!cardAcc || !paymentTx) return;

    // Normalize payment transaction metadata without injecting allocations into purchases (Issue #70)
    const updatedPaymentTx: Transaction = {
      ...paymentTx,
      period: paymentTx.period || data.period,
      transactionType: paymentTx.accountId !== cardAcc.id ? 'pago_tc' : paymentTx.transactionType
    };

    const updatedTransactions = transactions.map((tx) =>
      tx.id === updatedPaymentTx.id ? updatedPaymentTx : tx
    );
    setTransactions(updatedTransactions);

    // Conciliación formal en credit_card_billings para pago vinculado (Issue #57, #70)
    const computedUpdated = computeTransactions(updatedTransactions, creditBillings);
    const cardCyclePurchases = computedUpdated.filter((tx) => {
      if (tx.accountId !== cardAcc.id) return false;
      const txPeriod = tx.period || calculateTransactionPeriod(tx.date, cardAcc.closingDay);
      if (txPeriod !== data.period) return false;
      if (isPaymentOrIncomeTransaction(tx) || tx.amount <= 0) return false;
      return true;
    });
    const totalBilled = cardCyclePurchases.reduce((sum, tx) => sum + Math.abs(tx.amount), 0);

    const otherDirectCardPaid = computedUpdated
      .filter((tx) => {
        if (tx.id === updatedPaymentTx.id) return false;
        if (tx.accountId !== cardAcc.id) return false;
        const txPeriod = tx.period || calculateTransactionPeriod(tx.date, cardAcc.closingDay);
        if (txPeriod !== data.period) return false;
        return isPaymentOrIncomeTransaction(tx);
      })
      .reduce((sum, tx) => sum + Math.abs(tx.amount), 0);

    const existingBilling = creditBillings.find(
      (b) => b.cardId === cardAcc.id && b.period === data.period
    );
    const previousPaid =
      existingBilling && existingBilling.paymentTransactionId !== data.paymentTransactionId
        ? existingBilling.totalPaid
        : 0;
    const totalPaid = Math.max(otherDirectCardPaid, previousPaid) + Math.abs(data.amount);
    const pendingBalance = Math.max(0, totalBilled - totalPaid);

    const sourceAccountId = paymentTx.accountId !== cardAcc.id ? paymentTx.accountId : undefined;
    const billingStatus: 'paid' | 'partial' = pendingBalance === 0 ? 'paid' : 'partial';

    const linkedBillingRecord: CreditCardBillingRecord = {
      id: `billing-${cardAcc.id}-${data.period}`,
      userId: currentUser?.id || 'local-user',
      cardId: cardAcc.id,
      period: data.period,
      totalBilled,
      totalPaid,
      pendingBalance,
      status: billingStatus,
      paymentTransactionId: data.paymentTransactionId,
      sourceAccountId,
      paidAt: paymentTx.date ? new Date(paymentTx.date).toISOString() : new Date().toISOString(),
      createdAt: new Date().toISOString()
    };

    setCreditBillings((prev) => {
      const filtered = prev.filter((b) => b.id !== linkedBillingRecord.id);
      return [linkedBillingRecord, ...filtered];
    });

    // Persist updated payment transaction and billing record in cloud if authenticated
    if (currentUser?.id) {
      await saveCloudTransaction(currentUser.id, updatedPaymentTx);
      await saveCreditCardBilling(currentUser.id, linkedBillingRecord);
    }

    setPayBillingCard(null);
    setPayBillingPeriod(undefined);
  };

  // Export to Excel
  const handleExportExcel = () => {
    const exportData = filteredTransactions.map((tx) => {
      const acc = accounts.find((a) => a.id === tx.accountId);
      const isPaymentOrIncome = isPaymentOrIncomeTransaction(tx);
      const effectiveNetAmount = isPaymentOrIncome ? 0 : tx.netAmount;
      return {
        'ID Transacción': tx.id,
        'Fecha': tx.date,
        'Período Asignado': tx.period || tx.date.substring(0, 7),
        'Cuenta / Tarjeta': acc?.name || 'N/A',
        'Tipo Cuenta': acc?.type || 'N/A',
        'Descripción': tx.description,
        'Categoría General': tx.category,
        'Subcategoría': tx.subcategory || tx.category,
        'Tipo Transacción': tx.transactionType,
        'Monto Cuota / Facturado': tx.amount,
        'Monto Total Compra': tx.originalTotalAmount || tx.amount,
        'Abonos / Pagos Asociados': tx.totalAllocated,
        'Monto Real Utilizado': effectiveNetAmount,
        'Estado Pago': isPaymentOrIncome
          ? 'Abono / Ingreso'
          : tx.isFullyPaid
          ? 'Pagado Total'
          : tx.totalAllocated > 0
          ? 'Pagado Parcial'
          : 'Pendiente'
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(exportData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Movimientos');
    XLSX.writeFile(workbook, `FinanzApp_Cartola_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  // 1. Render Landing Page if user is logged out and in landing viewMode
  if (!currentUser && viewMode === 'landing') {
    return (
      <>
        {accountDeletedMessage && (
          <div
            role="status"
            className="fixed top-4 left-1/2 -translate-x-1/2 z-[60] w-[calc(100%-2rem)] max-w-xl bg-[#141422]/95 backdrop-blur-md border border-[#00FFCC]/50 text-[#E8E0F0] rounded-2xl shadow-2xl shadow-[#00FFCC]/10 p-4 flex items-start sm:items-center justify-between gap-3 animate-fadeIn"
          >
            <div className="flex items-start sm:items-center gap-3">
              <div className="p-2 rounded-xl bg-[#00FFCC]/15 text-[#00FFCC] border border-[#00FFCC]/30 shrink-0">
                <CheckCircle2 className="w-4 h-4" />
              </div>
              <p className="text-xs sm:text-sm font-medium leading-relaxed text-[#E8E0F0]">
                {accountDeletedMessage}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAccountDeletedMessage(null)}
              className="p-1.5 rounded-lg text-[#A098B0] hover:text-white hover:bg-[#1E1E32] transition shrink-0"
              aria-label="Cerrar confirmación"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {sessionExpiredMessage && (
          <div
            role="alert"
            className="fixed top-4 left-1/2 -translate-x-1/2 z-[60] w-[calc(100%-2rem)] max-w-xl bg-[#141422]/95 backdrop-blur-md border border-amber-500/50 text-[#E8E0F0] rounded-2xl shadow-2xl shadow-amber-500/10 p-4 flex items-start sm:items-center justify-between gap-3 animate-fadeIn"
          >
            <div className="flex items-start sm:items-center gap-3">
              <div className="p-2 rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/30 shrink-0">
                <Lock className="w-4 h-4" />
              </div>
              <p className="text-xs sm:text-sm font-medium leading-relaxed text-amber-100">
                {sessionExpiredMessage}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setSessionExpiredMessage(null);
                  setIsAuthModalOpen(true);
                }}
                className="px-3 py-1.5 rounded-xl bg-[#00FFCC] hover:bg-[#00e6b8] text-[#0A0A12] font-bold text-xs transition whitespace-nowrap"
              >
                Iniciar Sesión
              </button>
              <button
                type="button"
                onClick={() => setSessionExpiredMessage(null)}
                className="p-1.5 rounded-lg text-[#A098B0] hover:text-white hover:bg-[#1E1E32] transition"
                aria-label="Cerrar aviso"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        <LandingPage
          onOpenAuth={() => setIsAuthModalOpen(true)}
          onTryDemo={() => {
            setSessionExpiredMessage(null);
            setAccountDeletedMessage(null);
            setAccounts(INITIAL_ACCOUNTS);
            setTransactions(INITIAL_TRANSACTIONS);
            setViewMode('app');
          }}
          onOpenLegal={(tab) => setLegalModalTab(tab)}
        />

        {/* Auth Modal */}
        {isAuthModalOpen && (
          <AuthModal
            onClose={() => setIsAuthModalOpen(false)}
            onSuccess={() => {
              setSessionExpiredMessage(null);
              setAccountDeletedMessage(null);
              setIsAuthModalOpen(false);
            }}
            onOpenLegal={(tab) => setLegalModalTab(tab)}
          />
        )}

        {/* Technical Cookie Notice Banner (No Tracking) */}
        <CookieNoticeBanner onOpenCookies={() => setLegalModalTab('cookies')} />

        {/* Legal & Privacy Center Modal */}
        <LegalModal
          isOpen={legalModalTab !== null}
          initialTab={legalModalTab || 'privacy'}
          onClose={() => setLegalModalTab(null)}
          isAuthenticated={false}
        />
      </>
    );
  }

  // 2. Render Loading Splash Screen while fetching user data from Supabase Cloud (Issue #49)
  if (currentUser && isCloudLoading) {
    return (
      <div className="min-h-screen bg-[#0A0A12] text-[#E8E0F0] flex flex-col items-center justify-center p-4 relative overflow-hidden select-none">
        {/* Ambient Glows */}
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-80 h-80 bg-[#00FFCC]/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 bg-[#FF2D78]/10 rounded-full blur-3xl pointer-events-none" />

        <div className="relative z-10 flex flex-col items-center text-center space-y-6 max-w-sm animate-in fade-in zoom-in-95 duration-300">
          {/* Mascot Logo with neon pulse */}
          <div className="relative">
            <div className="absolute inset-0 bg-[#00FFCC] rounded-3xl blur-xl opacity-30 animate-pulse" />
            <div className="w-24 h-24 rounded-3xl bg-[#141422] border border-[#302840] panel-rim flex items-center justify-center p-3 shadow-2xl relative">
              <img
                src="/images/wallet_mascot_logo_128x128.png"
                alt="FinanzApp Logo"
                className="w-16 h-16 object-contain animate-pulse"
              />
            </div>
            {/* Elegant spinner overlay ring */}
            <div className="absolute -inset-1.5 border-2 border-transparent border-t-[#00FFCC] border-r-[#00FFCC]/40 rounded-full animate-spin" />
          </div>

          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#00FFCC]/10 border border-[#00FFCC]/30 text-[#00FFCC] text-xs font-mono font-bold">
              <span className="w-2 h-2 rounded-full bg-[#00FFCC] animate-ping" />
              <span>Bóveda Segura</span>
            </div>
            <h2 className="text-base sm:text-lg font-headline font-bold text-white tracking-tight">
              ⚡ Conectando con tu bóveda financiera segura...
            </h2>
            <p className="text-xs text-[#A098B0] font-sans leading-relaxed max-w-xs">
              Sincronizando cuentas, movimientos y presupuestos en tiempo real
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex overflow-hidden font-sans animate-in fade-in duration-200">
      
      {/* Sidebar for Desktop & Mobile Drawer */}
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        currentUser={currentUser}
        transactions={transactions}
        accounts={accounts}
        isTelegramLinked={Boolean(telegramProfile?.telegram_chat_id)}
        onOpenAddTransaction={() => setIsAddTransactionModalOpen(true)}
        onOpenImport={() => setIsImportModalOpen(true)}
        onOpenAccountModal={() => setActiveTab('accounts')}
        onOpenCategoryModal={() => setActiveTab('categories')}
        onOpenBudgetModal={() => setActiveTab('budgets')}
        onOpenTelegramModal={() => (currentUser ? setIsTelegramModalOpen(true) : setIsAuthModalOpen(true))}
        onOpenAuthModal={() => setIsAuthModalOpen(true)}
        onSignOut={handleSignOut}
        onResetDemo={handleResetDemo}
        onExport={handleExportExcel}
        onOpenAccountPrivacy={() => setIsAccountPrivacyOpen(true)}
        onOpenLegal={(tab) => setLegalModalTab(tab)}
        isOpenMobile={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
        
        {/* Demo Mode Notice Banner */}
        {!currentUser && viewMode === 'app' && (
          <aside
            aria-label="Aviso de Modo Demostración"
            className="bg-gradient-to-r from-amber-600 via-amber-700 to-orange-700 text-white text-xs sm:text-sm font-medium px-4 py-2 shadow-md flex items-center justify-between gap-3 relative z-40 border-b border-amber-600/40"
          >
            <div className="max-w-7xl mx-auto w-full flex flex-col sm:flex-row items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-center sm:text-left">
                <span className="text-base select-none">ℹ️</span>
                <span className="leading-snug">
                  <strong className="font-bold">Modo Demostración:</strong> Estás explorando datos simulados. Para guardar tus propios movimientos, inicia sesión con Google.
                </span>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  onClick={() => setIsAuthModalOpen(true)}
                  className="bg-white text-amber-900 hover:bg-amber-50 font-bold px-3 py-1 rounded-lg text-xs shadow-sm transition transform hover:scale-105"
                >
                  Iniciar Sesión con Google
                </button>
                <button
                  onClick={() => setViewMode('landing')}
                  className="text-amber-100 hover:text-white underline text-xs transition"
                >
                  Volver a la Portada
                </button>
              </div>
            </div>
          </aside>
        )}

        {/* Styled TopBar */}
        <TopBar
          accounts={accounts}
          activeAccountId={filters.accountId}
          onSelectAccount={(id) => setFilters((prev) => ({ ...prev, accountId: id }))}
          selectedMonth={filters.month}
          availableMonths={availableMonths}
          onSelectMonth={(m) => setFilters((prev) => ({ ...prev, month: m }))}
          currentUser={currentUser}
          isCloudLoading={isCloudLoading}
          onToggleMobileMenu={() => setIsMobileSidebarOpen((prev) => !prev)}
          searchQuery={filters.searchQuery}
          onSearchChange={(q) => setFilters((prev) => ({ ...prev, searchQuery: q }))}
          notificationCount={duplicateCount}
        />

        {/* Scrollable Main Workspace */}
        <div className="flex-1 overflow-y-auto flex flex-col scrollbar-thin scrollbar-thumb-slate-800">
          <main className="w-full max-w-7xl mx-auto p-4 sm:p-6 space-y-6 flex-1 pb-24 md:pb-6">
            
            {/* Mobile Dedicated Dashboard (Issue #64) */}
            {activeTab === 'dashboard' && (
              <div className="md:hidden">
                <MobileDashboardView
                  accounts={accounts}
                  activeAccountId={filters.accountId}
                  allTransactions={transactions}
                  filteredTransactions={filteredTransactions}
                  credits={credits}
                  budgets={budgets}
                  creditBillings={creditBillings}
                  currentPeriod={filters.month !== 'ALL' ? filters.month : new Date().toISOString().slice(0, 7)}
                  potentialDuplicates={potentialDuplicates}
                  onDismissDuplicate={handleDismissDuplicate}
                  onDeleteDuplicate={handleDeleteDuplicate}
                  onOpenTransactions={() => setActiveTab('transactions')}
                  onOpenAccounts={() => setActiveTab('accounts')}
                  onOpenBudgets={() => setActiveTab('budgets')}
                  onOpenBillingModal={() => setIsBillingModalOpen(true)}
                  onOpenAddTransaction={() => setIsAddTransactionModalOpen(true)}
                  onSelectAccount={(accId) => {
                    setFilters((prev) => ({
                      ...prev,
                      accountId: accId === 'ALL' || prev.accountId === accId ? 'ALL' : accId
                    }));
                  }}
                />
              </div>
            )}

            {/* Duplicate Alert Banner in Dashboard (Desktop) */}
            {activeTab === 'dashboard' && potentialDuplicates.length > 0 && (
              <div className="hidden md:block">
                <DuplicateAlertBanner
                  duplicates={potentialDuplicates}
                  accounts={accounts}
                  onDismissDuplicate={handleDismissDuplicate}
                  onDeleteDuplicate={handleDeleteDuplicate}
                  onResolveAll={handleResolveAllDuplicates}
                  onOpenTransactions={() => setActiveTab('transactions')}
                />
              </div>
            )}

            {/* 1 & 2. Metric Cards & Filters (Desktop Dashboard & Transactions) */}
            {activeTab !== 'categories' && activeTab !== 'budgets' && activeTab !== 'accounts' && activeTab !== 'credits' && (
              <div className={activeTab === 'dashboard' ? 'hidden md:block space-y-6' : 'space-y-6'}>
                <div className="hidden md:flex items-center justify-between pb-1">
                  <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                    Resumen Financiero
                  </span>
                  <button
                    onClick={() => setIsCustomizeDashboardModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800/90 text-indigo-300 hover:text-white hover:bg-slate-700 border border-indigo-500/30 hover:border-indigo-500/60 transition-all shadow-sm"
                    title="Crear o personalizar tarjetas de métricas y gráficos"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-400" />
                    <span>Personalizar Dashboard</span>
                  </button>
                </div>

                <div className="hidden md:block">
                  <MetricCards
                    computedTransactions={filteredTransactions}
                    accounts={accounts}
                    activeAccountId={filters.accountId}
                    credits={credits}
                    budgets={budgets}
                    creditBillings={creditBillings}
                    currentPeriod={filters.month !== 'ALL' ? filters.month : new Date().toISOString().slice(0, 7)}
                    onOpenBillingModal={() => setIsBillingModalOpen(true)}
                    onQuickAdd={() => setIsAddTransactionModalOpen(true)}
                    metrics={dashboardConfig.metrics}
                  />
                </div>

                <Filters
                  filters={filters}
                  accounts={accounts}
                  categoryMappings={categoryMappings}
                  availableMonths={availableMonths}
                  onChange={setFilters}
                  onReset={() =>
                    setFilters({
                      month: 'ALL',
                      accountId: 'ALL',
                      accountType: 'ALL',
                      transactionType: 'ALL',
                      categories: [],
                      subcategories: [],
                      searchQuery: '',
                      onlyPendingTC: false
                    })
                  }
                />
              </div>
            )}

            {/* 3. Active Tab Content (Dashboard, Transactions, Categories, Budgets, or Accounts) */}
            {activeTab === 'dashboard' ? (
              <div className="hidden md:block">
                <ChartsDashboard
                  computedTransactions={filteredTransactions}
                  accounts={accounts}
                  budgets={budgets}
                  credits={credits}
                  currentPeriod={filters.month !== 'ALL' ? filters.month : new Date().toISOString().slice(0, 7)}
                  onOpenBudgetModal={() => setActiveTab('budgets')}
                  onOpenBillingModal={() => setIsBillingModalOpen(true)}
                  onSelectAccount={(accId) => setFilters((prev) => ({ ...prev, accountId: accId }))}
                  charts={dashboardConfig.charts}
                  onOpenCustomizeModal={() => setIsCustomizeDashboardModalOpen(true)}
                />
              </div>
            ) : activeTab === 'transactions' ? (
              <TransactionTable
                transactions={filteredTransactions}
                accounts={accounts}
                categoryMappings={categoryMappings}
                onOpenPaymentModal={(p) => setSelectedPurchaseForPayment(p)}
                onUpdateTransaction={handleUpdateTransaction}
                onDeleteTransaction={handleDeleteTransaction}
                onDeleteTransactionsBatch={handleDeleteTransactionsBatch}
                onAddTransaction={handleAddManualTransaction}
                onOpenBillingModal={() => setIsBillingModalOpen(true)}
                onRemoveAllocationsByPayment={handleRemoveAllocationsByPayment}
                onRedeemPurchase={handleRedeemPurchase}
              />
            ) : activeTab === 'categories' ? (
              <CategoryManagementView
                categoryMappings={categoryMappings}
                autoRules={autoRules}
                transactions={transactions}
                currentUser={currentUser}
                onAddCategory={handleAddCategory}
                onAddSubcategory={handleAddSubcategory}
                onDeleteCategory={handleDeleteCategory}
                onDeleteSubcategory={handleDeleteSubcategory}
                onEditCategory={handleEditCategory}
                onEditSubcategory={handleEditSubcategory}
                onAddRule={handleAddAutoRule}
                onDeleteRule={handleDeleteAutoRule}
                onApplyRulesToExisting={handleApplyRulesToExisting}
                onResetToDefaultCategories={handleResetToDefaultCategories}
                onOpenTelegramModal={() => (currentUser ? setIsTelegramModalOpen(true) : setIsAuthModalOpen(true))}
              />
            ) : activeTab === 'budgets' ? (
              <BudgetAndGoalsView
                budgets={budgets}
                computedTransactions={filteredTransactions}
                selectedMonth={filters.month}
                categoryMappings={categoryMappings}
                onSaveBudget={handleSaveBudget}
                onDeleteBudget={handleDeleteBudget}
                savingsGoals={savingsGoals}
                onAddSavingsGoal={handleAddSavingsGoal}
                onUpdateSavingsGoal={handleUpdateSavingsGoal}
                onDeleteSavingsGoal={handleDeleteSavingsGoal}
                onContributeToGoal={handleContributeToGoal}
                accounts={accounts}
                goalContributions={goalContributions}
                transactions={transactions}
                onSaveGoalContribution={handleSaveGoalContribution}
                onDeleteGoalContribution={handleDeleteGoalContribution}
              />
            ) : activeTab === 'accounts' ? (
              <AccountsManagementView
                accounts={accounts}
                transactions={transactions}
                credits={credits}
                creditBillings={creditBillings}
                currentPeriod={filters.month !== 'ALL' ? filters.month : new Date().toISOString().slice(0, 7)}
                onAddAccount={handleAddAccount}
                onUpdateAccount={handleUpdateAccount}
                onDeleteAccount={handleDeleteAccount}
                onOpenImportModal={() => setIsImportModalOpen(true)}
                onOpenBillingModal={() => setIsBillingModalOpen(true)}
                onOpenPayBillingModal={(card) => {
                  setPayBillingCard(card);
                  setPayBillingPeriod(undefined);
                }}
                initialOpenCreateModal={accountViewTriggerCreate}
              />
            ) : (
              <CreditsManagementView
                credits={credits}
                accounts={accounts}
                transactions={filteredTransactions}
                creditBillings={creditBillings}
                currentPeriod={filters.month !== 'ALL' ? filters.month : new Date().toISOString().slice(0, 7)}
                onSaveCredit={handleSaveCredit}
                onDeleteCredit={handleDeleteCredit}
                onPayInstallment={handlePayInstallment}
                onOpenBillingModal={() => setIsBillingModalOpen(true)}
              />
            )}

          </main>

          {/* Footer */}
          <footer className="w-full text-center text-xs text-slate-500 py-6 border-t border-slate-800">
            <p>© 2026 FinanzApp - Control Inteligente de Cartolas Bancarias y Tarjetas de Crédito</p>
          </footer>
        </div>
      </div>

      {/* Permanent Floating Mascot Widget ("Billetera que Despierta" - Issue #31 & Issue #42) */}
      <WakingMascotWidget
        variant="floating"
        transactions={transactions}
        accounts={accounts}
        currentUser={currentUser}
        onQuickAdd={() => setIsImportModalOpen(true)}
        onOpenCreateAccount={() => {
          setActiveTab('accounts');
          setAccountViewTriggerCreate(true);
          setTimeout(() => setAccountViewTriggerCreate(false), 800);
        }}
        onOpenImportModal={() => setIsImportModalOpen(true)}
      />

      {/* Mobile Fixed Bottom Navigation Bar */}
      <BottomNavBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        duplicateCount={duplicateCount}
        currentUser={currentUser}
        transactions={transactions}
        accounts={accounts}
        isTelegramLinked={Boolean(telegramProfile?.telegram_chat_id)}
        onOpenAddTransaction={() => setIsAddTransactionModalOpen(true)}
        onOpenImport={() => setIsImportModalOpen(true)}
        onOpenTelegramModal={() => (currentUser ? setIsTelegramModalOpen(true) : setIsAuthModalOpen(true))}
        onOpenAuthModal={() => setIsAuthModalOpen(true)}
        onSignOut={handleSignOut}
        onExport={handleExportExcel}
        onResetDemo={handleResetDemo}
        onOpenAccountPrivacy={() => setIsAccountPrivacyOpen(true)}
        onOpenLegal={(tab) => setLegalModalTab(tab)}
      />

      {/* Payment Association Modal */}
      {selectedPurchaseForPayment && (
        <PaymentModal
          purchase={computedTransactions.find((t) => t.id === selectedPurchaseForPayment.id) || selectedPurchaseForPayment}
          allTransactions={computedTransactions}
          account={accounts.find((a) => a.id === selectedPurchaseForPayment.accountId)}
          accounts={accounts}
          autoRules={autoRules}
          creditBillings={creditBillings}
          onClose={() => setSelectedPurchaseForPayment(null)}
          onAddAllocation={handleAddAllocation}
          onRemoveAllocation={handleRemoveAllocation}
          onRemoveAllAllocations={handleRemoveAllAllocationsFromPurchase}
          onOpenRulesConfig={() => setIsBudgetModalOpen(true)}
        />
      )}

      {/* Import Modal */}
      {isImportModalOpen && (
        <ImportModal
          accounts={accounts}
          initialAccountId={filters.accountId !== 'ALL' ? filters.accountId : accounts[0]?.id}
          existingTransactions={transactions}
          autoRules={autoRules}
          categoryMappings={categoryMappings}
          onClose={() => setIsImportModalOpen(false)}
          onImport={handleImportTransactions}
        />
      )}

      {/* Global Add Single Transaction Modal (Manual) */}
      <AddTransactionModal
        isOpen={isAddTransactionModalOpen}
        onClose={() => setIsAddTransactionModalOpen(false)}
        accounts={accounts}
        categoryMappings={categoryMappings}
        onAddTransaction={handleAddManualTransaction}
        initialAccountId={filters.accountId !== 'ALL' ? filters.accountId : accounts[0]?.id}
      />





      {/* Budget & Auto-Rules Manager Modal */}
      {isBudgetModalOpen && (
        <BudgetAndRulesModal
          categoryMappings={categoryMappings}
          autoRules={autoRules}
          budgets={budgets}
          onClose={() => setIsBudgetModalOpen(false)}
          onAddRule={handleAddAutoRule}
          onDeleteRule={handleDeleteAutoRule}
          onApplyRulesToExisting={handleApplyRulesToExisting}
          onSaveBudget={handleSaveBudget}
          onDeleteBudget={handleDeleteBudget}
        />
      )}

      {/* Telegram Integration Modal */}
      {isTelegramModalOpen && (
        <TelegramModal
          currentUser={currentUser}
          accounts={accounts}
          onClose={() => setIsTelegramModalOpen(false)}
          onProfileUpdated={(prof) => setTelegramProfile(prof)}
        />
      )}

      {/* In-App Announcements / Release Notes Modal (Issue #83) */}
      {currentUser && unreadAnnouncements.length > 0 && (
        <AnnouncementsModal
          announcements={unreadAnnouncements}
          onDismiss={handleDismissAnnouncement}
        />
      )}

      {/* Credit Card Billing Projection Modal */}
      {isBillingModalOpen && (
        <CreditCardBillingModal
          isOpen={isBillingModalOpen}
          onClose={() => setIsBillingModalOpen(false)}
          accounts={accounts}
          transactions={computedTransactions}
          credits={credits}
          creditBillings={creditBillings}
          currentPeriod={filters.month !== 'ALL' ? filters.month : new Date().toISOString().slice(0, 7)}
          onGenerateBillingTransactions={handleGenerateBillingTransactions}
          onOpenPayBillingModal={(card, period) => {
            setPayBillingCard(card);
            setPayBillingPeriod(period);
          }}
        />
      )}

      {/* Guided Credit Card Billing Payment Flow Modal (Issue #38) */}
      {payBillingCard && (
        <PayCreditCardModal
          isOpen={!!payBillingCard}
          onClose={() => {
            setPayBillingCard(null);
            setPayBillingPeriod(undefined);
          }}
          card={payBillingCard}
          accounts={accounts}
          transactions={transactions}
          credits={credits}
          creditBillings={creditBillings}
          initialPeriod={payBillingPeriod}
          onConfirmPayment={handleConfirmBillingPayment}
          onLinkExistingPayment={handleLinkExistingPaymentToBilling}
        />
      )}

      {/* Customize Dashboard Modal */}
      <CustomizeDashboardModal
        isOpen={isCustomizeDashboardModalOpen}
        onClose={() => setIsCustomizeDashboardModalOpen(false)}
        config={dashboardConfig}
        accounts={accounts}
        categoryMappings={categoryMappings}
        onSaveConfig={handleSaveDashboardConfig}
      />

      {/* Auth Modal */}
      {isAuthModalOpen && (
        <AuthModal
          onClose={() => setIsAuthModalOpen(false)}
          onSuccess={() => {
            setSessionExpiredMessage(null);
            setAccountDeletedMessage(null);
            setIsAuthModalOpen(false);
          }}
          onOpenLegal={(tab) => setLegalModalTab(tab)}
        />
      )}

      {/* Mandatory Post-Login / OAuth Legal Consent Gate Modal (Issue #72) */}
      {currentUser && !isCloudLoading && requiresLegalConsent && (
        <ConsentGateModal
          userEmail={currentUser.email}
          isSubmitting={isSavingLegalConsent}
          errorMessage={legalConsentError}
          onAccept={handleAcceptLegalConsent}
          onSignOut={() => {
            void handleSignOut();
          }}
          onOpenLegal={(tab) => setLegalModalTab(tab)}
        />
      )}

      {/* Account Privacy, Consent History & Complete Account Deletion Modal (Issue #72) */}
      {currentUser && isAccountPrivacyOpen && (
        <AccountPrivacyModal
          isOpen={isAccountPrivacyOpen}
          userEmail={currentUser.email}
          userName={
            currentUser.user_metadata?.full_name ||
            currentUser.email?.split('@')[0]
          }
          consentRecord={latestLegalConsent}
          onClose={() => setIsAccountPrivacyOpen(false)}
          onOpenLegal={(tab) => setLegalModalTab(tab)}
          onExportData={handleExportExcel}
          onDeleteAccount={handleDeleteUserAccount}
        />
      )}

      {/* Legal & Privacy Center Modal (Always above other modals at z-[80]) */}
      <LegalModal
        isOpen={legalModalTab !== null}
        initialTab={legalModalTab || 'privacy'}
        onClose={() => setLegalModalTab(null)}
        isAuthenticated={Boolean(currentUser)}
        onOpenAccountPrivacy={() => {
          setLegalModalTab(null);
          setIsAccountPrivacyOpen(true);
        }}
        onExportData={handleExportExcel}
      />

      {/* Session Inactivity Warning Modal (Issue #46) */}
      {currentUser && isSessionWarningOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="session-timeout-title"
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn"
        >
          <div className="bg-[#141422] border border-amber-500/40 panel-rim rounded-3xl shadow-2xl max-w-md w-full p-6 space-y-5">
            <div className="flex items-center gap-3.5">
              <div className="p-3 rounded-2xl bg-amber-500/15 text-amber-400 border border-amber-500/30 shrink-0">
                <Clock className="w-6 h-6 animate-pulse" />
              </div>
              <div>
                <h3 id="session-timeout-title" className="text-base font-headline font-bold text-white">
                  ¿Sigues ahí?
                </h3>
                <p className="text-xs text-[#A098B0]">
                  Protección automática de sesión financiera
                </p>
              </div>
            </div>

            <div className="bg-[#0E0E18] border border-[#302840] rounded-2xl p-4 text-center space-y-1.5">
              <p className="text-sm text-[#E8E0F0]">
                Tu sesión se cerrará en{' '}
                <span className="font-mono font-black text-amber-400 text-base">
                  {sessionRemainingSeconds}
                </span>{' '}
                {sessionRemainingSeconds === 1 ? 'segundo' : 'segundos'} por seguridad.
              </p>
              <p className="text-xs text-[#A098B0]">
                Haz clic en continuar para mantener tu sesión abierta.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={extendActiveSession}
                className="flex-1 py-2.5 px-4 rounded-xl bg-[#00FFCC] hover:bg-[#00e6b8] text-[#0A0A12] font-bold text-xs sm:text-sm transition shadow-lg shadow-[#00FFCC]/20"
              >
                Mantener Sesión Abierta
              </button>
              <button
                type="button"
                onClick={() => {
                  void handleSignOut();
                }}
                className="py-2.5 px-4 rounded-xl bg-[#1A1A2E] hover:bg-rose-500/15 text-[#A098B0] hover:text-rose-400 border border-[#302840] hover:border-rose-500/30 font-semibold text-xs sm:text-sm transition"
              >
                Cerrar Sesión
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
