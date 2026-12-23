import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { escapeHtml } from '../html';

describe('escapeHtml', () => {
  it('leaves no way out of an attribute, a textarea or a tag', () => {
    expect(escapeHtml('</textarea><img src="x" onerror=a&b>')).toBe(
      '&lt;/textarea&gt;&lt;img src=&quot;x&quot; onerror=a&amp;b&gt;',
    );
    expect(escapeHtml(undefined)).toBe('');
  });
});

// A pasted ~/.ssh/config reaches these templates, and people copy configs from
// anywhere: a host called <img onerror=...> must stay text.
describe('page templates', () => {
  it.each(['config', 'tunnels'])('%s escapes every host or tunnel value', (page) => {
    const source = readFileSync(new URL(`../../pages/${page}.astro`, import.meta.url), 'utf8');
    const templates = source.split('innerHTML = `').slice(1).map((rest) => rest.split('\n    `;')[0]);
    const raw = templates
      .flatMap((template) => template.match(/\$\{(?!esc\()[^}]*\}/g) ?? [])
      .filter((value) => /\b(entry\.(?!id\b|port\b|listenPort\b|destPort\b|type\b|serverAlive|forwardAgent\b|identitiesOnly\b|requestTTY\b|exitOnForwardFailure\b)|title\b|subtitle\b|diagram\.|preview\.command)/.test(value));
    expect(raw).toEqual([]);
  });
});
