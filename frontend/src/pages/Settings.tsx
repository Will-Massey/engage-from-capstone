import { useState, useEffect, useMemo } from 'react';
import DOMPurify from 'dompurify';
import { createPortal } from 'react-dom';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../stores/authStore';
import { useThemeStore } from '../stores/themeStore';
import { apiClient } from '../utils/api';
import { PASSWORD_RULES } from '../utils/passwordPolicy';
import { prepareTenantLogoUpload } from '../utils/tenantLogo';
import toast from 'react-hot-toast';
import {
  UserCircleIcon,
  BuildingOfficeIcon,
  EnvelopeIcon,
  CalculatorIcon,
  UsersIcon,
  ShieldCheckIcon,
  PaintBrushIcon,
  DocumentTextIcon,
  BellIcon,
  SparklesIcon,
  SunIcon,
  MoonIcon,
  ComputerDesktopIcon,
  RectangleStackIcon,
} from '@heroicons/react/24/outline';
import {
  buildChaseSettingsPayload,
  buildProposalDefaultsPayload,
  buildProposalTermsPayload,
} from './settingsCommunicationsHelpers';
import { isFirmGroupTabVisible, isSettingsTabVisibleForRole } from './settingsTabAccess';
import { canDecideClientEmails } from '../constants/roles';
import EmailSettings from '../components/email/EmailSettings';
import CoverLetterTemplatesManager from '../components/settings/CoverLetterTemplatesManager';
import FirmGroupSettings from '../components/settings/FirmGroupSettings';
import VoiceOfPracticeSettings from '../components/settings/VoiceOfPracticeSettings';
import EngagementLibrarySettings from '../components/settings/EngagementLibrarySettings';
import ProposalTermsSettings from '../components/settings/ProposalTermsSettings';
import ComingSoonCallout from '../components/ui/ComingSoonCallout';

// Simplified tabs - combined related sections. 'profile' merges the personal
// tabs (profile info, theme, password/2FA) so the sidebar reads practice-wide
// vs personal instead of listing each individually. The old Integrations tab
// was folded into the /integrations hub page, which now mounts the same
// XeroConnect / QuickBooksConnect / WebhookSettings components
// (see frontend/src/pages/integrations/IntegrationsHub.tsx).
const tabs = [
  {
    id: 'profile',
    name: 'My account',
    icon: UserCircleIcon,
    description: 'Profile, theme & password',
  },
  {
    id: 'practice',
    name: 'Practice',
    icon: BuildingOfficeIcon,
    description: 'Company & legal details',
  },
  { id: 'branding', name: 'Branding', icon: PaintBrushIcon, description: 'Logo & colours' },
  {
    id: 'communications',
    name: 'Communications',
    icon: EnvelopeIcon,
    description: 'Email & notifications',
  },
  {
    id: 'billing',
    name: 'Billing & VAT',
    icon: CalculatorIcon,
    description: 'Tax & payment settings',
  },
  {
    id: 'templates',
    name: 'Documents & terms',
    icon: RectangleStackIcon,
    description: 'Proposal defaults, letters & T&Cs',
  },
  { id: 'team', name: 'Team', icon: UsersIcon, description: 'Users & permissions' },
  {
    id: 'automation',
    name: 'Automation',
    icon: BellIcon,
    description: 'Client touchpoints & onboarding workflow',
  },
  {
    id: 'firm-group',
    name: 'Firm group',
    icon: BuildingOfficeIcon,
    description: 'Multi-firm workspace admin',
  },
];

const VALID_TABS = tabs.map((t) => t.id);

// Tabs removed by the Settings consolidation. Old links/bookmarks to these
// ids land on the tab that absorbed their content instead of silently
// falling back to the default tab with no explanation.
const TAB_REDIRECTS: Record<string, string> = {
  appearance: 'profile',
  security: 'profile',
};

// AI mailbox autoreply can auto-send email to clients once in 'auto' mode, so it is gated to
// the same senior roles the backend enforces (ADMIN, PARTNER, MD) - mirrors the pattern in
// frontend/src/pages/proposals/proposalDetail/ProposalDetailContext.tsx.
const MAIL_AUTOREPLY_ROLES = new Set(['ADMIN', 'PARTNER', 'MD']);

