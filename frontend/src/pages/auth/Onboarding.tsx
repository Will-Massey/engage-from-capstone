import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { strongPasswordSchema } from '../../utils/passwordPolicy';
import { CheckIcon } from '@heroicons/react/24/solid';
import { EnvelopeIcon, SparklesIcon } from '@heroicons/react/24/outline';
import { apiClient } from '../../utils/api';
import { useAuthStore } from '../../stores/authStore';
import { readFirstTouchAttribution } from '../../utils/signupAttribution';
import { AI_COPILOT } from '../../config/aiCopilot';
import toast from 'react-hot-toast';

const CLARA_ONBOARDING_KEY = 'engage-clara-onboarding';

export type ClaraOnboardingProfile = {
  practiceSize: string;
  clientTypes: string[];
  mtdStatus: string;
};

const onboardingSchema = z.object({
  subdomain: z
    .string()
    .min(3, 'Subdomain must be at least 3 characters')
    .max(30, 'Subdomain must be at most 30 characters')
    .regex(/^[a-z0-9-]+$/, 'Only lowercase letters, numbers, and hyphens'),
  name: z.string().min(1, 'Practice name is required'),
  adminEmail: z.string().email('Please enter a valid email'),
  adminFirstName: z.string().min(1, 'First name is required'),
  adminLastName: z.string().min(1, 'Last name is required'),
  adminPassword: strongPasswordSchema,
});

type OnboardingForm = z.infer<typeof onboardingSchema>;

const steps = [
  { id: 1, name: 'Practice Details' },
  { id: 2, name: `Meet ${AI_COPILOT.name}` },
  { id: 3, name: 'Admin Account' },
  { id: 4, name: 'Review' },
];

const PRACTICE_SIZES = [
  { value: 'solo', label: 'Solo practitioner' },
  { value: '2-5', label: '2–5 people' },
  { value: '6-20', label: '6–20 people' },
  { value: '20+', label: '20+ people' },
];

const CLIENT_TYPES = [
  { value: 'limited', label: 'Limited companies' },
  { value: 'sole_trader', label: 'Sole traders' },
  { value: 'partnership', label: 'Partnerships' },
  { value: 'mixed', label: 'Mixed client base' },
];

const MTD_OPTIONS = [
  { value: 'compliant', label: 'Most clients are MTD-ready' },
  { value: 'preparing', label: 'Preparing clients for MTD' },
  { value: 'not_started', label: 'MTD planning not started yet' },
];

const HEARD_ABOUT_OPTIONS = [
  { value: 'chatgpt', label: 'ChatGPT' },
  { value: 'google_ai', label: 'Google AI answer' },
  { value: 'perplexity', label: 'Perplexity' },
  { value: 'claude', label: 'Claude' },
  { value: 'copilot', label: 'Copilot' },
  { value: 'google_search', label: 'Google search' },
  { value: 'linkedin', label: 'LinkedIn' },
  { value: 'recommendation', label: 'Recommendation' },
  { value: 'other', label: 'Other' },
];

async function persistClaraProfile(profile: ClaraOnboardingProfile) {
  localStorage.setItem(CLARA_ONBOARDING_KEY, JSON.stringify(profile));
  try {
    await apiClient.updateTenantSettings({ claraOnboarding: profile });
  } catch {
    // Tenant settings API may not accept claraOnboarding yet - localStorage is the fallback
  }
}

