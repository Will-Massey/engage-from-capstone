import zlib from 'zlib';
import PDFGenerator from '../pdfGenerator';

jest.mock('../../config/database.js', () => ({ prisma: {} }));

/**
 * Text positions from a PDFKit file. y is the text matrix y after PDFKit's
 * flip: a larger y is higher on the page. Overlapping rows therefore have
 * nearly the same y.
 */
interface PdfLine {
  text: string;
  x: number;
  y: number;
  size: number;
}

interface PdfPage {
  lines: PdfLine[];
  /** Header rule, in PDFKit's top-down y. Null when the page has no full-width rule. */
  dividerY: number | null;
}

function nextStream(pdf: Buffer, from: number): number {
  const streamMark = Buffer.from('stream');
  let pos = from;
  while (pos < pdf.length) {
    const start = pdf.indexOf(streamMark, pos);
    if (start < 0) return -1;
    // "endstream" contains "stream". Only a real stream keyword counts.
    const tailOfEnd = start >= 3 && pdf.subarray(start - 3, start).toString('latin1') === 'end';
    if (!tailOfEnd) return start;
    pos = start + streamMark.length;
  }
  return -1;
}

function inflatedTextStreams(pdf: Buffer): Buffer[] {
  const out: Buffer[] = [];
  let from = 0;
  const endMark = Buffer.from('endstream');
  while (from < pdf.length) {
    const start = nextStream(pdf, from);
    if (start < 0) break;
    const header = pdf.subarray(Math.max(0, start - 120), start).toString('latin1');
    let dataStart = start + 'stream'.length;
    if (pdf[dataStart] === 0x0d && pdf[dataStart + 1] === 0x0a) dataStart += 2;
    else if (pdf[dataStart] === 0x0a) dataStart += 1;
    else {
      from = start + 'stream'.length;
      continue;
    }
    const lengthMatch = header.match(/\/Length (\d+)/);
    if (!header.includes('FlateDecode') || !lengthMatch) {
      const end = pdf.indexOf(endMark, dataStart);
      from = end < 0 ? dataStart : end + endMark.length;
      continue;
    }
    const length = Number(lengthMatch[1]);
    try {
      const decoded = zlib.inflateSync(pdf.subarray(dataStart, dataStart + length));
      if (decoded.includes(Buffer.from('BT'))) out.push(decoded);
    } catch {
      // not a text stream
    }
    from = dataStart + length;
  }
  return out;
}

function decodeHexText(body: string): string {
  let text = '';
  const hex = /<([0-9A-Fa-f]*)>/g;
  let match: RegExpExecArray | null;
  while ((match = hex.exec(body))) {
    const digits = match[1];
    for (let i = 0; i + 1 < digits.length; i += 2) {
      text += String.fromCharCode(parseInt(digits.slice(i, i + 2), 16));
    }
  }
  return text.replace(/\s+/g, ' ').trim();
}

function readPages(pdf: Buffer): PdfPage[] {
  return inflatedTextStreams(pdf).map((stream) => {
    const src = stream.toString('latin1');
    const lines: PdfLine[] = [];
    const blocks = /BT([\s\S]*?)ET/g;
    let block: RegExpExecArray | null;
    while ((block = blocks.exec(src))) {
      const body = block[1];
      const positioned = body.match(/1 0 0 1 ([-0-9.]+) ([-0-9.]+) Tm/);
      const font = body.match(/\/F\d+ ([0-9.]+) Tf/);
      const text = decodeHexText(body);
      if (!positioned || !text) continue;
      lines.push({
        text,
        x: Number(positioned[1]),
        y: Number(positioned[2]),
        size: font ? Number(font[1]) : 0,
      });
    }
    const rule = src.match(/50 ([-0-9.]+) m\s+550 \1 l/);
    return { lines, dividerY: rule ? Number(rule[1]) : null };
  });
}

