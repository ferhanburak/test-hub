// Sorts axe findings: known ones (not fixed yet in the project), new serious ones
// that fail the test, and minor ones that are only noted. A known entry matches
// its rule and, when given, any selector that contains its target text and any
// element whose HTML contains its html text.
export const A11Y_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const BLOCKING = new Set(['serious', 'critical']);

export function sortFindings(violations, known = []) {
  const sorted = { blocking: [], known: [], minor: [] };
  for (const violation of violations) {
    for (const node of violation.nodes) {
      const target = node.target.join(' ');
      const line = `${violation.id} (${violation.impact}): ${target}`;
      const isKnown = known.some(
        (item) =>
          item.rule === violation.id &&
          (!item.target || target.includes(item.target)) &&
          (!item.html || node.html?.includes(item.html)),
      );
      if (isKnown) {
        sorted.known.push(line);
      } else if (BLOCKING.has(violation.impact)) {
        sorted.blocking.push(line);
      } else {
        sorted.minor.push(line);
      }
    }
  }
  return sorted;
}