const Onboarding = () => {
  const navigate = useNavigate();
  const { setSession } = useAuthStore();
  const [currentStep, setCurrentStep] = useState(1);
  const [isLoading, setIsLoading] = useState(false);
  const [subdomainAvailable, setSubdomainAvailable] = useState<boolean | null>(null);
  const [verificationEmail, setVerificationEmail] = useState('');
  const [isResending, setIsResending] = useState(false);
  const [claraProfile, setClaraProfile] = useState<ClaraOnboardingProfile>({
    practiceSize: '',
    clientTypes: [],
    mtdStatus: '',
  });
  const [heardAbout, setHeardAbout] = useState('');
  const [heardAboutOther, setHeardAboutOther] = useState('');
  const [clientEmailMode, setClientEmailMode] = useState<
    'fully_automated' | 'approve_before_sending' | ''
  >('');

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors },
    trigger,
  } = useForm<OnboardingForm>({
    resolver: zodResolver(onboardingSchema),
    mode: 'onChange',
  });

  const watchSubdomain = watch('subdomain');

  const checkSubdomain = async () => {
    if (!watchSubdomain || watchSubdomain.length < 3) return;

    try {
      const response = (await apiClient.checkSubdomain(watchSubdomain)) as any;
      setSubdomainAvailable(response.data.available);
    } catch (error) {
      setSubdomainAvailable(false);
    }
  };

  const toggleClientType = (value: string) => {
    setClaraProfile((prev) => {
      const next = prev.clientTypes.includes(value)
        ? prev.clientTypes.filter((t) => t !== value)
        : [...prev.clientTypes, value];
      return { ...prev, clientTypes: next };
    });
  };

  const onSubmit = async (data: OnboardingForm) => {
    setIsLoading(true);
    try {
      const attribution = readFirstTouchAttribution();
      const response = (await apiClient.createTenant({
        subdomain: data.subdomain,
        name: data.name,
        adminEmail: data.adminEmail,
        adminFirstName: data.adminFirstName,
        adminLastName: data.adminLastName,
        adminPassword: data.adminPassword,
        ...(heardAbout ? { heardAbout } : {}),
        ...(heardAbout === 'other' && heardAboutOther.trim()
          ? { heardAboutOther: heardAboutOther.trim() }
          : {}),
        ...(attribution.utmSource ? { utmSource: attribution.utmSource } : {}),
        ...(attribution.utmMedium ? { utmMedium: attribution.utmMedium } : {}),
        ...(attribution.utmCampaign ? { utmCampaign: attribution.utmCampaign } : {}),
        ...(attribution.referrer ? { signupReferrer: attribution.referrer } : {}),
        clientEmailMode: clientEmailMode || 'fully_automated',
      })) as any;

      if (response.success) {
        if (response.data.requiresVerification) {
          // No session yet - the Clara profile stays in localStorage (written in
          // step 2) and is persisted to tenant settings after first sign-in.
          setVerificationEmail(response.data.email || data.adminEmail);
          toast.success('Account created! Check your email to verify your address.');
          return;
        }

        // Legacy authenticated-signup path (backend without verification gate)
        setSession(response.data.user, response.data.tenant);
        if (claraProfile.practiceSize && claraProfile.mtdStatus) {
          await persistClaraProfile(claraProfile);
        }
        toast.success(
          `Welcome to Capstone Engage! ${AI_COPILOT.name} will tailor proposals to your practice.`
        );
        navigate('/');
      }
    } catch (error) {
      // Error handled by API interceptor
    } finally {
      setIsLoading(false);
    }
  };

  const nextStep = async () => {
    let fieldsToValidate: (keyof OnboardingForm)[] = [];

    if (currentStep === 1) {
      fieldsToValidate = ['subdomain', 'name'];
      if (!clientEmailMode) {
        toast.error('Please choose how client emails should be sent', {
          id: 'client-email-mode-required',
        });
        return;
      }
    } else if (currentStep === 2) {
      if (!claraProfile.practiceSize) {
        toast.error('Please tell us your practice size');
        return;
      }
      if (!claraProfile.clientTypes.length) {
        toast.error('Please select at least one client type');
        return;
      }
      if (!claraProfile.mtdStatus) {
        toast.error('Please tell us your MTD status');
        return;
      }
      localStorage.setItem(CLARA_ONBOARDING_KEY, JSON.stringify(claraProfile));
      setCurrentStep(currentStep + 1);
      return;
    } else if (currentStep === 3) {
      fieldsToValidate = ['adminEmail', 'adminFirstName', 'adminLastName', 'adminPassword'];
    }

    const isValid = await trigger(fieldsToValidate);
    if (isValid) {
      setCurrentStep(currentStep + 1);
    }
  };

  const prevStep = () => {
    setCurrentStep(currentStep - 1);
  };

  const handleResendVerification = async () => {
    setIsResending(true);
    try {
      await apiClient.resendVerification(verificationEmail);
      toast.success('If an account exists for that email, a new verification link has been sent.');
    } catch {
      toast.error('Could not resend the verification email. Please try again.');
    } finally {
      setIsResending(false);
    }
  };

  if (verificationEmail) {
    return (
      <div className="text-center space-y-6" data-testid="verify-email-panel">
        <div className="flex justify-center">
          <div className="w-16 h-16 bg-primary-100 rounded-full flex items-center justify-center">
            <EnvelopeIcon className="w-8 h-8 text-primary-600" />
          </div>
        </div>

        <div>
          <h2 className="text-2xl font-bold text-slate-900">Check your email</h2>
          <p className="mt-2 text-slate-700">
            We&apos;ve sent a verification link to{' '}
            <span className="font-medium">{verificationEmail}</span>. Follow it to verify your
            address, then sign in to your new practice.
          </p>
          <p className="mt-2 text-sm text-slate-500">The link is valid for 24 hours.</p>
        </div>

        <button
          type="button"
          onClick={handleResendVerification}
          disabled={isResending}
          className="w-full btn-primary py-2.5"
        >
          {isResending ? 'Sending...' : 'Resend verification email'}
        </button>

        <p className="text-sm text-slate-700">
          Already verified?{' '}
          <Link to="/login" className="font-medium text-primary-600 hover:text-primary-500">
            Sign in
          </Link>
        </p>
      </div>
    );
  }

  return (
    <div>
      <h2 className="text-2xl font-bold text-slate-900 mb-2">Create your account</h2>
      <p className="text-slate-700 mb-6">Get started with your 7-day free trial</p>

      {/* Progress steps */}
      <div className="mb-8 overflow-x-auto">
        <div className="flex items-center justify-between min-w-[520px]">
          {steps.map((step, index) => (
            <div key={step.id} className="flex items-center">
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium ${
                  currentStep > step.id
                    ? 'bg-primary-600 text-white'
                    : currentStep === step.id
                      ? step.id === 2
                        ? 'bg-primary-100 text-primary-700 border-2 border-primary-600'
                        : 'bg-primary-100 text-primary-700 border-2 border-primary-600'
                      : 'bg-slate-100 text-slate-600'
                }`}
              >
                {currentStep > step.id ? <CheckIcon className="w-5 h-5" /> : step.id}
              </div>
              <span
                className={`ml-2 text-sm font-medium whitespace-nowrap ${
                  currentStep >= step.id ? 'text-slate-900' : 'text-slate-600'
                }`}
              >
                {step.name}
              </span>
              {index < steps.length - 1 && <div className="w-8 h-0.5 mx-2 bg-slate-200" />}
            </div>
          ))}
        </div>
      </div>

      <form onSubmit={handleSubmit(onSubmit)}>
        {/* Step 1: Practice Details */}
        {currentStep === 1 && (
          <div className="space-y-6 animate-fade-in">
            <div>
              <label className="block text-sm font-medium text-slate-800">Practice Name</label>
              <input
                {...register('name')}
                className="mt-1 input-field"
                placeholder="e.g., Smith & Associates"
              />
              {errors.name && <p className="mt-1 text-sm text-red-600">{errors.name.message}</p>}
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-800">Subdomain</label>
              <div className="mt-1 flex rounded-lg shadow-sm">
                <input
                  {...register('subdomain')}
                  onBlur={checkSubdomain}
                  className="flex-1 rounded-l-lg border-r-0 input-field"
                  placeholder="your-practice"
                />
                <span className="inline-flex items-center px-3 rounded-r-lg border border-l-0 border-slate-300 bg-slate-50 text-slate-600 text-sm">
                  .engage.capstonesoftware.co.uk
                </span>
              </div>
              {errors.subdomain && (
                <p className="mt-1 text-sm text-red-600">{errors.subdomain.message}</p>
              )}
              {subdomainAvailable === true && (
                <p className="mt-1 text-sm text-green-600">✓ Subdomain available</p>
              )}
              {subdomainAvailable === false && (
                <p className="mt-1 text-sm text-red-600">✗ Subdomain already taken</p>
              )}
            </div>

            <fieldset className="space-y-3" aria-required="true">
              <legend className="text-sm font-medium text-slate-800">
                Client emails <span className="text-red-600">*</span>
              </legend>
              <p className="text-xs text-slate-500">
                Required. You can change this later in Settings.
              </p>
              <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-3 cursor-pointer">
                <input
                  type="radio"
                  name="clientEmailMode"
                  checked={clientEmailMode === 'fully_automated'}
                  onChange={() => setClientEmailMode('fully_automated')}
                  className="mt-1"
                />
                <span>
                  <span className="block text-sm font-semibold text-slate-900">
                    Fully automated
                  </span>
                  <span className="block text-xs text-slate-600">
                    Send automatic client emails as soon as they are due.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-3 cursor-pointer">
                <input
                  type="radio"
                  name="clientEmailMode"
                  checked={clientEmailMode === 'approve_before_sending'}
                  onChange={() => setClientEmailMode('approve_before_sending')}
                  className="mt-1"
                />
                <span>
                  <span className="block text-sm font-semibold text-slate-900">
                    Approve before sending
                  </span>
                  <span className="block text-xs text-slate-600">
                    Hold automatic client emails until a firm owner or admin approves or rejects
                    each one.
                  </span>
                </span>
              </label>
            </fieldset>

            <button type="button" onClick={nextStep} className="w-full btn-primary py-2.5">
              Continue
            </button>
          </div>
        )}

        {/* Step 2: Clara onboarding questions */}
        {currentStep === 2 && (
          <div className="space-y-6 animate-fade-in">
            <div className="rounded-2xl border border-primary-200 bg-gradient-to-br from-primary-50 to-white p-5">
              <div className="flex items-start gap-3 mb-4">
                <div className="p-2 rounded-xl bg-primary-500/15 border border-primary-400/25">
                  <SparklesIcon className="h-6 w-6 text-primary-600" />
                </div>
                <div>
                  <h3 className="font-semibold text-slate-900">Hi, I&apos;m {AI_COPILOT.name}</h3>
                  <p className="text-sm text-slate-600 mt-1">
                    Three quick questions help me suggest the right services, tone, and MTD wording
                    for your practice.
                  </p>
                </div>
              </div>

              <div className="space-y-5">
                <div>
                  <p className="text-sm font-medium text-slate-800 mb-2">
                    How large is your practice?
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {PRACTICE_SIZES.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setClaraProfile((p) => ({ ...p, practiceSize: opt.value }))}
                        className={`text-left rounded-xl border p-3 text-sm transition-all ${
                          claraProfile.practiceSize === opt.value
                            ? 'border-primary-500 bg-primary-50 text-primary-900 ring-2 ring-primary-500/30'
                            : 'border-slate-200 hover:border-primary-300 bg-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="text-sm font-medium text-slate-800 mb-2">
                    Who are your typical clients?
                  </p>
                  <p className="text-xs text-slate-500 mb-2">Select all that apply</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {CLIENT_TYPES.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => toggleClientType(opt.value)}
                        className={`text-left rounded-xl border p-3 text-sm transition-all ${
                          claraProfile.clientTypes.includes(opt.value)
                            ? 'border-primary-500 bg-primary-50 text-primary-900 ring-2 ring-primary-500/30'
                            : 'border-slate-200 hover:border-primary-300 bg-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="text-sm font-medium text-slate-800 mb-2">
                    Making Tax Digital (MTD) for ITSA
                  </p>
                  <div className="space-y-2">
                    {MTD_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setClaraProfile((p) => ({ ...p, mtdStatus: opt.value }))}
                        className={`w-full text-left rounded-xl border p-3 text-sm transition-all ${
                          claraProfile.mtdStatus === opt.value
                            ? 'border-primary-500 bg-primary-50 text-primary-900 ring-2 ring-primary-500/30'
                            : 'border-slate-200 hover:border-primary-300 bg-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex space-x-3">
              <button type="button" onClick={prevStep} className="flex-1 btn-secondary py-2.5">
                Back
              </button>
              <button type="button" onClick={nextStep} className="flex-1 btn-primary py-2.5">
                Continue with {AI_COPILOT.shortName}
              </button>
            </div>
          </div>
        )}

        {/* Step 3: Admin Account */}
        {currentStep === 3 && (
          <div className="space-y-6 animate-fade-in">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-800">First Name</label>
                <input {...register('adminFirstName')} className="mt-1 input-field" />
                {errors.adminFirstName && (
                  <p className="mt-1 text-sm text-red-600">{errors.adminFirstName.message}</p>
                )}
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-800">Last Name</label>
                <input {...register('adminLastName')} className="mt-1 input-field" />
                {errors.adminLastName && (
                  <p className="mt-1 text-sm text-red-600">{errors.adminLastName.message}</p>
                )}
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-800">Email Address</label>
              <input {...register('adminEmail')} type="email" className="mt-1 input-field" />
              {errors.adminEmail && (
                <p className="mt-1 text-sm text-red-600">{errors.adminEmail.message}</p>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-800">Password</label>
              <input {...register('adminPassword')} type="password" className="mt-1 input-field" />
              {errors.adminPassword && (
                <p className="mt-1 text-sm text-red-600">{errors.adminPassword.message}</p>
              )}
            </div>

            <fieldset>
              <legend className="text-sm font-medium text-slate-800">
                Where did you hear about us?{' '}
                <span className="font-normal text-slate-500">(optional)</span>
              </legend>
              <div className="mt-2 space-y-2">
                {HEARD_ABOUT_OPTIONS.map((option) => (
                  <label
                    key={option.value}
                    className="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-2.5 text-sm text-slate-800 cursor-pointer"
                  >
                    <input
                      type="radio"
                      name="heardAbout"
                      value={option.value}
                      checked={heardAbout === option.value}
                      onChange={() => setHeardAbout(option.value)}
                      className="h-4 w-4 text-primary-600 border-slate-300"
                    />
                    {option.label}
                  </label>
                ))}
              </div>
              {heardAbout ? (
                <button
                  type="button"
                  onClick={() => {
                    setHeardAbout('');
                    setHeardAboutOther('');
                  }}
                  className="mt-2 text-sm text-slate-600 underline"
                >
                  Clear
                </button>
              ) : null}
            </fieldset>

            {heardAbout === 'other' ? (
              <div>
                <label
                  htmlFor="heard-about-other"
                  className="block text-sm font-medium text-slate-800"
                >
                  Where was that? <span className="font-normal text-slate-500">(optional)</span>
                </label>
                <input
                  id="heard-about-other"
                  value={heardAboutOther}
                  onChange={(event) => setHeardAboutOther(event.target.value)}
                  maxLength={200}
                  className="mt-1 input-field"
                  placeholder="Optional"
                />
              </div>
            ) : null}

            <div className="flex space-x-3">
              <button type="button" onClick={prevStep} className="flex-1 btn-secondary py-2.5">
                Back
              </button>
              <button type="button" onClick={nextStep} className="flex-1 btn-primary py-2.5">
                Continue
              </button>
            </div>
          </div>
        )}

        {/* Step 4: Review */}
        {currentStep === 4 && (
          <div className="space-y-6 animate-fade-in">
            <div className="bg-gray-50 rounded-lg p-4 space-y-3">
              <div>
                <span className="text-sm text-slate-600">Practice:</span>
                <p className="font-medium">{watch('name')}</p>
              </div>
              <div>
                <span className="text-sm text-slate-600">Subdomain:</span>
                <p className="font-medium">{watch('subdomain')}.engage.capstonesoftware.co.uk</p>
              </div>
              <div>
                <span className="text-sm text-slate-600">Admin:</span>
                <p className="font-medium">
                  {watch('adminFirstName')} {watch('adminLastName')} ({watch('adminEmail')})
                </p>
              </div>
              <div>
                <span className="text-sm text-slate-600">Client emails:</span>
                <p className="font-medium">
                  {clientEmailMode === 'approve_before_sending'
                    ? 'Approve before sending'
                    : 'Fully automated'}
                </p>
              </div>
              <div className="pt-2 border-t border-slate-200">
                <span className="text-sm text-slate-600">{AI_COPILOT.name} profile:</span>
                <p className="text-sm font-medium mt-1">
                  {PRACTICE_SIZES.find((s) => s.value === claraProfile.practiceSize)?.label} ·{' '}
                  {claraProfile.clientTypes
                    .map((t) => CLIENT_TYPES.find((c) => c.value === t)?.label)
                    .filter(Boolean)
                    .join(', ')}{' '}
                  · {MTD_OPTIONS.find((m) => m.value === claraProfile.mtdStatus)?.label}
                </p>
              </div>
            </div>

            <div className="flex items-start">
              <input
                type="checkbox"
                required
                className="mt-1 h-4 w-4 text-primary-600 border-slate-300 rounded"
              />
              <label className="ml-2 text-sm text-slate-700">
                I agree to the{' '}
                <a href="#" className="text-primary-600 hover:text-primary-500">
                  Terms of Service
                </a>{' '}
                and{' '}
                <a href="#" className="text-primary-600 hover:text-primary-500">
                  Privacy Policy
                </a>
              </label>
            </div>

            <div className="flex space-x-3">
              <button type="button" onClick={prevStep} className="flex-1 btn-secondary py-2.5">
                Back
              </button>
              <button type="submit" disabled={isLoading} className="flex-1 btn-primary py-2.5">
                {isLoading ? 'Creating Account...' : 'Create Account'}
              </button>
            </div>
          </div>
        )}
      </form>
    </div>
  );
};

export default Onboarding;