function coverPage(pdf: Buffer): PdfPage {
  const cover = readPages(pdf).find((page) =>
    page.lines.some((item) => item.text.includes('PREPARED FOR'))
  );
  if (!cover) throw new Error('cover page not found');
  return cover;
}

function line(page: PdfPage, includes: string): PdfLine {
  const found = page.lines.find((item) => item.text.includes(includes));
  if (!found) throw new Error(`missing line containing "${includes}"`);
  return found;
}

function linesMatching(page: PdfPage, pattern: RegExp): PdfLine[] {
  return page.lines.filter((item) => pattern.test(item.text));
}

function lowest(items: PdfLine[]): PdfLine {
  return items.reduce((a, b) => (a.y < b.y ? a : b));
}

/** PDFKit y of the bottom of a glyph box, from the flipped text-matrix y. */
function boxBottom(item: PdfLine): number {
  const ascender = 0.718 * item.size;
  const lineBox = 1.156 * item.size;
  return 792 - item.y - ascender + lineBox;
}

const issued = new Date('2026-12-14T12:00:00.000Z');

function service(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Annual accounts',
    description: 'Statutory accounts for the year.',
    quantity: 1,
    unitPrice: 200,
    displayPrice: 200,
    billingFrequency: 'MONTHLY',
    total: 200,
    lineTotal: 200,
    vatRate: 20,
    vatAmount: 40,
    grossTotal: 240,
    frequency: 'MONTHLY',
    ...overrides,
  };
}

function proposal(overrides: Record<string, unknown> = {}) {
  const client = {
    name: 'Example Trading Ltd',
    companyType: 'LIMITED_COMPANY',
    contactEmail: 'sam@example.co.uk',
    contactPhone: '01234 567890',
    contactName: 'Sam Example',
    address: {
      line1: '23 Example Street',
      city: 'Daventry',
      postcode: 'NN11 4AA',
    },
    ...(overrides.client as object),
  };
  const createdBy = {
    firstName: 'Alex',
    lastName: 'Example',
    email: 'alex@example.co.uk',
    jobTitle: 'Partner',
    role: 'PARTNER',
    ...(overrides.createdBy as object),
  };
  const tenant = {
    name: 'Example & Co',
    settings: {},
    ...(overrides.tenant as object),
  };
  return {
    id: 'example-proposal',
    reference: 'EX-2026-014',
    title: 'Accounts and tax proposal',
    status: 'DRAFT',
    validUntil: new Date('2027-01-31T12:00:00.000Z'),
    quoteDate: issued,
    subtotal: 2400,
    discountAmount: 0,
    vatAmount: 480,
    total: 2880,
    paymentTerms: 'Payable within 14 days of the invoice date',
    paymentFrequency: 'MONTHLY',
    coverLetter: '',
    createdAt: issued,
    services: [service()],
    ...overrides,
    client,
    createdBy,
    tenant,
  };
}

