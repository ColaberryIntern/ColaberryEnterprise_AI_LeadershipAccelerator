import { CARD_CONTENT, type CardContent } from './cardContent';

/**
 * "Save" on Ali's card (SC2.1a): a vCard 3.0 the phone's contacts app opens. Built from the card's own identity plus
 * config, so the card and the contact never disagree. Email, phone and work address come from env
 * (SYNAPSE_CONNECT_VCARD_EMAIL, SYNAPSE_CONNECT_VCARD_PHONE, SYNAPSE_CONNECT_VCARD_ADDRESS) and are simply left out while
 * unset or malformed, so no contact detail lives in this public repo; M2 supplies the portrait.
 * The address is "street|city|region|postal code" with an optional fifth "|country" (default USA).
 * No photo yet: the card shows initials until then.
 *
 * Values are escaped per RFC 6350 section 3.4 (backslash, comma, semicolon, newline) and every line ends in CRLF.
 * Pure: no I/O, so it cannot fail at request time beyond a config typo, which the tests pin.
 */
export const VCARD_FILENAME = 'Ali-Muwwakkil.vcf';
export const VCARD_CONTENT_TYPE = 'text/vcard; charset=utf-8';
export const VCARD_ORG = 'Colaberry';

export interface VCardAddress { street: string; city: string; region: string; postal: string; country: string }
export interface VCardConfig { email?: string; phone?: string; address?: VCardAddress; cardUrl: string }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+?[0-9 ()-]{7,20}$/;
const ADDRESS_PART = /^[A-Za-z0-9 .#'/-]{1,100}$/;

/** "street|city|region|postal[|country]" to an address, or undefined when any part is missing or carries other characters. */
export function parseVCardAddress(raw: string | undefined): VCardAddress | undefined {
  const parts = (raw || '').split('|').map((p) => p.trim());
  if (parts.length < 4 || parts.length > 5) return undefined;
  const [street, city, region, postal, country = 'USA'] = parts;
  const all = [street, city, region, postal, country];
  return all.every((p) => ADDRESS_PART.test(p)) ? { street, city, region, postal, country } : undefined;
}

export function vcardConfigFromEnv(env: NodeJS.ProcessEnv = process.env): VCardConfig {
  const base = (env.PUBLIC_APP_URL || 'https://enterprise.colaberry.ai').replace(/\/+$/, '');
  const email = (env.SYNAPSE_CONNECT_VCARD_EMAIL || '').trim();
  const phone = (env.SYNAPSE_CONNECT_VCARD_PHONE || '').trim();
  const address = parseVCardAddress(env.SYNAPSE_CONNECT_VCARD_ADDRESS);
  return {
    cardUrl: `${base}/ali`,
    ...(EMAIL.test(email) ? { email } : {}),
    ...(PHONE.test(phone) ? { phone } : {}),
    ...(address ? { address } : {}),
  };
}

export const escapeVCard = (v: string): string =>
  v.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');

export function buildVCard(config: VCardConfig, content: CardContent = CARD_CONTENT): string {
  const id = content.identity;
  const parts = id.name.trim().split(/\s+/);
  const family = parts.length > 1 ? parts[parts.length - 1] : '';
  const given = parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0];
  const lines = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `N:${escapeVCard(family)};${escapeVCard(given)};;;`,
    `FN:${escapeVCard(id.name)}`,
    `ORG:${escapeVCard(VCARD_ORG)}`,
    `TITLE:${escapeVCard(id.role)}`,
    ...(config.email ? [`EMAIL;TYPE=INTERNET,WORK:${escapeVCard(config.email)}`] : []),
    ...(config.phone ? [`TEL;TYPE=WORK,VOICE:${escapeVCard(config.phone)}`] : []),
    ...(config.address ? [`ADR;TYPE=WORK:;;${[config.address.street, config.address.city, config.address.region,
      config.address.postal, config.address.country].map(escapeVCard).join(';')}`] : []),
    `URL;TYPE=LinkedIn:${escapeVCard(id.linkedin_url)}`,
    `URL;TYPE=Card:${escapeVCard(config.cardUrl)}`,
    `NOTE:${escapeVCard(id.statement)}`,
    'END:VCARD',
  ];
  return lines.join('\r\n') + '\r\n';
}