const Settings = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTabFromUrl = searchParams.get('tab');
  // Old tab ids (appearance, security) resolve to the tab that absorbed their
  // content; 'integrations' has no equivalent here and is handled separately
  // below by navigating to the /integrations hub page instead.
  const tabFromUrl = rawTabFromUrl
    ? (TAB_REDIRECTS[rawTabFromUrl] ?? rawTabFromUrl)
    : rawTabFromUrl;
  const { user, tenant, setSession, updateUser } = useAuthStore();
  const { theme: currentTheme, setTheme: setCurrentTheme } = useThemeStore();
  const canManageMailAutoReply = !!user && MAIL_AUTOREPLY_ROLES.has(user.role);
  // Firm group is a multi-firm feature most single practices never use, so the
  // tab stays hidden unless the tenant is already in a group or the user is one
  // of the roles that can create one (otherwise there is no way in at all).
  const [firmGroupAssigned, setFirmGroupAssigned] = useState(false);
  // Whether the firm-group assignment fetch below has resolved. The correction
  // effect further down must not act on the pre-fetch default (assigned:
  // false) - a MANAGER deep-linking into an *assigned* practice would get
  // bounced off the tab before the real answer arrives.
  const [firmGroupLoaded, setFirmGroupLoaded] = useState(false);
  const visibleTabs = useMemo(
    () =>
      tabs.filter(
        (tab) =>
          isSettingsTabVisibleForRole(tab.id, user?.role) &&
          (tab.id !== 'firm-group' || isFirmGroupTabVisible(firmGroupAssigned, user?.role))
      ),
    [user?.role, firmGroupAssigned]
  );
  const [activeTab, setActiveTab] = useState(() =>
    tabFromUrl &&
    VALID_TABS.includes(tabFromUrl) &&
    isSettingsTabVisibleForRole(tabFromUrl, user?.role)
      ? tabFromUrl
      : 'profile'
  );
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState<string | null>(null);

  // Profile form state
  const [profileForm, setProfileForm] = useState({
    firstName: user?.firstName || '',
    lastName: user?.lastName || '',
    email: user?.email || '',
    phone: user?.phone || '',
    jobTitle: user?.jobTitle || '',
  });

  // Combined Practice & Legal form state
  const [practiceForm, setPracticeForm] = useState({
    name: tenant?.name || '',
    companyRegistration: '',
    professionalBody: 'ACCA',
    firmReference: '',
    address: '',
    phone: '',
    website: '',
    yearsExperience: '',
    sectorOrRegion: '',
    // Legal fields
    insurerName: '',
    governingLaw: 'England and Wales',
    fcaAuthorised: false,
    privacyPolicyUrl: '',
  });

  // Branding form state
  const [brandingForm, setBrandingForm] = useState({
    primaryColor: tenant?.primaryColor || '#0ea5e9',
    logo: tenant?.logo || '',
  });

  // Communications form state
  const [communicationsForm, setCommunicationsForm] = useState({
    defaultCoverTemplate: '',
    proposalFooter: '',
    proposals: {
      defaultExpiryDays: 30,
      renewalReminderDays: 30,
      defaultPaymentTermsDays: 7,
      cancellationNoticeDays: 30,
      chaseSequenceEnabled: true,
      chaseSequenceDays: [3, 7, 14] as number[],
      termsSource: 'engage_default' as 'engage_default' | 'custom',
      customTerms: null as string | null,
      benchmarksOptIn: false,
      blockSendUntilAmlCleared: false,
    },
  });

  // Clara autopilot form state (agentic drafting - default OFF)
  const [claraForm, setClaraForm] = useState({
    agenticDraftingEnabled: false,
    draftRenewals: true,
    renewalUpliftPercent: 0,
  });

  // AI mailbox autoreply form state (opt-in, senior-role gated - default OFF/draft)
  const [mailAutoReplyForm, setMailAutoReplyForm] = useState({
    enabled: false,
    mode: 'draft' as 'draft' | 'auto',
    businessHoursOnly: true,
  });
  const [mailAutoReplySaving, setMailAutoReplySaving] = useState(false);
  const [mailAutoReplyConfirmOpen, setMailAutoReplyConfirmOpen] = useState(false);
  const [clientEmailMode, setClientEmailMode] = useState<
    'fully_automated' | 'approve_before_sending' | null
  >(null);
  const [clientEmailModeLoadError, setClientEmailModeLoadError] = useState(false);

  // Password form state
  const [passwordForm, setPasswordForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });

  const [disable2FAPassword, setDisable2FAPassword] = useState('');
  const [isDisabling2FA, setIsDisabling2FA] = useState(false);

  // Team/Users state
  const [users, setUsers] = useState<any[]>([]);
  const [showAddUserModal, setShowAddUserModal] = useState(false);
  const [showEditUserModal, setShowEditUserModal] = useState(false);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [newUserForm, setNewUserForm] = useState({
    email: '',
    firstName: '',
    lastName: '',
    phone: '',
    jobTitle: '',
    role: 'JUNIOR',
    password: '',
  });
  const [editUserForm, setEditUserForm] = useState({
    email: '',
    firstName: '',
    lastName: '',
    phone: '',
    jobTitle: '',
    role: 'JUNIOR',
  });

  const formatTeamRole = (role: string) => {
    const labels: Record<string, string> = {
      ADMIN: 'Admin',
      PARTNER: 'Partner',
      MD: 'Managing Director',
      MANAGER: 'Manager',
      SENIOR: 'Senior',
      JUNIOR: 'Junior',
    };
    const key = role?.trim().toUpperCase();
    return labels[key] || role;
  };

  const JOB_TITLE_PRESETS = [
    'Managing Director',
    'Partner',
    'Manager',
    'Senior Accountant',
    'Accountant',
    'Bookkeeper',
    'Practice Administrator',
  ];

  const applyJobTitlePreset = (preset: string) => {
    setProfileForm((prev) => ({ ...prev, jobTitle: preset }));
  };

  const [vatForm, setVatForm] = useState({
    vatRegistered: true,
    vatNumber: '',
    defaultVatRate: 'STANDARD_20' as 'ZERO' | 'REDUCED_5' | 'STANDARD_20' | 'EXEMPT',
    autoApplyVat: true,
  });

  const [paymentForm, setPaymentForm] = useState({
    collectPaymentAtSign: false,
    allowCard: true,
  });

  const PAYMENT_COLLECTION_TERMS_VERSION = 'ENGAGE-PCT-2026-002';

  const [payoutForm, setPayoutForm] = useState({
    enabled: false,
    consentAccepted: false,
    payoutMethod: 'STRIPE_CONNECT' as const,
    accountHolderName: '',
    stripeConnectedAccountId: null as string | null,
    stripeTransfersStatus: 'inactive' as string,
    platformFeeBps: 25,
    verificationStatus: 'PENDING',
  });
  const [isStripeOnboarding, setIsStripeOnboarding] = useState(false);

  // Clara & AI budget (fetched for visibility meter)
  const [aiBudget, setAiBudget] = useState<any>(null);
  const [aiBudgetLoading, setAiBudgetLoading] = useState(true);
  const [aiBudgetError, setAiBudgetError] = useState<string | null>(null);

  useEffect(() => {
    if (tabFromUrl && VALID_TABS.includes(tabFromUrl) && tabFromUrl !== activeTab) {
      const allowed = isSettingsTabVisibleForRole(tabFromUrl, user?.role);
      setActiveTab(allowed ? tabFromUrl : 'profile');
      // Deep link to a tab this role can't use: drop ?tab= so the address bar
      // stops claiming we're on a tab that isn't rendered.
      if (!allowed) {
        const params = new URLSearchParams(searchParams);
        params.delete('tab');
        setSearchParams(params, { replace: true });
      }
    }
  }, [tabFromUrl, activeTab, user?.role, searchParams, setSearchParams]);

  // The Integrations tab's content now lives on the /integrations hub page,
  // which mounts the same Xero/QuickBooks connect widgets and webhook settings
  // - send old links/bookmarks there instead of dropping the user on an
  // unrelated tab. Keep the other
  // query params (e.g. oauth=success&provider=xero from the OAuth callback
  // redirect) so XeroConnect/QuickBooksConnect on the hub page still see them.
  useEffect(() => {
    if (rawTabFromUrl === 'integrations') {
      const params = new URLSearchParams(searchParams);
      params.delete('tab');
      const qs = params.toString();
      navigate(`/integrations${qs ? `?${qs}` : ''}`, { replace: true });
    }
  }, [rawTabFromUrl, navigate, searchParams]);

  // Clean up the URL for old ?tab=appearance / ?tab=security links once
  // resolved to their merged tab, so the address bar matches what's shown.
  // Rewrite only the tab param - anything that arrived alongside it (oauth
  // callback flags, for example) has to survive the rewrite.
  useEffect(() => {
    if (rawTabFromUrl && TAB_REDIRECTS[rawTabFromUrl]) {
      const resolved = TAB_REDIRECTS[rawTabFromUrl];
      const params = new URLSearchParams(searchParams);
      if (resolved === 'profile') {
        params.delete('tab');
      } else {
        params.set('tab', resolved);
      }
      setSearchParams(params, { replace: true });
    }
  }, [rawTabFromUrl, searchParams, setSearchParams]);

  // Firm group is hidden from the tab list until we know the tenant is in one.
  useEffect(() => {
    apiClient
      .getFirmGroup()
      .then((res: any) => {
        if (res?.success) setFirmGroupAssigned(!!res.data?.assigned);
      })
      .catch(() => {
        // Tab just stays hidden if this fails
      })
      .finally(() => setFirmGroupLoaded(true));
  }, []);

  // isSettingsTabVisibleForRole (used by the deep-link effect above) doesn't
  // know about firm-group's assignment-dependent visibility, and the
  // assignment answer isn't available until the fetch above resolves anyway.
  // Once it has, re-validate a firm-group deep link the same way visibleTabs
  // does - otherwise a role that can't create a group renders the panel with
  // no tab highlighted on an unassigned practice.
  useEffect(() => {
    if (activeTab !== 'firm-group' || !firmGroupLoaded) return;
    if (isFirmGroupTabVisible(firmGroupAssigned, user?.role)) return;
    setActiveTab('profile');
    const params = new URLSearchParams(searchParams);
    params.delete('tab');
    setSearchParams(params, { replace: true });
  }, [activeTab, firmGroupLoaded, firmGroupAssigned, user?.role, searchParams, setSearchParams]);

  const selectTab = (id: string) => {
    setActiveTab(id);
    setSearchParams(id === 'profile' ? {} : { tab: id }, { replace: true });
  };
  useEffect(() => {
    if (activeTab === 'team') {
      loadUsers();
    }
  }, [activeTab]);

  // Load Clara AI budget status (cheap, always; used in Appearance + Automation)
  useEffect(() => {
    const loadAiBudget = async () => {
      setAiBudgetLoading(true);
      setAiBudgetError(null);
      try {
        const res = (await apiClient.aiStatus()) as any;
        const budget = res?.data?.tokenBudget || res?.tokenBudget;
        if (budget) {
          setAiBudget(budget);
        } else {
          setAiBudgetError('No budget data');
        }
      } catch (e: any) {
        setAiBudgetError(e?.message || 'Could not load AI status');
      } finally {
        setAiBudgetLoading(false);
      }
    };
    loadAiBudget();
  }, []);

  // Load tenant settings on mount
  useEffect(() => {
    loadTenantSettings();
    loadPayoutSettings();
  }, []);

  const loadPayoutSettings = async () => {
    try {
      const response = (await apiClient.getPayoutSettings()) as any;
      if (response.success && response.data) {
        const d = response.data;
        setPayoutForm((prev) => ({
          ...prev,
          enabled: d.enabled ?? false,
          payoutMethod: 'STRIPE_CONNECT',
          accountHolderName: d.accountHolderName || '',
          stripeConnectedAccountId: d.stripeConnectedAccountId ?? null,
          stripeTransfersStatus: d.stripeTransfersStatus ?? 'inactive',
          platformFeeBps: d.platformFeeBps ?? 25,
          verificationStatus: d.verificationStatus ?? 'PENDING',
          consentAccepted: d.consentVersion === PAYMENT_COLLECTION_TERMS_VERSION,
        }));
        setPaymentForm((prev) => ({
          ...prev,
          collectPaymentAtSign: d.collectPaymentAtSign ?? prev.collectPaymentAtSign,
          allowCard: true,
        }));
      }
    } catch {
      // Payout settings optional until configured
    }
  };

  // Sync profile form (phone/jobTitle) from the auth user (populated by /auth/me)
  useEffect(() => {
    if (user) {
      setProfileForm((prev) => ({
        ...prev,
        firstName: user.firstName || prev.firstName,
        lastName: user.lastName || prev.lastName,
        email: user.email || prev.email,
        phone: user.phone || prev.phone,
        jobTitle: user.jobTitle || prev.jobTitle,
      }));
    }
  }, [user]);

  // Sync profile form (phone, jobTitle) when user data loads from /auth/me
  useEffect(() => {
    if (user) {
      setProfileForm((prev) => ({
        ...prev,
        firstName: user.firstName || prev.firstName,
        lastName: user.lastName || prev.lastName,
        email: user.email || prev.email,
        phone: user.phone || prev.phone,
        jobTitle: user.jobTitle || prev.jobTitle,
      }));
    }
  }, [user]);

  // Sync profile form (phone/jobTitle) from auth user loaded via /auth/me
  useEffect(() => {
    if (user) {
      setProfileForm((prev) => ({
        ...prev,
        firstName: user.firstName || prev.firstName,
        lastName: user.lastName || prev.lastName,
        email: user.email || prev.email,
        phone: user.phone || prev.phone,
        jobTitle: user.jobTitle || prev.jobTitle,
      }));
    }
  }, [user]);

  // Sync profile form (phone/jobTitle now returned from /auth/me)
  useEffect(() => {
    if (user) {
      setProfileForm((prev) => ({
        ...prev,
        firstName: user.firstName || prev.firstName,
        lastName: user.lastName || prev.lastName,
        email: user.email || prev.email,
        phone: user.phone || prev.phone,
        jobTitle: user.jobTitle || prev.jobTitle,
      }));
    }
  }, [user]);

  // Sync profile form (phone, jobTitle) when user data is loaded from /auth/me
  useEffect(() => {
    if (user) {
      setProfileForm((prev) => ({
        ...prev,
        firstName: user.firstName || prev.firstName,
        lastName: user.lastName || prev.lastName,
        email: user.email || prev.email,
        phone: user.phone || prev.phone,
        jobTitle: user.jobTitle || prev.jobTitle,
      }));
    }
  }, [user]);

  // Sync profile form with user data loaded from server (/auth/me now includes phone/jobTitle)
  useEffect(() => {
    if (user) {
      setProfileForm((prev) => ({
        ...prev,
        firstName: user.firstName || prev.firstName,
        lastName: user.lastName || prev.lastName,
        email: user.email || prev.email,
        phone: user.phone || prev.phone,
        jobTitle: user.jobTitle || prev.jobTitle,
      }));
    }
  }, [user]);

  // Sync profile form with user data from server (phone and jobTitle are now returned by /auth/me)
  useEffect(() => {
    if (user) {
      setProfileForm((prev) => ({
        ...prev,
        firstName: user.firstName || prev.firstName,
        lastName: user.lastName || prev.lastName,
        email: user.email || prev.email,
        phone: user.phone || prev.phone,
        jobTitle: user.jobTitle || prev.jobTitle,
      }));
    }
  }, [user]);

  // Sync profile form (phone, jobTitle) from the auth user loaded via /auth/me
  useEffect(() => {
    if (user) {
      setProfileForm((prev) => ({
        ...prev,
        firstName: user.firstName || prev.firstName,
        lastName: user.lastName || prev.lastName,
        email: user.email || prev.email,
        phone: user.phone || prev.phone,
        jobTitle: user.jobTitle || prev.jobTitle,
      }));
    }
  }, [user]);

  // Sync profile form fields from auth user (phone/jobTitle now returned by /me)
  useEffect(() => {
    if (user) {
      setProfileForm((prev) => ({
        ...prev,
        firstName: user.firstName || prev.firstName,
        lastName: user.lastName || prev.lastName,
        email: user.email || prev.email,
        phone: user.phone || prev.phone,
        jobTitle: user.jobTitle || prev.jobTitle,
      }));
    }
  }, [user]);

  // Sync profile form (phone, jobTitle etc) when auth user loads or updates
  useEffect(() => {
    if (user) {
      setProfileForm((prev) => ({
        ...prev,
        firstName: user.firstName || prev.firstName,
        lastName: user.lastName || prev.lastName,
        email: user.email || prev.email,
        phone: user.phone || prev.phone,
        jobTitle: user.jobTitle || prev.jobTitle,
      }));
    }
  }, [user]);

  // Sync profile form with full user data (phone, jobTitle) once loaded from /me
  useEffect(() => {
    if (user) {
      setProfileForm((prev) => ({
        ...prev,
        firstName: user.firstName || prev.firstName,
        lastName: user.lastName || prev.lastName,
        email: user.email || prev.email,
        phone: user.phone || prev.phone,
        jobTitle: user.jobTitle || prev.jobTitle,
      }));
    }
  }, [user]);

  // Sync profile form fields (including phone/jobTitle) when user data is available/updated
  useEffect(() => {
    if (user) {
      setProfileForm((prev) => ({
        ...prev,
        firstName: user.firstName || prev.firstName,
        lastName: user.lastName || prev.lastName,
        email: user.email || prev.email,
        phone: user.phone || prev.phone,
        jobTitle: user.jobTitle || prev.jobTitle,
      }));
    }
  }, [user]);

  // Sync profile form when user data loads/refreshes (e.g. after bootstrap)
  useEffect(() => {
    if (user) {
      setProfileForm((prev) => ({
        ...prev,
        firstName: user.firstName || prev.firstName,
        lastName: user.lastName || prev.lastName,
        email: user.email || prev.email,
        phone: user.phone || prev.phone,
        jobTitle: user.jobTitle || prev.jobTitle,
      }));
    }
  }, [user]);

  const loadTenantSettings = async () => {
    try {
      setClientEmailModeLoadError(false);
      const response = (await apiClient.getTenantSettings()) as any;
      if (response.success && response.data) {
        const data = response.data;
        setPracticeForm((prev) => ({
          ...prev,
          name: data.branding?.name || prev.name,
          professionalBody: data.professionalBody || 'ACCA',
          companyRegistration: data.companyRegistration || '',
          address: data.address?.line1
            ? `${data.address.line1}\n${data.address.line2 || ''}\n${data.address.city}\n${data.address.postcode}`
            : '',
          phone: data.phone || '',
          website: data.website || '',
          yearsExperience:
            data.yearsExperience !== undefined && data.yearsExperience !== null
              ? String(data.yearsExperience)
              : '',
          sectorOrRegion: data.sectorOrRegion || '',
          insurerName: data.insurerName || '',
          governingLaw: data.governingLaw || 'England and Wales',
          fcaAuthorised: data.fcaAuthorised || false,
          privacyPolicyUrl: data.privacyPolicyUrl || '',
        }));
        setBrandingForm((prev) => ({
          ...prev,
          primaryColor: data.branding?.primaryColor || prev.primaryColor,
          logo: data.branding?.logo || prev.logo,
        }));
        if (data.proposals) {
          const p = data.proposals as Record<string, unknown>;
          setCommunicationsForm((prev) => ({
            ...prev,
            proposals: {
              ...prev.proposals,
              ...data.proposals,
              termsSource:
                p.termsSource === 'custom' || p.useCustomTerms === true
                  ? 'custom'
                  : 'engage_default',
              cancellationNoticeDays:
                typeof p.cancellationNoticeDays === 'number'
                  ? p.cancellationNoticeDays
                  : prev.proposals.cancellationNoticeDays,
              benchmarksOptIn: p.benchmarksOptIn === true,
              blockSendUntilAmlCleared: p.blockSendUntilAmlCleared === true,
            },
          }));
        }
        if (data.clara) {
          const c = data.clara as Record<string, unknown>;
          setClaraForm((prev) => ({
            ...prev,
            agenticDraftingEnabled: c.agenticDraftingEnabled === true,
            draftRenewals: c.draftRenewals !== false,
            renewalUpliftPercent:
              typeof c.renewalUpliftPercent === 'number' ? c.renewalUpliftPercent : 0,
          }));
        }
        if (data.mailAutoReply) {
          const m = data.mailAutoReply as Record<string, unknown>;
          setMailAutoReplyForm((prev) => ({
            ...prev,
            enabled: m.enabled === true,
            mode: m.mode === 'auto' ? 'auto' : 'draft',
            businessHoursOnly: m.businessHoursOnly !== false,
          }));
        }
        setClientEmailMode(
          data.clientEmailMode === 'approve_before_sending'
            ? 'approve_before_sending'
            : 'fully_automated'
        );
        if (data.vat) {
          setVatForm((prev) => ({
            ...prev,
            vatRegistered: data.vat.vatRegistered ?? prev.vatRegistered,
            vatNumber: data.vat.vatNumber || '',
            defaultVatRate: data.vat.defaultVatRate || prev.defaultVatRate,
            autoApplyVat: data.vat.autoApplyVat ?? prev.autoApplyVat,
          }));
        }
        if (data.payments) {
          setPaymentForm((prev) => ({
            ...prev,
            collectPaymentAtSign: data.payments.collectPaymentAtSign ?? prev.collectPaymentAtSign,
            allowCard: data.payments.allowCard ?? prev.allowCard,
          }));
        }
      } else {
        setClientEmailModeLoadError(true);
      }
    } catch (error) {
      setClientEmailModeLoadError(true);
    }
  };

  const loadUsers = async () => {
    try {
      setIsLoading(true);
      const response = (await apiClient.getUsers()) as any;
      if (response.success) {
        setUsers(response.data || []);
      }
    } catch (error) {
      toast.error('Could not load team members');
    } finally {
      setIsLoading(false);
    }
  };

  // Chase settings, proposal defaults, and proposal terms each have their own
  // Save button but share this one form object - send only the fields the
  // calling button owns so an abandoned edit in another section never gets
  // silently persisted alongside it (see settingsCommunicationsHelpers.ts).
  const handleSaveCommunications = async (section: 'chase' | 'proposalDefaults' | 'terms') => {
    setIsSaving('communications');
    try {
      const payload =
        section === 'chase'
          ? buildChaseSettingsPayload(communicationsForm.proposals)
          : section === 'proposalDefaults'
            ? buildProposalDefaultsPayload(communicationsForm.proposals)
            : buildProposalTermsPayload(communicationsForm.proposals);
      const response = (await apiClient.updateTenantSettings(payload)) as any;
      if (response.success) {
        toast.success('Communication settings saved');
      } else {
        toast.error(response.error?.message || 'Could not save settings');
      }
    } catch (error: any) {
      toast.error(error.message || 'Could not save settings');
    } finally {
      setIsSaving(null);
    }
  };

  const handleSaveClara = async () => {
    setIsSaving('clara');
    try {
      const response = (await apiClient.updateTenantSettings({
        clara: claraForm,
      })) as any;
      if (response.success) {
        toast.success('Clara autopilot settings saved');
      } else {
        toast.error(response.error?.message || 'Could not save settings');
      }
    } catch (error: any) {
      toast.error(error.message || 'Could not save settings');
    } finally {
      setIsSaving(null);
    }
  };

  // Saves the AI mailbox autoreply block immediately on toggle (no separate Save button)  -
  // mirrors the automation-schedule opt-in in PracticeAutomations.tsx. Returns whether the
  // save succeeded so the auto-send confirm dialog only closes on success.
  const saveMailAutoReply = async (
    patch: Partial<{ enabled: boolean; mode: 'draft' | 'auto'; businessHoursOnly: boolean }>
  ): Promise<boolean> => {
    const next = { ...mailAutoReplyForm, ...patch };
    setMailAutoReplySaving(true);
    try {
      const response = (await apiClient.updateTenantSettings({
        mailAutoReply: next,
      })) as any;
      if (response.success) {
        setMailAutoReplyForm(next);
        toast.success('AI mailbox reply settings saved');
        return true;
      }
      toast.error(response.error?.message || 'Could not save settings');
      return false;
    } catch (error: any) {
      toast.error(error.message || 'Could not save settings');
      return false;
    } finally {
      setMailAutoReplySaving(false);
    }
  };

  const handleSaveProfile = async () => {
    setIsSaving('profile');
    try {
      const response = (await apiClient.updateMe({
        firstName: profileForm.firstName,
        lastName: profileForm.lastName,
        email: profileForm.email,
        phone: profileForm.phone,
        jobTitle: profileForm.jobTitle,
      })) as any;

      if (response.success) {
        setSession(response.data.user, tenant!);
        toast.success('Profile saved successfully');
      } else {
        toast.error(response.error?.message || 'Could not save profile');
      }
    } catch (error: any) {
      toast.error(error.message || 'Network error');
    } finally {
      setIsSaving(null);
    }
  };

  const handleSavePractice = async () => {
    setIsSaving('practice');
    try {
      const response = (await apiClient.updateTenantSettings({
        branding: {
          name: practiceForm.name,
          primaryColor: brandingForm.primaryColor,
          logo: brandingForm.logo,
        },
        professionalBody: practiceForm.professionalBody,
        companyRegistration: practiceForm.companyRegistration,
        address: {
          line1: practiceForm.address.split('\n')[0] || '',
          line2: practiceForm.address.split('\n')[1] || '',
          city: practiceForm.address.split('\n')[2] || '',
          postcode: practiceForm.address.split('\n')[3] || '',
          country: 'United Kingdom',
        },
        phone: practiceForm.phone,
        website: practiceForm.website,
        ...(practiceForm.yearsExperience.trim()
          ? { yearsExperience: Number(practiceForm.yearsExperience) }
          : {}),
        sectorOrRegion: practiceForm.sectorOrRegion,
        insurerName: practiceForm.insurerName,
        governingLaw: practiceForm.governingLaw,
        fcaAuthorised: practiceForm.fcaAuthorised,
        privacyPolicyUrl: practiceForm.privacyPolicyUrl,
      })) as any;

      if (response.success) {
        if (tenant && response.data?.branding) {
          setSession(user!, {
            ...tenant,
            name: response.data.branding.name || practiceForm.name,
            logo: response.data.branding.logo ?? brandingForm.logo,
            primaryColor: response.data.branding.primaryColor ?? brandingForm.primaryColor,
          });
        }
        toast.success('Practice settings saved successfully');
      } else {
        toast.error(response.error?.message || 'Could not save settings');
      }
    } catch (error: any) {
      toast.error(error.message || 'Network error');
    } finally {
      setIsSaving(null);
    }
  };

  const handleStripeOnboard = async () => {
    setIsStripeOnboarding(true);
    try {
      const res = (await apiClient.startStripeOnboarding()) as any;
      const url = res?.data?.url || res?.url;
      if (url) {
        window.location.href = url;
        return;
      }
      toast.error(res?.error?.message || 'Could not start Stripe onboarding');
    } catch (error: any) {
      toast.error(
        error.response?.data?.error?.message || error.message || 'Could not start Stripe onboarding'
      );
    } finally {
      setIsStripeOnboarding(false);
    }
  };

  const handleSaveVat = async () => {
    setIsSaving('billing');
    try {
      const vatResponse = (await apiClient.updateTenantSettings({
        vat: {
          vatRegistered: vatForm.vatRegistered,
          vatNumber: vatForm.vatNumber || undefined,
          defaultVatRate: vatForm.defaultVatRate,
          autoApplyVat: vatForm.autoApplyVat,
        },
        payments: {
          ...paymentForm,
          allowDirectDebit: false,
        },
      })) as any;

      const payoutResponse = (await apiClient.updatePayoutSettings({
        enabled: payoutForm.enabled,
        consentAccepted: payoutForm.consentAccepted,
        consentVersion: payoutForm.consentAccepted ? PAYMENT_COLLECTION_TERMS_VERSION : undefined,
        payoutMethod: 'STRIPE_CONNECT',
        accountHolderName: payoutForm.accountHolderName || undefined,
        collectPaymentAtSign: payoutForm.enabled ? paymentForm.collectPaymentAtSign : false,
      })) as any;

      if (vatResponse.success && payoutResponse.success) {
        toast.success('Billing settings saved');
        await loadPayoutSettings();
      } else {
        toast.error(
          payoutResponse.error?.message ||
            vatResponse.error?.message ||
            'Could not save billing settings'
        );
      }
    } catch (error: any) {
      toast.error(
        error.response?.data?.error?.message || error.message || 'Could not save billing settings'
      );
    } finally {
      setIsSaving(null);
    }
  };

  const handleSaveBranding = async () => {
    setIsSaving('branding');
    try {
      const response = (await apiClient.updateTenantSettings({
        branding: {
          primaryColor: brandingForm.primaryColor,
          logo: brandingForm.logo,
        },
      })) as any;

      if (response.success) {
        if (tenant && response.data?.branding) {
          setSession(user!, {
            ...tenant,
            logo: response.data.branding.logo ?? brandingForm.logo,
            primaryColor: response.data.branding.primaryColor ?? brandingForm.primaryColor,
            name: response.data.branding.name || tenant.name,
          });
        }
        toast.success('Branding saved successfully');
      }
    } catch (error) {
      toast.error('Could not save branding');
    } finally {
      setIsSaving(null);
    }
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    try {
      const { dataUrl, resized } = await prepareTenantLogoUpload(file);
      setBrandingForm((prev) => ({ ...prev, logo: dataUrl }));
      if (resized) {
        toast.success('Logo resized for proposal PDFs. Click Save to apply.');
      } else {
        toast.success('Logo loaded. Click Save to apply.');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not process logo');
    }
  };

  const handleChangePassword = async () => {
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      toast.error('New passwords do not match');
      return;
    }

    // Password complexity validation (shared policy)
    const pwdRule = PASSWORD_RULES.find((r) => !r.met(passwordForm.newPassword));
    if (pwdRule) {
      toast.error(`Password needs: ${pwdRule.label.toLowerCase()}`);
      return;
    }

    setIsSaving('security');
    try {
      const response = (await apiClient.changePassword({
        currentPassword: passwordForm.currentPassword,
        newPassword: passwordForm.newPassword,
      })) as any;

      if (response.success) {
        toast.success('Password changed successfully');
        setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      } else {
        toast.error(response.error?.message || 'Could not change password');
      }
    } catch (error: any) {
      toast.error(error.response?.data?.error?.message || 'Could not change password');
    } finally {
      setIsSaving(null);
    }
  };

  const handleDisable2FA = async () => {
    if (!disable2FAPassword) {
      toast.error('Enter your password to disable 2FA');
      return;
    }

    setIsDisabling2FA(true);
    try {
      await apiClient.post('/auth/2fa/disable', { password: disable2FAPassword });
      updateUser({ twoFactorEnabled: false });
      setDisable2FAPassword('');
      toast.success('Two-factor authentication disabled');
    } catch (error: any) {
      toast.error(error.response?.data?.error?.message || 'Could not disable 2FA');
    } finally {
      setIsDisabling2FA(false);
    }
  };

  const handleCreateUser = async () => {
    // Validate password complexity (shared policy)
    const pwdRule = PASSWORD_RULES.find((r) => !r.met(newUserForm.password));
    if (pwdRule) {
      toast.error(`Password needs: ${pwdRule.label.toLowerCase()}`);
      return;
    }

    setIsSaving('team');
    try {
      const response = (await apiClient.createUser(newUserForm)) as any;
      if (response.success) {
        toast.success('User created successfully');
        setShowAddUserModal(false);
        setNewUserForm({
          email: '',
          firstName: '',
          lastName: '',
          phone: '',
          jobTitle: '',
          role: 'JUNIOR',
          password: '',
        });
        loadUsers();
      } else {
        toast.error(response.error?.message || 'Could not create user');
      }
    } catch (error: any) {
      toast.error(error.response?.data?.error?.message || 'Could not create user');
    } finally {
      setIsSaving(null);
    }
  };

  const openEditUser = (member: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    phone?: string;
    jobTitle?: string;
    role: string;
  }) => {
    setEditingUserId(member.id);
    setEditUserForm({
      email: member.email || '',
      firstName: member.firstName || '',
      lastName: member.lastName || '',
      phone: member.phone || '',
      jobTitle: member.jobTitle || '',
      role: member.role || 'JUNIOR',
    });
    setShowEditUserModal(true);
  };

  const handleUpdateUser = async () => {
    if (!editingUserId) return;
    if (
      !editUserForm.firstName.trim() ||
      !editUserForm.lastName.trim() ||
      !editUserForm.email.trim()
    ) {
      toast.error('First name, last name, and email are required');
      return;
    }
    setIsSaving('team');
    try {
      const response = (await apiClient.updateUser(editingUserId, {
        firstName: editUserForm.firstName.trim(),
        lastName: editUserForm.lastName.trim(),
        email: editUserForm.email.trim(),
        phone: editUserForm.phone.trim() || undefined,
        jobTitle: editUserForm.jobTitle.trim() || null,
        role: editUserForm.role,
      })) as any;
      if (response.success) {
        toast.success('Team member updated');
        setShowEditUserModal(false);
        setEditingUserId(null);
        loadUsers();
        if (editingUserId === user?.id && response.data) {
          setSession({ ...user!, ...response.data }, tenant!);
        }
      } else {
        toast.error(response.error?.message || 'Could not update user');
      }
    } catch (error: any) {
      toast.error(error.response?.data?.error?.message || 'Could not update user');
    } finally {
      setIsSaving(null);
    }
  };

  const handleDeleteUser = async (userId: string) => {
    if (!confirm('Are you sure you want to remove this user?')) return;

    try {
      const response = (await apiClient.deleteUser(userId)) as any;
      if (response.success) {
        toast.success('User removed successfully');
        loadUsers();
      }
    } catch (error) {
      toast.error('Could not remove user');
    }
  };

  return (
    <div className="space-y-6 animate-fade-in max-w-7xl mx-auto">
      <div className="flex flex-col lg:flex-row gap-10">
        {/* Sidebar - Modern card style */}
        <div className="lg:w-72 flex-shrink-0">
          <nav className="space-y-2 glass-tile p-3">
            {visibleTabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => selectTab(tab.id)}
                className={`w-full flex items-start px-4 py-3.5 text-left rounded-xl transition-all ${
                  activeTab === tab.id
                    ? 'bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300 shadow-sm border border-primary-200/50 dark:border-primary-800/50'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:border-slate-200 dark:hover:border-slate-700 border border-transparent'
                }`}
              >
                <tab.icon
                  className={`h-5 w-5 mt-0.5 flex-shrink-0 ${
                    activeTab === tab.id
                      ? 'text-primary-500 dark:text-primary-400'
                      : 'text-slate-400 dark:text-slate-400'
                  }`}
                />
                <div className="ml-3">
                  <p
                    className={`text-sm font-semibold ${activeTab === tab.id ? 'text-primary-900 dark:text-primary-100' : 'text-slate-900 dark:text-white'}`}
                  >
                    {tab.name}
                  </p>
                  <p
                    className={`text-xs mt-0.5 ${activeTab === tab.id ? 'text-primary-600 dark:text-primary-300' : 'text-slate-500 dark:text-slate-300'}`}
                  >
                    {tab.description}
                  </p>
                </div>
              </button>
            ))}
          </nav>

          {/* Quick Help Card */}
          <div className="mt-4 glass-tile bg-gradient-to-br from-primary-500/95 to-primary-600/95 border-primary-400/30 p-5 text-white">
            <h4 className="font-semibold text-sm">Need Help?</h4>
            <p className="text-xs text-primary-100 mt-1.5">
              Contact support@capstonesoftware.co.uk for assistance with settings.
            </p>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 space-y-8">
          {/* MY ACCOUNT TAB - personal settings: profile info, theme, password & 2FA.
              Merged from the old Profile + Appearance + Security tabs - all three are
              personal (per-user), not practice-wide, and none of them save through
              PUT /tenants/settings, so this merge doesn't touch role gating. */}
          {activeTab === 'profile' && (
            <div className="space-y-6">
              <div className="glass-tile overflow-hidden">
                <div className="px-8 py-5 border-b border-slate-200 dark:border-slate-700 bg-white/40 dark:bg-slate-800/30">
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                    My Profile
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-300">
                    Update your personal information
                  </p>
                </div>
                <div className="p-8 space-y-8">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                        First Name
                      </label>
                      <input
                        type="text"
                        value={profileForm.firstName}
                        onChange={(e) =>
                          setProfileForm({ ...profileForm, firstName: e.target.value })
                        }
                        className="mt-1 input-field w-full"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                        Last Name
                      </label>
                      <input
                        type="text"
                        value={profileForm.lastName}
                        onChange={(e) =>
                          setProfileForm({ ...profileForm, lastName: e.target.value })
                        }
                        className="mt-1 input-field w-full"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                      Email
                    </label>
                    <input
                      type="email"
                      value={profileForm.email}
                      onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })}
                      className="mt-1 input-field w-full"
                    />
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                        Phone
                      </label>
                      <input
                        type="tel"
                        value={profileForm.phone}
                        onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
                        className="mt-1 input-field w-full"
                        placeholder="Your contact number"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                        Job role (shown on proposals)
                      </label>
                      <select
                        value={
                          JOB_TITLE_PRESETS.includes(
                            profileForm.jobTitle as (typeof JOB_TITLE_PRESETS)[number]
                          )
                            ? profileForm.jobTitle
                            : profileForm.jobTitle
                              ? '__custom__'
                              : ''
                        }
                        onChange={(e) => {
                          const v = e.target.value;
                          if (v === '__custom__') return;
                          if (v) applyJobTitlePreset(v);
                          else setProfileForm({ ...profileForm, jobTitle: '' });
                        }}
                        className="mt-1 input-field w-full"
                      >
                        <option value="">Select a job role…</option>
                        {JOB_TITLE_PRESETS.map((preset) => (
                          <option key={preset} value={preset}>
                            {preset}
                          </option>
                        ))}
                        <option value="__custom__">Custom title…</option>
                      </select>
                      <input
                        type="text"
                        value={profileForm.jobTitle}
                        onChange={(e) =>
                          setProfileForm({ ...profileForm, jobTitle: e.target.value })
                        }
                        className="mt-2 input-field w-full"
                        placeholder="Or type a custom job title"
                      />
                      <button
                        type="button"
                        onClick={handleSaveProfile}
                        disabled={isSaving === 'profile'}
                        className="mt-3 btn-primary text-sm"
                      >
                        {isSaving === 'profile' ? 'Saving…' : 'Save job role'}
                      </button>
                    </div>
                  </div>
                  <div className="pt-4 border-t border-slate-200 dark:border-slate-700">
                    <button
                      onClick={handleSaveProfile}
                      disabled={isSaving === 'profile'}
                      className="btn-primary"
                    >
                      {isSaving === 'profile' ? 'Saving...' : 'Save Profile'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Theme (personal, light/dark preference) */}
              <div className="glass-tile p-6">
                <div className="flex items-center gap-3 mb-4">
                  <SunIcon className="h-6 w-6 text-primary-600 dark:text-primary-400" />
                  <div>
                    <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                      Theme
                    </h2>
                    <p className="text-sm text-slate-500 dark:text-slate-300">
                      Choose how Engage looks for you
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  {[
                    { value: 'light', label: 'Light', icon: SunIcon, desc: 'Always light' },
                    { value: 'dark', label: 'Dark', icon: MoonIcon, desc: 'Always dark' },
                    {
                      value: 'system',
                      label: 'System',
                      icon: ComputerDesktopIcon,
                      desc: 'Match your device',
                    },
                  ].map((option) => {
                    const Icon = option.icon;
                    const isActive = currentTheme === option.value;
                    return (
                      <button
                        key={option.value}
                        onClick={() => setCurrentTheme(option.value as any)}
                        className={`flex flex-col items-center p-5 rounded-2xl border transition-all ${
                          isActive
                            ? 'border-primary-500 bg-primary-50/80 dark:bg-primary-900/30 ring-2 ring-primary-200 dark:ring-primary-700 shadow-sm'
                            : 'border-slate-200 dark:border-slate-600 bg-white/70 dark:bg-slate-800/70 hover:bg-slate-50 dark:hover:bg-slate-700/70 hover:border-primary-200 dark:hover:border-slate-500'
                        }`}
                      >
                        <Icon className="h-8 w-8 mb-2 text-primary-500 dark:text-primary-300" />
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {option.label}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-300 mt-0.5">
                          {option.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-4 text-xs text-slate-500 dark:text-slate-300">
                  Your preference is saved and will be remembered across sessions.
                </div>
              </div>

              {/* Clara & AI budget visibility (polish + transparency) */}
              <div className="glass-tile p-8">
                <div className="flex items-center gap-3 mb-5">
                  <SparklesIcon className="h-6 w-6 text-primary-600 dark:text-primary-400" />
                  <div>
                    <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                      Clara &amp; AI
                    </h2>
                    <p className="text-sm text-slate-500 dark:text-slate-300">
                      Monthly usage and budget for Clara AI features
                    </p>
                  </div>
                </div>

                {aiBudgetLoading ? (
                  <div className="text-sm text-slate-500 dark:text-slate-300">
                    Loading Clara budget…
                  </div>
                ) : aiBudgetError || !aiBudget ? (
                  <div className="text-sm text-amber-600 dark:text-amber-400">
                    {aiBudgetError || 'AI budget data unavailable.'}
                  </div>
                ) : (
                  <div>
                    <div className="text-sm text-slate-700 dark:text-slate-200 mb-2">
                      Clara budget this month:{' '}
                      {aiBudget.usedThisMonth?.toLocaleString?.() ?? aiBudget.usedThisMonth} /{' '}
                      {aiBudget.budgetMonthly?.toLocaleString?.() ?? aiBudget.budgetMonthly} tokens
                      used (remaining {aiBudget.remaining?.toLocaleString?.() ?? aiBudget.remaining}
                      ). Calls: {aiBudget.aiCallsThisMonth ?? ' - '}
                      {typeof aiBudget.callsWithLoggedTokens === 'number' && (
                        <span className="block text-xs text-slate-500 dark:text-slate-400 mt-1">
                          {aiBudget.callsWithLoggedTokens} with logged provider tokens
                          {aiBudget.callsEstimated > 0
                            ? ` · ${aiBudget.callsEstimated} estimated from older activity`
                            : ''}
                        </span>
                      )}
                    </div>

                    {/* Tailwind progress bar, perfect dark mode + pale light */}
                    {(() => {
                      const used = Number(aiBudget.usedThisMonth) || 0;
                      const total = Number(aiBudget.budgetMonthly) || 1;
                      const pct = Math.max(0, Math.min(100, Math.round((used / total) * 100)));
                      return (
                        <div
                          className="w-full bg-slate-200 dark:bg-slate-700 rounded-full h-2.5 overflow-hidden"
                          role="progressbar"
                          aria-valuenow={pct}
                          aria-valuemin={0}
                          aria-valuemax={100}
                        >
                          <div
                            className="h-2.5 rounded-full transition-all bg-primary-600 dark:bg-primary-500"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      );
                    })()}

                    <p className="mt-2 text-xs text-slate-500 dark:text-slate-300">
                      Budget resets monthly. Usage is based on provider token counts where
                      available.
                    </p>
                  </div>
                )}
              </div>

              {/* Security (personal, password & 2FA) */}
              <div className="glass-tile overflow-hidden">
                <div className="px-8 py-5 border-b border-slate-200 dark:border-slate-700 bg-white/40 dark:bg-slate-800/30">
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Security</h2>
                  <p className="text-sm text-slate-500 dark:text-slate-300">
                    Manage your password and account security
                  </p>
                </div>
                <div className="p-8 space-y-8">
                  <div>
                    <h3 className="text-sm font-medium text-slate-900 mb-4">Change Password</h3>
                    <div className="space-y-4 max-w-md">
                      <div>
                        <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                          Current Password
                        </label>
                        <input
                          type="password"
                          value={passwordForm.currentPassword}
                          onChange={(e) =>
                            setPasswordForm({ ...passwordForm, currentPassword: e.target.value })
                          }
                          className="mt-1 input-field w-full"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                          New Password
                        </label>
                        <input
                          type="password"
                          value={passwordForm.newPassword}
                          onChange={(e) =>
                            setPasswordForm({ ...passwordForm, newPassword: e.target.value })
                          }
                          className="mt-1 input-field w-full"
                        />
                        {/* Password Requirements */}
                        <div className="mt-2 space-y-1">
                          <p className="text-xs text-slate-500 dark:text-slate-300 font-medium">
                            Password requirements:
                          </p>
                          {[
                            {
                              test: passwordForm.newPassword.length >= 12,
                              label: 'At least 12 characters',
                            },
                            {
                              test: /[A-Z]/.test(passwordForm.newPassword),
                              label: 'One uppercase letter',
                            },
                            {
                              test: /[a-z]/.test(passwordForm.newPassword),
                              label: 'One lowercase letter',
                            },
                            { test: /[0-9]/.test(passwordForm.newPassword), label: 'One number' },
                            {
                              test: /[^A-Za-z0-9]/.test(passwordForm.newPassword),
                              label: 'One special character',
                            },
                          ].map((req, i) => (
                            <div key={i} className="flex items-center text-xs">
                              <span
                                className={`mr-2 ${req.test ? 'text-green-500' : 'text-slate-400 dark:text-slate-500'}`}
                              >
                                {req.test ? '✓' : '○'}
                              </span>
                              <span
                                className={
                                  req.test ? 'text-green-700' : 'text-slate-500 dark:text-slate-300'
                                }
                              >
                                {req.label}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                      <div>
                        <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                          Confirm New Password
                        </label>
                        <input
                          type="password"
                          value={passwordForm.confirmPassword}
                          onChange={(e) =>
                            setPasswordForm({ ...passwordForm, confirmPassword: e.target.value })
                          }
                          className="mt-1 input-field w-full"
                        />
                      </div>
                      <button
                        onClick={handleChangePassword}
                        disabled={isSaving === 'security'}
                        className="btn-primary"
                      >
                        {isSaving === 'security' ? 'Changing...' : 'Change Password'}
                      </button>
                    </div>
                  </div>

                  <div className="pt-6 border-t border-slate-200 dark:border-slate-700">
                    <h3 className="text-sm font-medium text-slate-900 dark:text-white mb-2">
                      Two-Factor Authentication
                    </h3>
                    <p className="text-sm text-slate-500 dark:text-slate-300 mb-4">
                      {user?.twoFactorEnabled
                        ? 'Your account is protected with an authenticator app.'
                        : 'Add an extra layer of security using an authenticator app.'}
                    </p>
                    {user?.twoFactorEnabled ? (
                      <div className="space-y-3">
                        <span className="inline-flex items-center text-sm text-green-600">
                          <ShieldCheckIcon className="w-4 h-4 mr-1" />
                          2FA is enabled
                        </span>
                        <div className="flex flex-col sm:flex-row gap-2 max-w-md">
                          <input
                            type="password"
                            value={disable2FAPassword}
                            onChange={(e) => setDisable2FAPassword(e.target.value)}
                            placeholder="Password to disable 2FA"
                            className="input-field flex-1"
                          />
                          <button
                            type="button"
                            className="btn-secondary"
                            onClick={handleDisable2FA}
                            disabled={isDisabling2FA || !disable2FAPassword}
                          >
                            {isDisabling2FA ? 'Disabling...' : 'Disable 2FA'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => navigate('/2fa-setup')}
                      >
                        Enable 2FA
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* PRACTICE TAB - Combined Company + Legal */}
          {activeTab === 'practice' && (
            <div className="space-y-6">
              {/* Company Details */}
              <div className="glass-tile overflow-hidden">
                <div className="px-8 py-5 border-b border-slate-200 dark:border-slate-700 bg-white/40 dark:bg-slate-800/30">
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                    Practice Details
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-300">
                    Your company information
                  </p>
                </div>
                <div className="p-8 space-y-8">
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                      Practice Name
                    </label>
                    <input
                      type="text"
                      value={practiceForm.name}
                      onChange={(e) => setPracticeForm({ ...practiceForm, name: e.target.value })}
                      className="mt-1 input-field w-full"
                    />
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                        Company Registration Number
                      </label>
                      <input
                        type="text"
                        value={practiceForm.companyRegistration}
                        onChange={(e) =>
                          setPracticeForm({ ...practiceForm, companyRegistration: e.target.value })
                        }
                        className="mt-1 input-field w-full"
                        placeholder="e.g., 12345678"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                        Professional Body
                      </label>
                      <select
                        value={practiceForm.professionalBody}
                        onChange={(e) =>
                          setPracticeForm({ ...practiceForm, professionalBody: e.target.value })
                        }
                        className="mt-1 input-field w-full"
                      >
                        <option value="ACCA">ACCA</option>
                        <option value="ICAEW">ICAEW</option>
                        <option value="ICAS">ICAS</option>
                        <option value="CIMA">CIMA</option>
                        <option value="AAT">AAT</option>
                        <option value="ATT">ATT (Association of Taxation Technicians)</option>
                        <option value="CIOT">CIOT (Chartered Institute of Taxation)</option>
                        <option value="CPAA">CPAA</option>
                        <option value="Other">Other</option>
                      </select>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        Engagement letter clauses are filtered to match your regulatory body (ACCA,
                        ICAEW, ICAS, CIMA, AAT, ATT, CIOT).
                      </p>
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                      Registered Address
                    </label>
                    <textarea
                      value={practiceForm.address}
                      onChange={(e) =>
                        setPracticeForm({ ...practiceForm, address: e.target.value })
                      }
                      rows={4}
                      className="mt-1 input-field w-full"
                      placeholder="Street address&#10;City&#10;Postcode"
                    />
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                        Practice Phone
                      </label>
                      <input
                        type="tel"
                        value={practiceForm.phone}
                        onChange={(e) =>
                          setPracticeForm({ ...practiceForm, phone: e.target.value })
                        }
                        className="mt-1 input-field w-full"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                        Website
                      </label>
                      <input
                        type="url"
                        value={practiceForm.website}
                        onChange={(e) =>
                          setPracticeForm({ ...practiceForm, website: e.target.value })
                        }
                        className="mt-1 input-field w-full"
                        placeholder="https://"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                        Years of Experience
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={practiceForm.yearsExperience}
                        onChange={(e) =>
                          setPracticeForm({ ...practiceForm, yearsExperience: e.target.value })
                        }
                        className="mt-1 input-field w-full"
                        placeholder="e.g., 12"
                      />
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        Used by Clara when drafting cover letters - left blank, no tenure is
                        claimed.
                      </p>
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                        Sector or Region Focus
                      </label>
                      <input
                        type="text"
                        value={practiceForm.sectorOrRegion}
                        onChange={(e) =>
                          setPracticeForm({ ...practiceForm, sectorOrRegion: e.target.value })
                        }
                        className="mt-1 input-field w-full"
                        placeholder="e.g., hospitality, or the South West"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Legal & Compliance */}
              <div className="glass-tile overflow-hidden">
                <div className="px-8 py-5 border-b border-slate-200 dark:border-slate-700 bg-white/40 dark:bg-slate-800/30">
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                    Legal & Compliance
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-300">
                    Professional indemnity and regulatory information
                  </p>
                </div>
                <div className="p-8 space-y-8">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                        Professional Indemnity Insurer
                      </label>
                      <input
                        type="text"
                        value={practiceForm.insurerName}
                        onChange={(e) =>
                          setPracticeForm({ ...practiceForm, insurerName: e.target.value })
                        }
                        className="mt-1 input-field w-full"
                        placeholder="e.g., Hiscox, AIG"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                        Governing Law
                      </label>
                      <select
                        value={practiceForm.governingLaw}
                        onChange={(e) =>
                          setPracticeForm({ ...practiceForm, governingLaw: e.target.value })
                        }
                        className="mt-1 input-field w-full"
                      >
                        <option value="England and Wales">England and Wales</option>
                        <option value="Scotland">Scotland</option>
                        <option value="Northern Ireland">Northern Ireland</option>
                      </select>
                    </div>
                  </div>
                  <div className="flex items-center">
                    <input
                      type="checkbox"
                      id="fcaAuthorised"
                      checked={practiceForm.fcaAuthorised}
                      onChange={(e) =>
                        setPracticeForm({ ...practiceForm, fcaAuthorised: e.target.checked })
                      }
                      className="h-4 w-4 text-primary-600 dark:text-primary-400 rounded border-slate-300 dark:border-slate-500"
                    />
                    <label
                      htmlFor="fcaAuthorised"
                      className="ml-2 text-sm text-slate-800 dark:text-slate-200"
                    >
                      FCA Authorised (for regulated activities)
                    </label>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                      Privacy Policy URL
                    </label>
                    <input
                      type="url"
                      value={practiceForm.privacyPolicyUrl}
                      onChange={(e) =>
                        setPracticeForm({ ...practiceForm, privacyPolicyUrl: e.target.value })
                      }
                      className="mt-1 input-field w-full"
                      placeholder="https://yourwebsite.com/privacy"
                    />
                  </div>
                  <div className="pt-4 border-t border-slate-200 dark:border-slate-700">
                    <button
                      onClick={handleSavePractice}
                      disabled={isSaving === 'practice'}
                      className="btn-primary"
                    >
                      {isSaving === 'practice' ? 'Saving...' : 'Save Practice Settings'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* BRANDING TAB */}
          {activeTab === 'branding' && (
            <div className="glass-tile overflow-hidden">
              <div className="px-8 py-5 border-b border-slate-200 dark:border-slate-700 bg-white/40 dark:bg-slate-800/30">
                <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Branding</h2>
                <p className="text-sm text-slate-500 dark:text-slate-300">
                  Customise your proposal appearance
                </p>
              </div>
              <div className="p-6 space-y-8">
                {/* Logo Upload */}
                <div>
                  <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100 mb-3">
                    Practice Logo
                  </label>
                  <div className="flex items-start space-x-6">
                    <div className="w-32 h-32 border-2 border-dashed border-slate-300 dark:border-slate-500 rounded-lg flex items-center justify-center bg-slate-50 overflow-hidden">
                      {brandingForm.logo ? (
                        <img
                          src={brandingForm.logo}
                          alt="Logo"
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <BuildingOfficeIcon className="h-12 w-12 text-slate-400 dark:text-slate-500" />
                      )}
                    </div>
                    <div className="flex-1">
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={handleLogoUpload}
                        className="block w-full text-sm text-slate-500 dark:text-slate-300 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-medium file:bg-primary-50 file:text-primary-700 hover:file:bg-primary-100 dark:file:bg-primary-900/30 dark:file:text-primary-300"
                      />
                      <p className="mt-2 text-xs text-slate-500 dark:text-slate-300">
                        PNG, JPEG, or WebP. Automatically resized to max 800px and 512 KB so
                        proposal PDFs and emails stay reliable.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Primary Colour */}
                <div>
                  <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100 mb-3">
                    Primary Brand Colour
                  </label>
                  <div className="flex items-center space-x-4">
                    <input
                      type="color"
                      value={brandingForm.primaryColor}
                      onChange={(e) =>
                        setBrandingForm({ ...brandingForm, primaryColor: e.target.value })
                      }
                      className="h-12 w-12 rounded-lg border border-slate-300 dark:border-slate-500 cursor-pointer"
                    />
                    <input
                      type="text"
                      value={brandingForm.primaryColor}
                      onChange={(e) =>
                        setBrandingForm({ ...brandingForm, primaryColor: e.target.value })
                      }
                      className="input-field w-32"
                    />
                    <div className="flex space-x-2">
                      {['#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899'].map(
                        (color) => (
                          <button
                            key={color}
                            onClick={() =>
                              setBrandingForm({ ...brandingForm, primaryColor: color })
                            }
                            className="w-8 h-8 rounded-full border-2 border-slate-300 dark:border-slate-500 shadow-sm hover:scale-110 transition-transform"
                            style={{ backgroundColor: color }}
                          />
                        )
                      )}
                    </div>
                  </div>
                </div>

                {/* Preview */}
                <div>
                  <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100 mb-3">
                    Preview
                  </label>
                  <div
                    className="border rounded-lg p-6"
                    style={{ borderColor: brandingForm.primaryColor }}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center space-x-3">
                        {brandingForm.logo && (
                          <img src={brandingForm.logo} alt="Logo" className="h-10" />
                        )}
                        <span
                          className="font-semibold text-lg"
                          style={{ color: brandingForm.primaryColor }}
                        >
                          {practiceForm.name || 'Your Practice Name'}
                        </span>
                      </div>
                      <span className="text-sm text-slate-500 dark:text-slate-300">PROPOSAL</span>
                    </div>
                    <div
                      className="mt-4 h-1 rounded"
                      style={{ backgroundColor: brandingForm.primaryColor }}
                    />
                  </div>
                </div>

                <div className="pt-4 border-t border-slate-200 dark:border-slate-700">
                  <button
                    onClick={handleSaveBranding}
                    disabled={isSaving === 'branding'}
                    className="btn-primary"
                  >
                    {isSaving === 'branding' ? 'Saving...' : 'Save Branding'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* COMMUNICATIONS TAB */}
          {activeTab === 'communications' && (
            <div className="space-y-6">
              {/* Email Settings */}
              <div className="glass-tile overflow-hidden">
                <div className="px-8 py-5 border-b border-slate-200 dark:border-slate-700 bg-white/40 dark:bg-slate-800/30">
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                    Email Configuration
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-300">
                    Configure how emails are sent from the platform
                  </p>
                </div>
                <div className="p-6">
                  <EmailSettings />
                </div>
              </div>

              <div className="glass-tile overflow-hidden">
                <div className="px-8 py-5 border-b border-slate-200 dark:border-slate-700 bg-white/40 dark:bg-slate-800/30">
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                    Client emails
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-300">
                    Choose whether automatic client emails send straight away, or wait for approval.
                    Saving mailbox settings does not change this choice.
                  </p>
                </div>
                <div className="p-6 space-y-3">
                  {clientEmailMode === null ? (
                    <p className="text-sm text-slate-500">
                      {clientEmailModeLoadError
                        ? 'The client email setting could not be loaded.'
                        : 'Loading the client email setting…'}
                    </p>
                  ) : (
                    <>
                      <label className="flex items-start gap-3 cursor-pointer">
                        <input
                          type="radio"
                          name="settingsClientEmailMode"
                          checked={clientEmailMode === 'fully_automated'}
                          disabled={!canDecideClientEmails(user?.role)}
                          onChange={() => setClientEmailMode('fully_automated')}
                          className="mt-1"
                        />
                        <span>
                          <span className="block text-sm font-semibold text-slate-800 dark:text-slate-100">
                            Fully automated
                          </span>
                          <span className="block text-xs text-slate-500 dark:text-slate-300">
                            Send automatic client emails as soon as they are due.
                          </span>
                        </span>
                      </label>
                      <label className="flex items-start gap-3 cursor-pointer">
                        <input
                          type="radio"
                          name="settingsClientEmailMode"
                          checked={clientEmailMode === 'approve_before_sending'}
                          disabled={!canDecideClientEmails(user?.role)}
                          onChange={() => setClientEmailMode('approve_before_sending')}
                          className="mt-1"
                        />
                        <span>
                          <span className="block text-sm font-semibold text-slate-800 dark:text-slate-100">
                            Approve before sending
                          </span>
                          <span className="block text-xs text-slate-500 dark:text-slate-300">
                            Hold automatic client emails until a firm owner or admin approves or
                            rejects each one.
                          </span>
                        </span>
                      </label>
                      {canDecideClientEmails(user?.role) ? (
                        <button
                          type="button"
                          className="btn-primary"
                          disabled={isSaving === 'client-email-mode' || clientEmailMode === null}
                          onClick={() => {
                            if (!clientEmailMode) return;
                            void (async () => {
                              setIsSaving('client-email-mode');
                              try {
                                const response = (await apiClient.updateTenantSettings({
                                  clientEmailMode,
                                })) as { success?: boolean; error?: { message?: string } };
                                if (response.success) {
                                  toast.success('Client email setting saved');
                                } else {
                                  toast.error(response.error?.message || 'Could not save settings');
                                }
                              } catch (error: unknown) {
                                const message =
                                  error instanceof Error
                                    ? error.message
                                    : 'Could not save settings';
                                toast.error(message);
                              } finally {
                                setIsSaving(null);
                              }
                            })();
                          }}
                        >
                          {isSaving === 'client-email-mode'
                            ? 'Saving...'
                            : 'Save client email setting'}
                        </button>
                      ) : (
                        <p className="text-xs text-slate-500">
                          Only a firm owner or admin can change this setting.
                        </p>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* AI replies to client email - opt-in, senior-role gated */}
              {canManageMailAutoReply && (
                <div className="glass-tile overflow-hidden">
                  <div className="px-8 py-5 border-b border-slate-200 dark:border-slate-700 bg-white/40 dark:bg-slate-800/30">
                    <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                      AI replies to client email
                    </h2>
                    <p className="text-sm text-slate-500 dark:text-slate-300">
                      {mailAutoReplyForm.enabled
                        ? mailAutoReplyForm.mode === 'auto'
                          ? 'Live. Simpler replies send to clients automatically. Anything mentioning an amount, a deadline figure or a payment still waits for you.'
                          : 'Draft only. Every reply waits for someone at the practice to approve it before it sends.'
                        : 'Off. No AI replies are drafted or sent.'}
                    </p>
                  </div>
                  <div className="p-6 space-y-4">
                    <label className="flex items-start gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={mailAutoReplyForm.enabled}
                        disabled={mailAutoReplySaving}
                        onChange={(e) => {
                          if (e.target.checked) {
                            void saveMailAutoReply({
                              enabled: true,
                              mode: 'draft',
                              businessHoursOnly: true,
                            });
                          } else {
                            void saveMailAutoReply({ enabled: false });
                          }
                        }}
                        className="mt-1 h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-200"
                      />
                      <span>
                        <span className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                          Draft AI replies to client email
                        </span>
                        <span className="block text-xs text-slate-500 dark:text-slate-300 mt-1">
                          Draft replies to client email for your approval. Nothing is sent until
                          someone at the practice approves it.
                        </span>
                      </span>
                    </label>

                    {mailAutoReplyForm.enabled && (
                      <>
                        <label className="flex items-start gap-3 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={mailAutoReplyForm.mode === 'auto'}
                            disabled={mailAutoReplySaving}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setMailAutoReplyConfirmOpen(true);
                              } else {
                                void saveMailAutoReply({ mode: 'draft' });
                              }
                            }}
                            className="mt-1 h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-200"
                          />
                          <span>
                            <span className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                              Send replies automatically, without review
                            </span>
                            <span className="block text-xs text-slate-500 dark:text-slate-300 mt-1">
                              Clients receive AI-drafted replies straight away, with no one at the
                              practice reading them first.
                            </span>
                          </span>
                        </label>

                        <label className="flex items-center gap-3 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={mailAutoReplyForm.businessHoursOnly}
                            disabled={mailAutoReplySaving}
                            onChange={(e) =>
                              void saveMailAutoReply({ businessHoursOnly: e.target.checked })
                            }
                            className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-200"
                          />
                          <span className="text-sm font-medium text-slate-700 dark:text-slate-100">
                            Only send Monday to Friday, 8am to 6pm UK time
                          </span>
                        </label>
                      </>
                    )}
                  </div>
                </div>
              )}

              {mailAutoReplyConfirmOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
                  <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-5 space-y-3">
                    <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      Send replies automatically?
                    </h3>
                    <p className="text-sm text-slate-600 dark:text-slate-300">
                      Replies will be sent to your clients automatically, without anyone reading
                      them first. They are drafted from the email thread and your client records. In
                      practice many replies still wait for you: anything mentioning an amount, a
                      deadline figure or a payment is always held back, which covers most
                      substantive answers. Expect this to send the simpler replies and to leave the
                      rest in your inbox with the reason shown.
                    </p>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setMailAutoReplyConfirmOpen(false)}
                        className="btn-secondary text-sm cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={mailAutoReplySaving}
                        onClick={() => {
                          void (async () => {
                            const ok = await saveMailAutoReply({ mode: 'auto' });
                            if (ok) setMailAutoReplyConfirmOpen(false);
                          })();
                        }}
                        className="btn-primary text-sm cursor-pointer"
                      >
                        {mailAutoReplySaving ? 'Saving…' : 'Enable automatic sending'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Engagement clause library versioning */}
              <EngagementLibrarySettings />

              <div className="glass-tile overflow-hidden">
                <div className="px-8 py-5 border-b border-slate-200 dark:border-slate-700 bg-white/40 dark:bg-slate-800/30">
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                    Voice of practice
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-300">
                    Train Clara to match your firm&apos;s letter style (W4.4)
                  </p>
                </div>
                <div className="p-6">
                  <VoiceOfPracticeSettings />
                </div>
              </div>

              {/* Clara autopilot (agentic drafting) */}
              <div className="glass-tile overflow-hidden">
                <div className="px-8 py-5 border-b border-slate-200 dark:border-slate-700 bg-white/40 dark:bg-slate-800/30">
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                    Clara autopilot
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-300">
                    Clara drafts and prices proposals from regulatory signals and upcoming renewals,
                    queued for partner approval. Nothing is ever sent automatically.
                  </p>
                </div>
                <div className="p-6 space-y-4">
                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={claraForm.agenticDraftingEnabled}
                      onChange={(e) =>
                        setClaraForm({ ...claraForm, agenticDraftingEnabled: e.target.checked })
                      }
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-200"
                    />
                    <span>
                      <span className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                        Let Clara draft proposals for approval
                      </span>
                      <span className="block text-xs text-slate-500 dark:text-slate-300 mt-1">
                        Drafts appear in the approval queue for a partner to approve or reject.
                        Prices always come from your service library - never from AI.
                      </span>
                    </span>
                  </label>

                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={claraForm.draftRenewals}
                      disabled={!claraForm.agenticDraftingEnabled}
                      onChange={(e) =>
                        setClaraForm({ ...claraForm, draftRenewals: e.target.checked })
                      }
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-200 disabled:opacity-50"
                    />
                    <span>
                      <span className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                        Draft renewals automatically
                      </span>
                      <span className="block text-xs text-slate-500 dark:text-slate-300 mt-1">
                        Renewal drafts for contracts nearing their renewal date. The existing
                        contract stays live until the renewal is approved.
                      </span>
                    </span>
                  </label>

                  <div>
                    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                      Renewal uplift (%)
                    </label>
                    <input
                      type="number"
                      min={-50}
                      max={100}
                      step={0.5}
                      disabled={!claraForm.agenticDraftingEnabled || !claraForm.draftRenewals}
                      value={claraForm.renewalUpliftPercent}
                      onChange={(e) =>
                        setClaraForm({
                          ...claraForm,
                          renewalUpliftPercent: Number(e.target.value) || 0,
                        })
                      }
                      className="mt-1 input-field w-full sm:w-40 disabled:opacity-50"
                    />
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-300">
                      Applied to Clara-drafted renewals (0 = straight renewal at existing fees)
                    </p>
                  </div>

                  <div className="pt-4 border-t border-slate-200 dark:border-slate-700">
                    <button
                      onClick={handleSaveClara}
                      disabled={isSaving === 'clara'}
                      className="btn-primary"
                    >
                      {isSaving === 'clara' ? 'Saving...' : 'Save Clara autopilot'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Automated chase reminders */}
              <div className="glass-tile overflow-hidden">
                <div className="px-8 py-5 border-b border-slate-200 dark:border-slate-700 bg-white/40 dark:bg-slate-800/30">
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                    Automated chase reminders
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-300">
                    Send reminder emails to clients who have not signed unsigned proposals
                  </p>
                </div>
                <div className="p-6 space-y-4">
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={communicationsForm.proposals.chaseSequenceEnabled ?? true}
                      onChange={(e) =>
                        setCommunicationsForm({
                          ...communicationsForm,
                          proposals: {
                            ...communicationsForm.proposals,
                            chaseSequenceEnabled: e.target.checked,
                          },
                        })
                      }
                      className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                    />
                    <span className="text-sm font-medium text-slate-700 dark:text-slate-100">
                      Enable automated chase sequence
                    </span>
                  </label>

                  <div>
                    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100 mb-2">
                      Reminder days after send
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {(communicationsForm.proposals.chaseSequenceDays ?? [3, 7, 14]).map(
                        (day, index) => (
                          <div key={index} className="flex items-center gap-1">
                            <input
                              type="number"
                              min={1}
                              max={90}
                              value={day}
                              disabled={!communicationsForm.proposals.chaseSequenceEnabled}
                              onChange={(e) => {
                                const days = [
                                  ...(communicationsForm.proposals.chaseSequenceDays ?? [3, 7, 14]),
                                ];
                                days[index] = Number(e.target.value) || 1;
                                setCommunicationsForm({
                                  ...communicationsForm,
                                  proposals: {
                                    ...communicationsForm.proposals,
                                    chaseSequenceDays: days,
                                  },
                                });
                              }}
                              className="input-field w-20"
                            />
                            <span className="text-xs text-slate-500">days</span>
                            {(communicationsForm.proposals.chaseSequenceDays ?? []).length > 1 && (
                              <button
                                type="button"
                                disabled={!communicationsForm.proposals.chaseSequenceEnabled}
                                onClick={() => {
                                  const days = (
                                    communicationsForm.proposals.chaseSequenceDays ?? [3, 7, 14]
                                  ).filter((_, i) => i !== index);
                                  setCommunicationsForm({
                                    ...communicationsForm,
                                    proposals: {
                                      ...communicationsForm.proposals,
                                      chaseSequenceDays: days.length ? days : [7],
                                    },
                                  });
                                }}
                                className="text-xs text-red-500 hover:text-red-600 ml-1"
                              >
                                Remove
                              </button>
                            )}
                          </div>
                        )
                      )}
                      {(communicationsForm.proposals.chaseSequenceDays ?? []).length < 6 && (
                        <button
                          type="button"
                          disabled={!communicationsForm.proposals.chaseSequenceEnabled}
                          onClick={() =>
                            setCommunicationsForm({
                              ...communicationsForm,
                              proposals: {
                                ...communicationsForm.proposals,
                                chaseSequenceDays: [
                                  ...(communicationsForm.proposals.chaseSequenceDays ?? [3, 7, 14]),
                                  21,
                                ],
                              },
                            })
                          }
                          className="btn-secondary text-sm py-1 px-3"
                        >
                          Add day
                        </button>
                      )}
                    </div>
                    <p className="mt-2 text-xs text-slate-500 dark:text-slate-300">
                      Default sequence: 3, 7 and 14 days after the proposal is sent. Clara
                      personalises chase copy when AI emails are enabled.
                    </p>
                  </div>

                  <div className="pt-4 border-t border-slate-200 dark:border-slate-700">
                    <button
                      onClick={() => handleSaveCommunications('chase')}
                      disabled={isSaving === 'communications'}
                      className="btn-primary"
                    >
                      {isSaving === 'communications' ? 'Saving...' : 'Save chase settings'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* BILLING TAB */}
          {activeTab === 'billing' && (
            <div className="glass-tile overflow-hidden">
              <div className="px-8 py-5 border-b border-slate-200 dark:border-slate-700 bg-white/40 dark:bg-slate-800/30">
                <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                  VAT & Billing Settings
                </h2>
                <p className="text-sm text-slate-500 dark:text-slate-300">
                  Configure tax and billing preferences
                </p>
              </div>
              <div className="p-8 space-y-8">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                  <div>
                    <label className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-100">
                      <input
                        type="checkbox"
                        checked={vatForm.vatRegistered}
                        onChange={(e) =>
                          setVatForm({ ...vatForm, vatRegistered: e.target.checked })
                        }
                        className="rounded border-slate-300 dark:border-slate-500 focus:ring-2 focus:ring-primary-200"
                      />
                      VAT registered
                    </label>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-300">
                      Show VAT on proposals and apply default rates
                    </p>
                  </div>
                  <div>
                    <label className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-100">
                      <input
                        type="checkbox"
                        checked={vatForm.autoApplyVat}
                        onChange={(e) => setVatForm({ ...vatForm, autoApplyVat: e.target.checked })}
                        className="rounded border-slate-300 dark:border-slate-500 focus:ring-2 focus:ring-primary-200"
                      />
                      Auto-apply VAT to new services
                    </label>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                      VAT registration number
                    </label>
                    <input
                      type="text"
                      value={vatForm.vatNumber}
                      onChange={(e) => setVatForm({ ...vatForm, vatNumber: e.target.value })}
                      placeholder="GB 123 4567 89"
                      className="mt-1 input-field w-full"
                      disabled={!vatForm.vatRegistered}
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                      Default VAT rate
                    </label>
                    <select
                      value={vatForm.defaultVatRate}
                      onChange={(e) =>
                        setVatForm({
                          ...vatForm,
                          defaultVatRate: e.target.value as typeof vatForm.defaultVatRate,
                        })
                      }
                      className="mt-1 input-field w-full"
                      disabled={!vatForm.vatRegistered}
                    >
                      <option value="STANDARD_20">Standard 20%</option>
                      <option value="REDUCED_5">Reduced 5%</option>
                      <option value="ZERO">Zero rated</option>
                      <option value="EXEMPT">Exempt</option>
                    </select>
                  </div>
                </div>
                <div className="border-t border-slate-200 dark:border-slate-700 pt-8 space-y-6">
                  <div data-testid="receive-payments-through-engage">
                    <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                      Receive Payments Through Engage
                    </h3>
                    <p className="mt-1 text-sm text-slate-500 dark:text-slate-300">
                      Optional. Collect client fees via Stripe. We pass through Stripe&apos;s UK
                      card cost (typically 1.5% + 20p) plus a{' '}
                      {(payoutForm.platformFeeBps / 100).toFixed(2)}% platform fee. The remainder
                      goes to your connected Stripe account. This is separate from your Engage
                      subscription. Leave this off and you pay for Engage only.
                    </p>
                    <p className="mt-2 text-sm text-slate-500 dark:text-slate-300">
                      BACS Direct Debit is coming soon. Today collection is UK cards via Stripe only
                      - we will not pretend a bank-debit rail is live.
                    </p>

                    <div className="mt-4 flex flex-wrap items-center gap-3">
                      <span
                        data-testid="stripe-connect-status"
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                          payoutForm.stripeTransfersStatus === 'active'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200'
                            : 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100'
                        }`}
                      >
                        {payoutForm.stripeTransfersStatus === 'active'
                          ? 'Connected'
                          : 'Onboarding incomplete'}
                      </span>
                      <button
                        type="button"
                        data-testid="connect-with-stripe"
                        onClick={() => void handleStripeOnboard()}
                        disabled={isStripeOnboarding}
                        className="btn-secondary text-sm"
                      >
                        {isStripeOnboarding
                          ? 'Opening Stripe…'
                          : payoutForm.stripeTransfersStatus === 'active'
                            ? 'Update Stripe details'
                            : 'Connect with Stripe'}
                      </button>
                    </div>

                    <label className="mt-4 flex items-start gap-3">
                      <input
                        type="checkbox"
                        data-testid="payout-enabled"
                        checked={payoutForm.enabled}
                        disabled={payoutForm.stripeTransfersStatus !== 'active'}
                        onChange={(e) =>
                          setPayoutForm({ ...payoutForm, enabled: e.target.checked })
                        }
                        className="mt-1 rounded border-slate-300 dark:border-slate-500 disabled:opacity-50"
                      />
                      <span className="text-sm text-slate-700 dark:text-slate-100">
                        Enable payment collection and automatic payouts
                        {payoutForm.stripeTransfersStatus !== 'active' && (
                          <span className="block text-xs text-slate-500 mt-0.5">
                            Finish Stripe onboarding before enabling
                          </span>
                        )}
                      </span>
                    </label>

                    {payoutForm.enabled && (
                      <div className="mt-4 ml-7 space-y-4">
                        <label className="flex items-start gap-2 text-sm">
                          <input
                            type="checkbox"
                            data-testid="payout-consent"
                            checked={payoutForm.consentAccepted}
                            onChange={(e) =>
                              setPayoutForm({ ...payoutForm, consentAccepted: e.target.checked })
                            }
                            className="mt-1 rounded"
                          />
                          <span>
                            I agree to the{' '}
                            <a
                              href="/legal/payment-collection-terms"
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-primary-600 hover:underline"
                            >
                              Payment Collection Terms
                            </a>{' '}
                            (v{PAYMENT_COLLECTION_TERMS_VERSION})
                          </span>
                        </label>

                        <div>
                          <label className="block text-sm font-medium text-slate-700 dark:text-slate-200">
                            Account holder name (optional)
                          </label>
                          <input
                            type="text"
                            value={payoutForm.accountHolderName}
                            onChange={(e) =>
                              setPayoutForm({ ...payoutForm, accountHolderName: e.target.value })
                            }
                            className="mt-1 input-field w-full max-w-md"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  <div>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                      Payment collection at sign
                    </h3>
                    <p className="mt-1 text-sm text-slate-500 dark:text-slate-300">
                      After a client signs, offer secure Stripe Checkout to collect engagement fees
                      immediately.
                    </p>
                    <label className="mt-4 flex items-start gap-3">
                      <input
                        type="checkbox"
                        data-testid="collect-payment-at-sign"
                        checked={paymentForm.collectPaymentAtSign}
                        disabled={!payoutForm.enabled}
                        onChange={(e) =>
                          setPaymentForm({ ...paymentForm, collectPaymentAtSign: e.target.checked })
                        }
                        className="mt-1 rounded border-slate-300 dark:border-slate-500 disabled:opacity-50"
                      />
                      <span>
                        <span className="text-sm font-semibold text-slate-700 dark:text-slate-100">
                          Collect payment after signing
                        </span>
                        <span className="block text-xs text-slate-500 dark:text-slate-300 mt-0.5">
                          {payoutForm.enabled
                            ? 'Clients complete payment authorisation and Stripe Checkout after acceptance'
                            : 'Enable Receive Payments Through Engage first'}
                        </span>
                      </span>
                    </label>

                    {/* Reachable when the setting was written outside this form
                        (ops script, API). The toggle is disabled, so without
                        this the practice sees "collect at sign" on, no payments
                        arriving, and nothing explaining why. */}
                    {paymentForm.collectPaymentAtSign && !payoutForm.enabled && (
                      <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 dark:border-amber-500/40 dark:bg-amber-500/10">
                        <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                          No payments are being collected
                        </p>
                        <p className="mt-1 text-xs text-amber-800 dark:text-amber-200/90">
                          Collect payment after signing is switched on, but this practice has no
                          connected Stripe account, so Engage cannot take money from clients.
                          Accepted proposals will keep showing as unpaid. Either connect an account
                          above, or record payments you collect yourself from the collection board.
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                <button
                  onClick={handleSaveVat}
                  disabled={isSaving === 'billing'}
                  className="btn-primary"
                >
                  {isSaving === 'billing' ? 'Saving…' : 'Save billing settings'}
                </button>

                {/* MTD explainer - how clauses appear in generated letters */}
                <div className="pt-6 border-t border-slate-200 dark:border-slate-700">
                  <div className="flex items-start gap-3">
                    <SparklesIcon className="h-5 w-5 text-primary-600 dark:text-primary-400 shrink-0 mt-0.5" />
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Making Tax Digital (MTD) in proposals
                      </h3>
                      <div className="mt-2 space-y-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        <p>
                          When a client&apos;s MTD ITSA status is <strong>mandatory</strong> or{' '}
                          <strong>required from 2026/2027</strong>, Engage&apos;s regulatory fit
                          engine flags proposals that lack MTD wording.
                        </p>
                        <p>
                          MTD clauses appear in two places: as a dedicated{' '}
                          <strong>MTD ITSA service line</strong> in the fee schedule, and/or within
                          the <strong>engagement letter terms</strong> that Clara drafts when you
                          generate or stream a cover letter. The standard block covers digital
                          record-keeping, quarterly updates, and end-of-period statements.
                        </p>
                        <p>
                          Use the <strong>5-minute proposal wizard</strong> or proposal builder -
                          Clara will suggest MTD services for eligible clients. You can review and
                          accept each section before it is applied; nothing is overwritten without
                          your approval.
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Regulatory alerts for live proposals appear on the dashboard and via{' '}
                          <code className="text-primary-600 dark:text-primary-400">
                            /api/ai/regulatory-alerts
                          </code>
                          .
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TEMPLATES & TERMS TAB */}
          {activeTab === 'templates' && (
            <div className="space-y-6">
              {/* Proposal defaults */}
              <div className="glass-tile overflow-hidden">
                <div className="px-8 py-5 border-b border-slate-200 dark:border-slate-700 bg-white/40 dark:bg-slate-800/30">
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                    Proposal defaults
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-300">
                    Default expiry and renewal reminder timing for new proposals
                  </p>
                </div>
                <div className="p-6 space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                        Default proposal validity (days)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={365}
                        value={communicationsForm.proposals.defaultExpiryDays}
                        onChange={(e) =>
                          setCommunicationsForm({
                            ...communicationsForm,
                            proposals: {
                              ...communicationsForm.proposals,
                              defaultExpiryDays: Number(e.target.value) || 30,
                            },
                          })
                        }
                        className="mt-1 input-field w-full"
                      />
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-300">
                        Pre-fills the &quot;valid until&quot; date when creating a proposal
                      </p>
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                        Default payment terms (days)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={90}
                        value={communicationsForm.proposals.defaultPaymentTermsDays ?? 7}
                        onChange={(e) =>
                          setCommunicationsForm({
                            ...communicationsForm,
                            proposals: {
                              ...communicationsForm.proposals,
                              defaultPaymentTermsDays: Number(e.target.value) || 7,
                            },
                          })
                        }
                        className="mt-1 input-field w-full"
                      />
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-300">
                        Invoices are payable within this many days (shown on proposals and
                        engagement letters)
                      </p>
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                        Renewal / expiry reminder (days before)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={90}
                        value={communicationsForm.proposals.renewalReminderDays}
                        onChange={(e) =>
                          setCommunicationsForm({
                            ...communicationsForm,
                            proposals: {
                              ...communicationsForm.proposals,
                              renewalReminderDays: Number(e.target.value) || 30,
                            },
                          })
                        }
                        className="mt-1 input-field w-full"
                      />
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-300">
                        Email reminders before proposal expiry or annual renewal
                      </p>
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                        Cancellation notice (days)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={365}
                        value={communicationsForm.proposals.cancellationNoticeDays ?? 30}
                        onChange={(e) =>
                          setCommunicationsForm({
                            ...communicationsForm,
                            proposals: {
                              ...communicationsForm.proposals,
                              cancellationNoticeDays: Number(e.target.value) || 30,
                            },
                          })
                        }
                        className="mt-1 input-field w-full"
                      />
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-300">
                        Written notice required to terminate the engagement (shown in terms)
                      </p>
                    </div>
                  </div>

                  <div className="pt-4 border-t border-slate-200 dark:border-slate-700">
                    <label className="flex items-start gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={communicationsForm.proposals.benchmarksOptIn}
                        onChange={(e) =>
                          setCommunicationsForm({
                            ...communicationsForm,
                            proposals: {
                              ...communicationsForm.proposals,
                              benchmarksOptIn: e.target.checked,
                            },
                          })
                        }
                        className="mt-1 h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-200"
                      />
                      <span>
                        <span className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                          Share anonymised fee data to see benchmarks
                        </span>
                        <span className="block text-xs text-slate-500 dark:text-slate-300 mt-1">
                          Contribute anonymised proposal line fees to cross-practice percentile
                          bands shown in the proposal builder. No client or firm identifiers are
                          shared. Categories with fewer than five contributing practices are
                          withheld.
                        </span>
                      </span>
                    </label>
                  </div>

                  <div className="pt-4 border-t border-slate-200 dark:border-slate-700">
                    <ComingSoonCallout
                      title="Require AML clearance before sending"
                      testId="aml-send-gate-coming-soon"
                    >
                      Partner AML checks are paused while we review Credas. You can still record
                      your own checks on the client. This send-gate will return when a provider is
                      live.
                    </ComingSoonCallout>
                  </div>

                  <div className="pt-4 border-t border-slate-200 dark:border-slate-700 flex flex-wrap gap-3">
                    <button
                      onClick={() => handleSaveCommunications('proposalDefaults')}
                      disabled={isSaving === 'communications'}
                      className="btn-primary"
                    >
                      {isSaving === 'communications' ? 'Saving...' : 'Save proposal defaults'}
                    </button>
                  </div>
                </div>
              </div>

              <div className="glass-tile overflow-hidden">
                <div className="px-8 py-5 border-b border-slate-200 dark:border-slate-700 bg-white/40 dark:bg-slate-800/30">
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                    Proposal templates
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-300 mt-1">
                    Pre-made service bundles with fixed fees - start proposals in seconds.
                  </p>
                </div>
                <div className="p-6">
                  <Link to="/templates" className="btn-primary inline-flex items-center gap-2">
                    <RectangleStackIcon className="h-5 w-5" />
                    Open proposal templates
                  </Link>
                  <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                    Create, edit, and use templates from the Templates page in the left sidebar
                    under Proposals.
                  </p>
                </div>
              </div>

              <div className="glass-tile overflow-hidden">
                <div className="p-6">
                  <CoverLetterTemplatesManager />
                </div>
              </div>

              <ProposalTermsSettings
                proposals={{
                  defaultPaymentTermsDays:
                    communicationsForm.proposals.defaultPaymentTermsDays ?? 7,
                  cancellationNoticeDays: communicationsForm.proposals.cancellationNoticeDays ?? 30,
                  termsSource: communicationsForm.proposals.termsSource ?? 'engage_default',
                  customTerms: communicationsForm.proposals.customTerms ?? null,
                }}
                onChange={(patch) =>
                  setCommunicationsForm({
                    ...communicationsForm,
                    proposals: { ...communicationsForm.proposals, ...patch },
                  })
                }
                onSave={() => handleSaveCommunications('terms')}
                isSaving={isSaving === 'communications'}
              />
            </div>
          )}

          {/* TEAM TAB */}
          {activeTab === 'team' && (
            <div className="glass-tile">
              <div className="px-8 py-5 border-b border-slate-200 dark:border-slate-700 bg-white/40 dark:bg-slate-800/30 flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                    Team Members
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-300">
                    Manage users and their permissions
                  </p>
                </div>
                <button onClick={() => setShowAddUserModal(true)} className="btn-primary text-sm">
                  Add User
                </button>
              </div>
              <div className="divide-y divide-slate-200">
                {isLoading ? (
                  <div className="p-8 text-center text-slate-500 dark:text-slate-300">
                    Loading...
                  </div>
                ) : users.length === 0 ? (
                  <div className="p-8 text-center text-slate-500 dark:text-slate-300">
                    No users found
                  </div>
                ) : (
                  users.map((u) => (
                    <div
                      key={u.id}
                      className="p-6 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors rounded-lg"
                    >
                      <div className="flex items-center">
                        <div className="h-10 w-10 rounded-full bg-primary-100 flex items-center justify-center">
                          <span className="text-primary-700 font-medium">
                            {u.firstName?.[0]}
                            {u.lastName?.[0]}
                          </span>
                        </div>
                        <div className="ml-4">
                          <p className="text-sm font-medium text-slate-900">
                            {u.firstName} {u.lastName}
                            {u.id === user?.id && (
                              <span className="ml-2 text-xs text-primary-600 dark:text-primary-400">
                                (You)
                              </span>
                            )}
                          </p>
                          <p className="text-sm text-slate-500 dark:text-slate-300">{u.email}</p>
                          <div className="flex flex-wrap items-center gap-2 mt-1">
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-slate-100 text-slate-800 dark:bg-slate-700 dark:text-slate-200">
                              {formatTeamRole(u.role)}
                            </span>
                            {u.jobTitle?.trim() && (
                              <span className="text-xs text-slate-500 dark:text-slate-400">
                                {u.jobTitle}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <button
                          onClick={() => openEditUser(u)}
                          className="text-primary-600 hover:text-primary-800 text-sm font-medium"
                        >
                          Edit
                        </button>
                        {u.id !== user?.id && (
                          <button
                            onClick={() => handleDeleteUser(u.id)}
                            className="text-red-600 hover:text-red-800 text-sm"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* AUTOMATION / TOUCHPOINTS TAB */}
          {activeTab === 'automation' && <AutomationTab />}

          {/* FIRM GROUP TAB - only shown once the tenant is confirmed to be in one */}
          {activeTab === 'firm-group' && (
            <div className="glass-tile overflow-hidden">
              <div className="px-8 py-5 border-b border-slate-200 dark:border-slate-700 bg-white/40 dark:bg-slate-800/30">
                <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Firm group</h2>
                <p className="text-sm text-slate-500 dark:text-slate-300">
                  Link practices across offices - owner practice admins manage membership
                </p>
              </div>
              <div className="p-6">
                <FirmGroupSettings />
              </div>
            </div>
          )}
        </div>
      </div>

      {showAddUserModal &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6 bg-black/50">
            <div
              role="dialog"
              aria-modal="true"
              className="bg-white dark:bg-slate-900 rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 sm:p-8"
            >
              <h3 className="text-xl font-semibold text-slate-900 dark:text-white mb-6">
                Add team member
              </h3>
              <div className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                      First name
                    </label>
                    <input
                      type="text"
                      value={newUserForm.firstName}
                      onChange={(e) =>
                        setNewUserForm({ ...newUserForm, firstName: e.target.value })
                      }
                      className="mt-1 input-field w-full"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                      Last name
                    </label>
                    <input
                      type="text"
                      value={newUserForm.lastName}
                      onChange={(e) => setNewUserForm({ ...newUserForm, lastName: e.target.value })}
                      className="mt-1 input-field w-full"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                      Contact number
                    </label>
                    <input
                      type="tel"
                      value={newUserForm.phone}
                      onChange={(e) => setNewUserForm({ ...newUserForm, phone: e.target.value })}
                      className="mt-1 input-field w-full"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                      Job title
                    </label>
                    <input
                      type="text"
                      value={newUserForm.jobTitle}
                      onChange={(e) => setNewUserForm({ ...newUserForm, jobTitle: e.target.value })}
                      className="mt-1 input-field w-full"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                    Email
                  </label>
                  <input
                    type="email"
                    value={newUserForm.email}
                    onChange={(e) => setNewUserForm({ ...newUserForm, email: e.target.value })}
                    className="mt-1 input-field w-full"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                    Role
                  </label>
                  <select
                    value={newUserForm.role}
                    onChange={(e) => setNewUserForm({ ...newUserForm, role: e.target.value })}
                    className="mt-1 input-field w-full"
                  >
                    {user?.role === 'ADMIN' && <option value="ADMIN">Admin</option>}
                    <option value="PARTNER">Partner</option>
                    <option value="MD">Managing Director</option>
                    <option value="MANAGER">Manager</option>
                    <option value="SENIOR">Senior</option>
                    <option value="JUNIOR">Junior</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                    Temporary password
                  </label>
                  <input
                    type="password"
                    value={newUserForm.password}
                    onChange={(e) => setNewUserForm({ ...newUserForm, password: e.target.value })}
                    className="mt-1 input-field w-full"
                    placeholder="Min 12 characters with complexity"
                  />
                  <div className="mt-2 grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {[
                      { test: newUserForm.password.length >= 12, label: '12+ characters' },
                      { test: /[A-Z]/.test(newUserForm.password), label: 'Uppercase' },
                      { test: /[a-z]/.test(newUserForm.password), label: 'Lowercase' },
                      { test: /[0-9]/.test(newUserForm.password), label: 'Number' },
                      { test: /[^A-Za-z0-9]/.test(newUserForm.password), label: 'Special char' },
                    ].map((req, i) => (
                      <div key={i} className="flex items-center text-xs">
                        <span
                          className={`mr-1.5 ${req.test ? 'text-green-500' : 'text-slate-400'}`}
                        >
                          {req.test ? '✓' : '○'}
                        </span>
                        <span className={req.test ? 'text-green-700' : 'text-slate-500'}>
                          {req.label}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              <div className="mt-8 flex flex-col-reverse sm:flex-row gap-3 sm:justify-end border-t border-slate-200 dark:border-slate-700 pt-6">
                <button
                  onClick={() => setShowAddUserModal(false)}
                  className="btn-secondary sm:min-w-[120px]"
                >
                  Cancel
                </button>
                <button
                  onClick={handleCreateUser}
                  disabled={isSaving === 'team'}
                  className="btn-primary sm:min-w-[140px]"
                >
                  {isSaving === 'team' ? 'Adding…' : 'Add user'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {showEditUserModal &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6 bg-black/50">
            <div
              role="dialog"
              aria-modal="true"
              className="bg-white dark:bg-slate-900 rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 sm:p-8"
            >
              <h3 className="text-xl font-semibold text-slate-900 dark:text-white mb-6">
                Edit team member
              </h3>
              <div className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                      First name
                    </label>
                    <input
                      type="text"
                      value={editUserForm.firstName}
                      onChange={(e) =>
                        setEditUserForm({ ...editUserForm, firstName: e.target.value })
                      }
                      className="mt-1 input-field w-full"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                      Last name
                    </label>
                    <input
                      type="text"
                      value={editUserForm.lastName}
                      onChange={(e) =>
                        setEditUserForm({ ...editUserForm, lastName: e.target.value })
                      }
                      className="mt-1 input-field w-full"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                      Contact number
                    </label>
                    <input
                      type="tel"
                      value={editUserForm.phone}
                      onChange={(e) => setEditUserForm({ ...editUserForm, phone: e.target.value })}
                      className="mt-1 input-field w-full"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                      Job title
                    </label>
                    <input
                      type="text"
                      value={editUserForm.jobTitle}
                      onChange={(e) =>
                        setEditUserForm({ ...editUserForm, jobTitle: e.target.value })
                      }
                      className="mt-1 input-field w-full"
                      placeholder="e.g. Director, Partner"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                    Email
                  </label>
                  <input
                    type="email"
                    value={editUserForm.email}
                    onChange={(e) => setEditUserForm({ ...editUserForm, email: e.target.value })}
                    className="mt-1 input-field w-full"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 dark:text-slate-100">
                    Role
                  </label>
                  <select
                    value={editUserForm.role}
                    onChange={(e) => setEditUserForm({ ...editUserForm, role: e.target.value })}
                    className="mt-1 input-field w-full"
                  >
                    {editUserForm.role === 'ADMIN' && <option value="ADMIN">Admin</option>}
                    <option value="PARTNER">Partner</option>
                    <option value="MD">Managing Director</option>
                    <option value="MANAGER">Manager</option>
                    <option value="SENIOR">Senior</option>
                    <option value="JUNIOR">Junior</option>
                  </select>
                </div>
              </div>
              <div className="mt-8 flex flex-col-reverse sm:flex-row gap-3 sm:justify-end border-t border-slate-200 dark:border-slate-700 pt-6">
                <button
                  onClick={() => {
                    setShowEditUserModal(false);
                    setEditingUserId(null);
                  }}
                  className="btn-secondary sm:min-w-[120px]"
                >
                  Cancel
                </button>
                <button
                  onClick={handleUpdateUser}
                  disabled={isSaving === 'team'}
                  className="btn-primary sm:min-w-[140px]"
                >
                  {isSaving === 'team' ? 'Saving…' : 'Save changes'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

// --- Automation / Touchpoint Admin UI ---
const LIFECYCLE_STAGES = [
  'PROPOSAL_ACCEPTED',
  'AML_PENDING',
  'AML_COMPLETE',
  'ENGAGEMENT_LETTER_SENT',
  'ENGAGEMENT_LETTER_SIGNED',
  'INFO_REQUESTED',
  'INFO_RECEIVED',
  'ONBOARDING_SETUP',
  'KICKOFF_SENT',
  'MILESTONE_CHECK_IN',
  'SATISFACTION_CHECK',
  'ONGOING',
  'ANNUAL_REVIEW',
] as const;

const STAGE_LABELS: Record<(typeof LIFECYCLE_STAGES)[number], string> = {
  PROPOSAL_ACCEPTED: 'Proposal accepted - welcome',
  AML_PENDING: 'AML verification pending',
  AML_COMPLETE: 'AML complete - thank you',
  ENGAGEMENT_LETTER_SENT: 'Engagement letter sent',
  ENGAGEMENT_LETTER_SIGNED: 'Engagement letter signed',
  INFO_REQUESTED: 'Information requested',
  INFO_RECEIVED: 'Information received',
  ONBOARDING_SETUP: 'Onboarding setup',
  KICKOFF_SENT: 'Kick-off welcome',
  MILESTONE_CHECK_IN: 'Milestone check-in',
  SATISFACTION_CHECK: 'Satisfaction check',
  ONGOING: 'Ongoing relationship',
  ANNUAL_REVIEW: 'Annual review',
};

function AutomationTab() {
  const [templates, setTemplates] = useState<any[]>([]);
  const [approvals, setApprovals] = useState<any[]>([]);
  const [automationSettings, setAutomationSettings] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState({
    subject: '',
    body: '',
    tone: 'WARM',
    isMarketing: false,
    isActive: true,
  });
  const [restoring, setRestoring] = useState(false);

  const previewHtml = useMemo(() => {
    const merged = (form.body || 'Your message body...')
      .replace(/\{\{client_name\}\}/g, 'Acme Ltd')
      .replace(/\{\{contact_name\}\}/g, 'Jane Smith')
      .replace(/\{\{practice_name\}\}/g, 'Your Practice')
      .replace(/\{\{next_step\}\}/g, 'Please upload your last 3 months of bank statements')
      .replace(/\{\{due_date\}\}/g, '28 June 2026');
    return DOMPurify.sanitize(merged, {
      ALLOWED_TAGS: [
        'p',
        'br',
        'strong',
        'em',
        'b',
        'i',
        'u',
        'ul',
        'ol',
        'li',
        'a',
        'span',
        'div',
      ],
      ALLOWED_ATTR: ['href', 'target', 'rel', 'class'],
    });
  }, [form.body]);

  const loadData = async () => {
    setLoading(true);
    try {
      const [tRes, aRes, sRes] = await Promise.all([
        apiClient.getTouchpointTemplates(),
        apiClient.getTouchpointApprovals(),
        apiClient.getAutomationSettings(),
      ]);
      setTemplates((tRes as any).data || []);
      setApprovals((aRes as any).data || []);
      setAutomationSettings((sRes as any).data || null);
    } catch (e) {
      // handled by interceptor
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const openEditor = (stage: string) => {
    const existing = templates.find((t: any) => t.stage === stage);
    setEditing({ stage, ...existing });
    setForm({
      subject: existing?.subject || '',
      body: existing?.body || '',
      tone: existing?.tone || 'WARM',
      isMarketing: !!existing?.isMarketing,
      isActive: existing?.isActive !== false,
    });
  };

  const saveTemplate = async () => {
    if (!editing) return;
    try {
      await apiClient.upsertTouchpointTemplate(editing.stage, form);
      toast.success('Template saved');
      setEditing(null);
      await loadData();
    } catch (e) {
      toast.error('Could not save template');
    }
  };

  const approve = async (id: string) => {
    try {
      await apiClient.approveTouchpoint(id);
      toast.success('Approved and sent');
      await loadData();
    } catch (e) {
      toast.error('Approval could not complete');
    }
  };

  const runEngine = async () => {
    try {
      await apiClient.runTouchpointEngine();
      toast.success('Engine run triggered');
      await loadData();
    } catch (e) {
      toast.error('Could not run engine');
    }
  };

  const restoreStageDefault = async () => {
    if (!editing?.stage) return;
    if (
      !confirm('Restore Engage default wording for this stage? Your current text will be replaced.')
    ) {
      return;
    }
    setRestoring(true);
    try {
      const res = (await apiClient.restoreTouchpointDefault(editing.stage)) as any;
      if (res.success && res.data) {
        setForm({
          subject: res.data.subject || '',
          body: res.data.body || '',
          tone: res.data.tone || 'WARM',
          isMarketing: !!res.data.isMarketing,
          isActive: res.data.isActive !== false,
        });
        toast.success('Restored Engage default wording');
        await loadData();
      }
    } catch {
      toast.error('Could not restore default wording');
    } finally {
      setRestoring(false);
    }
  };

  const restoreAllDefaults = async () => {
    if (
      !confirm(
        'Restore Engage default wording for all stages? Custom edits on every stage will be replaced.'
      )
    ) {
      return;
    }
    setRestoring(true);
    try {
      await apiClient.seedTouchpointDefaults(true);
      toast.success('All stages restored to Engage defaults');
      setEditing(null);
      await loadData();
    } catch {
      toast.error('Could not restore defaults');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Beautiful intro explaining the value */}
      <div className="glass-tile p-6 bg-gradient-to-br from-primary-50/60 to-white dark:from-primary-950/30 dark:to-slate-900 border border-primary-100 dark:border-primary-900">
        <div className="flex items-start gap-4">
          <div className="mt-1 p-3 rounded-2xl bg-white/80 dark:bg-slate-800 shadow-sm">
            <SparklesIcon className="h-6 w-6 text-primary-600 dark:text-primary-400" />
          </div>
          <div className="flex-1">
            <h2 className="text-xl font-semibold">Automated Client Touchpoints</h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-300 max-w-prose">
              Once a proposal is accepted, Engage automatically sends warm, timely messages at every
              stage - welcome, AML chase, engagement letters, info requests, milestone reminders,
              and annual reviews. You stay in control with per-stage templates, human approval
              gates, and the ability to pause any client.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button onClick={runEngine} className="btn-primary text-sm px-4 py-1.5">
                Run engine now
              </button>
            </div>
            {automationSettings?.emailFollowUp && (
              <p className="mt-3 text-xs text-slate-500 dark:text-slate-300">
                Email follow-up: {automationSettings.emailFollowUp.enabled ? 'enabled' : 'disabled'}
                {automationSettings.proposalExpiry?.defaultExpiryDays
                  ? ` · Default proposal expiry ${automationSettings.proposalExpiry.defaultExpiryDays} days`
                  : ''}
              </p>
            )}
          </div>
        </div>
      </div>

      <div className="glass-tile p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
          <div>
            <h3 className="text-lg font-semibold">Stage Templates &amp; Controls</h3>
            <p className="text-sm text-slate-500 dark:text-slate-300">
              Every lifecycle stage ships with warm, UK English copy designed to reassure clients.
              Toggle stages on or off and customise wording to match your voice.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void restoreAllDefaults()}
              disabled={restoring || loading}
              className="btn-secondary text-sm"
            >
              Restore all Engage defaults
            </button>
            <button
              type="button"
              onClick={runEngine}
              className="btn-secondary text-sm hidden sm:block"
            >
              Run engine now
            </button>
          </div>
        </div>

        {/* Templates / Global Toggles */}
        <div className="mt-4">
          <h3 className="font-medium mb-2">Stage Templates &amp; Toggles</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {LIFECYCLE_STAGES.map((stage) => {
              const t = templates.find((x: any) => x.stage === stage);
              const isOn = t ? t.isActive : true;
              return (
                <div
                  key={stage}
                  className={`group rounded-2xl border p-4 transition-all hover:shadow-sm flex flex-col justify-between
                    ${
                      isOn
                        ? 'border-emerald-200 bg-white dark:bg-slate-900/60 dark:border-emerald-900'
                        : 'border-slate-200 bg-slate-50/60 dark:bg-slate-900/40 opacity-90'
                    }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-semibold text-sm tracking-tight leading-snug">
                        {STAGE_LABELS[stage]}
                      </div>
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full font-medium shrink-0 ${isOn ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40' : 'bg-slate-200 text-slate-600 dark:bg-slate-800'}`}
                      >
                        {isOn ? 'ON' : 'PAUSED'}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-slate-500 dark:text-slate-300 line-clamp-2">
                      {t?.subject || 'Engage default - loading…'}
                    </div>
                  </div>

                  <div className="mt-4 flex items-center gap-2">
                    <button
                      onClick={() => openEditor(stage)}
                      className="flex-1 btn-secondary text-xs py-1.5 group-hover:border-primary-300"
                    >
                      Edit template
                    </button>
                    <label className="flex items-center gap-1.5 text-xs cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={isOn}
                        onChange={async () => {
                          const payload = t ? { ...t, isActive: !t.isActive } : { isActive: false };
                          await apiClient.upsertTouchpointTemplate(stage, payload);
                          loadData();
                        }}
                        className="accent-primary-600"
                      />
                      <span className="text-slate-500 dark:text-slate-300">Active</span>
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Approval Queue - more beautiful & actionable */}
      <div className="glass-tile p-6">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="font-semibold">Human Approval Queue</h3>
            <p className="text-xs text-slate-500 dark:text-slate-300">
              Touchpoints that require your sign-off before sending
            </p>
          </div>
          {approvals.length > 0 && (
            <span className="text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 dark:bg-amber-900/40">
              {approvals.length} pending
            </span>
          )}
        </div>

        {approvals.length === 0 && (
          <div className="text-center py-8 text-sm text-slate-500 border border-dashed rounded-2xl">
            No touchpoints waiting for approval right now. Beautiful.
          </div>
        )}

        <div className="space-y-3">
          {approvals.map((a: any) => (
            <div
              key={a.id}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-slate-700 p-4 hover:bg-slate-50/50 dark:hover:bg-slate-800/40 transition"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-sm">{a.stage?.replace(/_/g, ' ')}</span>
                  <span className="text-xs text-slate-400 dark:text-slate-500">•</span>
                  <span className="text-sm text-slate-700 dark:text-slate-200 truncate">
                    {a.client?.name}
                  </span>
                </div>
                {a.template?.subject && (
                  <div className="text-xs text-slate-500 dark:text-slate-300 mt-0.5 truncate">
                    “{a.template.subject}”
                  </div>
                )}
                {a.scheduledFor && (
                  <div className="text-[10px] text-slate-400 dark:text-slate-500 mt-1">
                    Scheduled: {new Date(a.scheduledFor).toLocaleDateString('en-GB')}
                  </div>
                )}
              </div>
              <button
                onClick={() => approve(a.id)}
                className="btn-primary text-xs whitespace-nowrap self-start sm:self-auto"
              >
                Approve &amp; Send
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Template Editor Modal */}
      {editing && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="glass-tile w-full max-w-2xl p-6 rounded-2xl">
            <h3 className="text-lg font-semibold mb-1">
              Edit template -{' '}
              {STAGE_LABELS[editing.stage as (typeof LIFECYCLE_STAGES)[number]] || editing.stage}
            </h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 mb-4">
              Clients receive this email when they reach this stage. Keep the tone warm and clear.
            </p>

            <div className="space-y-4">
              <input
                className="input-field w-full"
                placeholder="Subject"
                value={form.subject}
                onChange={(e) => setForm({ ...form, subject: e.target.value })}
              />
              <textarea
                className="input-field w-full h-48 font-mono text-sm"
                placeholder="Body (HTML allowed). Example: Hi {{contact_name}}, thank you for choosing {{practice_name}}. Next: {{next_step}} by {{due_date}}."
                value={form.body}
                onChange={(e) => setForm({ ...form, body: e.target.value })}
              />
              <div className="flex gap-4">
                <select
                  className="input-field"
                  value={form.tone}
                  onChange={(e) => setForm({ ...form, tone: e.target.value })}
                >
                  <option value="WARM">Warm</option>
                  <option value="NEUTRAL">Neutral</option>
                  <option value="URGENT">Urgent</option>
                </select>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.isMarketing}
                    onChange={(e) => setForm({ ...form, isMarketing: e.target.checked })}
                  />{' '}
                  Marketing (requires consent)
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.isActive}
                    onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                  />{' '}
                  Active
                </label>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap justify-between gap-3">
              <button
                type="button"
                onClick={() => void restoreStageDefault()}
                disabled={restoring}
                className="btn-secondary text-sm"
              >
                Restore Engage default wording
              </button>
              <div className="flex gap-3">
                <button type="button" onClick={() => setEditing(null)} className="btn-secondary">
                  Cancel
                </button>
                <button type="button" onClick={saveTemplate} className="btn-primary">
                  Save template
                </button>
              </div>
            </div>
            {/* Live-ish preview + merge tags */}
            <div className="mt-4 grid grid-cols-1 lg:grid-cols-5 gap-4">
              <div className="lg:col-span-3">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-300 mb-1">
                  Preview (example data)
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-700 dark:bg-slate-900 dark:text-slate-200">
                  <div className="font-medium mb-1">
                    {form.subject || 'Subject line will appear here'}
                  </div>
                  <div dangerouslySetInnerHTML={{ __html: previewHtml }} />
                </div>
              </div>
              <div className="lg:col-span-2">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-300 mb-1">
                  Merge tags
                </div>
                <div className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 rounded-xl p-3">
                  <div>
                    <code>{'{{client_name}}'}</code> - company
                  </div>
                  <div>
                    <code>{'{{contact_name}}'}</code> - person
                  </div>
                  <div>
                    <code>{'{{practice_name}}'}</code> - your firm
                  </div>
                  <div>
                    <code>{'{{next_step}}'}</code> - recommended action
                  </div>
                  <div>
                    <code>{'{{due_date}}'}</code> - when relevant
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default Settings;
