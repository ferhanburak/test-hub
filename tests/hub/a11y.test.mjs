import { describe, expect, test } from 'vitest';
import { sortFindings } from '../../scripts/lib/a11y.mjs';

const violation = (id, impact, ...targets) => ({ id, impact, nodes: targets.map((target) => ({ target: [target] })) });

describe('sortFindings', () => {
  test('fails only on new serious or critical findings', () => {
    const sorted = sortFindings(
      [
        violation('color-contrast', 'serious', '.footer', '.hero'),
        violation('image-alt', 'critical', 'img'),
        violation('region', 'moderate', 'div'),
        violation('aria-prohibited-attr', 'serious', 'span'),
      ],
      [{ rule: 'color-contrast', target: '.footer' }, { rule: 'aria-prohibited-attr' }],
    );

    expect(sorted).toEqual({
      blocking: ['color-contrast (serious): .hero', 'image-alt (critical): img'],
      known: ['color-contrast (serious): .footer', 'aria-prohibited-attr (serious): span'],
      minor: ['region (moderate): div'],
    });
  });

  test('matches a known target inside a longer selector', () => {
    const sorted = sortFindings([violation('label-content-name-mismatch', 'serious', '.text-xl[aria-label="Ana sayfa"]')], [
      { rule: 'label-content-name-mismatch', target: '.text-xl' },
    ]);
    expect(sorted.known).toHaveLength(1);
    expect(sorted.blocking).toEqual([]);
  });

  test('matches a known element by its HTML', () => {
    const nodes = [
      { target: ['button'], html: '<button class="btn btn-primary">' },
      { target: ['.note'], html: '<p class="note">' },
      { target: ['.no-html'] },
    ];
    const sorted = sortFindings([{ id: 'color-contrast', impact: 'serious', nodes }], [{ rule: 'color-contrast', html: 'btn-primary' }]);
    expect(sorted.known).toEqual(['color-contrast (serious): button']);
    expect(sorted.blocking).toEqual(['color-contrast (serious): .note', 'color-contrast (serious): .no-html']);
  });

  test('is empty for a clean page', () => {
    expect(sortFindings([])).toEqual({ blocking: [], known: [], minor: [] });
  });
});
