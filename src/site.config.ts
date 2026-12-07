// Settings for running the suite as a public website. Everything here is
// optional for local use; fill it in before you publish the site.
export const SITE = {
  /**
   * Public address of the site without a trailing slash, e.g. 'https://impedance.example.org'.
   * Needed for canonical links, hreflang alternates and sitemap.xml; left empty, they are omitted.
   */
  url: '',
  /** who runs the site: shown on the imprint and privacy pages (placeholders while empty) */
  operator: {
    name: '',
    /** street, postcode, city, country; line breaks are kept */
    address: '',
    email: '',
    /** further lines for the imprint, e.g. a VAT number or a phone number */
    extra: '',
  },
  /** name and address of the hosting provider, for the privacy page */
  hosting: '',
  /** after how many days the hosting provider deletes its server logs, for the privacy page */
  logDays: '',
  /** where users report problems or send measurements to compare with (a URL or mailto:) */
  feedbackUrl: '',
  /**
   * A cookieless page-view counter, e.g. Plausible ({ name: 'Plausible Insights OÜ, Estonia',
   * src: 'https://plausible.io/js/script.js', attrs: { 'data-domain': 'example.org' } }).
   * The privacy page then describes it under its name.
   */
  analytics: null as null | { name: string; src: string; attrs?: Record<string, string> },
};
