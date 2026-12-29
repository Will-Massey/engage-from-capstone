import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { BrandLogo } from '../BrandLogo';
import { DEFAULT_BRAND_LOGO_CLASS } from '../../../utils/brandLogo';

describe('BrandLogo', () => {
  it('crops the default portrait mark to a readable square without using h-16 w-auto', () => {
    const html = renderToStaticMarkup(
      <BrandLogo className="h-16 w-auto max-w-[12rem] object-contain object-left" />
    );

    expect(html).toContain('data-brand-logo="default"');
    expect(html).toContain(DEFAULT_BRAND_LOGO_CLASS);
    expect(html).not.toContain('h-16 w-auto');
    expect(DEFAULT_BRAND_LOGO_CLASS).toContain('object-cover');
    expect(DEFAULT_BRAND_LOGO_CLASS).toContain('h-28');
    expect(DEFAULT_BRAND_LOGO_CLASS).toContain('w-28');
  });

  it('keeps tenant-uploaded logos on the caller size classes', () => {
    const html = renderToStaticMarkup(
      <BrandLogo
        tenantLogo="https://cdn.example.test/practice-logo.png"
        className="h-16 w-auto max-w-[12rem] object-contain object-left"
      />
    );

    expect(html).toContain('data-brand-logo="tenant"');
    expect(html).toContain('h-16 w-auto max-w-[12rem] object-contain object-left');
    expect(html).toContain('https://cdn.example.test/practice-logo.png');
    expect(html).not.toContain('object-cover');
  });
});
