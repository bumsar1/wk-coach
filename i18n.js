/* Language for everything the extension says: 'en' (default) or 'da'.
 * Every text is written as L({ en: '…', da: '…' }). The background worker,
 * the pop-ups and the overview each set WKL.lang from the saved setting. */
(function (root) {
  'use strict';
  const WKL = {
    lang: 'en',
    langs: { en: 'English', da: 'Dansk' },
    set(lang) { if (lang && WKL.langs[lang]) WKL.lang = lang; return WKL.lang; },
    L(o) { return o[WKL.lang] != null ? o[WKL.lang] : o.en; },
    // Colour theme too: 'light' | 'dark' | 'system' (follows the computer's setting).
    isDark(theme) {
      if (theme === 'dark') return true;
      if (theme !== 'system') return false;
      return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
    },
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = WKL;
  root.WKL = WKL;
})(typeof globalThis !== 'undefined' ? globalThis : this);
