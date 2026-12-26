/**
 * Public links shown in the extension. A sponsor link with an empty url stays
 * hidden. Keep .github/FUNDING.yml in step with SPONSOR_LINKS.
 */
export const REPO_URL = 'https://github.com/segvue/segvue';
export const ISSUES_URL = `${REPO_URL}/issues`;
export const PRIVACY_URL = `${REPO_URL}/blob/main/PRIVACY.md`;

export interface SponsorLink {
  id: 'githubSponsors' | 'paypal';
  url: string;
}

/** Leave a url empty to hide that link. */
export const SPONSOR_LINKS: SponsorLink[] = [
  { id: 'githubSponsors', url: 'https://github.com/sponsors/segvue' },
  { id: 'paypal', url: 'https://paypal.me/meet2u' },
];

export function activeSponsorLinks(): SponsorLink[] {
  return SPONSOR_LINKS.filter((link) => link.url.startsWith('https://'));
}
