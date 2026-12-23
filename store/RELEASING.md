# Releasing SegVue

## Each release

1. Set the new version in `apps/extension/package.json` (WXT copies it into the manifest).
2. Merge to `main`, then tag it: `git tag v1.0.0 && git push origin v1.0.0`.
3. The **Release** workflow builds the zip and attaches it to a GitHub release for that tag.
4. Upload the zip in the Chrome Web Store developer dashboard and submit it for review.

## First publication (one time, done by the account owner)

1. Register a Chrome Web Store developer account in the developer dashboard: accept the developer agreement and pay the one-time registration fee shown there. The developer email can't be changed later.
2. Create a new item, upload the zip from the latest release.
3. **Store listing:** copy the text from `store/listing.en.md`, then add Korean and Japanese from `listing.ko.md` and `listing.ja.md`. Category: Developer Tools.
4. **Graphics:** at least one screenshot (1280×800 or 640×400) and the 128×128 icon (`apps/extension/public/icon/128.png`). Logo sources, including light and dark versions and a wordmark, are in `assets/brand/`. A 440×280 small promo tile is optional.
5. **Privacy practices:** copy the answers in `store/review-notes.md`.
6. Submit for review.

## Sponsorship links

The PayPal.me link is set. When the GitHub Sponsors profile exists:

1. Put the URLs in `apps/extension/src/lib/links.ts` (`SPONSOR_LINKS`). Empty links stay hidden.
2. Add `.github/FUNDING.yml` so GitHub shows a Sponsor button on the repository:

   ```yaml
   github: [<sponsors-account>]
   custom: ["https://paypal.me/meet2u"]
   ```
