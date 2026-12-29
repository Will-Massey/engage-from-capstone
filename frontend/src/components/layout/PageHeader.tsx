import { Link } from 'react-router-dom';
import { ChevronRightIcon, ArrowLeftIcon } from '@heroicons/react/24/outline';

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

interface PageHeaderProps {
  title?: string;
  description?: string;
  breadcrumbs?: BreadcrumbItem[];
  backTo?: { label: string; href: string };
  actions?: React.ReactNode;
}

const PageHeader = ({ title, description, breadcrumbs, backTo, actions }: PageHeaderProps) => {
  const showCrumbs = breadcrumbs && breadcrumbs.length > 1;
  const showTitleBlock = Boolean(title || description || backTo || actions);
  if (!showCrumbs && !showTitleBlock) return null;

  return (
    <header className="space-y-1.5 pb-0.5">
      {showCrumbs && (
        <nav
          aria-label="Breadcrumb"
          className="flex flex-wrap items-center gap-1 text-xs sm:text-sm"
        >
          {breadcrumbs!.map((crumb, index) => {
            const isLast = index === breadcrumbs!.length - 1;
            return (
              <span
                key={`${crumb.label}-${index}`}
                className="inline-flex items-center gap-1 whitespace-nowrap"
              >
                {index > 0 && (
                  <ChevronRightIcon
                    className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500 shrink-0"
                    aria-hidden
                  />
                )}
                {crumb.href && !isLast ? (
                  <Link
                    to={crumb.href}
                    className="text-slate-500 hover:text-emerald-600 dark:text-slate-400 dark:hover:text-emerald-400 transition-colors"
                  >
                    {crumb.label}
                  </Link>
                ) : (
                  <span
                    className={
                      isLast
                        ? 'font-medium text-slate-700 dark:text-slate-200'
                        : 'text-slate-500 dark:text-slate-400'
                    }
                    aria-current={isLast ? 'page' : undefined}
                  >
                    {crumb.label}
                  </span>
                )}
              </span>
            );
          })}
        </nav>
      )}

      {showTitleBlock && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            {backTo && (
              <Link
                to={backTo.href}
                className="inline-flex min-h-9 items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-emerald-600 dark:text-slate-400 dark:hover:text-emerald-400 mb-1.5 transition-colors"
              >
                <ArrowLeftIcon className="h-4 w-4" aria-hidden />
                {backTo.label}
              </Link>
            )}
            {title && (
              <h1 className="text-xl sm:text-[1.65rem] font-semibold tracking-tight">{title}</h1>
            )}
            {description && (
              <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400 max-w-2xl leading-relaxed">
                {description}
              </p>
            )}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
        </div>
      )}
    </header>
  );
};

export default PageHeader;
