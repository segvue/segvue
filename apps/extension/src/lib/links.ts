/**
 * Public links shown in the extension. Sponsor links stay hidden until set.
 * Fill in SPONSOR_LINKS once the GitHub Sponsors profile and PayPal.me
 * address exist, and keep .github/FUNDING.yml in step.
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
  { id: 'githubSponsors', url: '' },
  { id: 'paypal', url: 'https://paypal.me/meet2u' },
];

export function activeSponsorLinks(): SponsorLink[] {
  return SPONSOR_LINKS.filter((link) => link.url.startsWith('https://'));
}
