// Settings for running the suite as a public website. Everything here is
// optional; empty values switch the feature off.
export const SITE = {
  /** where users report problems or send measurements to compare with (a URL or mailto:) */
  feedbackUrl: '',
  /**
   * A cookieless page-view counter, e.g. Plausible ({ src: 'https://plausible.io/js/script.js',
   * attrs: { 'data-domain': 'example.org' } }) or GoatCounter. Mention it on the privacy page.
   */
  analytics: null as null | { src: string; attrs?: Record<string, string> },
};