describe('proposal PDF layout flow', () => {
  it('draws a wrapped company name above the street, not on top of it', async () => {
    const pdf = await PDFGenerator.renderProposal(
      proposal({
        client: {
          name: 'EXAMPLE ALTERATIONS AND DRY CLEANERS LTD',
          contactName: 'Sam Example',
          contactEmail: 'sam@example.co.uk',
          contactPhone: '',
          address: {
            line1: '23 Example Street',
            city: 'Daventry',
            postcode: 'NN11 4AA',
          },
        },
      }) as any
    );
    const cover = coverPage(pdf);
    const companyLines = linesMatching(cover, /EXAMPLE|ALTERATIONS|CLEANERS/);
    const street = line(cover, '23 Example Street');
    expect(companyLines.length).toBeGreaterThan(1);
    expect(street.y).toBeLessThan(lowest(companyLines).y - 8);
    expect(line(cover, 'Daventry').y).toBeLessThan(street.y - 8);
    expect(line(cover, 'sam@example.co.uk').y).toBeLessThan(line(cover, 'Daventry').y - 8);
  });

  it('draws a wrapped address above the town, and a wrapped job title above the email', async () => {
    const pdf = await PDFGenerator.renderProposal(
      proposal({
        client: {
          address: {
            line1: 'Flat 4, Example House, 23 Example Street, beside the old market',
            line2: '',
            city: 'Daventry',
            postcode: 'NN11 4AA',
          },
        },
        createdBy: {
          jobTitle: 'Head of Tax, Audit, Payroll and Corporate Finance Advisory Services',
        },
      }) as any
    );
    const cover = coverPage(pdf);
    const addressLines = linesMatching(cover, /Flat 4|old market|Example House/);
    expect(addressLines.length).toBeGreaterThan(1);
    expect(line(cover, 'Daventry').y).toBeLessThan(lowest(addressLines).y - 8);

    const titleLines = linesMatching(cover, /Head of Tax|Advisory Services/);
    expect(titleLines.length).toBeGreaterThan(1);
    expect(line(cover, 'alex@example.co.uk').y).toBeLessThan(lowest(titleLines).y - 8);
  });

  it('leaves no blank row when contact, address line and email are missing', async () => {
    const pdf = await PDFGenerator.renderProposal(
      proposal({
        client: {
          name: 'Example Trading Ltd',
          contactName: '   ',
          contactEmail: '',
          contactPhone: '',
          address: {
            line1: '23 Example Street',
            line2: '   ',
            city: 'Daventry',
            postcode: 'NN11 4AA',
          },
        },
      }) as any
    );
    const cover = coverPage(pdf);
    const street = line(cover, '23 Example Street');
    const town = line(cover, 'Daventry');
    const company = line(cover, 'Example Trading Ltd');
    expect(street.y).toBeLessThan(company.y - 8);
    // One step between street and town. A reserved blank line would be about twice that.
    const gap = street.y - town.y;
    expect(gap).toBeGreaterThan(8);
    expect(gap).toBeLessThan(20);
    expect(cover.lines.some((item) => item.text.includes('sam@example.co.uk'))).toBe(false);
    expect(cover.lines.some((item) => item.text.includes('01234'))).toBe(false);
    expect(cover.lines.some((item) => item.text.includes('Sam'))).toBe(false);
  });

  it('keeps a wrapped fee name, description and due date clear of the next fee', async () => {
    const pdf = await PDFGenerator.renderProposal(
      proposal({
        services: [
          service({
            name: 'Preparation of the statutory annual accounts, corporation tax computation and related filings',
            description:
              'We prepare the accounts from the records in your workbook, then file the return with HMRC and send you the workings.',
            billingFrequency: 'ONE_TIME',
            frequency: 'ONE_TIME',
            oneOffDueDate: '2027-03-31',
          }),
          service({
            name: 'Payroll',
            description: '',
            billingFrequency: 'MONTHLY',
            frequency: 'MONTHLY',
          }),
        ],
      }) as any
    );
    const page = readPages(pdf).find((item) =>
      item.lines.some((row) => row.text.includes('Payroll'))
    );
    if (!page) throw new Error('services page not found');
    const nameLines = linesMatching(page, /statutory annual accounts|related filings/);
    const descriptionLines = linesMatching(page, /workbook|workings/);
    const due = line(page, 'Due:');
    const payroll = line(page, 'Payroll');
    expect(nameLines.length).toBeGreaterThan(1);
    expect(descriptionLines.length).toBeGreaterThan(1);
    expect(lowest(descriptionLines).y).toBeLessThan(lowest(nameLines).y - 4);
    expect(due.y).toBeLessThan(lowest(descriptionLines).y - 4);
    expect(payroll.y).toBeLessThan(due.y - 4);
  });

  it('keeps a wrapped quarterly total clear of the next total', async () => {
    const pdf = await PDFGenerator.renderProposal(
      proposal({
        total: 1235067.89,
        vatAmount: 205844.65,
        services: [
          service({
            name: 'Quarterly management accounts',
            billingFrequency: 'QUARTERLY',
            frequency: 'QUARTERLY',
            grossTotal: 1234567.89,
            lineTotal: 1028806.58,
          }),
          service({
            name: 'Company formation',
            billingFrequency: 'ONE_TIME',
            frequency: 'ONE_TIME',
            grossTotal: 500,
            lineTotal: 416.67,
          }),
        ],
      }) as any
    );
    const page = readPages(pdf).find((item) =>
      item.lines.some((row) => row.text.includes('Quarterly Total'))
    );
    if (!page) throw new Error('totals block not found');
    const quarterly = line(page, 'Quarterly Total');
    const valueLines = page.lines.filter(
      (item) => item.x > 450 && item.y <= quarterly.y + 1 && item.y > quarterly.y - 18
    );
    const following = line(page, 'One-Time Fees');
    expect(valueLines.length).toBeGreaterThan(1);
    expect(following.y).toBeLessThan(lowest(valueLines).y - 4);
  });

  it('places a wrapped title and a long practice name clear of the lines around them', async () => {
    const pdf = await PDFGenerator.renderProposal(
      proposal({
        title:
          'Accounts, corporation tax, payroll and advisory proposal for Example Alterations and Dry Cleaners Limited',
        reference: 'EX-2026-014-NORTHAMPTONSHIRE',
        tenant: { name: 'EXAMPLE ALTERATIONS AND DRY CLEANERS LTD' },
      }) as any
    );
    const cover = coverPage(pdf);
    const titleLines = cover.lines.filter((item) =>
      /Accounts, corporation|proposal for Example|^Limited$/.test(item.text)
    );
    expect(titleLines.length).toBeGreaterThan(1);
    expect(line(cover, 'PREPARED FOR').y).toBeLessThan(lowest(titleLines).y - 10);

    const firmLines = cover.lines.filter(
      (item) => item.x < 360 && /EXAMPLE|ALTERATIONS|CLEANERS/.test(item.text)
    );
    expect(firmLines.length).toBeGreaterThan(1);
    expect(firmLines.every((item) => item.x < 380)).toBe(true);
    expect(line(cover, 'PROPOSAL').x).toBeGreaterThan(400);

    const valid = line(cover, 'Valid until');
    expect(cover.dividerY).not.toBeNull();
    expect(cover.dividerY as number).toBeGreaterThan(boxBottom(valid) + 4);
  });

  const PAGE_BOTTOM = 742;

  function assertWithinBottomMargin(pdf: Buffer): PdfPage[] {
    const pages = readPages(pdf);
    expect(pages.length).toBeGreaterThan(0);
    for (const page of pages) {
      for (const item of page.lines) {
        const bottom = boxBottom(item);
        if (bottom > PAGE_BOTTOM + 0.75) {
          throw new Error(`"${item.text}" ends at ${bottom.toFixed(1)}, past the bottom margin`);
        }
      }
    }
    return pages;
  }

  function pageIndex(pages: PdfPage[], includes: string): number {
    const index = pages.findIndex((page) =>
      page.lines.some((item) => item.text.includes(includes))
    );
    if (index < 0) throw new Error(`no page contains "${includes}"`);
    return index;
  }

  const FEE_DESCRIPTION =
    'We prepare the books, the return and the workings for this part of the engagement, and we send you the papers.';

  function numberedFees(count: number) {
    return Array.from({ length: count }, (_, index) =>
      service({
        name: `Fee item ${String(index + 1).padStart(2, '0')}`,
        description: FEE_DESCRIPTION,
        billingFrequency: 'MONTHLY',
        frequency: 'MONTHLY',
      })
    );
  }

  const TINY_PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );

  it('draws a logo cover without crossing the bottom margin', async () => {
    const pdf = await PDFGenerator.renderProposal(
      proposal({
        client: {
          name: 'EXAMPLE ALTERATIONS AND DRY CLEANERS LTD',
          contactName: 'Sam Example',
          contactEmail: 'sam@example.co.uk',
          contactPhone: '',
          address: {
            line1: '23 Example Street',
            city: 'Daventry',
            postcode: 'NN11 4AA',
          },
        },
      }) as any,
      TINY_PNG
    );
    const pages = assertWithinBottomMargin(pdf);
    const cover = pages.find((page) =>
      page.lines.some((item) => item.text.includes('PREPARED FOR'))
    );
    if (!cover) throw new Error('cover page not found');
    // The logo occupies y 40–160, so the rule sits under it rather than through the dates.
    expect(cover.dividerY).not.toBeNull();
    expect(cover.dividerY as number).toBeGreaterThan(165);
    const companyLines = linesMatching(cover, /CLEANERS/);
    expect(line(cover, '23 Example Street').y).toBeLessThan(lowest(companyLines).y - 8);
  });

  it('renders a signed proposal without drawing past the bottom margin', async () => {
    const signature = `data:image/png;base64,${TINY_PNG.toString('base64')}`;
    const pdf = await PDFGenerator.renderProposal(
      proposal({
        status: 'ACCEPTED',
        signature,
        acceptedBy: 'Sam Example',
        acceptedAt: issued,
        signatoryPosition: 'Director',
        client: {
          name: 'EXAMPLE ALTERATIONS AND DRY CLEANERS LTD',
          contactName: 'Sam Example',
          contactEmail: 'sam@example.co.uk',
          contactPhone: '',
          address: {
            line1: '23 Example Street',
            city: 'Daventry',
            postcode: 'NN11 4AA',
          },
        },
        signatures: [
          {
            id: 'sig-example-1',
            signedBy: 'Sam Example',
            signedByRole: 'Director',
            signerEmail: 'sam@example.co.uk',
            signedAt: issued,
            ipAddress: '203.0.113.10',
            geoLocation: JSON.stringify({ city: 'Daventry', country: 'United Kingdom' }),
            signatureType: 'SIMPLE_ELECTRONIC',
            agreementVersion: 'ENGAGE-PRO-2026-001',
            documentHash: 'abc123',
            termsHash: 'def456',
            consentText: 'I confirm that I have read and agree to the terms of this proposal.',
            signatureData: signature,
          },
        ],
      }) as any
    );
    const pages = assertWithinBottomMargin(pdf);
    expect(pages.some((page) => page.lines.some((item) => item.text.includes('Signed by')))).toBe(
      true
    );
    expect(
      pages.some((page) => page.lines.some((item) => item.text.includes('Signature Certificate')))
    ).toBe(true);
    const cover = pages.find((page) =>
      page.lines.some((item) => item.text.includes('PREPARED FOR'))
    );
    if (!cover) throw new Error('cover page not found');
    expect(line(cover, '23 Example Street').y).toBeLessThan(
      lowest(linesMatching(cover, /CLEANERS/)).y - 8
    );
  });

  it('keeps a ten-fee investment summary together above the bottom margin', async () => {
    const pdf = await PDFGenerator.renderProposal(proposal({ services: numberedFees(10) }) as any);
    const pages = assertWithinBottomMargin(pdf);
    const summary = pageIndex(pages, 'Investment Summary');
    expect(pageIndex(pages, 'Payment Terms')).toBe(summary);
    expect(pageIndex(pages, 'Combined total')).toBe(summary);
    expect(pages[summary].lines.some((item) => item.text.includes('Fee item'))).toBe(false);
  });

  it('continues a long fee table onto the next page without passing the margin', async () => {
    const pdf = await PDFGenerator.renderProposal(proposal({ services: numberedFees(18) }) as any);
    const pages = assertWithinBottomMargin(pdf);
    const first = pageIndex(pages, 'Fee item 01');
    const last = pageIndex(pages, 'Fee item 18');
    expect(last).toBeGreaterThan(first);
    const summary = pageIndex(pages, 'Investment Summary');
    expect(pageIndex(pages, 'Payment Terms')).toBe(summary);
    expect(pageIndex(pages, 'Combined total')).toBe(summary);
  });
});
