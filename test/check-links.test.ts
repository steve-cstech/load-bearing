import { describe, expect, it } from 'vitest';
import { linkVerdict, pageTitle } from '../scripts/check-links';

describe('linkVerdict', () => {
  it('is ok for a 200 at the address asked for, ignoring a trailing slash or a fragment', () => {
    expect(linkVerdict('https://a.example/docs/', 'https://a.example/docs', 200)).toBe('ok');
    expect(linkVerdict('https://a.example/docs#intro', 'https://a.example/docs', 200)).toBe('ok');
  });

  it('is ok when only the query string differs, as when Microsoft Learn adds ?view=', () => {
    expect(linkVerdict('https://a.example/docs', 'https://a.example/docs?view=azuresql', 200)).toBe('ok');
  });

  it('flags a 200 at a different address, since vendors redirect retired pages to a landing page', () => {
    expect(linkVerdict('https://a.example/old', 'https://a.example/', 200)).toBe('redirected');
  });

  it('lists a 403 as blocked, to check by hand, and anything else as failed', () => {
    expect(linkVerdict('https://a.example/x', 'https://a.example/x', 403)).toBe('blocked');
    expect(linkVerdict('https://a.example/x', 'https://a.example/x', 404)).toBe('failed');
    expect(linkVerdict('https://a.example/x', '', 0)).toBe('failed');
  });
});

describe('pageTitle', () => {
  it('reads the title element, decoding the common entities and collapsing space', () => {
    expect(pageTitle('<html><head><title>\n  What is Amazon S3? &amp; more\n</title></head></html>')).toBe('What is Amazon S3? & more');
    expect(pageTitle('<title>Cloud CDN &nbsp;|&nbsp; Google Cloud</title>')).toBe('Cloud CDN | Google Cloud');
    expect(pageTitle('<p>no title</p>')).toBe('');
    expect(pageTitle('<title>AT&amp;lt;T &#8211; &#x2014; it&#39;s</title>')).toBe('AT&lt;T – — it\'s');
  });
});
