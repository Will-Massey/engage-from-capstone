import PDFDocument from 'pdfkit';
import fs from 'fs';
import path from 'path';
import net from 'net';
import dns from 'dns/promises';
import {
  DEFAULT_VAT_RATE,
  vatAmountFor,
  formatCoverLetter,
  formatProposalDateLabel,
} from '@uk-proposal-platform/shared';

// pdfkit types export the constructor as a value, not a type
// Use any for the document type to avoid TS2749 errors
type PDFDoc = any;
import { prisma } from '../config/database.js';
import { getFrontendUrl } from '../config/urls.js';
import { penceToPounds } from '../utils/proposalPricing.js';
import { formatGeoLocationDisplay } from '../utils/signatureAudit.js';
import { parseProposalCustomFields } from '../utils/proposalCustomFields.js';
import { parseClientAddress, preparedForLines, senderPosition } from '../utils/proposalDisplay.js';
import { guardPdfText } from '../utils/pdfText.js';
import { TENANT_LOGO_MAX_BYTES } from '../utils/tenantLogoConstraints.js';

interface ProposalData {
  id: string;
  reference: string;
  title: string;
  status: string;
  validUntil: Date;
  quoteDate?: Date | null;
  subtotal: number;
  discountAmount: number;
  vatAmount: number;
  total: number;
  paymentTerms: string;
  paymentFrequency: string;
  coverLetter?: string;
  proposalSummary?: string;
  terms?: string;
  notes?: string;
  createdAt: Date;
  acceptedAt?: Date;
  acceptedBy?: string;
  signatoryPosition?: string;
  signature?: string;
  customFields?: string;
  client: {
    name: string;
    companyType: string;
    contactEmail: string;
    contactPhone?: string;
    contactName?: string;
    address?: any;
    companyNumber?: string;
    vatNumber?: string;
  };
  createdBy: {
    firstName: string;
    lastName: string;
    email: string;
    jobTitle?: string | null;
    role?: string | null;
  };
  services: Array<{
    name: string;
    description?: string;
    quantity: number;
    unitPrice: number;
    displayPrice?: number;
    billingFrequency?: string;
    total: number;
    /** Net line total after discount (present on all DB rows) */
    lineTotal?: number;
    vatRate?: number;
    vatAmount?: number;
    grossTotal?: number;
    frequency: string;
    oneOffDueDate?: Date | string | null;
    hourlyBillingMode?: string | null;
  }>;
  tenant: {
    name: string;
    logo?: string;
    settings: any;
  };
}

const PDF_PAGE_WIDTH = 612;
const PDF_PAGE_HEIGHT = 792;

// Remote logo fetch hardening (SSRF): tenant-supplied logo URLs are fetched
// server-side, so an attacker could point them at internal/metadata endpoints.
const REMOTE_FETCH_TIMEOUT_MS = 5000;

/** True if an IPv4/IPv6 literal falls in a private, loopback, link-local, or reserved range. */
export function isPrivateIp(ip: string): boolean {
  const type = net.isIP(ip);
  if (type === 4) {
    const p = ip.split('.').map(Number);
    if (p.length !== 4 || p.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = p;
    if (a === 0) return true; // 0.0.0.0/8 (incl. 0.0.0.0)
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local (AWS metadata)
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (type === 6) {
    const v6 = ip.toLowerCase().split('%')[0];
    if (v6 === '::1' || v6 === '::') return true; // loopback / unspecified
    // IPv4-mapped (::ffff:a.b.c.d) — validate the embedded v4
    const mapped = v6.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    if (v6.startsWith('fc') || v6.startsWith('fd')) return true; // fc00::/7 unique-local
    if (v6.startsWith('fe80')) return true; // link-local
    return false;
  }
  // Not a recognisable IP literal — treat as unsafe.
  return true;
}

/**
 * Structural + DNS safety check for a remote URL before we fetch it server-side.
 * Only http/https, and every resolved address must be publicly routable.
 * (There is a residual DNS-rebinding TOCTOU window; acceptable for a logo fetch.)
 */
export async function isSafeRemoteUrl(rawUrl: string): Promise<boolean> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;

  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  if (!hostname || hostname.toLowerCase() === 'localhost') return false;

  // Literal IP host — check directly; otherwise resolve every A/AAAA record.
  if (net.isIP(hostname)) {
    return !isPrivateIp(hostname);
  }
  try {
    const records = await dns.lookup(hostname, { all: true });
    if (records.length === 0) return false;
    return records.every((r) => !isPrivateIp(r.address));
  } catch {
    return false;
  }
}

/**
 * Fetch a remote image with SSRF guard, size cap, and timeout. Returns null on
 * any failure (unsafe host, oversize, timeout, non-OK response).
 */
async function fetchRemoteImageSafely(rawUrl: string, maxBytes: number): Promise<Buffer | null> {
  if (!(await isSafeRemoteUrl(rawUrl))) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REMOTE_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(rawUrl, { signal: controller.signal, redirect: 'error' });
    if (!res.ok) return null;

    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) return null;

    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length === 0 || buffer.length > maxBytes) return null;
    return buffer;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Billing frequency labels for display
const BILLING_LABELS: Record<string, string> = {
  MONTHLY: 'month',
  QUARTERLY: 'quarter',
  ANNUALLY: 'year',
  ONE_TIME: 'one-time',
  WEEKLY: 'week',
  HOURLY: 'hour',
};

export class PDFGenerator {
  private static pageBackgroundBuffer: Buffer | null | undefined;

