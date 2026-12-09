// Settings for running the suite as a public website. Everything here is
// optional for local use; fill it in before you publish the site.
export const SITE = {
  /**
   * Public address of the site without a trailing slash, e.g. 'https://impedance.example.org'.
   * Needed for canonical links, hreflang alternates and sitemap.xml; left empty, they are omitted.
   */
  url: '',
  /**
   * Whether the host serves a page without its .html (/xtalk for xtalk.html) and
   * redirects to that address, as Cloudflare Pages does: canonical links and the
   * sitemap then name the address the host keeps. null: on when the build runs on
   * Cloudflare Pages (CF_PAGES=1), off elsewhere; set it for other hosts.
   */
  cleanUrls: null as null | boolean,
  /**
   * Publish an imprint page. Switzerland: a free, non-commercial site of a private
   * person (no shop, no ads, no paid services) generally needs none; Art. 3 para. 1
   * lit. s UWG is aimed at electronic commerce. Germany and Austria require one for
   * almost every public site. Not legal advice.
   */
  imprint: false,
  /**
   * Who runs the site. With the imprint switched off every field is optional: the
   * privacy page then says the site is run privately and shows only what is filled
   * in (e.g. just a contact e-mail; an alias that forwards to you is enough).
   */
  operator: {
    name: '',
    /** street, postcode, city, country; line breaks are kept */
    address: '',
    email: '',
    /** further lines for the imprint, e.g. a VAT number or a phone number */
    extra: '',
  },
  /**
   * Name and address of the hosting provider, for the privacy page, e.g. for
   * Cloudflare Pages 'Cloudflare, Inc., 101 Townsend St., San Francisco, CA 94107, USA'.
   * SITE_HOSTING in the environment of the build takes precedence (the GitHub Pages
   * workflow sets it).
   */
  hosting: '',
  /** after how many days the hosting provider deletes its server logs (left empty: its own privacy policy is referred to) */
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
