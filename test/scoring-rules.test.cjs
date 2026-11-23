const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../src/scoring-rules.js');
test('rule editor rejects malformed and out-of-range edits before saving', () => {
  for (const text of ['', ' ', 'favorite', ': tag', '5:', '99: favorite', '-1: tag', '1.5: tag', '1e1: tag', '0xA: tag', 'NaN: tag', '5: good\nbad'])
    assert.throws(() => rules.parse(text), /whole-number score from 0 to 10/, text);
  assert.deepEqual(rules.parse(' 10: favorite\r\n\n0: category:tag '), [{score:10,tag:'favorite'},{score:0,tag:'category:tag'}]);
});
test('IPC rule validation rejects invalid structures without coercion', () => {
  for (const value of [null, {}, [], [null], [{score:99,tag:'favorite'}], [{score:-1,tag:'tag'}], [{score:'5',tag:'tag'}], [{score:5,tag:''}], [{score:5,tag:'a\nb'}]])
    assert.throws(() => rules.validate(value));
  assert.deepEqual(rules.validate([{score:0,tag:'zero'},{score:10,tag:'max'}]), [{score:0,tag:'zero'},{score:10,tag:'max'}]);
});