  private static loadPageBackgroundBuffer(): Buffer | null {
    if (this.pageBackgroundBuffer !== undefined) {
      return this.pageBackgroundBuffer;
    }

    const candidates = [
      path.join(__dirname, '../assets/pdf-page-background.jpg'),
      path.join(process.cwd(), 'dist/assets/pdf-page-background.jpg'),
      path.join(process.cwd(), 'src/assets/pdf-page-background.jpg'),
    ];

    for (const candidate of candidates) {
      try {
        if (fs.existsSync(candidate)) {
          this.pageBackgroundBuffer = fs.readFileSync(candidate);
          return this.pageBackgroundBuffer;
        }
      } catch {
        // try next path
      }
    }

    this.pageBackgroundBuffer = null;
    return null;
  }

  /** Full-page Engage background artwork — drawn behind all content */
  private static drawPageBackground(doc: PDFDoc, backgroundBuffer: Buffer | null) {
    if (!backgroundBuffer) return;
    try {
      doc.save();
      doc.image(backgroundBuffer, 0, 0, {
        width: PDF_PAGE_WIDTH,
        height: PDF_PAGE_HEIGHT,
      });
      doc.restore();
    } catch {
      // continue without background if image fails
    }
  }

  /**
   * Generate a professional proposal PDF
   */
  static async generateProposal(proposalId: string): Promise<Buffer> {
    // Fetch proposal with all related data
    const proposalRow = await prisma.proposal.findUnique({
      where: { id: proposalId },
      include: {
        client: {
          select: {
            name: true,
            companyType: true,
            contactEmail: true,
            contactPhone: true,
            contactName: true,
            address: true,
            companyNumber: true,
            vatNumber: true,
          },
        },
        createdBy: {
          select: { firstName: true, lastName: true, email: true, jobTitle: true, role: true },
        },
        services: true,
        tenant: true,
        signatures: {
          orderBy: { signedAt: 'asc' as const },
        },
      },
    });

    // Stored money is integer pence (Stage 2); the renderer works in pounds.
    const proposal =
      proposalRow &&
      ({
        ...proposalRow,
        subtotal: penceToPounds(proposalRow.subtotalPence),
        discountAmount: penceToPounds(proposalRow.discountAmountPence),
        vatAmount: penceToPounds(proposalRow.vatAmountPence),
        total: penceToPounds(proposalRow.totalPence),
        services: proposalRow.services.map((s) => ({
          ...s,
          unitPrice: penceToPounds(s.unitPricePence),
          displayPrice: penceToPounds(s.displayPricePence),
          lineTotal: penceToPounds(s.lineTotalPence),
          vatAmount: penceToPounds(s.vatAmountPence),
          grossTotal: penceToPounds(s.grossTotalPence),
          annualEquivalent: penceToPounds(s.annualEquivalentPence),
        })),
      } as unknown as ProposalData & { signatures?: any[] });

    if (!proposal) {
      throw new Error('Proposal not found');
    }

    const logoBuffer = await this.loadTenantLogoBuffer(proposal.tenant);
    return this.createPDF(proposal, logoBuffer);
  }

  /**
   * Render a proposal that is already loaded. Layout tests call this
   * directly so they never read the database.
   */
  static renderProposal(proposal: ProposalData, logoBuffer: Buffer | null = null): Promise<Buffer> {
    return this.createPDF(proposal, logoBuffer);
  }

  /** Resolve logo from tenant.logo column or settings.branding.logo */
  private static resolveTenantLogoUrl(tenant: ProposalData['tenant']): string | undefined {
    if (tenant.logo?.trim()) return tenant.logo.trim();
    const settings =
      typeof tenant.settings === 'string'
        ? (() => {
            try {
              return JSON.parse(tenant.settings) as Record<string, unknown>;
            } catch {
              return {};
            }
          })()
        : (tenant.settings as Record<string, unknown> | undefined) || {};
    const branding = settings.branding as { logo?: string } | undefined;
    return branding?.logo?.trim() || undefined;
  }

  private static async loadTenantLogoBuffer(
    tenant: ProposalData['tenant']
  ): Promise<Buffer | null> {
    const logoData = this.resolveTenantLogoUrl(tenant);
    if (!logoData) return null;

    try {
      let buffer: Buffer | null = null;
      if (logoData.startsWith('data:image')) {
        const base64Data = logoData.split(',')[1];
        buffer = base64Data ? Buffer.from(base64Data, 'base64') : null;
      } else if (logoData.startsWith('http://') || logoData.startsWith('https://')) {
        // SSRF guard: allowlist public hosts only, cap size + timeout.
        buffer = await fetchRemoteImageSafely(logoData, TENANT_LOGO_MAX_BYTES);
      } else {
        buffer = Buffer.from(logoData, 'base64');
      }
      if (!buffer || buffer.length === 0 || buffer.length > TENANT_LOGO_MAX_BYTES) {
        return null;
      }
      return buffer;
    } catch {
      return null;
    }
  }

  /**
   * Generate a standalone signature certificate PDF (forensic audit export).
   */
  static async generateSignatureCertificate(
    proposalId: string,
    signatureId: string
  ): Promise<Buffer> {
    const proposal = await prisma.proposal.findUnique({
      where: { id: proposalId },
      select: { id: true, reference: true },
    });

    if (!proposal) {
      throw new Error('Proposal not found');
    }

    const sig = await prisma.proposalSignature.findFirst({
      where: { id: signatureId, proposalId },
    });

    if (!sig) {
      throw new Error('Signature not found');
    }

    return this.createCertificateOnlyPDF(proposal, sig);
  }

  /**
   * Create a single-page signature certificate PDF.
   */
  private static createCertificateOnlyPDF(
    proposal: { reference: string },
    sig: {
      id: string;
      signedBy: string;
      signedByRole: string;
      signerEmail: string | null;
      signedAt: Date;
      ipAddress: string | null;
      geoLocation: string | null;
      signatureType: string;
      agreementVersion: string;
      documentHash: string | null;
      termsHash: string | null;
      consentText: string | null;
    }
  ): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      try {
        const doc = guardPdfText(new PDFDocument({ margin: 50 }));
        const chunks: Buffer[] = [];

        doc.on('data', (chunk) => chunks.push(chunk));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);

