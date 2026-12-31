/**
 * Agency proposal templates. Service names must match ukAgencyServices exactly.
 */
import type { ProposalTemplatePackageDef } from './ukProposalTemplatePackages.js';

export function getAgencyProposalTemplatePackages(): ProposalTemplatePackageDef[] {
  return [
    {
      name: 'Fixed-price project',
      description: 'One-off brand, design and website project with a fixed fee',
      title: 'Fixed-price project proposal',
      targetEntityType: 'LIMITED_COMPANY',
      serviceNames: ['Brand identity project', 'Design project', 'Website build project'],
      coverLetterSnippet:
        'We are pleased to set out a fixed fee for this project, covering brand, design and website delivery as described below.',
    },
    {
      name: 'Monthly retainer',
      description: 'Monthly marketing retainer with SEO, content and paid media',
      title: 'Monthly retainer proposal',
      targetEntityType: 'LIMITED_COMPANY',
      serviceNames: [
        'Monthly marketing retainer',
        'SEO retainer',
        'Content creation retainer',
        'Paid media management',
      ],
      coverLetterSnippet:
        'This proposal sets out a monthly retainer covering marketing support, SEO, content and paid media management.',
    },
    {
      name: 'Website build',
      description: 'Fixed-price website design and build',
      title: 'Website build proposal',
      targetEntityType: 'LIMITED_COMPANY',
      serviceNames: ['Website build project'],
      coverLetterSnippet:
        'We are pleased to set out our fees for designing and building your website.',
    },
    {
      name: 'Brand and design project',
      description: 'Fixed-price brand identity and campaign design',
      title: 'Brand and design proposal',
      targetEntityType: 'LIMITED_COMPANY',
      serviceNames: ['Brand identity project', 'Design project'],
      coverLetterSnippet: 'This proposal covers brand identity and design work for your business.',
    },
    {
      name: 'SEO and content retainer',
      description: 'Monthly SEO and content support',
      title: 'SEO and content proposal',
      targetEntityType: 'LIMITED_COMPANY',
      serviceNames: ['SEO retainer', 'Content creation retainer'],
      coverLetterSnippet:
        'We are pleased to set out our monthly fees for SEO and content creation.',
    },
    {
      name: 'Paid media retainer',
      description: 'Monthly paid media management. Advertising spend is separate.',
      title: 'Paid media proposal',
      targetEntityType: 'LIMITED_COMPANY',
      serviceNames: ['Paid media management'],
      coverLetterSnippet:
        'This proposal covers management of your paid media campaigns. Advertising spend is paid separately to the platforms.',
    },
    {
      name: 'Hourly support',
      description: 'Hourly design, marketing or technical support',
      title: 'Hourly support proposal',
      targetEntityType: 'LIMITED_COMPANY',
      serviceNames: ['Hourly support'],
      coverLetterSnippet:
        'We are pleased to set out our hourly rate for support work as described below.',
    },
    {
      name: 'Day rate consultancy',
      description: 'Consultancy charged at an agreed day rate',
      title: 'Day rate consultancy proposal',
      targetEntityType: 'LIMITED_COMPANY',
      serviceNames: ['Day rate consultancy'],
      coverLetterSnippet:
        'This proposal sets out our day rate for the consultancy work described below.',
    },
    {
      name: 'Website care plan',
      description: 'Monthly website updates and small changes',
      title: 'Website care plan proposal',
      targetEntityType: 'LIMITED_COMPANY',
      serviceNames: ['Website care plan'],
      coverLetterSnippet:
        'We are pleased to set out our monthly fee for looking after your website.',
    },
  ];
}

export function getAgencyProposalTemplatePackageCount(): number {
  return getAgencyProposalTemplatePackages().length;
}
