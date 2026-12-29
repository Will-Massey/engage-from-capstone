import { Link } from 'react-router-dom';
import {
  UserGroupIcon,
  SparklesIcon,
  CurrencyPoundIcon,
  BuildingOffice2Icon,
} from '@heroicons/react/24/outline';
import { BrandLogo } from '../components/ui/BrandLogo';

const benefits = [
  {
    icon: CurrencyPoundIcon,
    title: 'Referral partnership',
    body: 'Refer practices that subscribe to Solo (£29 a month + VAT) or Practice (£59 a month + VAT). Commission is agreed with Capstone; this page does not quote a rate.',
    tone: 'mint' as const,
  },
  {
    icon: SparklesIcon,
    title: 'Co-branded onboarding',
    body: 'Ask Capstone about putting your logo on the client journey, including the portal and proposal links.',
    tone: 'sky' as const,
  },
  {
    icon: BuildingOffice2Icon,
    title: 'Agency sub-accounts',
    body: 'Manage more than one practice from a parent account, with consolidated reporting where that is enabled for your firm.',
    tone: 'violet' as const,
  },
  {
    icon: UserGroupIcon,
    title: 'Published plans',
    body: 'Solo is £29 a month + VAT. Practice is £59 a month + VAT for the whole team. Trials last 7 days, with no card required to start.',
    tone: 'amber' as const,
  },
];

export default function PartnerProgramme() {
  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-6 pb-12">
      <header className="metal-tile metal-tile--mint p-6">
        <span className="metal-specular" aria-hidden />
        <div className="relative z-[1] flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="metal-kicker">Partners</p>
            <h1 className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">
              Partner programme
            </h1>
            <p className="mt-2 max-w-lg text-sm text-slate-600 dark:text-slate-300">
              Refer practices, agree a partnership with Capstone, and co-brand the Engage journey.
              Independent of TaxCalc distribution.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link to="/switch-from-engager" className="btn-primary text-sm">
                Partner battle card
              </Link>
              <Link to="/trust" className="btn-secondary text-sm">
                Trust pack
              </Link>
              <Link to="/value-packaging" className="btn-secondary text-sm">
                Value packaging
              </Link>
              <Link to="/proposals/wizard" className="btn-ghost text-sm">
                Demo: proposal wizard
              </Link>
            </div>
          </div>
          <BrandLogo className="h-20 w-auto object-contain" />
        </div>
      </header>

      <div className="grid gap-3 sm:grid-cols-2">
        {benefits.map((b) => (
          <div key={b.title} className={`metal-tile metal-tile--${b.tone} p-5`}>
            <span className="metal-specular" aria-hidden />
            <div className="relative z-[1]">
              <b.icon className="h-8 w-8 text-emerald-600 dark:text-emerald-400" />
              <h2 className="mt-3 font-semibold text-slate-900 dark:text-white">{b.title}</h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{b.body}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="metal-tile flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
        <span className="metal-specular" aria-hidden />
        <div className="relative z-[1]">
          <h2 className="font-semibold text-slate-900 dark:text-white">Ready to partner?</h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            Contact Capstone to register as a referral partner or agency reseller.
          </p>
        </div>
        <a
          href="mailto:hello@capstonesoftware.co.uk?subject=Engage%20Partner%20Programme"
          className="btn-accent relative z-[1] text-center"
        >
          Get in touch
        </a>
      </div>

      <p className="text-center text-sm text-slate-500">
        Switching a firm off Engager?{' '}
        <Link
          to="/switch-from-engager"
          className="text-emerald-700 hover:underline dark:text-emerald-400"
        >
          Open the battle card &amp; ROI tool
        </Link>
        {' · '}
        <Link
          to="/clients/import"
          className="text-emerald-700 hover:underline dark:text-emerald-400"
        >
          Import their clients
        </Link>
      </p>
    </div>
  );
}