        const pageBackgroundBuffer = this.loadPageBackgroundBuffer();
        const applyPageBackground = () => this.drawPageBackground(doc, pageBackgroundBuffer);
        doc.on('pageAdded', applyPageBackground);
        applyPageBackground();

        this.drawSignatureCertificate(doc, proposal, sig);
        doc.end();
      } catch (error) {
        reject(error);
      }
    });
  }

  /**
   * Create the PDF document
   */
  private static createPDF(proposal: ProposalData, logoBuffer: Buffer | null): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      try {
        const doc = guardPdfText(new PDFDocument({ margin: 50 }));
        const chunks: Buffer[] = [];

        doc.on('data', (chunk) => chunks.push(chunk));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);

        // Primary and secondary colors — tenant branding
        const settings =
          typeof proposal.tenant.settings === 'string'
            ? (() => {
                try {
                  return JSON.parse(proposal.tenant.settings) as Record<string, unknown>;
                } catch {
                  return {};
                }
              })()
            : (proposal.tenant.settings as Record<string, unknown> | undefined) || {};
        const branding = settings.branding as { primaryColor?: string } | undefined;
        const primaryColor =
          (proposal.tenant as { primaryColor?: string }).primaryColor ||
          branding?.primaryColor ||
          (settings.primaryColor as string | undefined) ||
          '#0ea5e9';
        const secondaryColor = '#666666';
        const pageBackgroundBuffer = this.loadPageBackgroundBuffer();
        const applyPageBackground = () => this.drawPageBackground(doc, pageBackgroundBuffer);

        doc.on('pageAdded', applyPageBackground);
        applyPageBackground();

        // ========== PAGE 1: HEADER + PARTIES ==========
        this.drawHeader(doc, proposal, primaryColor, logoBuffer);
        this.drawClientInfo(doc, proposal, primaryColor);

        // ========== COVER LETTER (includes legacy proposalSummary when present) ==========
        doc.addPage();
        this.drawCoverLetter(doc, proposal, primaryColor);

        // ========== SERVICES ==========
        doc.addPage();
        this.drawServices(doc, proposal, primaryColor);

        // ========== PRICING ==========
        this.drawPricing(doc, proposal, primaryColor);

        // ========== TERMS ==========
        if (proposal.terms) {
          doc.addPage();
          this.drawTerms(doc, proposal, primaryColor);
        }

        // ========== ACCEPTANCE ==========
        doc.addPage();
        if (proposal.status === 'ACCEPTED' && proposal.signature) {
          this.drawSignedAcceptance(doc, proposal, primaryColor);
          const sigs = (proposal as any).signatures || [];
          for (const sig of sigs) {
            doc.addPage();
            this.drawSignatureCertificate(doc, proposal, sig);
          }
        } else {
          this.drawAcceptance(doc, proposal, primaryColor);
        }

        doc.end();
      } catch (error) {
        reject(error);
      }
    });
  }

  /**
   * Draw one piece of text and return the y for the next piece.
   * Blank text is skipped, so a missing address or email leaves no gap.
   * The step is the measured height, so a wrapped line does not collide
   * with whatever is drawn underneath it.
   */
  private static drawFlowText(
    doc: PDFDoc,
    text: string | null | undefined,
    x: number,
    y: number,
    options: { width: number; align?: 'left' | 'center' | 'right' | 'justify' },
    gap = 1.5
  ): number {
    const value = typeof text === 'string' ? text.trim() : '';
    if (!value) return y;
    const drawOptions = { width: options.width, align: options.align };
    const height = doc.heightOfString(value, drawOptions);
    doc.text(value, x, y, drawOptions);
    return y + height + gap;
  }

  /** Lowest y at which text may still sit: the page bottom margin. */
  private static contentBottom(doc: PDFDoc): number {
    return doc.page.height - doc.page.margins.bottom;
  }

  /**
   * If a block of `height` points would cross the bottom margin, start a new
   * page and return the top margin. A block that is already at the top, or
   * taller than the page, is left where it is so we do not insert a blank page.
   */
  private static fitBlock(doc: PDFDoc, y: number, height: number): number {
    if (y + height <= this.contentBottom(doc)) return y;
    if (y <= doc.page.margins.top + 0.5) return y;
    doc.addPage();
    return doc.page.margins.top;
  }

  /** Height of non-blank lines stacked with the same gap drawFlowText uses. */
  private static flowStackHeight(
    doc: PDFDoc,
    parts: Array<{ text?: string | null; size: number }>,
    width: number,
    gap = 1.5
  ): number {
    let height = 0;
    for (const part of parts) {
      const value = typeof part.text === 'string' ? part.text.trim() : '';
      if (!value) continue;
      doc.font('Helvetica').fontSize(part.size);
      height += doc.heightOfString(value, { width }) + gap;
    }
    return height;
  }

  /**
   * Label on the left, amount on the right. The row grows when either side wraps.
   * minAdvance keeps a single-line row at the spacing the template already used.
   */
  private static sideBySideAdvance(
    doc: PDFDoc,
    label: string,
    value: string,
    labelWidth: number,
    valueWidth: number,
    minAdvance: number
  ): number {
    const labelHeight = doc.heightOfString(label, { width: labelWidth });
    const valueHeight = doc.heightOfString(value, { width: valueWidth, align: 'right' });
    return Math.max(Math.max(labelHeight, valueHeight) + 2, minAdvance);
  }

  private static drawSideBySide(
    doc: PDFDoc,
    y: number,
    label: string,
    value: string,
    labelX: number,
    valueX: number,
    labelWidth: number,
    valueWidth: number,
    minAdvance: number
  ): number {
    const advance = this.sideBySideAdvance(doc, label, value, labelWidth, valueWidth, minAdvance);
    doc.text(label, labelX, y, { width: labelWidth });
    doc.text(value, valueX, y, { width: valueWidth, align: 'right' });
    return y + advance;
  }

  /** Practice name, kept clear of the reference column. Returns the y under the name. */
  private static drawFirmName(doc: PDFDoc, name: string, color: string): number {
    const width = 330;
    const y = 50;
    const value = (name || '').trim();
    if (!value) return 80;
    doc.font('Helvetica').fontSize(24).fillColor(color);
    const height = doc.heightOfString(value, { width });
    doc.text(value, 50, y, { width });
    return y + height;
  }

  /**
   * Draw header section
   */
  private static drawHeader(
    doc: PDFDoc,
    proposal: ProposalData,
    primaryColor: string,
    logoBuffer: Buffer | null
  ) {
    let leftBottom = 80;

    if (logoBuffer) {
      try {
        doc.image(logoBuffer, 50, 40, { width: 120 });
        leftBottom = 160;
      } catch {
        leftBottom = this.drawFirmName(doc, proposal.tenant.name, primaryColor);
      }
    } else {
      leftBottom = this.drawFirmName(doc, proposal.tenant.name, primaryColor);
    }

    const metaX = 400;
    const metaWidth = 162;
    doc.font('Helvetica').fontSize(14).fillColor('#333333');
    let metaY = this.drawFlowText(
      doc,
      'PROPOSAL',
      metaX,
      55,
      { width: metaWidth, align: 'right' },
      0
    );
    const dates = this.documentDates(proposal);
    doc.fontSize(10).fillColor('#666666');
    metaY = this.drawFlowText(
      doc,
      `Ref: ${proposal.reference}`,
      metaX,
      metaY,
      { width: metaWidth, align: 'right' },
      0
    );
    metaY = this.drawFlowText(
      doc,
      `Date: ${this.formatDate(dates.issued)}`,
      metaX,
      metaY,
      { width: metaWidth, align: 'right' },
      0
    );
    metaY = this.drawFlowText(
      doc,
      `Valid until: ${this.formatDate(dates.validUntil)}`,
      metaX,
      metaY,
      { width: metaWidth, align: 'right' },
      0
    );

    const dividerY = Math.max(leftBottom, metaY) + 12;
    doc.moveTo(50, dividerY).lineTo(550, dividerY).strokeColor(primaryColor).lineWidth(2).stroke();

    let titleY = dividerY + 28;
    const title = proposal.title?.trim() || '';
    doc.font('Helvetica').fontSize(20).fillColor('#333333');
    const titleOptions = { align: 'center' as const, width: 500 };
    const titleHeight = title ? doc.heightOfString(title, titleOptions) : 0;
    // A single-line title used to reserve 36pt. A title that wraps keeps that
    // padding and then grows, so Prepared For starts below the last line.
    const titleBlock = Math.max(titleHeight + 12, 36);
    titleY = this.fitBlock(doc, titleY, titleBlock);
    if (title) {
      doc.text(title, 50, titleY, titleOptions);
    }
    doc.y = titleY + titleBlock;
  }

  /**
   * Draw client information
   */
  private static drawClientInfo(doc: PDFDoc, proposal: ProposalData, primaryColor: string) {
    const leftX = 50;
    const rightX = 320;
    const colWidth = 240;
    const col = { width: colWidth };

    const addr = parseClientAddress(proposal.client.address);
    const cityLine = [addr?.city, addr?.postcode]
      .map((part) => (typeof part === 'string' ? part.trim() : ''))
      .filter(Boolean)
      .join(', ');
    const senderName = `${proposal.createdBy.firstName} ${proposal.createdBy.lastName}`.trim();
    const position = senderPosition(proposal.createdBy);
    const leftStack = this.flowStackHeight(
      doc,
      [
        ...preparedForLines(proposal.client).map((text) => ({ text, size: 11 })),
        { text: addr?.line1, size: 10 },
        { text: addr?.line2, size: 10 },
        { text: cityLine, size: 10 },
        { text: proposal.client.contactEmail, size: 10 },
        { text: proposal.client.contactPhone, size: 10 },
      ],
      colWidth
    );
    const rightStack = this.flowStackHeight(
      doc,
      [
        { text: senderName, size: 11 },
        { text: position, size: 10 },
        { text: proposal.createdBy.email, size: 10 },
        { text: proposal.tenant.name, size: 10 },
      ],
      colWidth
    );
    // 18pt sits under the column headings. The taller column decides the block.
    const startY = this.fitBlock(doc, doc.y + 16, 18 + Math.max(leftStack, rightStack));

    doc.font('Helvetica').fontSize(10).fillColor(primaryColor);
    doc.text('PREPARED FOR', leftX, startY, col);
    doc.text('PREPARED BY', rightX, startY, col);

    let leftY = startY + 18;
    let rightY = startY + 18;

    for (const line of preparedForLines(proposal.client)) {
      doc.fontSize(11).fillColor('#333333');
      leftY = this.drawFlowText(doc, line, leftX, leftY, col);
    }

    doc.fontSize(10).fillColor('#666666');
    leftY = this.drawFlowText(doc, addr?.line1, leftX, leftY, col);
    leftY = this.drawFlowText(doc, addr?.line2, leftX, leftY, col);
    leftY = this.drawFlowText(doc, cityLine, leftX, leftY, col);
    leftY = this.drawFlowText(doc, proposal.client.contactEmail, leftX, leftY, col);
    leftY = this.drawFlowText(doc, proposal.client.contactPhone, leftX, leftY, col);

    doc.fontSize(11).fillColor('#333333');
    rightY = this.drawFlowText(doc, senderName, rightX, rightY, col);
    doc.fontSize(10).fillColor('#666666');
    rightY = this.drawFlowText(doc, position, rightX, rightY, col);
    rightY = this.drawFlowText(doc, proposal.createdBy.email, rightX, rightY, col);
    doc.fontSize(10).fillColor(primaryColor);
    rightY = this.drawFlowText(doc, proposal.tenant.name, rightX, rightY, col);

    doc.y = Math.max(leftY, rightY) + 12;
  }

  /** Combined cover letter body — merges legacy proposalSummary into the letter */
  private static resolveCoverLetterBody(proposal: ProposalData): string {
    const letter = proposal.coverLetter?.trim() || '';
    const summary = proposal.proposalSummary?.trim() || '';
    if (letter && summary) {
      return `${letter}\n\n${summary}`;
    }
    return letter || summary;
  }

  /**
   * Draw cover letter / Introduction
   */
  private static drawCoverLetter(doc: PDFDoc, proposal: ProposalData, _primaryColor: string) {
    const body = this.resolveCoverLetterBody(proposal);

    doc.moveDown(0.5);
    doc.fontSize(11).fillColor('#444444');

    // Default introduction template if no custom cover letter
    if (!body || body.length < 50) {
      // Use director's first name if available, otherwise fall back to business name
      const directorFirstName = proposal.client.contactName
        ? proposal.client.contactName.split(' ')[0]
        : proposal.client.name;
      // Neutral professional fallback (the real tone is set via the 3 cover letter options in the builder)
      const defaultIntro = `Dear ${directorFirstName},

Thank you for the opportunity to present this proposal for the services outlined to ${proposal.client.name}. Following our discussion, we have set out the scope of work, fee structure, and terms.

${proposal.tenant.name} is committed to delivering the approach described and the standards expected of a professional practice.

We are happy to discuss any aspect of this proposal at your convenience.

Yours sincerely,

${proposal.createdBy.firstName} ${proposal.createdBy.lastName}
${senderPosition(proposal.createdBy) ? `${senderPosition(proposal.createdBy)}, ` : ''}${proposal.tenant.name}`;

      const paragraphs = defaultIntro.split('\n\n');
      paragraphs.forEach((paragraph) => {
        if (paragraph.trim()) {
          doc.text(paragraph.trim(), {
            align: 'justify',
            lineGap: 5,
          });
          doc.moveDown(1);
        }
      });
    } else {
      // Normalise the header: company (where there's a distinct contact) then a
      // single "Dear <person>," greeting, with any greeting(s) in the stored
      // body stripped so the recipient is never addressed twice.
      const { companyLine, greeting, paragraphs } = formatCoverLetter({
        body,
        contactName: proposal.client.contactName,
        companyName: proposal.client.name,
      });

      if (companyLine) {
        doc.font('Helvetica-Bold').text(companyLine, { lineGap: 5 });
        doc.font('Helvetica');
      }
      doc.text(greeting, { lineGap: 5 });
      doc.moveDown(1);

      paragraphs.forEach((paragraph) => {
        if (paragraph.trim()) {
          doc.text(paragraph.trim(), {
            align: 'justify',
            lineGap: 5,
          });
          doc.moveDown(1);
        }
      });
    }

    doc.moveDown(2);
    doc
      .fontSize(10)
      .fillColor('#666666')
      .text('Please turn over for full Terms and Conditions of Engagement.', { align: 'center' });
  }

  /**
   * Draw services section as a flat list
   */
  private static drawServices(doc: PDFDoc, proposal: ProposalData, primaryColor: string) {
    doc.fontSize(16).fillColor('#333333').text('Services', { align: 'center' });

    doc.moveDown(1);

    if (!proposal.services || proposal.services.length === 0) return;

    const tableTop = doc.y;
    const colX = { name: 50, qty: 310, price: 380, total: 490 };

    doc.fontSize(9).fillColor('#888888');

    doc
      .text('Service', colX.name, tableTop)
      .text('Qty', colX.qty, tableTop)
      .text('Price', colX.price, tableTop)
      .text('Total', colX.total, tableTop);

    doc
      .moveTo(50, tableTop + 15)
      .lineTo(550, tableTop + 15)
      .strokeColor('#CCCCCC')
      .lineWidth(0.5)
      .stroke();

    doc.font('Helvetica').fontSize(10).fillColor('#333333');

    let y = tableTop + 25;
    const nameWidth = 250;
    const qtyWidth = 60;
    const priceWidth = 100;
    const totalWidth = 60;
    const innerGap = 3;
    const rowGap = 12;

    proposal.services.forEach((service) => {
      const displayPrice = service.displayPrice || service.unitPrice;
      const billingFreq = service.billingFrequency || service.frequency;
      const priceLabel = this.formatPriceWithFrequency(displayPrice, billingFreq);
      // Stored lineTotal is net-of-discount; only recompute for legacy rows without it
      const lineTotal =
        typeof service.lineTotal === 'number'
          ? service.lineTotal
          : (service.displayPrice || service.unitPrice) * service.quantity;

      const name = (service.name || '').trim();
      const description = (service.description || '').trim();
      let dueLabel = '';
      if (billingFreq === 'ONE_TIME' && service.oneOffDueDate) {
        const due = new Date(service.oneOffDueDate as any);
        if (!Number.isNaN(due.getTime())) {
          dueLabel = `Due: ${this.formatDate(due)}`;
        }
      }

      doc.font('Helvetica').fontSize(10);
      const nameH = name ? doc.heightOfString(name, { width: nameWidth }) : 0;
      doc.fontSize(8);
      const descH = description ? doc.heightOfString(description, { width: nameWidth }) : 0;
      const dueH = dueLabel ? doc.heightOfString(dueLabel, { width: nameWidth }) : 0;
      doc.fontSize(10);
      const qtyLabel = service.quantity.toString();
      const totalLabel = this.formatCurrency(lineTotal);
      const qtyH = doc.heightOfString(qtyLabel, { width: qtyWidth });
      const priceH = doc.heightOfString(priceLabel, { width: priceWidth });
      const totalH = doc.heightOfString(totalLabel, { width: totalWidth });

      let leftH = nameH;
      if (description) leftH += innerGap + descH;
      if (dueLabel) leftH += innerGap + dueH;
      const rowH = Math.max(leftH, qtyH, priceH, totalH);

      const bottom = this.contentBottom(doc);
      const top = doc.page.margins.top;
      // A row taller than one page is drawn where it is; anything else moves
      // to the next page rather than crossing the bottom margin.
      if (y + rowH > bottom && y > top) {
        doc.addPage();
        y = doc.page.margins.top;
      }

      let cursor = y;
      doc.fontSize(10).fillColor('#333333');
      if (name) {
        doc.text(name, colX.name, cursor, { width: nameWidth });
        cursor += nameH;
      }
      if (description) {
        cursor += innerGap;
        doc
          .fontSize(8)
          .fillColor('#666666')
          .text(description, colX.name, cursor, { width: nameWidth });
        cursor += descH;
      }
      if (dueLabel) {
        cursor += innerGap;
        doc
          .fontSize(8)
          .fillColor('#666666')
          .text(dueLabel, colX.name, cursor, { width: nameWidth });
      }

      doc.fontSize(10).fillColor('#333333');
      doc.text(qtyLabel, colX.qty, y, { width: qtyWidth });
      doc.text(priceLabel, colX.price, y, { width: priceWidth });
      doc.text(totalLabel, colX.total, y, { width: totalWidth });

      y += rowH + rowGap;
    });

    doc.y = y;
    doc.moveDown(2);
  }

  /**
   * Draw pricing summary with clear grouped totals
   */
  private static drawPricing(doc: PDFDoc, proposal: ProposalData, primaryColor: string) {
    doc.moveDown(2);

    // Determine effective frequency using name-based overrides for known services
    const getEffectiveFrequency = (s: (typeof proposal.services)[0]): string => {
      const stored = s.billingFrequency || s.frequency;
      if (stored) return stored;

      const name = s.name.toLowerCase();
      // One-time / project services (legacy rows without billingFrequency)
      if (
        name.includes('prior year') ||
        name.includes('prior accounts') ||
        name.includes('company formation') ||
        name.includes('xero setup') ||
        name.includes('dext setup') ||
        name.includes('dext subscription & setup') ||
        name.includes('company valuation') ||
        name.includes('due diligence') ||
        name.includes('forensic accounting') ||
        name.includes('insolvency') ||
        name.includes('international tax') ||
        name.includes('mtd itsa transition') ||
        name.includes('mtd itsa support') ||
        name.includes('property tax advisory') ||
        name.includes('r&d tax credit') ||
        name.includes('share scheme') ||
        name.includes('tax planning consultation') ||
        name.includes('business structure review') ||
        name.includes('capital allowances') ||
        name.includes('cash flow forecasting')
      ) {
        return 'ONE_TIME';
      }
      // Annual services — year-end compliance billed annually (not monthly retainer)
      if (
        name.includes('dormant company accounts') ||
        name.includes('dormant accounts') ||
        name.includes('self assessment') ||
        name.includes('self-assessment') ||
        name.includes('p11d') ||
        name.includes('audit services')
      ) {
        return 'ANNUALLY';
      }
      // Compliance retainers (annual accounts, CT600, CS01, AML) — monthly instalments
      if (
        name.includes('annual accounts') ||
        name.includes('ct600') ||
        name.includes('corporation tax return') ||
        name.includes('confirmation statement') ||
        name.includes('aml check') ||
        name.includes('anti-money laundering')
      ) {
        return 'MONTHLY';
      }
      return 'MONTHLY';
    };

    // Group services by effective billing frequency
    const grouped = {
      weekly: proposal.services.filter((s) => getEffectiveFrequency(s) === 'WEEKLY'),
      monthly: proposal.services.filter((s) => getEffectiveFrequency(s) === 'MONTHLY'),
      quarterly: proposal.services.filter((s) => getEffectiveFrequency(s) === 'QUARTERLY'),
      annually: proposal.services.filter((s) => getEffectiveFrequency(s) === 'ANNUALLY'),
      oneTime: proposal.services.filter((s) => getEffectiveFrequency(s) === 'ONE_TIME'),
      hourly: proposal.services.filter((s) => getEffectiveFrequency(s) === 'HOURLY'),
    };

    const lineIncVat = (s: (typeof proposal.services)[0]) => {
      if (typeof s.grossTotal === 'number') return s.grossTotal;
      const net =
        typeof s.lineTotal === 'number'
          ? s.lineTotal
          : (s.displayPrice || s.unitPrice || 0) * (s.quantity || 1);
      return net + vatAmountFor(net, s.vatRate ?? DEFAULT_VAT_RATE);
    };

    const fees: Array<{ label: string; value: string; minAdvance: number; note?: string }> = [];
    const addFee = (
      label: string,
      amount: number,
      suffix: string,
      minAdvance = 20,
      note?: string
    ) => {
      fees.push({
        label,
        value: this.formatCurrency(amount) + suffix,
        minAdvance,
        note,
      });
    };

    // Show totals by frequency
    if (grouped.weekly.length > 0) {
      addFee(
        'Weekly Total:',
        grouped.weekly.reduce((sum, s) => sum + lineIncVat(s), 0),
        '/week'
      );
    }
    if (grouped.monthly.length > 0) {
      addFee(
        'Monthly Total:',
        grouped.monthly.reduce((sum, s) => sum + lineIncVat(s), 0),
        '/month'
      );
    }
    if (grouped.quarterly.length > 0) {
      addFee(
        'Quarterly Total:',
        grouped.quarterly.reduce((sum, s) => sum + lineIncVat(s), 0),
        '/quarter'
      );
    }
    if (grouped.annually.length > 0) {
      addFee(
        'Annual Total:',
        grouped.annually.reduce((sum, s) => sum + lineIncVat(s), 0),
        '/year'
      );
    }

    const hourlyQuoted = grouped.hourly.filter(
      (s) => String(s.hourlyBillingMode || '').toUpperCase() !== 'MONTHLY_ACTUAL'
    );
    const hourlyEstimate = grouped.hourly.filter(
      (s) => String(s.hourlyBillingMode || '').toUpperCase() === 'MONTHLY_ACTUAL'
    );

    if (hourlyQuoted.length > 0) {
      addFee(
        'Hourly fees (quoted hours):',
        hourlyQuoted.reduce((sum, s) => sum + lineIncVat(s), 0),
        ''
      );
    }
    if (hourlyEstimate.length > 0) {
      addFee(
        'Hourly estimate:',
        hourlyEstimate.reduce((sum, s) => sum + lineIncVat(s), 0),
        ' /month',
        14,
        'Estimate only. Invoiced each month for the hours actually worked.'
      );
    }
    if (grouped.oneTime.length > 0) {
      addFee(
        'One-Time Fees:',
        grouped.oneTime.reduce((sum, s) => sum + lineIncVat(s), 0),
        ''
      );
    }

    const totalLabel = this.formatCurrency(proposal.total);
    const vatLine = `Includes VAT (20%): ${this.formatCurrency(proposal.vatAmount)}`;
    const termsLine = `Payment Terms: ${proposal.paymentTerms || ''}`;
    // Measure the whole summary first. If it would cross the margin, or leave
    // the payment terms alone on the next page, start the block on a new page.
    const blockHeight = this.paintInvestmentSummary(
      doc,
      0,
      false,
      primaryColor,
      fees,
      totalLabel,
      vatLine,
      termsLine
    );
    const startY = this.fitBlock(doc, doc.y, blockHeight);
    doc.y = this.paintInvestmentSummary(
      doc,
      startY,
      true,
      primaryColor,
      fees,
      totalLabel,
      vatLine,
      termsLine
    );
  }

  /**
   * Draw (or only measure) the investment summary. Passing y = 0 and draw = false
   * returns the block height. Totals, VAT and payment terms stay in this one block.
   */
  private static paintInvestmentSummary(
    doc: PDFDoc,
    y: number,
    draw: boolean,
    primaryColor: string,
    fees: Array<{ label: string; value: string; minAdvance: number; note?: string }>,
    total: string,
    vatLine: string,
    termsLine: string
  ): number {
    const labelX = 350;
    const valueX = 490;
    const labelWidth = 130;
    const valueWidth = 72;

    doc.font('Helvetica').fontSize(14).fillColor('#333333');
    const heading = 'Investment Summary';
    const headingHeight = doc.heightOfString(heading, { width: 200 });
    if (draw) doc.text(heading, labelX, y, { width: 200 });
    y += Math.max(headingHeight + 14, 30);

    for (const fee of fees) {
      doc.font('Helvetica').fontSize(10).fillColor('#666666');
      const advance = this.sideBySideAdvance(
        doc,
        fee.label,
        fee.value,
        labelWidth,
        valueWidth,
        fee.minAdvance
      );
      if (draw) {
        doc.text(fee.label, labelX, y, { width: labelWidth });
        doc.text(fee.value, valueX, y, { width: valueWidth, align: 'right' });
      }
      y += advance;
      if (fee.note) {
        doc.fontSize(8).fillColor('#666666');
        const noteHeight = doc.heightOfString(fee.note, { width: 200 });
        if (draw) doc.text(fee.note, labelX, y, { width: 200 });
        y += Math.max(noteHeight + 6, 24);
      }
    }

    y += 10;
    if (draw) {
      doc.moveTo(labelX, y).lineTo(550, y).strokeColor(primaryColor).lineWidth(1).stroke();
    }
    y += 15;

    doc.font('Helvetica').fontSize(16).fillColor(primaryColor);
    const totalAdvance = this.sideBySideAdvance(
      doc,
      'Combined total:',
      total,
      labelWidth,
      valueWidth,
      20
    );
    if (draw) {
      doc.text('Combined total:', labelX, y, { width: labelWidth });
      doc.text(total, valueX, y, { width: valueWidth, align: 'right' });
    }
    y += totalAdvance;

    doc.fontSize(9).fillColor('#666666');
    const vatHeight = doc.heightOfString(vatLine, { width: 200 });
    if (draw) doc.text(vatLine, labelX, y, { width: 200 });
    y += Math.max(vatHeight + 16, 30);

    doc.fontSize(10).fillColor('#666666');
    const termsHeight = doc.heightOfString(termsLine, { width: 200 });
    if (draw) doc.text(termsLine, labelX, y, { width: 200 });
    return y + termsHeight;
  }

  /**
   * Draw terms and conditions
   */
  private static drawTerms(doc: PDFDoc, proposal: ProposalData, primaryColor: string) {
    doc.fontSize(16).fillColor('#333333').text('Terms & Conditions', { align: 'center' });

    doc.moveDown(1);

    doc.fontSize(10).fillColor('#444444');

    const paragraphs = (proposal.terms || '').split('\n\n');
    paragraphs.forEach((paragraph) => {
      if (paragraph.trim()) {
        doc.text(paragraph.trim(), {
          align: 'justify',
          lineGap: 4,
        });
        doc.moveDown(1);
      }
    });
  }

  private static drawSignedAcceptance(doc: PDFDoc, proposal: ProposalData, primaryColor: string) {
    doc.fontSize(16).fillColor('#333333').text('Electronic Acceptance', { align: 'center' });
    doc.moveDown(1.5);

    const customFields = parseProposalCustomFields(proposal.customFields);
    if (customFields.selectedTierLabel) {
      doc
        .fontSize(11)
        .fillColor(primaryColor)
        .text(`Selected package: ${customFields.selectedTierLabel}`, { align: 'center' });
      doc.moveDown(1);
    }

    const signatures: Array<{
      signedBy: string;
      signedByRole: string;
      signedAt: Date | string;
      signatureData?: string;
      signerEmail?: string | null;
    }> = (proposal as any).signatures?.length
      ? (proposal as any).signatures
      : [
          {
            signedBy: proposal.acceptedBy || 'Client representative',
            signedByRole: proposal.signatoryPosition || '',
            signedAt: proposal.acceptedAt || new Date(),
            signatureData: proposal.signature,
          },
        ];

    signatures.forEach((sig, index) => {
      if (index > 0) doc.moveDown(1.5);
      doc
        .fontSize(12)
        .fillColor('#333333')
        .text(`Signatory ${index + 1}`, { underline: true });
      doc.moveDown(0.5);
      doc.fontSize(11).fillColor('#444444');
      doc.text(`Signed by: ${sig.signedBy}`);
      if (sig.signedByRole) {
        doc.text(`Position: ${sig.signedByRole}`);
      }
      if (sig.signerEmail) {
        doc.text(`Email: ${sig.signerEmail}`);
      }
      doc.text(`Date: ${this.formatDate(new Date(sig.signedAt))}`);
      doc.moveDown(0.5);
      const sigData = sig.signatureData;
      if (sigData) {
        try {
          const base64 = sigData.includes(',') ? sigData.split(',')[1] : sigData;
          doc.image(Buffer.from(base64, 'base64'), { fit: [200, 80] });
        } catch {
          doc.text('[Signature on file]');
        }
      }
    });

    doc.moveDown(2);
    doc
      .fontSize(9)
      .fillColor('#666666')
      .text('This document was accepted using simple electronic signature(s) under UK law.', {
        align: 'center',
      });
  }

  private static drawSignatureCertificate(
    doc: PDFDoc,
    proposal: Pick<ProposalData, 'reference'>,
    sig: any
  ) {
    doc.fontSize(16).fillColor('#333333').text('Signature Certificate', { align: 'center' });
    doc.moveDown(1.5);
    doc.fontSize(10).fillColor('#444444');
    const rows: [string, string][] = [
      ['Proposal reference', proposal.reference],
      ['Signature ID', sig.id],
      ['Signer', sig.signedBy],
      ['Role', sig.signedByRole],
      ['Email', sig.signerEmail || '—'],
      ['Signed at (UTC)', new Date(sig.signedAt).toISOString()],
      ['IP address', sig.ipAddress || '—'],
      ['Location', formatGeoLocationDisplay(sig.geoLocation)],
      ['Signature type', sig.signatureType || 'SIMPLE_ELECTRONIC'],
      ['Agreement version', sig.agreementVersion || '—'],
      ['Document hash', sig.documentHash || '—'],
      ['Terms hash', sig.termsHash || '—'],
    ];
    rows.forEach(([label, value]) => {
      doc.font('Helvetica-Bold').text(`${label}: `, { continued: true });
      doc.font('Helvetica').text(String(value), { width: 480 });
      doc.moveDown(0.3);
    });
    if (sig.consentText) {
      doc.moveDown(0.5);
      doc.font('Helvetica-Bold').text('Consent statement');
      doc.font('Helvetica').text(sig.consentText, { width: 480 });
    }
  }

  /**
   * Draw acceptance page
   */
  private static drawAcceptance(doc: PDFDoc, proposal: ProposalData, primaryColor: string) {
    doc.fontSize(16).fillColor('#333333').text('Acceptance', { align: 'center' });

    doc.moveDown(2);

    doc
      .fontSize(11)
      .fillColor('#444444')
      .text(
        'By signing below, you agree to the terms and conditions outlined in this proposal and authorize the commencement of services.',
        {
          align: 'justify',
        }
      );

    doc.moveDown(2);

    // Signature boxes
    const y = doc.y;

    doc.fontSize(10).fillColor('#333333').text('Client Signature:', 50, y).text('Date:', 350, y);

    // Signature lines
    doc
      .moveTo(50, y + 40)
      .lineTo(300, y + 40)
      .strokeColor('#999999')
      .lineWidth(0.5)
      .stroke();

    doc
      .moveTo(350, y + 40)
      .lineTo(550, y + 40)
      .strokeColor('#999999')
      .lineWidth(0.5)
      .stroke();

    doc
      .fontSize(9)
      .fillColor('#666666')
      .text('Signature', 50, y + 45)
      .text('DD/MM/YYYY', 350, y + 45);

    // Online acceptance note
    doc.moveDown(4);
    doc.fontSize(11).fillColor(primaryColor).text('Or accept online at:', { align: 'center' });

    const acceptanceUrl = `${getFrontendUrl()}/proposals/view/${proposal.id}`;
    doc
      .fontSize(10)
      .fillColor('#666666')
      .text(acceptanceUrl, { align: 'center', link: acceptanceUrl });
  }

  /**
   * Format currency
   */
  private static formatCurrency(amount: number): string {
    return new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency: 'GBP',
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }).format(amount);
  }

  /**
   * Format price with frequency label
   */
  private static formatPriceWithFrequency(price: number, frequency: string): string {
    const formatted = this.formatCurrency(price);
    const label = BILLING_LABELS[frequency] || '';

    if (frequency === 'ONE_TIME') {
      return `${formatted}`;
    }
    return `${formatted}/${label}`;
  }

  /**
   * Dates printed on the proposal. quoteDate wins. A missing quote date
   * falls back to createdAt, which is what existing PDFs already showed.
   */
  static documentDates(proposal: { quoteDate?: Date | null; createdAt: Date; validUntil: Date }): {
    issued: Date;
    validUntil: Date;
  } {
    return {
      issued: proposal.quoteDate ?? proposal.createdAt,
      validUntil: proposal.validUntil,
    };
  }

  /**
   * Format date
   */
  private static formatDate(date: Date): string {
    return formatProposalDateLabel(date);
  }
}

export default PDFGenerator;
