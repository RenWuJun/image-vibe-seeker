// Shared by the rule editor and IPC validation; rejected edits never replace saved rules.
((root) => {
  const error = 'Use one score: tag rule per line, with a whole-number score from 0 to 10 and a non-empty tag.';
  function validate(rules) {
    if (!Array.isArray(rules) || !rules.length || rules.some(rule =>
      !rule || !Number.isInteger(rule.score) || rule.score < 0 || rule.score > 10 ||
      typeof rule.tag !== 'string' || !rule.tag.trim() || /[\r\n]/.test(rule.tag))) throw new Error(error);
    return rules;
  }
  function parse(text) {
    return validate(String(text).split(/\r?\n/).filter(line => line.trim()).map(line => {
      const match = /^\s*(10|[0-9])\s*:\s*(.+?)\s*$/.exec(line);
      if (!match) throw new Error(error);
      return {score:Number(match[1]), tag:match[2]};
    }));
  }
  const api = {parse, validate};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ScoringRules = api;
})(globalThis);
